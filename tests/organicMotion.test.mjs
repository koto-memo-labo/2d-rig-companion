import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createDefaultParams } from '../src/types/live2d.ts';
import {
  createCursorLagState,
  DEFAULT_BLINK_MAX_SEC,
  DEFAULT_BLINK_MIN_SEC,
  resetCursorLagState,
  sampleExponentialBlinkInterval,
  sampleSmoothNoise1D,
  stepCursorLag3Stage,
} from '../src/engine/organicMotion.ts';
import { PetInteractionController } from '../src/engine/petInteractions.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        !/\.[a-z0-9]+$/i.test(specifier)
      ) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const { Live2DPhysicsEngine } = await import('../src/engine/physics.ts');

test('sampleSmoothNoise1D is deterministic, finite, bounded in [-1, 1], continuous, and non-periodic', () => {
  assert.equal(sampleSmoothNoise1D(Number.NaN, 1), 0);
  assert.equal(sampleSmoothNoise1D(Number.POSITIVE_INFINITY, 1), 0);

  // Determinism & seed independence
  for (let i = -20; i <= 40; i++) {
    const t = i * 0.37;
    assert.equal(sampleSmoothNoise1D(t, 42), sampleSmoothNoise1D(t, 42));
  }
  let seedDiffs = 0;
  for (let i = 0; i < 40; i++) {
    if (Math.abs(sampleSmoothNoise1D(i * 0.25, 11) - sampleSmoothNoise1D(i * 0.25, 29)) > 1e-4) {
      seedDiffs++;
    }
  }
  assert.ok(seedDiffs >= 35, `expected distinct seeds to diverge, got ${seedDiffs}/40 diffs`);

  // Boundedness in [-1, 1], continuity, and non-trivial variance
  const dt = 0.01;
  let prev = sampleSmoothNoise1D(-50, 7);
  let maxDelta = 0;
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 1; i <= 10000; i++) {
    const t = -50 + i * dt;
    const v = sampleSmoothNoise1D(t, 7);
    assert.ok(Number.isFinite(v), `expected finite noise at t=${t}, got ${v}`);
    assert.ok(v >= -1 && v <= 1, `expected noise in [-1, 1] at t=${t}, got ${v}`);
    maxDelta = Math.max(maxDelta, Math.abs(v - prev));
    minVal = Math.min(minVal, v);
    maxVal = Math.max(maxVal, v);
    prev = v;
  }
  assert.ok(maxDelta < 0.08, `expected smooth continuity for dt=0.01 (maxDelta < 0.08), got ${maxDelta}`);
  assert.ok(minVal < -0.4 && maxVal > 0.4, `expected rich dynamic range, got [${minVal}, ${maxVal}]`);

  // Non-periodicity across candidate periods
  const candidatePeriods = [1, 2, Math.PI, Math.PI * 2, 10, 16, 32];
  for (const period of candidatePeriods) {
    let maxPeriodDiff = 0;
    for (let k = 0; k < 50; k++) {
      const t = k * 0.31 + 0.13;
      const diff = Math.abs(sampleSmoothNoise1D(t, 101) - sampleSmoothNoise1D(t + period, 101));
      maxPeriodDiff = Math.max(maxPeriodDiff, diff);
    }
    assert.ok(
      maxPeriodDiff > 0.25,
      `expected non-periodic noise for period=${period}, max diff was ${maxPeriodDiff}`
    );
  }
});

test('sampleExponentialBlinkInterval handles u=0 / u=1 safely, clamps to [minSec, maxSec], and has median < mean', () => {
  // Boundary & degenerate RNG values
  const atZero = sampleExponentialBlinkInterval(3.6, () => 0);
  const atOne = sampleExponentialBlinkInterval(3.6, () => 1);
  const atNeg = sampleExponentialBlinkInterval(3.6, () => -5);
  const atOver = sampleExponentialBlinkInterval(3.6, () => 5);
  const atNaN = sampleExponentialBlinkInterval(3.6, () => Number.NaN);

  for (const v of [atZero, atOne, atNeg, atOver, atNaN]) {
    assert.ok(Number.isFinite(v), `expected finite interval, got ${v}`);
    assert.ok(
      v >= DEFAULT_BLINK_MIN_SEC && v <= DEFAULT_BLINK_MAX_SEC,
      `expected interval in [${DEFAULT_BLINK_MIN_SEC}, ${DEFAULT_BLINK_MAX_SEC}], got ${v}`
    );
  }
  assert.equal(atZero, DEFAULT_BLINK_MIN_SEC);
  assert.equal(atOne, DEFAULT_BLINK_MAX_SEC);

  // Custom clamp bounds
  assert.equal(sampleExponentialBlinkInterval(3.6, () => 0, 1.2, 6.0), 1.2);
  assert.equal(sampleExponentialBlinkInterval(3.6, () => 1, 1.2, 6.0), 6.0);

  // Right-skewed exponential distribution: median < mean
  const samples = [];
  const count = 2000;
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const val = sampleExponentialBlinkInterval(3.5, () => u);
    assert.ok(Number.isFinite(val));
    assert.ok(val >= DEFAULT_BLINK_MIN_SEC && val <= DEFAULT_BLINK_MAX_SEC);
    samples.push(val);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const mean = samples.reduce((acc, x) => acc + x, 0) / samples.length;

  assert.ok(
    median < mean,
    `expected exponential distribution median (${median.toFixed(3)}) < mean (${mean.toFixed(3)})`
  );
  assert.ok(
    Math.abs(median - 3.5 * Math.LN2) < 0.08,
    `expected median near mean*ln(2) (${(3.5 * Math.LN2).toFixed(3)}), got ${median.toFixed(3)}`
  );
});

test('3-stage cursor first-order lag tracks step inputs in |eye| > |head| > |body| order and supports petSuppression', () => {
  const state = createCursorLagState();
  const dt = 1 / 60;

  // Check transient step response across first 30 frames (0.5s)
  for (let i = 1; i <= 30; i++) {
    const scale = stepCursorLag3Stage(state, 1.0, -0.8, dt, 0);
    assert.equal(scale, 1);
    assert.ok(
      Math.abs(state.eyeX) > Math.abs(state.headX) &&
        Math.abs(state.headX) > Math.abs(state.bodyX),
      `frame ${i}: expected |eyeX| > |headX| > |bodyX|, got eye=${state.eyeX}, head=${state.headX}, body=${state.bodyX}`
    );
    assert.ok(
      Math.abs(state.eyeY) > Math.abs(state.headY) &&
        Math.abs(state.headY) > Math.abs(state.bodyY),
      `frame ${i}: expected |eyeY| > |headY| > |bodyY|, got eye=${state.eyeY}, head=${state.headY}, body=${state.bodyY}`
    );
  }

  // Converges smoothly to target over 2.5 seconds
  for (let i = 0; i < 150; i++) {
    stepCursorLag3Stage(state, 1.0, -0.8, dt, 0);
  }
  assert.ok(Math.abs(state.eyeX - 1.0) < 1e-4);
  assert.ok(Math.abs(state.headX - 1.0) < 1e-4);
  assert.ok(Math.abs(state.bodyX - 1.0) < 1e-3);
  assert.ok(Math.abs(state.bodyY - -0.8) < 1e-3);

  // Reset + petSuppression slows tracking rate and returns attenuated followScale (0.1 at supp=1)
  resetCursorLagState(state);
  assert.equal(state.eyeX, 0);
  assert.equal(state.bodyY, 0);

  const normalState = createCursorLagState();
  const petState = createCursorLagState();
  const normalScale = stepCursorLag3Stage(normalState, 1.0, 0.5, 0.05, 0);
  const petScale = stepCursorLag3Stage(petState, 1.0, 0.5, 0.05, 1);

  assert.equal(normalScale, 1.0);
  assert.ok(Math.abs(petScale - 0.1) < 1e-9, `expected petSuppression=1 followScale=0.1, got ${petScale}`);
  assert.ok(petState.eyeX < normalState.eyeX);
  assert.ok(petState.headX < normalState.headX);
  assert.ok(petState.bodyX < normalState.bodyX);
  assert.ok(petState.eyeX > petState.headX && petState.headX > petState.bodyX);
});

test('Live2DPhysicsEngine uses exponential blink intervals, preserves 16% double-blink, and applies non-periodic breeze', () => {
  const config = {
    enabled: true,
    hairStiffness: 1.0,
    hairDamping: 1.0,
    eyeJellyIntensity: 1.0,
    clothIntensity: 1.0,
    earBounce: 1.0,
    breathEnabled: true,
    breathSpeed: 1.0,
    breathAmp: 0.7,
    autoBlink: true,
    blinkInterval: 3.6,
    ledPulse: true,
  };

  // 1. Deterministic double-blink when rng() < 0.16
  const doubleBlinkPhys = new Live2DPhysicsEngine(() => 0.1);
  const doubleBlinkStarts = [];
  let wasBlinking = false;
  for (let i = 1; i <= 350; i++) {
    const out = doubleBlinkPhys.update(0.01, createDefaultParams(), config, true);
    const isBlinking = out.ParamEyeLOpen < 0.99;
    if (isBlinking && !wasBlinking) {
      doubleBlinkStarts.push(i * 0.01);
    }
    wasBlinking = isBlinking;
  }
  assert.ok(doubleBlinkStarts.length >= 2, `expected at least 2 blinks, got ${doubleBlinkStarts.length}`);
  const doubleGap = doubleBlinkStarts[1] - doubleBlinkStarts[0];
  // Blink duration (0.19s) + double-blink timer (0.28s) ≈ 0.47s
  assert.ok(
    doubleGap > 0.42 && doubleGap < 0.54,
    `expected double-blink gap around 0.47s (0.19s + 0.28s), got ${doubleGap.toFixed(3)}s`
  );

  // 2. Deterministic exponential blink interval when rng() >= 0.16
  const seq = [0.5, 0.5]; // >= 0.16 (single blink), then u=0.5 -> 3.6 * ln(2) ≈ 2.495s
  let seqIdx = 0;
  const expBlinkPhys = new Live2DPhysicsEngine(() => seq[seqIdx++ % seq.length]);
  const singleBlinkStarts = [];
  wasBlinking = false;
  for (let i = 1; i <= 600; i++) {
    const out = expBlinkPhys.update(0.01, createDefaultParams(), config, true);
    const isBlinking = out.ParamEyeLOpen < 0.99;
    if (isBlinking && !wasBlinking) {
      singleBlinkStarts.push(i * 0.01);
    }
    wasBlinking = isBlinking;
  }
  assert.ok(singleBlinkStarts.length >= 2, `expected >= 2 single blinks, got ${singleBlinkStarts.length}`);
  const expectedTimer = sampleExponentialBlinkInterval(config.blinkInterval, () => 0.5);
  const singleGap = singleBlinkStarts[1] - singleBlinkStarts[0];
  assert.ok(
    Math.abs(singleGap - (0.19 + expectedTimer)) < 0.05,
    `expected exponential blink gap near ${(0.19 + expectedTimer).toFixed(3)}s, got ${singleGap.toFixed(3)}s`
  );

  // 3. Ambient breeze drives gentle, finite hair & ribbon sway without looping identically
  const breezePhys = new Live2DPhysicsEngine();
  const hairFrontTrace = [];
  for (let i = 0; i < 600; i++) {
    const out = breezePhys.update(1 / 60, createDefaultParams(), config, false);
    assert.ok(Number.isFinite(out.ParamHairFront));
    assert.ok(Number.isFinite(out.ParamRibbonSway));
    assert.ok(Math.abs(out.ParamHairFront) < 0.12, `expected subtle hair breeze, got ${out.ParamHairFront}`);
    hairFrontTrace.push(out.ParamHairFront);
  }
  const peakHair = Math.max(...hairFrontTrace.map(Math.abs));
  assert.ok(peakHair > 0.01, `expected non-zero ambient hair breeze (> 0.01), got ${peakHair}`);
});

test('PetInteractionController adds subtle bounded aperiodic idle drift when calm and suppresses it under externalFaceActive', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);
  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;
  let maxBodyZ = 0;

  // Run 6 seconds of calm idle (before 7.5s rhythmic sway cooldown)
  for (let i = 1; i <= 360; i++) {
    const p = createDefaultParams();
    ctrl.step(p, {
      dt: 1 / 60,
      nowMs: i * (1000 / 60),
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    maxX = Math.max(maxX, Math.abs(p.ParamAngleX));
    maxY = Math.max(maxY, Math.abs(p.ParamAngleY));
    maxZ = Math.max(maxZ, Math.abs(p.ParamAngleZ));
    maxBodyZ = Math.max(maxBodyZ, Math.abs(p.ParamBodyAngleZ));
  }

  assert.ok(maxX > 0.2 && maxX <= 1.801, `expected subtle idle ParamAngleX in (0.2, 1.8], got ${maxX}`);
  assert.ok(maxY > 0.1 && maxY <= 1.101, `expected subtle idle ParamAngleY in (0.1, 1.1], got ${maxY}`);
  assert.ok(maxZ > 0.15 && maxZ <= 1.401, `expected subtle idle ParamAngleZ in (0.15, 1.4], got ${maxZ}`);
  assert.ok(maxBodyZ > 0.08 && maxBodyZ <= 0.901, `expected subtle idle ParamBodyAngleZ in (0.08, 0.9], got ${maxBodyZ}`);

  // Clamp bounds must hold even when cursor/input angles are already at extreme limits
  const extremeP = createDefaultParams();
  extremeP.ParamAngleX = 30;
  extremeP.ParamAngleY = -30;
  extremeP.ParamAngleZ = 30;
  extremeP.ParamBodyAngleZ = -12;
  ctrl.step(extremeP, {
    dt: 1 / 60,
    nowMs: 6020,
    externalFaceActive: false,
    audioActive: false,
    cursorFollowEnabled: true,
  });
  assert.ok(extremeP.ParamAngleX >= -30 && extremeP.ParamAngleX <= 30);
  assert.ok(extremeP.ParamAngleY >= -30 && extremeP.ParamAngleY <= 30);
  assert.ok(extremeP.ParamAngleZ >= -30 && extremeP.ParamAngleZ <= 30);
  assert.ok(extremeP.ParamBodyAngleZ >= -12 && extremeP.ParamBodyAngleZ <= 12);

  // External face tracking immediately suppresses idle drift
  const extP = createDefaultParams();
  ctrl.step(extP, {
    dt: 1 / 60,
    nowMs: 6040,
    externalFaceActive: true,
    audioActive: false,
    cursorFollowEnabled: true,
  });
  assert.equal(extP.ParamAngleX, 0);
  assert.equal(extP.ParamAngleY, 0);
  assert.equal(extP.ParamAngleZ, 0);
  assert.equal(extP.ParamBodyAngleZ, 0);
});
