/**
 * Zero-GC organic motion primitives for desktop pet lifelikeness:
 * - 1D 2-octave smooth gradient (Perlin) noise
 * - Exponentially distributed blink interval sampler
 * - 3-stage first-order lag cursor tracking (eye -> head -> body/arms)
 */

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 0;
  const whole = Math.trunc(seed);
  const frac = Math.trunc((seed - whole) * 0x7fffffff);
  return (Math.imul(whole | 0, 0x9e3779b1) ^ frac) | 0;
}

/**
 * Deterministic 32-bit integer hash mapped to a 1D gradient in [-1, 1].
 */
function hashGrad1D(i: number, seedInt: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(seedInt | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 2147483647.5 - 1;
}

/**
 * Single-octave 1D gradient (Perlin) noise with quintic C2 fade curve, normalized to [-1, 1].
 */
function gradientNoise1D(x: number, seedInt: number): number {
  const i0 = Math.floor(x);
  const f = x - i0;
  const g0 = hashGrad1D(i0, seedInt);
  const g1 = hashGrad1D(i0 + 1, seedInt);
  const d0 = g0 * f;
  const d1 = g1 * (f - 1);
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  return clamp((d0 + (d1 - d0) * u) * 2, -1, 1);
}

/**
 * 2-octave 1D smooth gradient noise in [-1, 1].
 * Combines a slow primary drift with a finer secondary detail octave at an incommensurate
 * frequency ratio so the output stays continuous, deterministic, and non-periodic.
 */
export function sampleSmoothNoise1D(t: number, seed = 0): number {
  if (!Number.isFinite(t)) return 0;
  const seedInt = normalizeSeed(seed);
  const low = gradientNoise1D(t, seedInt);
  const high = gradientNoise1D(t * 2.13 + 17.31, (seedInt ^ 0x517cc1b7) | 0);
  return clamp(low * 0.72 + high * 0.28, -1, 1);
}

export const DEFAULT_BLINK_MIN_SEC = 0.9;
export const DEFAULT_BLINK_MAX_SEC = 8.0;

/**
 * Samples an exponentially distributed blink interval clamped to [minSec, maxSec].
 * Uses u = clamp(rng(), 1e-6, 1 - 1e-6) so extreme RNG outputs never produce NaN/Infinity.
 */
export function sampleExponentialBlinkInterval(
  meanSec: number,
  rng: () => number = Math.random,
  minSec = DEFAULT_BLINK_MIN_SEC,
  maxSec = DEFAULT_BLINK_MAX_SEC
): number {
  const lo = Number.isFinite(minSec) ? Math.max(0, minSec) : DEFAULT_BLINK_MIN_SEC;
  const hiRaw = Number.isFinite(maxSec) ? maxSec : DEFAULT_BLINK_MAX_SEC;
  const hi = Math.max(lo, hiRaw);
  if (!Number.isFinite(meanSec) || meanSec <= 0) {
    return lo;
  }
  const rawU = rng();
  const u = clamp(Number.isFinite(rawU) ? rawU : 0.5, 1e-6, 1 - 1e-6);
  const interval = -meanSec * Math.log(1 - u);
  return clamp(interval, lo, hi);
}

export interface CursorLagRates {
  eye: number;
  head: number;
  body: number;
}

export const DEFAULT_CURSOR_LAG_RATES: Readonly<CursorLagRates> = {
  eye: 18.0,
  head: 8.5,
  body: 4.0,
};

/** Petting slows head tracking from 8.5 to 3.0; eye and body scale proportionally. */
const PET_SUPPRESSED_RATE_RATIO = 3.0 / 8.5;

export interface CursorLagState {
  eyeX: number;
  eyeY: number;
  headX: number;
  headY: number;
  bodyX: number;
  bodyY: number;
}

export function createCursorLagState(): CursorLagState {
  return {
    eyeX: 0,
    eyeY: 0,
    headX: 0,
    headY: 0,
    bodyX: 0,
    bodyY: 0,
  };
}

export function resetCursorLagState(state: CursorLagState): void {
  state.eyeX = 0;
  state.eyeY = 0;
  state.headX = 0;
  state.headY = 0;
  state.bodyX = 0;
  state.bodyY = 0;
}

/**
 * Advances the 3-stage first-order lag cursor state in place (Zero-GC):
 * eye (fast) -> head (medium) -> body/arms (slow).
 * Returns the amplitude followScale (1 -> 0.1) corresponding to petSuppression in [0, 1].
 */
export function stepCursorLag3Stage(
  state: CursorLagState,
  targetX: number,
  targetY: number,
  dt: number,
  petSuppression = 0,
  rates: Readonly<CursorLagRates> = DEFAULT_CURSOR_LAG_RATES
): number {
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const safeTargetX = Number.isFinite(targetX) ? targetX : 0;
  const safeTargetY = Number.isFinite(targetY) ? targetY : 0;
  const supp = clamp(Number.isFinite(petSuppression) ? petSuppression : 0, 0, 1);
  const rateScale = 1 - supp * (1 - PET_SUPPRESSED_RATE_RATIO);

  const eyeAlpha = 1 - Math.exp(-Math.max(0, rates.eye * rateScale) * safeDt);
  const headAlpha = 1 - Math.exp(-Math.max(0, rates.head * rateScale) * safeDt);
  const bodyAlpha = 1 - Math.exp(-Math.max(0, rates.body * rateScale) * safeDt);

  state.eyeX += (safeTargetX - state.eyeX) * eyeAlpha;
  state.eyeY += (safeTargetY - state.eyeY) * eyeAlpha;
  state.headX += (safeTargetX - state.headX) * headAlpha;
  state.headY += (safeTargetY - state.headY) * headAlpha;
  state.bodyX += (safeTargetX - state.bodyX) * bodyAlpha;
  state.bodyY += (safeTargetY - state.bodyY) * bodyAlpha;

  return 1 - supp * 0.9;
}
