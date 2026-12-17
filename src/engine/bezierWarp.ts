/**
 * Commercial-Grade Live2D Mathematical Deformation Primitives
 *
 * Implements the exact mathematical foundations used in Live2D Cubism & Inochi2D:
 * 1. 2D Cubic Bezier Warp Deformer (4x4 Bernstein polynomial surface FFD)
 * 2. 1D Cubic Bezier Path Deformer (for silky-smooth eyelids, lashes, brows & AIUEO lips)
 * 3. Live2D Physics3 Coupled Multi-Stage Pendulum Chain (N-node damped angular ODE)
 * 4. One-Euro Adaptive Low-Pass Filter (gold-standard jitter-free zero-lag face tracking)
 */

export interface Vec2 {
  x: number;
  y: number;
}

/** Bernstein cubic basis polynomials B_0..B_3(t) */
function bernstein3(t: number): [number, number, number, number] {
  const s = 1 - t;
  const s2 = s * s;
  const t2 = t * t;
  return [s2 * s, 3 * s2 * t, 3 * s * t2, t2 * t];
}

/**
 * Evaluates a 4x4 Cubic Bezier Warp Deformer (16 control-point delta offsets in pixels)
 * at normalized local ArtMesh coordinates (u, v) in [0, 1]^2.
 *
 * V'(u, v) = V(u, v) + sum_{i=0..3} sum_{j=0..3} B_i(u) * B_j(v) * dP_{j,i}
 */
export function evalCubicWarpDelta(
  u: number,
  v: number,
  gridDx: Float32Array | number[], // length 16 (row-major 4x4: j*4 + i)
  gridDy: Float32Array | number[]  // length 16
): [number, number] {
  const bu = bernstein3(u);
  const bv = bernstein3(v);
  let dx = 0;
  let dy = 0;
  for (let j = 0; j < 4; j++) {
    const wj = bv[j];
    const row = j * 4;
    for (let i = 0; i < 4; i++) {
      const w = wj * bu[i];
      dx += w * gridDx[row + i];
      dy += w * gridDy[row + i];
    }
  }
  return [dx, dy];
}

/**
 * Zero-GC variant of evalCubicWarpDelta that writes [dx, dy] into a preallocated output buffer.
 */
export function evalCubicWarpDeltaInto(
  u: number,
  v: number,
  gridDx: Float32Array | number[],
  gridDy: Float32Array | number[],
  out: Float32Array
): void {
  const su = 1 - u;
  const su2 = su * su;
  const u2 = u * u;
  const bu0 = su2 * su;
  const bu1 = 3 * su2 * u;
  const bu2 = 3 * su * u2;
  const bu3 = u2 * u;

  const sv = 1 - v;
  const sv2 = sv * sv;
  const v2 = v * v;
  const bv0 = sv2 * sv;
  const bv1 = 3 * sv2 * v;
  const bv2 = 3 * sv * v2;
  const bv3 = v2 * v;

  out[0] =
    bv0 * (bu0 * gridDx[0] + bu1 * gridDx[1] + bu2 * gridDx[2] + bu3 * gridDx[3]) +
    bv1 * (bu0 * gridDx[4] + bu1 * gridDx[5] + bu2 * gridDx[6] + bu3 * gridDx[7]) +
    bv2 * (bu0 * gridDx[8] + bu1 * gridDx[9] + bu2 * gridDx[10] + bu3 * gridDx[11]) +
    bv3 * (bu0 * gridDx[12] + bu1 * gridDx[13] + bu2 * gridDx[14] + bu3 * gridDx[15]);

  out[1] =
    bv0 * (bu0 * gridDy[0] + bu1 * gridDy[1] + bu2 * gridDy[2] + bu3 * gridDy[3]) +
    bv1 * (bu0 * gridDy[4] + bu1 * gridDy[5] + bu2 * gridDy[6] + bu3 * gridDy[7]) +
    bv2 * (bu0 * gridDy[8] + bu1 * gridDy[9] + bu2 * gridDy[10] + bu3 * gridDy[11]) +
    bv3 * (bu0 * gridDy[12] + bu1 * gridDy[13] + bu2 * gridDy[14] + bu3 * gridDy[15]);
}

/**
 * Evaluates a 1D Cubic Bezier curve displacement along u in [0, 1].
 * Ideal for upper/lower eyelashes, double-eyelid creases, eyebrows, and AIUEO lips.
 */
export function evalBezierPath1D(
  u: number,
  p0: number,
  p1: number,
  p2: number,
  p3: number
): number {
  const s = 1 - u;
  const s2 = s * s;
  const t2 = u * u;
  return s2 * s * p0 + 3 * s2 * u * p1 + 3 * s * t2 * p2 + t2 * u * p3;
}

export const CLOSED_EYE_TIGHT_ARCH_COEFF = 0.185;
export const CLOSED_EYE_TIGHT_ARCH_OFFSET = 0.35;
export const CLOSED_EYE_TIGHT_TILT_COEFF = 0.13;
export const CLOSED_EYE_TIGHT_WIDTH_SHRINK = 0.08;

/**
 * Evaluates the extra Y pixel offset for a tightly closed worried eye (PartRole.EYE_CLOSED)
 * at horizontal UV coordinate u in [0, 1].
 * - `sideSign`: +1 for character's left eye (eye_L_closed: inner u=0 -> outer u=1),
 *               -1 for character's right eye (eye_R_closed: outer u=0 -> inner u=1).
 * - `arch`: precomputed `evalBezierPath1D(u, 0.1, 1.1, 1.1, 0.1)`.
 * - `tight`: clamped [0, 1] tight-close intensity (0 = no effect).
 */
export function evalClosedEyeTightDeltaY(
  u: number,
  width: number,
  sideSign: number,
  arch: number,
  tight: number
): number {
  const t = tight <= 0 ? 0 : tight >= 1 ? 1 : tight;
  if (t <= 0) return 0;
  return (
    t *
    width *
    (CLOSED_EYE_TIGHT_ARCH_COEFF * (arch - CLOSED_EYE_TIGHT_ARCH_OFFSET) +
      CLOSED_EYE_TIGHT_TILT_COEFF * (u - 0.5) * sideSign)
  );
}

/**
 * Evaluates the horizontal width scale multiplier for a tightly closed worried eye.
 */
export function evalClosedEyeTightScaleX(tight: number): number {
  const t = tight <= 0 ? 0 : tight >= 1 ? 1 : tight;
  return 1 - t * CLOSED_EYE_TIGHT_WIDTH_SHRINK;
}

export const TAIL_TRAVEL_MAX_DT = 0.05;
export const TAIL_TRAVEL_BASE_FREQ = 2.0;
export const TAIL_TRAVEL_BOOST_FREQ = 5.2;
export const TAIL_MAX_DISP_PERP_PX = 38.0;
export const TAIL_MAX_ROT_RAD = 0.14;
const TWO_PI = Math.PI * 2;

/**
 * Advances the tail traveling-wave phase by integrating instantaneous angular frequency over dt.
 * Eliminates FM phase jumps when tailWagBoost changes after long app uptime (high timeSec).
 */
export function advanceTailTravelPhase(
  phase: number,
  dtRaw: number,
  tailWagBoostRaw: number
): number {
  const dt = !Number.isFinite(dtRaw) || dtRaw <= 0 ? 0 : dtRaw > TAIL_TRAVEL_MAX_DT ? TAIL_TRAVEL_MAX_DT : dtRaw;
  const boost = tailWagBoostRaw <= 0 ? 0 : tailWagBoostRaw >= 1 ? 1 : tailWagBoostRaw;
  const freq = TAIL_TRAVEL_BASE_FREQ + boost * TAIL_TRAVEL_BOOST_FREQ;
  const next = phase + dt * freq;
  return ((next % TWO_PI) + TWO_PI) % TWO_PI;
}

/**
 * Evaluates clamped tail perpendicular displacement, spine offset, and root rotation angle
 * into a preallocated 3-element Float32Array [dispPerp, dispSpine, rotBase].
 */
export function evalTailDeformOffsets(
  sRaw: number,
  tailSway: number,
  bx: number,
  bzRad: number,
  breath: number,
  tailWagBoostRaw: number,
  travelPhase: number,
  travelActive: boolean,
  out: Float32Array
): void {
  const s = sRaw <= 0 ? 0 : sRaw >= 1 ? 1 : sRaw;
  const boost = tailWagBoostRaw <= 0 ? 0 : tailWagBoostRaw >= 1 ? 1 : tailWagBoostRaw;
  const wave1 = Math.sin(s * Math.PI * 1.15);
  const sTip = Math.pow(s, 1.55);
  const travelingWave = travelActive
    ? Math.sin(s * Math.PI * 1.75 - travelPhase) *
      (1.8 + Math.abs(tailSway) * 3.2 + boost * 4.2) *
      s
    : 0;
  const amp1 = (tailSway * 14 + bx * 6.0) * wave1;
  const amp2 = (tailSway * 24 - bx * 7.5) * sTip;
  const rawDispPerp = amp1 + amp2 + travelingWave;
  const dispPerp =
    rawDispPerp < -TAIL_MAX_DISP_PERP_PX
      ? -TAIL_MAX_DISP_PERP_PX
      : rawDispPerp > TAIL_MAX_DISP_PERP_PX
        ? TAIL_MAX_DISP_PERP_PX
        : rawDispPerp;
  const dispSpine = -Math.abs(tailSway) * 4.5 * sTip + (breath - 0.5) * 3.0 * s;
  const rawRot = tailSway * 0.095 - bzRad * 0.2 + bx * 0.05;
  const rotBase =
    rawRot < -TAIL_MAX_ROT_RAD ? -TAIL_MAX_ROT_RAD : rawRot > TAIL_MAX_ROT_RAD ? TAIL_MAX_ROT_RAD : rawRot;

  out[0] = dispPerp;
  out[1] = dispSpine;
  out[2] = rotBase;
}

/**
 * Live2D Cubism Physics3 Coupled Multi-Stage Pendulum Chain
 *
 * Models N chained segments (Node 0 = root/top, Node N-1 = tip/hem).
 * Each child segment receives inertial acceleration from its parent segment,
 * producing authentic cascading lag waves for hair strands, pleated skirts, and ribbons!
 */
export interface PendulumNodeConfig {
  length: number;       // effective segment length (longer = slower, wider arc)
  reaction: number;     // responsiveness to input/parent impulse
  damping: number;      // air resistance / convergence speed
  stiffness: number;    // gravity/restoring stiffness
  scale: number;        // output multiplier
}

interface PendulumNodeState {
  angle: number;        // current normalized deflection (-1..1)
  vel: number;          // angular velocity
  prevAngle: number;
}

export class MultiPendulumChain {
  private nodes: PendulumNodeState[];
  private configs: PendulumNodeConfig[];

  constructor(configs: PendulumNodeConfig[]) {
    this.configs = configs;
    this.nodes = configs.map(() => ({ angle: 0, vel: 0, prevAngle: 0 }));
  }

  public reset(): void {
    for (const n of this.nodes) {
      n.angle = 0;
      n.vel = 0;
      n.prevAngle = 0;
    }
  }

  /**
   * Advances the coupled N-stage pendulum chain by dt seconds.
   * @param dt timestep (seconds)
   * @param targetAngle static gravity target (e.g. from head roll / body tilt)
   * @param rootImpulse dynamic inertial acceleration impulse from head/body velocity
   * @param stiffnessMult global stiffness multiplier from Studio Physics panel
   * @param dampingMult global damping multiplier from Studio Physics panel
   * @returns array of normalized deflections [-1..1] for each stage (root -> tip)
   */
  public step(
    dt: number,
    targetAngle: number,
    rootImpulse: number,
    stiffnessMult = 1,
    dampingMult = 1
  ): number[] {
    const out: number[] = new Array(this.nodes.length);
    this.stepInto(dt, targetAngle, rootImpulse, stiffnessMult, dampingMult, out);
    return out;
  }

  /**
   * Zero-GC variant of step() writing stage outputs into a preallocated array or Float32Array.
   */
  public stepInto(
    dt: number,
    targetAngle: number,
    rootImpulse: number,
    stiffnessMult = 1,
    dampingMult = 1,
    out: Float32Array | number[]
  ): void {
    let parentAccel = rootImpulse;
    let parentAngle = targetAngle;

    for (let i = 0; i < this.nodes.length; i++) {
      const cfg = this.configs[i];
      const st = this.nodes[i];
      st.prevAngle = st.angle;

      // Coupled restoring force toward parent + inertial lag from parent acceleration
      const k = (cfg.stiffness * stiffnessMult) / Math.max(0.35, cfg.length);
      const c = cfg.damping * dampingMult;
      const force = (parentAngle - st.angle) * k + parentAccel * cfg.reaction;

      st.vel += force * dt;
      st.vel *= Math.exp(-c * dt);
      st.angle += st.vel * dt;

      // Soft physical saturation clamp
      if (st.angle > 1.35) {
        st.angle = 1.35;
        st.vel *= -0.2;
      } else if (st.angle < -1.35) {
        st.angle = -1.35;
        st.vel *= -0.2;
      }

      // Pass cascading parent motion + lag down to child segment (i + 1)
      const segVel = (st.angle - st.prevAngle) / Math.max(0.001, dt);
      parentAccel = parentAccel * 0.45 + segVel * 0.95;
      parentAngle = st.angle * 0.85 + targetAngle * 0.15;

      out[i] = Math.max(-1.25, Math.min(1.25, st.angle * cfg.scale));
    }
  }

  public getOutputs(): number[] {
    return this.nodes.map((n, i) => Math.max(-1.25, Math.min(1.25, n.angle * this.configs[i].scale)));
  }
}

/**
 * One-Euro Adaptive Low-Pass Filter (Casiez et al., CHI 2012)
 * Standard in pro VTuber face-tracking pipelines (VSeeFace / VBridger / Kalidokit):
 * eliminates micro-jitter when holding still while maintaining crisp zero-lag response on fast motion.
 */
export class OneEuroFilter {
  private xPrev: number | null = null;
  private dxPrev = 0;
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;

  constructor(minCutoff = 1.6, beta = 0.06, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(0.001, dt));
  }

  public setParams(minCutoff: number, beta: number): void {
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  public reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
  }

  public filter(x: number, dt: number): number {
    if (this.xPrev === null) {
      this.xPrev = x;
      return x;
    }
    const dx = (x - this.xPrev) / Math.max(0.001, dt);
    const ad = this.alpha(this.dCutoff, dt);
    const dxHat = ad * dx + (1 - ad) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = this.alpha(cutoff, dt);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }
}
