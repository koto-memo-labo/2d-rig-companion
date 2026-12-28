import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { createDefaultParams } from '../src/types/live2d.ts';
import {
  advanceTailTravelPhase,
  evalBezierPath1D,
  evalClosedEyeTightDeltaY,
  evalClosedEyeTightScaleX,
  evalTailDeformOffsets,
  TAIL_MAX_DISP_PERP_PX,
  TAIL_MAX_ROT_RAD,
  TAIL_TRAVEL_BASE_FREQ,
  TAIL_TRAVEL_BOOST_FREQ,
} from '../src/engine/bezierWarp.ts';
import {
  classifyPetHitZone,
  DEFAULT_SLEEP_DROWSY_START_SEC,
  DEFAULT_SLEEP_ENABLED,
  isModelPointInHeadPatZone,
  MAX_SLEEP_DROWSY_START_SEC,
  MIN_SLEEP_DROWSY_START_SEC,
  normalizePetChatEmotion,
  PetInteractionController,
  SLEEP_FULL_OFFSET_SEC,
  SLEEP_NOD_AMPLITUDE_SCALE,
  SLEEP_NOD_IMPULSE_SCALE,
  TYPING_WAKE_MIN_INTERVAL_MS,
  TYPING_WAKE_NOD_COOLDOWN_MS,
  TYPING_WAKE_THRESHOLD,
  TYPING_WAKE_WINDOW_MS,
} from '../src/engine/petInteractions.ts';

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

const require = createRequire(import.meta.url);

test('petBounds preserves bottom-left placement even when partially overlapping screen edge or Dock', () => {
  const petBounds = require('../electron/petBounds.cjs');
  const display = { x: 0, y: 0, width: 1512, height: 982 };
  // Bottom-left tucked slightly into corner/Dock
  const bottomLeft = { x: -40, y: 560, width: 320, height: 433 };
  const kept = petBounds.validateBoundsOnDisplays(bottomLeft, [display], display);
  assert.equal(kept.x, -40);
  assert.equal(kept.y, 560);
  assert.equal(kept.width, 320);
});

test('click reactions classify head vs body zones, play hop + landing squash, and emit particles', () => {
  assert.equal(classifyPetHitZone(210, 316), 'head');
  assert.equal(classifyPetHitZone(560, 316), 'body');

  const ctrl = new PetInteractionController(0, () => 0.4);
  const kindHead = ctrl.triggerClick('head', 100, 170, 120);
  assert.equal(kindHead, 'head-happy');

  let minOffsetY = 0;
  let maxLandingScaleX = 1;
  let landedImpulseSeen = false;
  let spawnedParticles = 0;

  for (let i = 0; i < 40; i++) {
    const p = createDefaultParams();
    // Simulate active cursor-follow arm offsets that should decay cleanly to 0 during drag
    p.ParamArmL = 0.22;
    p.ParamArmR = -0.22;
    const res = ctrl.step(p, {
      dt: 0.02,
      nowMs: 100 + i * 20,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    spawnedParticles += res.spawns.length;
    minOffsetY = Math.min(minOffsetY, res.motion.offsetY);
    if (i >= 15) {
      maxLandingScaleX = Math.max(maxLandingScaleX, res.motion.scaleX);
      if ((res.physicsForces.verticalImpulse ?? 0) > 10) {
        landedImpulseSeen = true;
      }
    }
  }

  assert.ok(minOffsetY < -30, `expected hop upward offsetY < -30, got ${minOffsetY}`);
  assert.ok(maxLandingScaleX > 1.04, `expected landing squash scaleX > 1.04, got ${maxLandingScaleX}`);
  assert.ok(landedImpulseSeen, 'expected landing physics vertical impulse');
  assert.ok(spawnedParticles >= 2, 'expected click burst particles');

  // Second head click alternates to starry variant; body click triggers shy then wink
  assert.equal(ctrl.triggerClick('head', 3500, 170, 120), 'head-starry');
  assert.equal(ctrl.triggerClick('body', 7000, 170, 320), 'body-shy');
  assert.equal(ctrl.triggerClick('body', 10500, 170, 320), 'body-wink');
});

test('head-pat left-right rubbing triggers smiling eyes, head tilt, faster tail wag, and particles', () => {
  assert.equal(isModelPointInHeadPatZone(432, 200, [432, 290], [432, 316], 864), true);
  assert.equal(isModelPointInHeadPatZone(432, 700, [432, 290], [432, 316], 864), false);

  const ctrl = new PetInteractionController(0, () => 0.3);
  const xs = [130, 155, 180, 150, 125, 160, 185];
  let triggered = false;
  xs.forEach((x, idx) => {
    if (ctrl.recordHeadHoverMove(x, 110, true, 1000 + idx * 60)) {
      triggered = true;
    }
  });
  assert.ok(triggered, 'expected left-right rubbing to activate petting state');

  const p = createDefaultParams();
  let lastRes;
  for (let i = 0; i < 20; i++) {
    Object.assign(p, createDefaultParams());
    lastRes = ctrl.step(p, {
      dt: 0.03,
      nowMs: 1450 + i * 30,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }

  assert.equal(lastRes.stateLabel, 'petting');
  assert.ok(p.ParamEyeLSmile > 0.7 && p.ParamEyeRSmile > 0.7, 'expected smiling eyes');
  assert.ok(p.ParamEyeLOpen < 0.35 && p.ParamEyeROpen < 0.35, 'expected narrowed eyes');
  assert.ok(Math.abs(p.ParamAngleZ) > 4, 'expected cute head tilt');
  assert.ok(lastRes.motion.tailWagBoost > 0.6, 'expected fast tail wag boost');
  assert.ok((lastRes.physicsForces.tailWagBoost ?? 0) > 0.6, 'expected physics tailWagBoost force');
});

test('inactivity triggers drowsy head-drop sleep with Zzz particles and startles awake on interaction', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);
  let sawZzz = false;
  let sleepingParams = createDefaultParams();
  let lastRes;

  // Simulate 38 seconds of inactivity
  for (let ms = 1000; ms <= 38000; ms += 100) {
    sleepingParams = createDefaultParams();
    lastRes = ctrl.step(sleepingParams, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (lastRes.spawns.some((s) => s.kind === 'zzz')) {
      sawZzz = true;
    }
  }

  assert.equal(lastRes.stateLabel, 'sleeping');
  assert.ok(sleepingParams.ParamEyeLOpen < 0.1, 'expected closed eyes when sleeping');
  assert.ok(sleepingParams.ParamAngleY < -10, `expected drooping head pitch < -10, got ${sleepingParams.ParamAngleY}`);
  assert.ok(sawZzz, 'expected Zzz particle spawn while sleeping');

  // Mouse activity wakes her up with a startle
  ctrl.recordActivity(38100, 'move');
  const wakeParams = createDefaultParams();
  const wakeRes = ctrl.step(wakeParams, {
    dt: 0.05,
    nowMs: 38150,
    externalFaceActive: false,
    audioActive: false,
    cursorFollowEnabled: true,
  });
  assert.equal(wakeRes.stateLabel, 'waking');
  assert.ok(wakeRes.spawns.some((s) => s.kind === 'excl'), 'expected wake-up exclamation particle');
});

test('idle state performs single cat-ear twitch and occasional rhythmic sway', () => {
  const ctrl = new PetInteractionController(0, () => 0.25);
  let sawSingleEarTwitch = false;
  let sawRhythmicSway = false;

  for (let i = 0; i < 500; i++) {
    const p = createDefaultParams();
    // Simulate active cursor-follow arm offsets that should decay cleanly to 0 during drag
    p.ParamArmL = 0.22;
    p.ParamArmR = -0.22;
    const res = ctrl.step(p, {
      dt: 0.03,
      nowMs: i * 30,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    const lActive = Math.abs(res.motion.earTwitchL) > 0.05;
    const rActive = Math.abs(res.motion.earTwitchR) > 0.05;
    if (lActive !== rActive) {
      sawSingleEarTwitch = true;
    }
    if (Math.abs(p.ParamBodyAngleZ) > 1.0 && Math.abs(p.ParamAngleZ) > 2.0) {
      sawRhythmicSway = true;
    }
  }

  assert.ok(sawSingleEarTwitch, 'expected single-ear twitch during idle');
  assert.ok(sawRhythmicSway, 'expected occasional rhythmic sway during idle');
});

test('drag flail closes eyes tightly with worried brows, loops "い→あー" mouth, flaps limbs, swings body, and lands cleanly', () => {
  const ctrl = new PetInteractionController(0, () => 0.4);
  ctrl.beginDrag(500, 400, 1000);

  let sawPanicParticle = false;
  let maxArmL = 0;
  let maxArmR = 0;
  let minArmLSteady = Infinity;
  let minArmRSteady = Infinity;
  let sawAlternatingKick = false;
  let maxBodySwing = 0;
  let sawEyeClosedNonSmiling = false;
  let sawWorriedBrows = false;
  let sawAutoBlinkDisabled = false;
  let sawCheekAndGlow = false;
  let maxEyeTightClose = 0;

  // Step through 2.4s (two full 1.20s cycles) with 25ms steps
  const cycleSamples = [];
  for (let i = 1; i <= 96; i++) {
    const dt = 0.025;
    const nowMs = 1000 + i * 25;
    // Move rapidly to the right to drive drag-velocity body swing
    ctrl.updateDragScreenPosition(500 + i * 18, 400, nowMs);
    const p = createDefaultParams();
    // Simulate active cursor-follow arm offsets that should decay cleanly to 0 during drag
    p.ParamArmL = 0.22;
    p.ParamArmR = -0.22;
    const res = ctrl.step(p, {
      dt,
      nowMs,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (res.spawns.some((s) => s.kind === 'sweat' || s.kind === 'excl')) {
      sawPanicParticle = true;
    }
    if (!res.allowAutoBlink) {
      sawAutoBlinkDisabled = true;
    }
    maxArmL = Math.max(maxArmL, res.motion.armFlailL);
    maxArmR = Math.max(maxArmR, res.motion.armFlailR);
    maxEyeTightClose = Math.max(maxEyeTightClose, res.motion.eyeTightClose);
    if (Math.abs(res.motion.legKickL - res.motion.legKickR) > 0.6 && res.motion.legFlailBlend > 0.8) {
      sawAlternatingKick = true;
    }
    maxBodySwing = Math.max(maxBodySwing, Math.abs(p.ParamBodyAngleZ));

    // After dragBlend settles (t >= 0.30s -> i >= 12), assert steady-state expression & collect cycle 2 (t = 1.20..2.40s)
    if (i >= 16) {
      minArmLSteady = Math.min(minArmLSteady, res.motion.armFlailL);
      minArmRSteady = Math.min(minArmRSteady, res.motion.armFlailR);
      assert.ok(
        Math.abs(p.ParamArmL) < 0.02 && Math.abs(p.ParamArmR) < 0.02,
        `expected drag to attenuate ParamArmL/R toward 0, got L=${p.ParamArmL}, R=${p.ParamArmR}`
      );
      assert.ok(p.ParamEyeLOpen < 0.05 && p.ParamEyeROpen < 0.05, 'expected non-smiling closed eyes');
      assert.equal(p.ParamEyeLSmile, 0, 'expected non-smiling eye smile L === 0');
      assert.equal(p.ParamEyeRSmile, 0, 'expected non-smiling eye smile R === 0');
      assert.equal(p.ParamEyeStarry, 0, 'expected ParamEyeStarry === 0');
      assert.ok(res.motion.eyeTightClose > 0.9, `expected steady eyeTightClose > 0.9, got ${res.motion.eyeTightClose}`);
      assert.ok(Math.abs(p.ParamEyeBallX) < 0.02 && Math.abs(p.ParamEyeBallY) < 0.02, 'expected centered eye gaze');
      assert.ok(p.ParamBrowLY > 0.14 && p.ParamBrowLY < 0.22, `expected ParamBrowLY near 0.18, got ${p.ParamBrowLY}`);
      assert.ok(p.ParamBrowRY > 0.14 && p.ParamBrowRY < 0.22, `expected ParamBrowRY near 0.18, got ${p.ParamBrowRY}`);
      assert.ok(p.ParamBrowLAngle < -0.85 && p.ParamBrowRAngle < -0.85, 'expected worried brow angles near -0.92');
      assert.ok(p.ParamBrowLForm < -0.22 && p.ParamBrowRForm < -0.22, 'expected worried brow form near -0.28');
      assert.equal(p.ParamMouthPucker, 0, 'expected ParamMouthPucker === 0 during drag');
      assert.ok(p.ParamMouthFunnel < 0.3, `expected ParamMouthFunnel < 0.3, got ${p.ParamMouthFunnel}`);
      assert.equal(p.ParamMouthX, 0, 'expected ParamMouthX === 0 during drag');
      assert.ok(
        p.ParamCheek >= 0.35 && p.ParamCheek <= 0.42,
        `expected restrained drag ParamCheek in [0.35, 0.42], got ${p.ParamCheek}`
      );
      sawEyeClosedNonSmiling = true;
      sawWorriedBrows = true;
      if (p.ParamCheek >= 0.35 && p.ParamCheek <= 0.42 && p.ParamCatEarGlow > 1.3) {
        sawCheekAndGlow = true;
      }
    }

    // Collect full second cycle: t in (1.20, 2.40] => i = 49..96 (48 samples * 0.025s = 1.20s)
    if (i >= 49 && i <= 96) {
      cycleSamples.push({
        t: i * dt,
        openY: p.ParamMouthOpenY,
        form: p.ParamMouthForm,
        funnel: p.ParamMouthFunnel,
        pucker: p.ParamMouthPucker,
      });
    }
  }

  assert.ok(sawEyeClosedNonSmiling, 'expected non-smiling closed eyes');
  assert.ok(sawWorriedBrows, 'expected worried brows');
  assert.ok(sawAutoBlinkDisabled, 'expected allowAutoBlink = false during drag');
  assert.ok(sawCheekAndGlow, 'expected blush and cat-ear glow during drag');
  assert.ok(sawPanicParticle, 'expected sweat/exclamation particles during drag');
  assert.ok(maxArmL > 0.2 && maxArmL <= 0.26, `expected safe outward arm flap L, got ${maxArmL}`);
  assert.ok(maxArmR > 0.2 && maxArmR <= 0.26, `expected safe outward arm flap R, got ${maxArmR}`);
  assert.ok(minArmLSteady < 0.05 && minArmRSteady < 0.05, `expected lively full-range arm flap downstroke, got L=${minArmLSteady}, R=${minArmRSteady}`);
  assert.ok(sawAlternatingKick, 'expected alternating leg kicks');
  assert.ok(maxBodySwing > 5, `expected drag-velocity body swing, got ${maxBodySwing}`);

  // Verify 1.20s "い→あー" cycle: "い" hold has high form (~0.78) & lower open (~0.30);
  // "あー" hold has wide open (~0.80..0.88), slightly negative form (~-0.15), low funnel (~0.18)
  // and lasts significantly longer than "い" within a single cycle.
  const iPhaseSamples = cycleSamples.filter((s) => s.form > 0.65 && s.openY < 0.36);
  const aPhaseSamples = cycleSamples.filter((s) => s.form < -0.1 && s.openY > 0.75);
  assert.ok(iPhaseSamples.length >= 6, `expected clear "い" hold phase, got ${iPhaseSamples.length} samples`);
  assert.ok(aPhaseSamples.length >= 24, `expected long "あー" hold phase, got ${aPhaseSamples.length} samples`);
  assert.ok(
    aPhaseSamples.length >= iPhaseSamples.length * 2,
    `expected "あー" phase (${aPhaseSamples.length}) to be much longer than "い" phase (${iPhaseSamples.length})`
  );
  assert.ok(
    aPhaseSamples.every((s) => s.pucker === 0 && s.funnel > 0.12 && s.funnel < 0.3),
    'expected "あー" phase to keep pucker=0 and funnel around 0.18 (< 0.3)'
  );

  // Release drag -> landing squash and clean return to normal
  ctrl.endDrag(3500);
  let landingSquashSeen = false;
  let settledRes;
  for (let i = 1; i <= 40; i++) {
    const p = createDefaultParams();
    settledRes = ctrl.step(p, {
      dt: 0.025,
      nowMs: 3500 + i * 25,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (settledRes.motion.scaleX > 1.03 && settledRes.motion.scaleY < 0.97) {
      landingSquashSeen = true;
    }
  }
  assert.ok(landingSquashSeen, 'expected landing squash on drag end');
  assert.equal(settledRes.stateLabel, 'idle');
  assert.ok(maxEyeTightClose > 0.99, `expected peak eyeTightClose near 1, got ${maxEyeTightClose}`);
  assert.ok(settledRes.motion.legFlailBlend < 0.05, 'expected leg flail to return cleanly to 0');
  assert.equal(settledRes.motion.eyeTightClose, 0, 'expected eyeTightClose to return cleanly to 0 after drag');
});

test('drag flail preserves mouth parameters when ctx.audioActive is true while still applying closed eyes and worried brows', () => {
  const ctrl = new PetInteractionController(0, () => 0.4);
  ctrl.beginDrag(500, 400, 1000);

  let p = createDefaultParams();
  for (let i = 1; i <= 25; i++) {
    p = Object.assign(createDefaultParams(), {
      ParamMouthOpenY: 0.61,
      ParamMouthForm: 0.33,
      ParamMouthFunnel: 0.27,
      ParamMouthPucker: 0.14,
      ParamMouthX: -0.09,
    });
    ctrl.step(p, {
      dt: 0.025,
      nowMs: 1000 + i * 25,
      externalFaceActive: false,
      audioActive: true,
      cursorFollowEnabled: true,
    });
  }

  assert.equal(p.ParamMouthOpenY, 0.61);
  assert.equal(p.ParamMouthForm, 0.33);
  assert.equal(p.ParamMouthFunnel, 0.27);
  assert.equal(p.ParamMouthPucker, 0.14);
  assert.equal(p.ParamMouthX, -0.09);
  assert.ok(p.ParamEyeLOpen < 0.05 && p.ParamEyeROpen < 0.05);
  assert.ok(p.ParamBrowLAngle < -0.85 && p.ParamBrowRAngle < -0.85);
});

test('GlobalInputActivityTracker detects key/click resets and rapid typing without false positives', () => {
  const { GlobalInputActivityTracker } = require('../electron/petGlobalInput.cjs');
  const tracker = new GlobalInputActivityTracker();

  // First poll initializes baseline only (never triggers spuriously)
  assert.deepEqual(
    tracker.poll(1000, { keyDown: 0.01, leftMouseDown: 0.02, rightMouseDown: 5.0 }),
    { key: false, click: false }
  );

  // Normal aging with ±2ms clock jitter -> no trigger
  assert.deepEqual(
    tracker.poll(1033, { keyDown: 0.041, leftMouseDown: 0.055, rightMouseDown: 5.033 }),
    { key: false, click: false }
  );

  // Idle -> new key press resets keyDown elapsed seconds
  assert.deepEqual(
    tracker.poll(1066, { keyDown: 0.008, leftMouseDown: 0.088, rightMouseDown: 5.066 }),
    { key: true, click: false }
  );

  // Rapid typing where second keyDown has larger seconds-since-event than previous poll,
  // but still jumped forward relative to dtSec (0.008 + 0.033 - 0.014 = 0.027 > 0.012)
  assert.deepEqual(
    tracker.poll(1099, { keyDown: 0.014, leftMouseDown: 0.121, rightMouseDown: 5.099 }),
    { key: true, click: false }
  );

  // Right mouse click triggers click=true
  assert.deepEqual(
    tracker.poll(1132, { keyDown: 0.047, leftMouseDown: 0.154, rightMouseDown: 0.012 }),
    { key: false, click: true }
  );

  // Left mouse click triggers click=true
  assert.deepEqual(
    tracker.poll(1165, { keyDown: 0.08, leftMouseDown: 0.005, rightMouseDown: 0.045 }),
    { key: false, click: true }
  );

  // Stale jump after sleep/wake does not trigger
  assert.deepEqual(
    tracker.poll(61165, { keyDown: 40.0, leftMouseDown: 40.0, rightMouseDown: 40.0 }),
    { key: false, click: false }
  );

  // Reset prevents firing on next baseline sample
  tracker.reset();
  assert.deepEqual(
    tracker.poll(61200, { keyDown: 0.01, leftMouseDown: 0.01, rightMouseDown: 0.01 }),
    { key: false, click: false }
  );

  // macOS 0.5s quantized seconds fallback: drop from 10.48s -> 0.49s must still be detected
  tracker.reset();
  assert.deepEqual(
    tracker.poll(70000, { keyDown: 10.48, leftMouseDown: 20.48, rightMouseDown: 30.48 }),
    { key: false, click: false }
  );
  assert.deepEqual(
    tracker.poll(70033, { keyDown: 0.49, leftMouseDown: 20.51, rightMouseDown: 30.51 }),
    { key: true, click: false }
  );
});

test('GlobalInputActivityTracker prefers exact CoreGraphics event counters and handles uint32 wraparound', () => {
  const { GlobalInputActivityTracker } = require('../electron/petGlobalInput.cjs');
  const tracker = new GlobalInputActivityTracker();

  // Baseline initialization never triggers
  assert.deepEqual(
    tracker.poll(1000, {
      keyDownCount: 58824,
      leftMouseDownCount: 12349,
      rightMouseDownCount: 445,
      keyDown: 10.48,
      leftMouseDown: 10.48,
      rightMouseDown: 10.48,
    }),
    { key: false, click: false }
  );

  // Unchanged counts do not trigger even if quantized seconds shift
  assert.deepEqual(
    tracker.poll(1033, {
      keyDownCount: 58824,
      leftMouseDownCount: 12349,
      rightMouseDownCount: 445,
      keyDown: 0.49,
      leftMouseDown: 10.51,
      rightMouseDown: 10.51,
    }),
    { key: false, click: false }
  );

  // Single keyDown increment triggers key=true immediately regardless of quantized seconds
  assert.deepEqual(
    tracker.poll(1066, {
      keyDownCount: 58825,
      leftMouseDownCount: 12349,
      rightMouseDownCount: 445,
      keyDown: 0.52,
      leftMouseDown: 10.54,
      rightMouseDown: 10.54,
    }),
    { key: true, click: false }
  );

  // Left/right click increments trigger click=true
  assert.deepEqual(
    tracker.poll(1099, {
      keyDownCount: 58825,
      leftMouseDownCount: 12350,
      rightMouseDownCount: 445,
    }),
    { key: false, click: true }
  );
  assert.deepEqual(
    tracker.poll(1132, {
      keyDownCount: 58825,
      leftMouseDownCount: 12350,
      rightMouseDownCount: 446,
    }),
    { key: false, click: true }
  );

  // uint32 wraparound across 0xFFFFFFFF -> 1 is detected as a forward increment
  tracker.reset();
  tracker.poll(2000, { keyDownCount: 0xffffffff, leftMouseDownCount: 10, rightMouseDownCount: 0 });
  assert.deepEqual(
    tracker.poll(2033, { keyDownCount: 1, leftMouseDownCount: 10, rightMouseDownCount: 0 }),
    { key: true, click: false }
  );

  // WindowServer restart resetting a counter downward (50000 -> 1) does not spuriously trigger
  tracker.reset();
  tracker.poll(3000, { keyDownCount: 50000, leftMouseDownCount: 100, rightMouseDownCount: 5 });
  assert.deepEqual(
    tracker.poll(3033, { keyDownCount: 1, leftMouseDownCount: 100, rightMouseDownCount: 5 }),
    { key: false, click: false }
  );
});

test('global input nod dips ParamAngleY smoothly, emits hair/ear physics impulses, and enforces cozy cooldown', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);

  assert.equal(ctrl.triggerInputNod('key', 1000), true);
  assert.equal(ctrl.isCurrentlyNodding(), true);
  // Rapid typing immediately after must be suppressed by cooldown
  assert.equal(ctrl.triggerInputNod('key', 1050), false);
  assert.equal(ctrl.triggerInputNod('click', 1500), false);

  let minAngleY = 0;
  let minBodyAngleY = 0;
  let maxAbsAngleZ = 0;
  let maxOffsetY = 0;
  let sawVerticalImpulse = false;
  let sawLateralImpulse = false;
  let finalAngleY = 0;

  for (let i = 1; i <= 35; i++) {
    const p = createDefaultParams();
    // Simulate active cursor-follow arm offsets that should decay cleanly to 0 during drag
    p.ParamArmL = 0.22;
    p.ParamArmR = -0.22;
    const res = ctrl.step(p, {
      dt: 0.02,
      nowMs: 1000 + i * 20,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    minAngleY = Math.min(minAngleY, p.ParamAngleY);
    minBodyAngleY = Math.min(minBodyAngleY, p.ParamBodyAngleY);
    maxAbsAngleZ = Math.max(maxAbsAngleZ, Math.abs(p.ParamAngleZ));
    maxOffsetY = Math.max(maxOffsetY, res.motion.offsetY);
    finalAngleY = p.ParamAngleY;
    if ((res.physicsForces.verticalImpulse ?? 0) > 12) {
      sawVerticalImpulse = true;
    }
    if (Math.abs(res.physicsForces.lateralImpulse ?? 0) > 8) {
      sawLateralImpulse = true;
    }
  }

  assert.ok(minAngleY < -18, `expected clear downward nod ParamAngleY < -18, got ${minAngleY}`);
  assert.ok(minBodyAngleY < -4, `expected clear body nod ParamBodyAngleY < -4, got ${minBodyAngleY}`);
  assert.ok(maxAbsAngleZ > 2.5, `expected subtle head tilt ParamAngleZ > 2.5, got ${maxAbsAngleZ}`);
  assert.ok(maxOffsetY > 6.5, `expected visible vertical nod offsetY > 6.5, got ${maxOffsetY}`);
  assert.ok(Math.abs(finalAngleY) < 0.2, `expected ParamAngleY to settle near 0, got ${finalAngleY}`);
  assert.equal(ctrl.isCurrentlyNodding(), false);
  assert.ok(sawVerticalImpulse, 'expected vertical physics impulse for cat ears/ahoge follow-through');
  assert.ok(sawLateralImpulse, 'expected lateral physics impulse for bangs/twintails follow-through');

  // After cooldown (~1.02s with rng=0.5), a new nod is allowed and visibly dips even when cursor looks up
  assert.equal(ctrl.triggerInputNod('click', 2200), true);
  let minFromUpwardGaze = 14;
  for (let i = 1; i <= 25; i++) {
    const p = createDefaultParams();
    p.ParamAngleY = 14;
    ctrl.step(p, {
      dt: 0.02,
      nowMs: 2200 + i * 20,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    minFromUpwardGaze = Math.min(minFromUpwardGaze, p.ParamAngleY);
  }
  assert.ok(
    minFromUpwardGaze < -6,
    `expected click nod from upward cursor gaze (+14) to dip below -6, got ${minFromUpwardGaze}`
  );
});

test('active typing while awake refreshes activity timer so pet stays awake', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);

  // Simulate 36 seconds of keyboard-only typing every 2 seconds without mouse movement
  for (let ms = 100; ms <= 36000; ms += 100) {
    if (ms % 2000 === 0) {
      assert.equal(ctrl.triggerInputNod('key', ms), true);
    }
    const p = createDefaultParams();
    ctrl.step(p, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }

  assert.equal(ctrl.isCurrentlySleeping(), false, 'active typing must prevent pet from falling asleep');
});

test('global input nod yields to drag and click reactions and reacts only subtly while sleeping', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);

  // Suppressed while click reaction is playing
  ctrl.triggerClick('head', 500, 170, 120);
  assert.equal(ctrl.triggerInputNod('key', 600), false);

  // Suppressed while dragging
  ctrl.beginDrag(500, 400, 3500);
  assert.equal(ctrl.triggerInputNod('key', 3600), false);
  ctrl.endDrag(3800);

  // Enter deep sleep (38s of inactivity)
  const sleepCtrl = new PetInteractionController(0, () => 0.5);
  let baselineSleepAngleY = 0;
  for (let ms = 1000; ms <= 38000; ms += 100) {
    const p = createDefaultParams();
    sleepCtrl.step(p, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    baselineSleepAngleY = p.ParamAngleY;
  }

  assert.equal(sleepCtrl.isCurrentlySleeping(), true);
  assert.equal(sleepCtrl.triggerInputNod('key', 38100), true);

  let maxDeltaFromSleep = 0;
  let maxSleepEyeOpen = 0;
  let maxSoftVertImpulse = 0;
  let maxSoftLatImpulse = 0;
  let wokeUp = false;
  for (let i = 1; i <= 20; i++) {
    const p = createDefaultParams();
    const res = sleepCtrl.step(p, {
      dt: 0.03,
      nowMs: 38100 + i * 30,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (res.stateLabel === 'waking' || res.spawns.some((s) => s.kind === 'excl')) {
      wokeUp = true;
    }
    assert.equal(res.motion.eyeTightClose, 0, 'sleepy nod must keep eyeTightClose === 0');
    maxDeltaFromSleep = Math.max(maxDeltaFromSleep, Math.abs(p.ParamAngleY - baselineSleepAngleY));
    maxSleepEyeOpen = Math.max(maxSleepEyeOpen, p.ParamEyeLOpen, p.ParamEyeROpen);
    maxSoftVertImpulse = Math.max(maxSoftVertImpulse, res.physicsForces.verticalImpulse ?? 0);
    maxSoftLatImpulse = Math.max(maxSoftLatImpulse, Math.abs(res.physicsForces.lateralImpulse ?? 0));
  }

  assert.equal(wokeUp, false, 'single keystroke while sleeping must not startle pet awake');
  assert.ok(sleepCtrl.isCurrentlySleeping(), 'pet should stay peacefully asleep');
  assert.ok(maxSleepEyeOpen < 0.1, `expected closed eyes during sleepy nod, got ${maxSleepEyeOpen}`);
  assert.ok(
    maxDeltaFromSleep > 5 && maxDeltaFromSleep < 13,
    `expected clearer but damped sleepy nod (5..13 deg), got delta ${maxDeltaFromSleep}`
  );
  assert.ok(
    maxSoftVertImpulse > 4 && maxSoftVertImpulse < 10,
    `expected soft vertical physics impulse while sleeping, got ${maxSoftVertImpulse}`
  );
  assert.ok(
    maxSoftLatImpulse > 2 && maxSoftLatImpulse < 6.5,
    `expected soft lateral physics impulse while sleeping, got ${maxSoftLatImpulse}`
  );
});

test('brief typing (1-3 keys) while sleeping plays enhanced sleepy nod without waking', () => {
  assert.equal(SLEEP_NOD_AMPLITUDE_SCALE, 0.4);
  assert.equal(SLEEP_NOD_IMPULSE_SCALE, 0.38);
  assert.equal(TYPING_WAKE_MIN_INTERVAL_MS, 180);
  assert.equal(TYPING_WAKE_WINDOW_MS, 3000);
  assert.equal(TYPING_WAKE_THRESHOLD, 5);
  assert.equal(TYPING_WAKE_NOD_COOLDOWN_MS, 750);

  const ctrl = new PetInteractionController(0, () => 0.5);
  let baselineSleepAngleY = 0;
  for (let ms = 1000; ms <= 38000; ms += 100) {
    const p = createDefaultParams();
    ctrl.step(p, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    baselineSleepAngleY = p.ParamAngleY;
  }
  assert.equal(ctrl.isCurrentlySleeping(), true);

  // 3 keystrokes spaced 220ms apart -> 1st starts sleepy nod, 2nd & 3rd stay under wake threshold (5)
  assert.equal(ctrl.triggerInputNod('key', 38100), true);
  assert.equal(ctrl.triggerInputNod('key', 38320), false);
  assert.equal(ctrl.triggerInputNod('key', 38540), false);

  let maxDelta = 0;
  let sawSoftImpulse = false;
  let wokeUp = false;
  let maxEyeOpen = 0;
  for (let i = 1; i <= 24; i++) {
    const p = createDefaultParams();
    const res = ctrl.step(p, {
      dt: 0.03,
      nowMs: 38100 + i * 30,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (res.stateLabel === 'waking' || res.spawns.some((s) => s.kind === 'excl')) {
      wokeUp = true;
    }
    assert.equal(res.motion.eyeTightClose, 0);
    maxDelta = Math.max(maxDelta, Math.abs(p.ParamAngleY - baselineSleepAngleY));
    maxEyeOpen = Math.max(maxEyeOpen, p.ParamEyeLOpen, p.ParamEyeROpen);
    if ((res.physicsForces.verticalImpulse ?? 0) > 4 && Math.abs(res.physicsForces.lateralImpulse ?? 0) > 2) {
      sawSoftImpulse = true;
    }
  }

  assert.equal(wokeUp, false, '3 brief keystrokes must not wake sleeping pet');
  assert.equal(ctrl.isCurrentlySleeping(), true);
  assert.ok(maxEyeOpen < 0.1, `expected eyes to stay closed, got ${maxEyeOpen}`);
  assert.ok(maxDelta > 5 && maxDelta < 13, `expected sleepy nod dip 5..13 deg, got ${maxDelta}`);
  assert.equal(sawSoftImpulse, true, 'expected soft physics impulse on sleepy nod');
});

test('continuous typing while sleeping wakes pet with excl, cancels active sleepy nod, and enforces 750ms post-wake grace', () => {
  // 1. Waking mid-sleepy-nod (keys inside sleepy nod cooldown still count toward wake threshold)
  const ctrl = new PetInteractionController(0, () => 0.5);
  for (let ms = 1000; ms <= 38000; ms += 100) {
    ctrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isCurrentlySleeping(), true);

  // Key #1 starts sleepy nod (~0.64s duration, ~1.875s cooldown)
  assert.equal(ctrl.triggerInputNod('key', 38100), true);
  assert.equal(ctrl.isCurrentlyNodding(), true);
  ctrl.step(createDefaultParams(), {
    dt: 0.05,
    nowMs: 38200,
    externalFaceActive: false,
    audioActive: false,
    cursorFollowEnabled: true,
  });

  // Keys #2..#4 during cooldown count independently without waking yet
  assert.equal(ctrl.triggerInputNod('key', 38300), false);
  assert.equal(ctrl.triggerInputNod('key', 38500), false);
  assert.equal(ctrl.triggerInputNod('key', 38700), false);
  assert.equal(ctrl.isCurrentlySleeping(), true);

  // Key #5 reaches threshold -> wakes immediately, cancels active nod, and does not start a new nod
  assert.equal(ctrl.triggerInputNod('key', 38900), false);
  assert.equal(ctrl.isCurrentlyNodding(), false, 'wake-up must cancel any active sleepy nod');

  let sawWaking = false;
  let sawExcl = false;
  for (let i = 1; i <= 15; i++) {
    const res = ctrl.step(createDefaultParams(), {
      dt: 0.04,
      nowMs: 38900 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (res.stateLabel === 'waking') sawWaking = true;
    if (res.spawns.some((s) => s.kind === 'excl')) sawExcl = true;
    assert.equal(res.motion.eyeTightClose, 0);
  }
  assert.equal(sawWaking, true, 'expected waking state after 5 continuous keystrokes');
  assert.equal(sawExcl, true, 'expected excl particle on continuous typing wake-up');
  assert.equal(ctrl.isCurrentlySleeping(), false);

  // 2. Verify explicit 750ms post-wake grace cooldown when sleepy cooldown already expired before key #5
  const graceCtrl = new PetInteractionController(0, () => 0.5);
  for (let ms = 1000; ms <= 38000; ms += 100) {
    graceCtrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  // Key #1 at 38100 sets sleepy cooldown until 39975ms; keys #2..#4 at 38400/38700/39000
  assert.equal(graceCtrl.triggerInputNod('key', 38100), true);
  for (let ms = 38150; ms <= 40050; ms += 50) {
    if (ms === 38400 || ms === 38700 || ms === 39000) {
      assert.equal(graceCtrl.triggerInputNod('key', ms), false);
    }
    graceCtrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  // Sleepy cooldown (39975ms) has now expired; key #5 at 40100ms (within 3000ms window) wakes pet
  assert.equal(graceCtrl.triggerInputNod('key', 40100), false);
  // Advance past 0.45s wake animation (to 40650ms) -> still inside 750ms grace (until 40850ms)
  for (let ms = 40150; ms <= 40650; ms += 50) {
    graceCtrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(graceCtrl.isCurrentlySleeping(), false);
  assert.equal(
    graceCtrl.triggerInputNod('key', 40700),
    false,
    'normal nod must stay suppressed during 750ms post-wake grace period'
  );
  assert.equal(
    graceCtrl.triggerInputNod('key', 40850),
    true,
    'normal awake nod should resume once 750ms post-wake grace period elapses'
  );
});

test('rapid 33ms key-repeat burst is debounced by 180ms and does not spuriously wake sleeping pet', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);
  for (let ms = 1000; ms <= 38000; ms += 100) {
    ctrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isCurrentlySleeping(), true);

  // 10 rapid 33ms ticks (~300ms total): only 2 timestamps accepted (at 38100 and 38298) -> must stay asleep
  let sawExcl = false;
  for (let i = 0; i < 10; i++) {
    const t = 38100 + i * 33;
    ctrl.triggerInputNod('key', t);
    const res = ctrl.step(createDefaultParams(), {
      dt: 0.033,
      nowMs: t,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (res.spawns.some((s) => s.kind === 'excl')) sawExcl = true;
  }
  assert.equal(sawExcl, false, 'short 300ms key-repeat burst must not trigger wake-up');
  assert.equal(ctrl.isCurrentlySleeping(), true);
});

test('continuous typing during early drowsy (0.15 < sleepBlend <= 0.28) recovers smoothly without excl', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);
  let reachedEarlyDrowsyMs = -1;
  for (let ms = 100; ms <= 28000; ms += 50) {
    const res = ctrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (res.stateLabel === 'drowsy') {
      reachedEarlyDrowsyMs = ms;
      break;
    }
  }
  assert.ok(reachedEarlyDrowsyMs > 0, 'expected pet to enter early drowsy state');

  // 5 keystrokes spaced 180ms apart while sleepBlend is still <= 0.28
  // Keep stepping cleanly while testing that no excl spawns and pet returns to idle
  let sawExcl = false;
  let sawWaking = false;
  const startMs = reachedEarlyDrowsyMs;
  for (let k = 0; k < 5; k++) {
    ctrl.triggerInputNod('key', startMs + k * 180);
  }
  let finalRes;
  for (let i = 1; i <= 15; i++) {
    finalRes = ctrl.step(createDefaultParams(), {
      dt: 0.04,
      nowMs: startMs + 720 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (finalRes.spawns.some((s) => s.kind === 'excl')) sawExcl = true;
    if (finalRes.stateLabel === 'waking') sawWaking = true;
  }

  assert.equal(sawExcl, false, 'early drowsy recovery must not spawn startled excl');
  assert.equal(sawWaking, false, 'early drowsy recovery must not enter startled waking state');
  assert.equal(finalRes.stateLabel, 'idle');
  assert.equal(ctrl.isCurrentlySleeping(), false);
});

test('allowNod: false preserves awake idle-timer refresh and continuous-typing wake without nodding', () => {
  // 1. Awake typing with allowNod: false prevents sleep over 36s with zero nod motion
  const awakeCtrl = new PetInteractionController(0, () => 0.5);
  let minAngleY = 0;
  for (let ms = 100; ms <= 36000; ms += 100) {
    if (ms % 1500 === 0) {
      assert.equal(awakeCtrl.triggerInputNod('key', ms, { allowNod: false }), false);
      assert.equal(awakeCtrl.isCurrentlyNodding(), false);
    }
    const p = createDefaultParams();
    awakeCtrl.step(p, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    minAngleY = Math.min(minAngleY, p.ParamAngleY);
  }
  assert.equal(awakeCtrl.isCurrentlySleeping(), false, 'typing with allowNod: false must keep pet awake');
  assert.ok(minAngleY > -5, `expected no nod dip when allowNod: false, got minAngleY=${minAngleY}`);

  // 2. Sleeping brief typing with allowNod: false neither nods nor wakes; continuous typing wakes without nodding
  const sleepCtrl = new PetInteractionController(0, () => 0.5);
  for (let ms = 1000; ms <= 38000; ms += 100) {
    sleepCtrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(sleepCtrl.isCurrentlySleeping(), true);

  // Brief typing (3 keys) -> no nod, no wake
  assert.equal(sleepCtrl.triggerInputNod('key', 38100, { allowNod: false }), false);
  assert.equal(sleepCtrl.triggerInputNod('key', 38300, { allowNod: false }), false);
  assert.equal(sleepCtrl.triggerInputNod('key', 38500, { allowNod: false }), false);
  assert.equal(sleepCtrl.isCurrentlyNodding(), false);
  assert.equal(sleepCtrl.isCurrentlySleeping(), true);

  // 4th & 5th keys -> wakes with excl, still no nod
  assert.equal(sleepCtrl.triggerInputNod('key', 38700, { allowNod: false }), false);
  assert.equal(sleepCtrl.triggerInputNod('key', 38900, { allowNod: false }), false);
  assert.equal(sleepCtrl.isCurrentlyNodding(), false);

  let sawWaking = false;
  let sawExcl = false;
  for (let i = 1; i <= 15; i++) {
    const res = sleepCtrl.step(createDefaultParams(), {
      dt: 0.04,
      nowMs: 38900 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (res.stateLabel === 'waking') sawWaking = true;
    if (res.spawns.some((s) => s.kind === 'excl')) sawExcl = true;
  }
  assert.equal(sawWaking, true, 'continuous typing with allowNod: false must wake sleeping pet');
  assert.equal(sawExcl, true, 'continuous typing wake with allowNod: false must spawn excl');
  assert.equal(sleepCtrl.isCurrentlySleeping(), false);
});

test('reset() clears continuous-typing wake history', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);
  for (let ms = 1000; ms <= 38000; ms += 100) {
    ctrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isCurrentlySleeping(), true);

  // Accumulate 4 keys (1 short of wake)
  ctrl.triggerInputNod('key', 38100);
  ctrl.triggerInputNod('key', 38300);
  ctrl.triggerInputNod('key', 38500);
  ctrl.triggerInputNod('key', 38700);
  assert.equal(ctrl.isCurrentlySleeping(), true);

  // Reset and re-enter sleep -> a single key must NOT carry over prior 4 keys to trigger wake
  ctrl.reset(40000);
  for (let ms = 41000; ms <= 78000; ms += 100) {
    ctrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isCurrentlySleeping(), true);
  assert.equal(ctrl.triggerInputNod('key', 78100), true);
  const res = ctrl.step(createDefaultParams(), {
    dt: 0.04,
    nowMs: 78140,
    externalFaceActive: false,
    audioActive: false,
    cursorFollowEnabled: true,
  });
  assert.notEqual(res.stateLabel, 'waking');
  assert.equal(res.spawns.some((s) => s.kind === 'excl'), false);
  assert.equal(ctrl.isCurrentlySleeping(), true);
});

test('chat thinking pose tilts head, looks slightly upward, prevents sleep, and wakes a sleeping pet naturally', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);
  ctrl.setChatThinking(true, 1000);

  let lastRes;
  let lastParams = createDefaultParams();
  // Hold thinking for 40 seconds with zero cursor/input activity -> must stay awake and in thinking pose
  for (let ms = 1050; ms <= 41000; ms += 50) {
    lastParams = createDefaultParams();
    lastRes = ctrl.step(lastParams, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }

  assert.equal(ctrl.isChatThinking(), true);
  assert.equal(ctrl.isCurrentlySleeping(), false, 'thinking must prevent sleep transition');
  assert.equal(lastRes.stateLabel, 'thinking');
  assert.ok(lastParams.ParamAngleZ > 6, `expected gentle head tilt ParamAngleZ > 6, got ${lastParams.ParamAngleZ}`);
  assert.ok(lastParams.ParamAngleY > 3, `expected slight upward pitch ParamAngleY > 3, got ${lastParams.ParamAngleY}`);
  assert.ok(lastParams.ParamEyeBallY > 0.3, `expected upward gaze ParamEyeBallY > 0.3, got ${lastParams.ParamEyeBallY}`);

  // Global typing nod yields while thinking
  assert.equal(ctrl.triggerInputNod('key', 41100), false);

  // Release thinking -> smoothly settles back to idle
  ctrl.setChatThinking(false, 41100);
  for (let i = 1; i <= 30; i++) {
    lastParams = createDefaultParams();
    lastRes = ctrl.step(lastParams, {
      dt: 0.04,
      nowMs: 41100 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isChatThinking(), false);
  assert.equal(lastRes.stateLabel, 'idle');

  // Already-sleeping pet wakes up naturally (no startled excl) when chat thinking starts
  const sleepingCtrl = new PetInteractionController(0, () => 0.5);
  for (let ms = 1000; ms <= 38000; ms += 100) {
    const p = createDefaultParams();
    sleepingCtrl.step(p, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(sleepingCtrl.isCurrentlySleeping(), true);

  sleepingCtrl.setChatThinking(true, 38100);
  let sawStartleExcl = false;
  let wakeRes;
  let wakeParams = createDefaultParams();
  for (let i = 1; i <= 25; i++) {
    wakeParams = createDefaultParams();
    wakeRes = sleepingCtrl.step(wakeParams, {
      dt: 0.04,
      nowMs: 38100 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (wakeRes.spawns.some((s) => s.kind === 'excl')) {
      sawStartleExcl = true;
    }
  }
  assert.equal(sawStartleExcl, false, 'chat thinking should wake pet naturally without startled excl');
  assert.equal(sleepingCtrl.isCurrentlySleeping(), false, 'sleeping pet must wake up when thinking starts');
  assert.equal(wakeRes.stateLabel, 'thinking');
  assert.ok(wakeParams.ParamAngleZ > 5, `expected head tilt after waking into thinking, got ${wakeParams.ParamAngleZ}`);
});

test('chat reply nod animates cleanly, bypasses typing cooldown, and yields to drag/click reactions', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);

  // Even right after a global input nod sets cooldown, chat reply nod must still trigger
  assert.equal(ctrl.triggerInputNod('key', 1000), true);
  assert.equal(ctrl.triggerChatReplyNod(1100), true);
  assert.equal(ctrl.isCurrentlyNodding(), true);

  let minAngleY = 0;
  let sawVerticalImpulse = false;
  for (let i = 1; i <= 35; i++) {
    const p = createDefaultParams();
    // Simulate active cursor-follow arm offsets that should decay cleanly to 0 during drag
    p.ParamArmL = 0.22;
    p.ParamArmR = -0.22;
    const res = ctrl.step(p, {
      dt: 0.02,
      nowMs: 1100 + i * 20,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    minAngleY = Math.min(minAngleY, p.ParamAngleY);
    if ((res.physicsForces.verticalImpulse ?? 0) > 10) {
      sawVerticalImpulse = true;
    }
  }

  assert.ok(minAngleY < -15, `expected clear reply nod ParamAngleY < -15, got ${minAngleY}`);
  assert.ok(sawVerticalImpulse, 'expected vertical physics impulse on reply nod');
  assert.equal(ctrl.isCurrentlyNodding(), false);

  // Yields to click reaction and drag
  ctrl.triggerClick('head', 2500, 170, 120);
  assert.equal(ctrl.triggerChatReplyNod(2600), false);

  ctrl.beginDrag(500, 400, 6000);
  assert.equal(ctrl.triggerChatReplyNod(6100), false);
  ctrl.endDrag(6300);
});

test('chat emotions apply distinct Live2D parameters and particles for happy, shy, surprised, troubled, and smug', () => {
  const sampleEmotion = (emotion, intensity = 0.9) => {
    const ctrl = new PetInteractionController(0, () => 0.5);
    assert.equal(ctrl.triggerChatEmotion(emotion, intensity, 1000), true);
    assert.equal(ctrl.getActiveChatEmotion(), emotion);
    const spawns = [];
    let peakParams = createDefaultParams();
    let peakRes;
    let sawEarTwitch = false;
    let maxTailWag = 0;

    for (let i = 1; i <= 25; i++) {
      const p = createDefaultParams();
      const res = ctrl.step(p, {
        dt: 0.04,
        nowMs: 1000 + i * 40,
        externalFaceActive: false,
        audioActive: false,
        cursorFollowEnabled: true,
      });
      spawns.push(...res.spawns);
      maxTailWag = Math.max(maxTailWag, res.motion.tailWagBoost);
      if (Math.abs(res.motion.earTwitchL) > 0.05 && Math.abs(res.motion.earTwitchR) > 0.05) {
        sawEarTwitch = true;
      }
      if (i === 15) {
        peakParams = p;
        peakRes = res;
      }
    }

    return { peakParams, peakRes, spawns, sawEarTwitch, maxTailWag };
  };

  // happy: crescent smiling eyes, blush, glow, tail wag, heart + note particles
  const happy = sampleEmotion('happy');
  assert.equal(happy.peakRes.stateLabel, 'emotion');
  assert.equal(happy.peakRes.allowAutoBlink, false);
  assert.ok(happy.peakParams.ParamEyeLOpen < 0.35 && happy.peakParams.ParamEyeROpen < 0.35);
  assert.ok(happy.peakParams.ParamEyeLSmile > 0.8 && happy.peakParams.ParamEyeRSmile > 0.8);
  assert.ok(happy.peakParams.ParamCheek > 0.7);
  assert.ok(happy.peakParams.ParamMouthForm > 0.85);
  assert.ok(happy.maxTailWag > 0.55);
  assert.ok(happy.spawns.some((s) => s.kind === 'heart'));
  assert.ok(happy.spawns.some((s) => s.kind === 'note'));

  // shy: heavy blush, averted gaze, troubled-shy brows, pucker, heart particle
  const shy = sampleEmotion('shy');
  assert.equal(shy.peakRes.stateLabel, 'emotion');
  assert.equal(shy.peakRes.allowAutoBlink, true);
  assert.ok(shy.peakParams.ParamCheek > 0.85);
  assert.ok(shy.peakParams.ParamCheekPuff > 0.25);
  assert.ok(shy.peakParams.ParamEyeBallX < -0.25);
  assert.ok(shy.peakParams.ParamBrowLAngle < -0.35 && shy.peakParams.ParamBrowRAngle < -0.35);
  assert.ok(shy.peakParams.ParamMouthPucker > 0.35);
  assert.ok(shy.spawns.some((s) => s.kind === 'heart'));

  // surprised: wide starry eyes, raised brows, ear twitch, O-mouth, excl + star particles
  const surprised = sampleEmotion('surprised');
  assert.equal(surprised.peakRes.stateLabel, 'emotion');
  assert.equal(surprised.peakRes.allowAutoBlink, false);
  assert.ok(surprised.peakParams.ParamEyeLOpen > 1.15 && surprised.peakParams.ParamEyeROpen > 1.15);
  assert.ok(surprised.peakParams.ParamEyeStarry > 0.7);
  assert.ok(surprised.peakParams.ParamBrowLY > 0.7 && surprised.peakParams.ParamBrowRY > 0.7);
  assert.ok(surprised.peakParams.ParamMouthFunnel > 0.7);
  assert.ok(surprised.sawEarTwitch, 'expected initial ear twitch on surprised');
  assert.ok(surprised.spawns.some((s) => s.kind === 'excl'));
  assert.ok(surprised.spawns.some((s) => s.kind === 'star'));

  // troubled: worried brows (/ \), downward gaze & pitch, downturned mouth, sweat particle
  const troubled = sampleEmotion('troubled');
  assert.equal(troubled.peakRes.stateLabel, 'emotion');
  assert.ok(troubled.peakParams.ParamBrowLAngle < -0.65 && troubled.peakParams.ParamBrowRAngle < -0.65);
  assert.ok(troubled.peakParams.ParamAngleY < -2.5);
  assert.ok(troubled.peakParams.ParamMouthForm < -0.35);
  assert.ok(troubled.peakParams.ParamCatEarGlow < 0.7);
  assert.ok(troubled.spawns.some((s) => s.kind === 'sweat'));

  // smug: asymmetric eyes & brows, crooked grin, star particles
  const smug = sampleEmotion('smug');
  assert.equal(smug.peakRes.stateLabel, 'emotion');
  assert.ok(smug.peakParams.ParamEyeLOpen > smug.peakParams.ParamEyeROpen);
  assert.ok(smug.peakParams.ParamBrowLY > 0.2 && smug.peakParams.ParamBrowRY < -0.1);
  assert.ok(smug.peakParams.ParamMouthX > 0.5 && smug.peakParams.ParamMouthForm > 0.7);
  assert.ok(smug.spawns.some((s) => s.kind === 'star'));
});

test('chat emotion neutral/unknown is a no-op and clears any previously active emotion', () => {
  assert.equal(normalizePetChatEmotion('HAPPY'), 'happy');
  assert.equal(normalizePetChatEmotion('unknown_mood'), 'neutral');
  assert.equal(normalizePetChatEmotion(null), 'neutral');

  const ctrl = new PetInteractionController(0, () => 0.5);
  assert.equal(ctrl.triggerChatEmotion('neutral', 1.0, 1000), false);
  assert.equal(ctrl.isChatEmotionActive(), false);

  const baseline = createDefaultParams();
  const p = createDefaultParams();
  const res = ctrl.step(p, {
    dt: 0.04,
    nowMs: 1040,
    externalFaceActive: false,
    audioActive: false,
    cursorFollowEnabled: true,
  });
  assert.equal(res.stateLabel, 'idle');
  assert.equal(res.spawns.length, 0);
  assert.deepEqual(p, baseline);

  // Active emotion is cleared when a neutral reply arrives
  assert.equal(ctrl.triggerChatEmotion('happy', 0.9, 1100), true);
  assert.equal(ctrl.isChatEmotionActive(), true);
  assert.equal(ctrl.triggerChatEmotion('neutral', 0.9, 1200), false);
  assert.equal(ctrl.isChatEmotionActive(), false);
});

test('chat emotion scales with intensity and decays cleanly over ~3.6-4.4s envelope', () => {
  const measurePeakCheek = (intensity) => {
    const ctrl = new PetInteractionController(0, () => 0.5);
    ctrl.triggerChatEmotion('shy', intensity, 1000);
    let p = createDefaultParams();
    for (let i = 1; i <= 20; i++) {
      p = createDefaultParams();
      ctrl.step(p, {
        dt: 0.04,
        nowMs: 1000 + i * 40,
        externalFaceActive: false,
        audioActive: false,
        cursorFollowEnabled: true,
      });
    }
    return p.ParamCheek;
  };

  const lowCheek = measurePeakCheek(0.4);
  const defaultCheek = measurePeakCheek(null);
  const highCheek = measurePeakCheek(1.0);
  assert.ok(lowCheek > 0.4 && lowCheek < defaultCheek, `expected low (${lowCheek}) < default (${defaultCheek})`);
  assert.ok(defaultCheek < highCheek, `expected default (${defaultCheek}) < high (${highCheek})`);

  // Zero intensity is treated as no-op
  const zeroCtrl = new PetInteractionController(0, () => 0.5);
  assert.equal(zeroCtrl.triggerChatEmotion('happy', 0, 1000), false);

  // Full envelope check: fade-in -> hold -> fade-out -> idle
  const envCtrl = new PetInteractionController(0, () => 0.5);
  assert.equal(envCtrl.triggerChatEmotion('happy', 0.85, 1000), true);

  let earlySmile = 0;
  let holdSmile = 0;
  let lateFadeSmile = 0;
  let finalSmile = 0;
  let finalRes;

  for (let i = 1; i <= 120; i++) {
    const dt = 0.04;
    const elapsed = i * dt;
    const p = createDefaultParams();
    const res = envCtrl.step(p, {
      dt,
      nowMs: 1000 + Math.round(elapsed * 1000),
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (i === 2) earlySmile = p.ParamEyeLSmile; // 0.08s
    if (i === 25) holdSmile = p.ParamEyeLSmile; // 1.00s
    if (i === 100) lateFadeSmile = p.ParamEyeLSmile; // 4.00s (within fade-out of ~4.28s)
    if (i === 120) {
      finalSmile = p.ParamEyeLSmile; // 4.80s
      finalRes = res;
    }
  }

  assert.ok(earlySmile > 0 && earlySmile < holdSmile, `expected smooth fade-in: ${earlySmile} < ${holdSmile}`);
  assert.ok(holdSmile > 0.8, `expected strong hold peak > 0.8, got ${holdSmile}`);
  assert.ok(lateFadeSmile > 0 && lateFadeSmile < holdSmile * 0.6, `expected fade-out: ${lateFadeSmile} < ${holdSmile}`);
  assert.equal(finalSmile, 0);
  assert.equal(finalRes.stateLabel, 'idle');
  assert.equal(envCtrl.isChatEmotionActive(), false);
});

test('chat emotion preserves mouth lip-sync parameters when ctx.audioActive is true', () => {
  const emotions = ['happy', 'shy', 'surprised', 'troubled', 'smug'];
  for (const emotion of emotions) {
    const ctrl = new PetInteractionController(0, () => 0.5);
    assert.equal(ctrl.triggerChatEmotion(emotion, 1.0, 1000), true);

    const p = createDefaultParams();
    for (let i = 1; i <= 15; i++) {
      Object.assign(p, createDefaultParams(), {
        ParamMouthOpenY: 0.73,
        ParamMouthForm: 0.41,
        ParamMouthFunnel: 0.22,
        ParamMouthPucker: 0.19,
        ParamMouthX: 0.11,
      });
      ctrl.step(p, {
        dt: 0.04,
        nowMs: 1000 + i * 40,
        externalFaceActive: false,
        audioActive: true,
        cursorFollowEnabled: true,
      });
    }

    assert.equal(p.ParamMouthOpenY, 0.73, `${emotion}: ParamMouthOpenY must not be overwritten`);
    assert.equal(p.ParamMouthForm, 0.41, `${emotion}: ParamMouthForm must not be overwritten`);
    assert.equal(p.ParamMouthFunnel, 0.22, `${emotion}: ParamMouthFunnel must not be overwritten`);
    assert.equal(p.ParamMouthPucker, 0.19, `${emotion}: ParamMouthPucker must not be overwritten`);
    assert.equal(p.ParamMouthX, 0.11, `${emotion}: ParamMouthX must not be overwritten`);

    // Eyes / brows / cheeks still reflect the emotion during lip-sync
    const nonMouthChanged =
      Math.abs(p.ParamEyeLOpen - 1) > 0.05 ||
      Math.abs(p.ParamCheek - 0.22) > 0.05 ||
      Math.abs(p.ParamBrowLAngle) > 0.1;
    assert.ok(nonMouthChanged, `${emotion}: expected non-mouth face params to reflect emotion`);
  }
});

test('chat emotion yields to drag, click, petting, and externalFaceActive', () => {
  // 1. Yields to externalFaceActive (no param overwrite, no emotion particles)
  const extCtrl = new PetInteractionController(0, () => 0.5);
  assert.equal(extCtrl.triggerChatEmotion('surprised', 1.0, 1000), true);
  const extParams = createDefaultParams();
  extParams.ParamEyeLOpen = 0.62;
  const extRes = extCtrl.step(extParams, {
    dt: 0.05,
    nowMs: 1050,
    externalFaceActive: true,
    audioActive: false,
    cursorFollowEnabled: true,
  });
  assert.equal(extParams.ParamEyeLOpen, 0.62);
  assert.equal(extRes.spawns.length, 0);
  assert.equal(extRes.stateLabel, 'idle');

  // 2. Yields to drag and drag cancels active chat emotion
  const dragCtrl = new PetInteractionController(0, () => 0.5);
  assert.equal(dragCtrl.triggerChatEmotion('happy', 1.0, 1000), true);
  dragCtrl.beginDrag(400, 300, 1100);
  assert.equal(dragCtrl.isChatEmotionActive(), false);
  assert.equal(dragCtrl.triggerChatEmotion('happy', 1.0, 1200), false);
  dragCtrl.endDrag(1300);

  // 3. Yields to short click and click cancels active chat emotion
  const clickCtrl = new PetInteractionController(0, () => 0.5);
  assert.equal(clickCtrl.triggerChatEmotion('troubled', 1.0, 1000), true);
  clickCtrl.triggerClick('head', 1100, 170, 120);
  assert.equal(clickCtrl.isChatEmotionActive(), false);
  assert.equal(clickCtrl.triggerChatEmotion('troubled', 1.0, 1200), false);

  // 4. Yields to head petting
  const petCtrl = new PetInteractionController(0, () => 0.5);
  const xs = [130, 155, 180, 150, 125, 160, 185];
  xs.forEach((x, idx) => petCtrl.recordHeadHoverMove(x, 110, true, 1000 + idx * 50));
  assert.equal(petCtrl.triggerChatEmotion('troubled', 1.0, 1350), false);
});

test('chat emotion composes cleanly with reply nod, suppresses sleep while active, and transitions cleanly with thinking', () => {
  // 1. Reply nod + emotion compose together
  const nodCtrl = new PetInteractionController(0, () => 0.5);
  assert.equal(nodCtrl.triggerChatReplyNod(1000), true);
  assert.equal(nodCtrl.triggerChatEmotion('happy', 0.9, 1000), true);

  let minAngleY = 0;
  let maxEyeSmile = 0;
  let maxTailWag = 0;
  for (let i = 1; i <= 25; i++) {
    const p = createDefaultParams();
    const res = nodCtrl.step(p, {
      dt: 0.025,
      nowMs: 1000 + i * 25,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    minAngleY = Math.min(minAngleY, p.ParamAngleY);
    maxEyeSmile = Math.max(maxEyeSmile, p.ParamEyeLSmile);
    maxTailWag = Math.max(maxTailWag, res.motion.tailWagBoost);
  }
  assert.ok(minAngleY < -14, `expected reply nod dip ParamAngleY < -14, got ${minAngleY}`);
  assert.ok(maxEyeSmile > 0.75, `expected happy smiling eyes > 0.75, got ${maxEyeSmile}`);
  assert.ok(maxTailWag > 0.5, `expected happy tail wag > 0.5, got ${maxTailWag}`);

  // 2. Sleep suppression while emotion is active
  const sleepCtrl = new PetInteractionController(0, () => 0.5);
  // Advance 20s idle (just shy of 22s drowsy threshold)
  for (let ms = 100; ms <= 20000; ms += 100) {
    const p = createDefaultParams();
    sleepCtrl.step(p, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(sleepCtrl.triggerChatEmotion('smug', 0.9, 20000), true);
  // Hold for 4s (to 24s total) -> must remain awake & in emotion state
  let duringRes;
  for (let i = 1; i <= 80; i++) {
    const p = createDefaultParams();
    duringRes = sleepCtrl.step(p, {
      dt: 0.04,
      nowMs: 20000 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(sleepCtrl.isCurrentlySleeping(), false);
  assert.notEqual(duringRes.stateLabel, 'drowsy');
  assert.notEqual(duringRes.stateLabel, 'sleeping');

  // 3. Thinking -> Emotion -> Next Thinking transition
  const thinkCtrl = new PetInteractionController(0, () => 0.5);
  thinkCtrl.setChatThinking(true, 1000);
  for (let i = 1; i <= 15; i++) {
    thinkCtrl.step(createDefaultParams(), {
      dt: 0.04,
      nowMs: 1000 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  thinkCtrl.setChatThinking(false, 1650);
  assert.equal(thinkCtrl.triggerChatEmotion('shy', 0.85, 1650), true);
  let emotionRes;
  for (let i = 1; i <= 20; i++) {
    emotionRes = thinkCtrl.step(createDefaultParams(), {
      dt: 0.04,
      nowMs: 1650 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(emotionRes.stateLabel, 'emotion');

  // Starting next thinking clears active emotion cleanly
  thinkCtrl.setChatThinking(true, 2500);
  assert.equal(thinkCtrl.isChatEmotionActive(), false);
});

test('sleep settings control sleep disabling, smooth wake on disable, no instant sleep on re-enable, custom thresholds, and live re-evaluation', () => {
  assert.equal(DEFAULT_SLEEP_ENABLED, true);
  assert.equal(DEFAULT_SLEEP_DROWSY_START_SEC, 22);
  assert.equal(MIN_SLEEP_DROWSY_START_SEC, 10);
  assert.equal(MAX_SLEEP_DROWSY_START_SEC, 60);
  assert.equal(SLEEP_FULL_OFFSET_SEC, 10);

  // 1. Disabling sleep keeps pet awake indefinitely and reset() preserves configured sleep settings
  const disabledCtrl = new PetInteractionController(0, () => 0.5);
  assert.deepEqual(disabledCtrl.getSleepSettings(), {
    enabled: true,
    drowsyStartSeconds: 22,
  });
  disabledCtrl.setSleepSettings({ enabled: false, drowsyStartSeconds: 15 }, 0);
  assert.deepEqual(disabledCtrl.getSleepSettings(), {
    enabled: false,
    drowsyStartSeconds: 15,
  });

  let sawZzzWhileDisabled = false;
  let lastRes;
  for (let ms = 100; ms <= 60000; ms += 100) {
    const p = createDefaultParams();
    lastRes = disabledCtrl.step(p, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (lastRes.spawns.some((s) => s.kind === 'zzz')) {
      sawZzzWhileDisabled = true;
    }
  }
  assert.equal(disabledCtrl.isCurrentlySleeping(), false);
  assert.equal(lastRes.stateLabel, 'idle');
  assert.equal(sawZzzWhileDisabled, false);

  // Re-enabling after 60s of disabled inactivity must NOT immediately trigger drowsy/sleeping
  disabledCtrl.setSleepSettings({ enabled: true }, 60000);
  for (let ms = 60100; ms <= 65000; ms += 100) {
    const p = createDefaultParams();
    lastRes = disabledCtrl.step(p, {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(disabledCtrl.isCurrentlySleeping(), false);
  assert.equal(lastRes.stateLabel, 'idle');

  // reset() retains sleep settings
  disabledCtrl.reset(70000);
  assert.deepEqual(disabledCtrl.getSleepSettings(), {
    enabled: true,
    drowsyStartSeconds: 15,
  });

  // 2. Disabling while sleeping wakes smoothly without excl particles
  const wakeCtrl = new PetInteractionController(0, () => 0.5);
  for (let ms = 100; ms <= 38000; ms += 100) {
    wakeCtrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(wakeCtrl.isCurrentlySleeping(), true);

  wakeCtrl.setSleepSettings({ enabled: false }, 38000);
  let sawExclOnDisable = false;
  let sawWakingLabel = false;
  let wakeFinalRes;
  for (let i = 1; i <= 30; i++) {
    wakeFinalRes = wakeCtrl.step(createDefaultParams(), {
      dt: 0.04,
      nowMs: 38000 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (wakeFinalRes.spawns.some((s) => s.kind === 'excl')) sawExclOnDisable = true;
    if (wakeFinalRes.stateLabel === 'waking') sawWakingLabel = true;
  }
  assert.equal(sawExclOnDisable, false, 'disabling sleep must not spawn startled excl particle');
  assert.equal(sawWakingLabel, false, 'disabling sleep must wake smoothly rather than startled waking');
  assert.equal(wakeCtrl.isCurrentlySleeping(), false);
  assert.equal(wakeFinalRes.stateLabel, 'idle');

  // 3. Custom minimum (10s) and maximum (60s) drowsy start thresholds
  const fastCtrl = new PetInteractionController(0, () => 0.5);
  fastCtrl.setSleepSettings({ drowsyStartSeconds: 10 }, 0);
  let fastAt9s;
  let fastAt15s;
  let fastAt23s;
  for (let ms = 100; ms <= 23000; ms += 100) {
    const res = fastCtrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (ms === 9000) fastAt9s = res;
    if (ms === 15000) fastAt15s = res;
    if (ms === 23000) fastAt23s = res;
  }
  assert.equal(fastAt9s.stateLabel, 'idle');
  assert.equal(fastAt15s.stateLabel, 'drowsy');
  assert.equal(fastAt23s.stateLabel, 'sleeping');

  const slowCtrl = new PetInteractionController(0, () => 0.5);
  slowCtrl.setSleepSettings({ drowsyStartSeconds: 60 }, 0);
  let slowAt58s;
  let slowAt65s;
  let slowAt73s;
  for (let ms = 100; ms <= 73000; ms += 100) {
    const res = slowCtrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    if (ms === 58000) slowAt58s = res;
    if (ms === 65000) slowAt65s = res;
    if (ms === 73000) slowAt73s = res;
  }
  assert.equal(slowAt58s.stateLabel, 'idle');
  assert.equal(slowAt65s.stateLabel, 'drowsy');
  assert.equal(slowAt73s.stateLabel, 'sleeping');

  // 4. Changing drowsyStartSeconds while drowsy immediately re-evaluates [drowsyStart, drowsyStart + 10]
  const liveCtrl = new PetInteractionController(0, () => 0.5);
  let drowsyRes;
  for (let ms = 100; ms <= 26500; ms += 100) {
    drowsyRes = liveCtrl.step(createDefaultParams(), {
      dt: 0.05,
      nowMs: ms,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(drowsyRes.stateLabel, 'drowsy');

  // Extending threshold to 60s smoothly returns to idle
  liveCtrl.setSleepSettings({ drowsyStartSeconds: 60 });
  let afterExtendRes;
  for (let i = 1; i <= 25; i++) {
    afterExtendRes = liveCtrl.step(createDefaultParams(), {
      dt: 0.04,
      nowMs: 26500 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(afterExtendRes.stateLabel, 'idle');
  assert.equal(liveCtrl.isCurrentlySleeping(), false);

  // Shortening threshold to 10s (while idleSec ~27.5s > 20s) deepens immediately toward sleeping
  liveCtrl.setSleepSettings({ drowsyStartSeconds: 10 });
  let afterShortenRes;
  for (let i = 1; i <= 40; i++) {
    afterShortenRes = liveCtrl.step(createDefaultParams(), {
      dt: 0.04,
      nowMs: 27500 + i * 40,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(afterShortenRes.stateLabel, 'sleeping');
  assert.equal(liveCtrl.isCurrentlySleeping(), true);
});

test('eyeTightClose stays strictly 0 in all non-drag states (idle, click, petting, sleep, wake, thinking, chat emotions)', () => {
  const stepCtx = (nowMs) => ({
    dt: 0.04,
    nowMs,
    externalFaceActive: false,
    audioActive: false,
    cursorFollowEnabled: true,
  });

  // 1. Idle
  const idleCtrl = new PetInteractionController(0, () => 0.5);
  for (let i = 1; i <= 15; i++) {
    const res = idleCtrl.step(createDefaultParams(), stepCtx(i * 40));
    assert.equal(res.motion.eyeTightClose, 0, 'idle must keep eyeTightClose === 0');
  }

  // 2. All click reaction variants (head-happy, head-starry, body-shy, body-wink)
  const clickCtrl = new PetInteractionController(0, () => 0.5);
  let clickTime = 1000;
  for (const zone of ['head', 'head', 'body', 'body']) {
    clickCtrl.triggerClick(zone, clickTime, 170, 120);
    for (let i = 1; i <= 15; i++) {
      const res = clickCtrl.step(createDefaultParams(), stepCtx(clickTime + i * 40));
      assert.equal(res.motion.eyeTightClose, 0, `click (${zone}) must keep eyeTightClose === 0`);
    }
    clickTime += 4000;
  }

  // 3. Head-patting (smiling crescent closed eyes)
  const petCtrl = new PetInteractionController(0, () => 0.5);
  const xs = [130, 155, 180, 150, 125, 160, 185];
  xs.forEach((x, idx) => petCtrl.recordHeadHoverMove(x, 110, true, 1000 + idx * 50));
  for (let i = 1; i <= 15; i++) {
    const res = petCtrl.step(createDefaultParams(), stepCtx(1400 + i * 40));
    assert.equal(res.motion.eyeTightClose, 0, 'petting must keep eyeTightClose === 0');
  }

  // 4. Drowsy -> sleeping -> startled waking
  const sleepCtrl = new PetInteractionController(0, () => 0.5);
  for (let ms = 1000; ms <= 38000; ms += 200) {
    const res = sleepCtrl.step(createDefaultParams(), stepCtx(ms));
    assert.equal(res.motion.eyeTightClose, 0, 'drowsy/sleeping must keep eyeTightClose === 0');
  }
  assert.equal(sleepCtrl.isCurrentlySleeping(), true);
  sleepCtrl.recordActivity(38100, 'move');
  for (let i = 1; i <= 10; i++) {
    const res = sleepCtrl.step(createDefaultParams(), stepCtx(38100 + i * 40));
    assert.equal(res.motion.eyeTightClose, 0, 'waking must keep eyeTightClose === 0');
  }

  // 5. Chat thinking + all 5 chat emotions
  const chatCtrl = new PetInteractionController(0, () => 0.5);
  chatCtrl.setChatThinking(true, 1000);
  for (let i = 1; i <= 10; i++) {
    const res = chatCtrl.step(createDefaultParams(), stepCtx(1000 + i * 40));
    assert.equal(res.motion.eyeTightClose, 0, 'thinking must keep eyeTightClose === 0');
  }
  chatCtrl.setChatThinking(false, 1500);

  let emotionTime = 2000;
  for (const emotion of ['happy', 'shy', 'surprised', 'troubled', 'smug']) {
    assert.equal(chatCtrl.triggerChatEmotion(emotion, 0.9, emotionTime), true);
    for (let i = 1; i <= 15; i++) {
      const res = chatCtrl.step(createDefaultParams(), stepCtx(emotionTime + i * 40));
      assert.equal(res.motion.eyeTightClose, 0, `chat emotion (${emotion}) must keep eyeTightClose === 0`);
    }
    chatCtrl.clearChatEmotion();
    emotionTime += 1000;
  }
});

test('evalClosedEyeTightDeltaY and evalClosedEyeTightScaleX flatten arch, tilt inner-up/outer-down, compress width, and stay symmetric across all 3 character rigs', () => {
  // 1. Neutral / clamped bounds
  for (const u of [0, 0.25, 0.5, 0.75, 1]) {
    const arch = evalBezierPath1D(u, 0.1, 1.1, 1.1, 0.1);
    assert.equal(evalClosedEyeTightDeltaY(u, 44, 1, arch, 0), 0);
    assert.equal(evalClosedEyeTightDeltaY(u, 80, -1, arch, -0.5), 0);
  }
  assert.equal(evalClosedEyeTightScaleX(0), 1);
  assert.equal(evalClosedEyeTightScaleX(-0.3), 1);
  assert.ok(Math.abs(evalClosedEyeTightScaleX(1) - 0.92) < 1e-9);
  assert.ok(Math.abs(evalClosedEyeTightScaleX(1.5) - 0.92) < 1e-9);

  // 2. Exact L/R mirror symmetry: eye_L (sideSign=+1) at u === eye_R (sideSign=-1) at (1 - u)
  for (const u of [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1]) {
    const archL = evalBezierPath1D(u, 0.1, 1.1, 1.1, 0.1);
    const archR = evalBezierPath1D(1 - u, 0.1, 1.1, 1.1, 0.1);
    const dyL = evalClosedEyeTightDeltaY(u, 80, 1, archL, 1);
    const dyR = evalClosedEyeTightDeltaY(1 - u, 80, -1, archR, 1);
    assert.ok(Math.abs(dyL - dyR) < 1e-9, `expected L/R mirror symmetry at u=${u}: ${dyL} vs ${dyR}`);
  }

  // 3. Verify across representative eye_L_closed / eye_R_closed widths (44/44, 46/45, 80/80)
  const mockRigs = [
    {
      name: 'compact-44x44',
      parts: [
        { id: 'eye_L_closed', bounds: { w: 44 } },
        { id: 'eye_R_closed', bounds: { w: 44 } },
      ],
    },
    {
      name: 'asymmetric-46x45',
      parts: [
        { id: 'eye_L_closed', bounds: { w: 46 } },
        { id: 'eye_R_closed', bounds: { w: 45 } },
      ],
    },
    {
      name: 'wide-80x80',
      parts: [
        { id: 'eye_L_closed', bounds: { w: 80 } },
        { id: 'eye_R_closed', bounds: { w: 80 } },
      ],
    },
  ];

  for (const rig of mockRigs) {
    const byId = new Map(rig.parts.map((part) => [part.id, part]));
    for (const [id, sideSign] of [
      ['eye_L_closed', 1],
      ['eye_R_closed', -1],
    ]) {
      const part = byId.get(id);
      assert.ok(part, `missing ${id} in ${rig.name}`);
      const w = part.bounds.w;
      const uInner = sideSign === 1 ? 0 : 1;
      const uOuter = sideSign === 1 ? 1 : 0;
      const dyInner = evalClosedEyeTightDeltaY(
        uInner,
        w,
        sideSign,
        evalBezierPath1D(uInner, 0.1, 1.1, 1.1, 0.1),
        1
      );
      const dyMid = evalClosedEyeTightDeltaY(
        0.5,
        w,
        sideSign,
        evalBezierPath1D(0.5, 0.1, 1.1, 1.1, 0.1),
        1
      );
      const dyOuter = evalClosedEyeTightDeltaY(
        uOuter,
        w,
        sideSign,
        evalBezierPath1D(uOuter, 0.1, 1.1, 1.1, 0.1),
        1
      );

      // Center pushes downward strongly; inner lifts; outer drops below inner (ハの字)
      assert.ok(dyMid > 3.5, `${id} (w=${w}): expected center push > 3.5px, got ${dyMid}`);
      assert.ok(dyInner < -4.0, `${id} (w=${w}): expected inner lift < -4.0px, got ${dyInner}`);
      assert.ok(dyOuter > dyInner + 5.0, `${id} (w=${w}): expected outer lower than inner, got ${dyOuter - dyInner}`);
      assert.ok(
        dyMid - 0.5 * (dyInner + dyOuter) > 5.5,
        `${id} (w=${w}): expected arch cancellation > 5.5px`
      );
    }
  }
});

test('head-pat left-right reversals sway neck smoothly across zero without frame-to-frame jumps', () => {
  const ctrl = new PetInteractionController(0, () => 0.4);
  const dt = 1 / 60;
  const dtMs = dt * 1000;
  let nowMs = 1000;

  let prevAngleZ = null;
  let prevAngleX = null;
  let prevBodyZ = null;
  let maxDeltaZ = 0;
  let maxDeltaX = 0;
  let maxDeltaBodyZ = 0;
  let minAngleZ = Infinity;
  let maxAngleZ = -Infinity;
  let zeroCrossings = 0;
  let maxZeroCrossStep = 0;
  let peakPetBlend = 0;

  // 3.2 seconds of smooth left-right rubbing (~3.5 full cycles at 1.1 Hz)
  for (let frame = 0; frame < 192; frame++) {
    const tSec = frame * dt;
    const x = 170 + Math.sin(tSec * Math.PI * 2 * 1.1) * 48;
    ctrl.recordHeadHoverMove(x, 105, true, nowMs);

    const p = createDefaultParams();
    ctrl.step(p, {
      dt,
      nowMs,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });

    peakPetBlend = Math.max(peakPetBlend, ctrl.getPetBlend());
    if (ctrl.getPetBlend() > 0.7) {
      minAngleZ = Math.min(minAngleZ, p.ParamAngleZ);
      maxAngleZ = Math.max(maxAngleZ, p.ParamAngleZ);
    }

    if (prevAngleZ !== null) {
      const dz = Math.abs(p.ParamAngleZ - prevAngleZ);
      const dx = Math.abs(p.ParamAngleX - prevAngleX);
      const dbz = Math.abs(p.ParamBodyAngleZ - prevBodyZ);
      maxDeltaZ = Math.max(maxDeltaZ, dz);
      maxDeltaX = Math.max(maxDeltaX, dx);
      maxDeltaBodyZ = Math.max(maxDeltaBodyZ, dbz);

      if (
        ctrl.getPetBlend() > 0.7 &&
        ((prevAngleZ > 0 && p.ParamAngleZ <= 0) || (prevAngleZ < 0 && p.ParamAngleZ >= 0))
      ) {
        zeroCrossings++;
        maxZeroCrossStep = Math.max(maxZeroCrossStep, dz);
      }
    }

    prevAngleZ = p.ParamAngleZ;
    prevAngleX = p.ParamAngleX;
    prevBodyZ = p.ParamBodyAngleZ;
    nowMs += dtMs;
  }

  assert.ok(peakPetBlend > 0.95, `expected steady petBlend > 0.95, got ${peakPetBlend}`);
  assert.ok(maxAngleZ > 4.0 && minAngleZ < -4.0, `expected symmetric sway across zero, got [${minAngleZ}, ${maxAngleZ}]`);
  assert.ok(zeroCrossings >= 3, `expected >= 3 smooth zero crossings, got ${zeroCrossings}`);
  assert.ok(maxDeltaZ < 1.2, `expected |ΔParamAngleZ| < 1.2°/frame, got ${maxDeltaZ}`);
  assert.ok(maxZeroCrossStep < 1.2, `expected zero-crossing |ΔParamAngleZ| < 1.2°/frame, got ${maxZeroCrossStep}`);
  assert.ok(maxDeltaX < 1.0, `expected |ΔParamAngleX| < 1.0°/frame, got ${maxDeltaX}`);
  assert.ok(maxDeltaBodyZ < 0.6, `expected |ΔParamBodyAngleZ| < 0.6°/frame, got ${maxDeltaBodyZ}`);
});

test('head-pat reversals feed gentle velocities into Live2DPhysicsEngine without slamming hair, ears, or ahoge clamps', () => {
  const ctrl = new PetInteractionController(0, () => 0.4);
  const physics = new Live2DPhysicsEngine();
  const physicsConfig = {
    enabled: true,
    hairStiffness: 1.0,
    hairDamping: 0.72,
    eyeJellyIntensity: 1.15,
    clothIntensity: 1.15,
    earBounce: 1.1,
    breathEnabled: true,
    breathSpeed: 1.0,
    breathAmp: 1.0,
    autoBlink: true,
    blinkInterval: 3.4,
    ledPulse: true,
  };

  const dt = 1 / 60;
  const dtMs = dt * 1000;
  let nowMs = 1000;

  let maxHairFront = 0;
  let maxHairSide1 = 0;
  let maxHairSide2 = 0;
  let maxCatEar = 0;
  let prevAhoge = null;
  let maxAhogeDelta = 0;

  // Brisk left-right strokes (~440 px/s peak) for 3.2 seconds
  for (let frame = 0; frame < 192; frame++) {
    const tSec = frame * dt;
    const x = 170 + Math.sin(tSec * Math.PI * 2 * 1.25) * 56;
    ctrl.recordHeadHoverMove(x, 102, true, nowMs);

    const p = createDefaultParams();
    // Simulate active cursor-follow arm offsets that should decay cleanly to 0 during drag
    p.ParamArmL = 0.22;
    p.ParamArmR = -0.22;
    const res = ctrl.step(p, {
      dt,
      nowMs,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    const out = physics.update(dt, p, physicsConfig, res.allowAutoBlink, res.physicsForces);

    if (ctrl.getPetBlend() > 0.5) {
      maxHairFront = Math.max(maxHairFront, Math.abs(out.ParamHairFront));
      maxHairSide1 = Math.max(maxHairSide1, Math.abs(out.ParamHairSide1));
      maxHairSide2 = Math.max(maxHairSide2, Math.abs(out.ParamHairSide2));
      maxCatEar = Math.max(maxCatEar, Math.abs(out.ParamCatEarBounce));
      if (prevAhoge !== null) {
        maxAhogeDelta = Math.max(maxAhogeDelta, Math.abs(out.ParamAhoge - prevAhoge));
      }
    }
    prevAhoge = out.ParamAhoge;

    nowMs += dtMs;
  }

  assert.ok(maxHairSide1 > 0.08, `expected gentle hair response > 0.08, got ${maxHairSide1}`);
  assert.ok(maxHairFront < 1.05, `expected ParamHairFront < 1.05 (no clamp slam), got ${maxHairFront}`);
  assert.ok(maxHairSide1 < 1.05, `expected ParamHairSide1 < 1.05 (no clamp slam), got ${maxHairSide1}`);
  assert.ok(maxHairSide2 < 1.22, `expected ParamHairSide2 < 1.22 (no clamp slam), got ${maxHairSide2}`);
  assert.ok(maxCatEar < 0.6, `expected ParamCatEarBounce < 0.60 (no ear snap), got ${maxCatEar}`);
  assert.ok(maxAhogeDelta < 0.25, `expected smooth ParamAhoge frame delta < 0.25 (no reversal spike), got ${maxAhogeDelta}`);
});

test('head-pat neck sway resists opposing cursor-follow values and keeps reversals smooth', () => {
  const ctrl = new PetInteractionController(0, () => 0.4);
  const dt = 1 / 60;
  const dtMs = dt * 1000;
  let nowMs = 1000;

  let prevAngleZ = null;
  let prevBodyZ = null;
  let maxDeltaZ = 0;
  let maxDeltaBodyZ = 0;
  let minSteadyZ = Infinity;
  let maxSteadyZ = -Infinity;
  let maxSteadyEyeX = 0;

  const stepWithOpposingCursor = (x, cx) => {
    ctrl.recordHeadHoverMove(x, 100, true, nowMs);
    const cy = 0.22;
    const p = createDefaultParams();
    p.ParamAngleX = cx * 24;
    p.ParamAngleY = cy * 18;
    p.ParamAngleZ = cx * -7.5; // opposing sign to petting tilt
    p.ParamBodyAngleX = cx * 9.5;
    p.ParamBodyAngleY = cy * 4.5;
    p.ParamBodyAngleZ = cx * -5.5;
    p.ParamEyeBallX = cx * 0.88;
    p.ParamEyeBallY = cy * 0.75;

    ctrl.step(p, {
      dt,
      nowMs,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });

    if (ctrl.getPetBlend() > 0.9) {
      minSteadyZ = Math.min(minSteadyZ, p.ParamAngleZ);
      maxSteadyZ = Math.max(maxSteadyZ, p.ParamAngleZ);
      maxSteadyEyeX = Math.max(maxSteadyEyeX, Math.abs(p.ParamEyeBallX));
    }

    if (prevAngleZ !== null && ctrl.getPetBlend() > 0.5) {
      maxDeltaZ = Math.max(maxDeltaZ, Math.abs(p.ParamAngleZ - prevAngleZ));
      maxDeltaBodyZ = Math.max(maxDeltaBodyZ, Math.abs(p.ParamBodyAngleZ - prevBodyZ));
    }
    prevAngleZ = p.ParamAngleZ;
    prevBodyZ = p.ParamBodyAngleZ;
    nowMs += dtMs;
    return p;
  };

  // Phase A: Continuous sinusoidal left-right rubbing under opposing cursor tilt
  for (let frame = 0; frame < 192; frame++) {
    const tSec = frame * dt;
    const wave = Math.sin(tSec * Math.PI * 2 * 1.0);
    stepWithOpposingCursor(170 + wave * 52, wave * 0.25);
  }

  // Phase B: Sustained rightward stroke while cursor-follow strongly pushes negative (-0.35 * 7.5 = -2.625°)
  let lastRightP = null;
  for (let frame = 0; frame < 48; frame++) {
    lastRightP = stepWithOpposingCursor(90 + frame * 5.2, 0.35);
  }

  // Phase C: Sustained leftward stroke while cursor-follow strongly pushes positive (+0.35 * 7.5 = +2.625°)
  let lastLeftP = null;
  for (let frame = 0; frame < 48; frame++) {
    lastLeftP = stepWithOpposingCursor(334 - frame * 5.2, -0.35);
  }

  assert.ok(maxSteadyZ > 4.0 && minSteadyZ < -4.0, `expected symmetric sway under opposing cursor, got [${minSteadyZ}, ${maxSteadyZ}]`);
  assert.ok(lastRightP.ParamAngleZ > 3.5, `expected positive ParamAngleZ on rightward stroke despite opposing cursor, got ${lastRightP.ParamAngleZ}`);
  assert.ok(lastLeftP.ParamAngleZ < -3.5, `expected negative ParamAngleZ on leftward stroke despite opposing cursor, got ${lastLeftP.ParamAngleZ}`);
  assert.ok(maxDeltaZ < 1.2, `expected |ΔParamAngleZ| < 1.2°/frame under opposing cursor input, got ${maxDeltaZ}`);
  assert.ok(maxDeltaBodyZ < 0.6, `expected |ΔParamBodyAngleZ| < 0.6°/frame under opposing cursor input, got ${maxDeltaBodyZ}`);
  assert.ok(maxSteadyEyeX < 0.08, `expected eye gaze damped toward 0 during petting, got ${maxSteadyEyeX}`);
});

test('head-pat transitions smoothly across idle rhythmic sway onset, 1.05s cozy linger, and exit to off-center cursor tracking', () => {
  const ctrl = new PetInteractionController(0, () => 0.25);
  const dt = 1 / 60;
  const dtMs = dt * 1000;
  let nowMs = 0;

  // 1. Advance idle until rhythmic sway is actively tilting ParamAngleZ (> 2.2°)
  let prevAngleZ = 0;
  let prevAngleX = 0;
  let idleSwayFound = false;
  for (let i = 0; i < 650; i++) {
    const p = createDefaultParams();
    ctrl.step(p, {
      dt,
      nowMs,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    prevAngleZ = p.ParamAngleZ;
    prevAngleX = p.ParamAngleX;
    nowMs += dtMs;
    if (Math.abs(p.ParamAngleZ) > 2.2) {
      idleSwayFound = true;
      break;
    }
  }
  assert.ok(idleSwayFound, 'expected idle rhythmic sway to become active before petting onset');

  // 2. Start petting during active rhythmic sway (~1.2s of strokes)
  let maxOnsetDeltaZ = 0;
  const onsetStartMs = nowMs;
  let lastRubMs = nowMs;
  for (let frame = 0; frame < 72; frame++) {
    const tSec = frame * dt;
    const x = 170 + Math.sin(tSec * Math.PI * 2 * 1.15) * 46;
    ctrl.recordHeadHoverMove(x, 104, true, nowMs);
    lastRubMs = nowMs;

    const p = createDefaultParams();
    ctrl.step(p, {
      dt,
      nowMs,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });

    maxOnsetDeltaZ = Math.max(maxOnsetDeltaZ, Math.abs(p.ParamAngleZ - prevAngleZ));
    prevAngleZ = p.ParamAngleZ;
    prevAngleX = p.ParamAngleX;
    nowMs += dtMs;
  }
  assert.ok(ctrl.getPetBlend() > 0.85, `expected petting active after onset (elapsed ${nowMs - onsetStartMs}ms)`);
  assert.ok(maxOnsetDeltaZ < 1.2, `expected smooth onset from rhythmic sway (|ΔZ| < 1.2°), got ${maxOnsetDeltaZ}`);

  // 3. Stop rubbing -> 1.05s cozy linger while cursor moves off to the far right edge of screen
  // Simulate PetApp-style attenuated cursor follow
  let smoothCx = 0;
  let maxLingerDeltaZ = 0;
  let lingerCozyTiltSeen = false;
  let maxExitDeltaZ = 0;
  let maxExitDeltaX = 0;
  let finalRes = null;

  for (let frame = 0; frame < 240; frame++) {
    const elapsedSinceRub = nowMs - lastRubMs;
    const petBlend = ctrl.getPetBlend();
    const tSupp = Math.max(0, Math.min(1, petBlend));
    const petSuppression = tSupp * tSupp * (3 - 2 * tSupp);
    const followRate = 8.5 + (3.0 - 8.5) * petSuppression;
    smoothCx += (1.0 - smoothCx) * (1 - Math.exp(-followRate * dt));
    const followScale = 1 - petSuppression * 0.9;
    const cx = smoothCx * followScale;

    const p = createDefaultParams();
    p.ParamAngleX = cx * 24;
    p.ParamAngleZ = cx * -7.5;
    p.ParamBodyAngleX = cx * 9.5;
    p.ParamBodyAngleZ = cx * -5.5;

    finalRes = ctrl.step(p, {
      dt,
      nowMs,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });

    const dz = Math.abs(p.ParamAngleZ - prevAngleZ);
    const dx = Math.abs(p.ParamAngleX - prevAngleX);
    if (elapsedSinceRub <= 1050) {
      maxLingerDeltaZ = Math.max(maxLingerDeltaZ, dz);
      if (elapsedSinceRub >= 450 && elapsedSinceRub <= 950 && Math.abs(p.ParamAngleZ) > 3.5) {
        lingerCozyTiltSeen = true;
      }
    } else {
      maxExitDeltaZ = Math.max(maxExitDeltaZ, dz);
      maxExitDeltaX = Math.max(maxExitDeltaX, dx);
    }

    prevAngleZ = p.ParamAngleZ;
    prevAngleX = p.ParamAngleX;
    nowMs += dtMs;
  }

  assert.ok(lingerCozyTiltSeen, 'expected cozy nuzzle head tilt (> 3.5°) maintained during 1.05s linger');
  assert.ok(maxLingerDeltaZ < 1.0, `expected smooth linger |ΔParamAngleZ| < 1.0°, got ${maxLingerDeltaZ}`);
  assert.ok(maxExitDeltaZ < 1.2, `expected smooth exit to off-center cursor |ΔParamAngleZ| < 1.2°, got ${maxExitDeltaZ}`);
  assert.ok(maxExitDeltaX < 1.5, `expected smooth exit to off-center cursor |ΔParamAngleX| < 1.5°, got ${maxExitDeltaX}`);
  assert.equal(ctrl.getPetBlend(), 0, 'expected petBlend to return cleanly to 0 after exit');
  assert.equal(finalRes.stateLabel, 'idle');
});

test('head-pat velocity normalization produces consistent sway across 33ms and 8ms input cadences and ignores sub-6ms duplicates', () => {
  const simulateCadence = (inputIntervalMs, injectSub6msDuplicate = false) => {
    const ctrl = new PetInteractionController(0, () => 0.4);
    const dt = 1 / 60;
    const dtMs = dt * 1000;
    const totalMs = 2600;
    let nextInputMs = 1000;
    let nextFrameMs = 1000;
    let prevZ = null;
    let maxDeltaZ = 0;
    let peakPosZ = -Infinity;
    let peakNegZ = Infinity;

    while (nextFrameMs <= 1000 + totalMs) {
      while (nextInputMs <= nextFrameMs) {
        const tSec = (nextInputMs - 1000) / 1000;
        const x = 170 + Math.sin(tSec * Math.PI * 2 * 1.0) * 46;
        ctrl.recordHeadHoverMove(x, 104, true, nextInputMs);
        if (injectSub6msDuplicate) {
          // Simulate duplicate tick 2ms later with slight coordinate jitter
          ctrl.recordHeadHoverMove(x + 6, 104, true, nextInputMs + 2);
        }
        nextInputMs += inputIntervalMs;
      }

      const p = createDefaultParams();
      ctrl.step(p, {
        dt,
        nowMs: nextFrameMs,
        externalFaceActive: false,
        audioActive: false,
        cursorFollowEnabled: true,
      });

      if (prevZ !== null) {
        maxDeltaZ = Math.max(maxDeltaZ, Math.abs(p.ParamAngleZ - prevZ));
      }
      if (nextFrameMs >= 1800) {
        peakPosZ = Math.max(peakPosZ, p.ParamAngleZ);
        peakNegZ = Math.min(peakNegZ, p.ParamAngleZ);
      }
      prevZ = p.ParamAngleZ;
      nextFrameMs += dtMs;
    }

    return { peakPosZ, peakNegZ, maxDeltaZ, finalBlend: ctrl.getPetBlend() };
  };

  const r33 = simulateCadence(33, false);
  const r8 = simulateCadence(8, false);
  const rDup = simulateCadence(33, true);

  assert.ok(r33.finalBlend > 0.9 && r8.finalBlend > 0.9, 'both cadences should reach steady petting');
  assert.ok(r33.maxDeltaZ < 1.2 && r8.maxDeltaZ < 1.2 && rDup.maxDeltaZ < 1.2, 'all cadences must remain smooth');
  assert.ok(
    Math.abs(r33.peakPosZ - r8.peakPosZ) < 2.2,
    `expected similar positive peak between 33ms (${r33.peakPosZ.toFixed(2)}) and 8ms (${r8.peakPosZ.toFixed(2)})`
  );
  assert.ok(
    Math.abs(r33.peakNegZ - r8.peakNegZ) < 2.2,
    `expected similar negative peak between 33ms (${r33.peakNegZ.toFixed(2)}) and 8ms (${r8.peakNegZ.toFixed(2)})`
  );
  assert.ok(
    Math.abs(r33.peakPosZ - rDup.peakPosZ) < 0.5 && Math.abs(r33.peakNegZ - rDup.peakNegZ) < 0.5,
    'sub-6ms duplicate events should be ignored without distorting sway peaks'
  );
});

test('tail physics stays free of resonance spikes and rail slamming across tailWagBoost 0..1 and 0->1->0 petting transitions', () => {
  const physicsCfg = {
    enabled: true,
    hairStiffness: 1.0,
    hairDamping: 0.72,
    eyeJellyIntensity: 1.15,
    clothIntensity: 1.15,
    earBounce: 1.1,
    breathEnabled: true,
    breathSpeed: 1.0,
    breathAmp: 1.0,
    autoBlink: false,
    blinkInterval: 3.4,
    ledPulse: false,
  };

  // 1. Steady-state sweep across boost 0..1 (including former 0.15..0.30 resonance zone)
  const steadyPeaks = new Map();
  for (const boost of [0.0, 0.15, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0]) {
    const phys = new Live2DPhysicsEngine();
    let maxAbs = 0;
    let maxDelta = 0;
    let prev = 0;
    for (let i = 0; i < 360; i++) {
      const out = phys.update(1 / 60, createDefaultParams(), physicsCfg, false, {
        tailWagBoost: boost,
      });
      const sway = out.ParamTailSway;
      if (i >= 90) {
        maxAbs = Math.max(maxAbs, Math.abs(sway));
        maxDelta = Math.max(maxDelta, Math.abs(sway - prev));
      }
      prev = sway;
    }
    steadyPeaks.set(boost, maxAbs);
    assert.ok(
      maxAbs < 0.85,
      `expected tail sway at boost=${boost} to avoid rail saturation (< 0.85), got ${maxAbs.toFixed(3)}`
    );
    assert.ok(
      maxDelta < 0.1,
      `expected smooth per-frame tail sway delta at boost=${boost} (< 0.10), got ${maxDelta.toFixed(3)}`
    );
  }

  // Idle stays gentle, petting is lively, and boost=0.20 no longer spikes above boost=1.00
  assert.ok(
    steadyPeaks.get(0.0) < 0.35,
    `expected gentle idle tail sway (< 0.35), got ${steadyPeaks.get(0.0).toFixed(3)}`
  );
  assert.ok(
    steadyPeaks.get(1.0) > 0.5,
    `expected lively petting tail wag (> 0.50), got ${steadyPeaks.get(1.0).toFixed(3)}`
  );
  assert.ok(
    steadyPeaks.get(0.2) < steadyPeaks.get(1.0),
    `expected no resonance spike at boost=0.20 (${steadyPeaks.get(0.2).toFixed(3)}) above boost=1.00 (${steadyPeaks.get(1.0).toFixed(3)})`
  );

  // 2. Full petting lifecycle: 0 -> 1 onset, vigorous rubbing, and 1 -> 0 fade-out
  const ctrl = new PetInteractionController(0, () => 0.5);
  const phys = new Live2DPhysicsEngine();
  let transitionMaxAbs = 0;
  let transitionMaxDelta = 0;
  let prevSway = 0;

  for (let i = 0; i < 420; i++) {
    const dt = 1 / 60;
    const nowMs = 1000 + i * (1000 / 60);
    if (i < 240) {
      const rx = 160 + Math.sin(i * dt * Math.PI * 2 * 2.5) * 45;
      ctrl.recordHeadHoverMove(rx, 100, true, nowMs);
    }
    const working = createDefaultParams();
    const res = ctrl.step(working, {
      dt,
      nowMs,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
    const out = phys.update(dt, working, physicsCfg, res.allowAutoBlink, res.physicsForces);
    const sway = out.ParamTailSway;
    transitionMaxAbs = Math.max(transitionMaxAbs, Math.abs(sway));
    if (i > 0) {
      transitionMaxDelta = Math.max(transitionMaxDelta, Math.abs(sway - prevSway));
    }
    prevSway = sway;
  }

  assert.ok(
    transitionMaxAbs < 0.95,
    `expected smooth 0->1->0 petting tail sway without rail hits (< 0.95), got ${transitionMaxAbs.toFixed(3)}`
  );
  assert.ok(
    transitionMaxDelta < 0.11,
    `expected smooth 0->1->0 petting tail delta (< 0.11), got ${transitionMaxDelta.toFixed(3)}`
  );
});

test('tail traveling-wave phase accumulation prevents FM phase jumps at high uptime and clamps deformation safely', () => {
  const dt = 1 / 60;
  const maxAllowedPhaseStep = (TAIL_TRAVEL_BASE_FREQ + TAIL_TRAVEL_BOOST_FREQ) * dt + 1e-6;
  const out = new Float32Array(3);

  // Simulate long app uptime (timeSec = 120s) with rapid boost ramp 0 -> 1 -> 0
  let phase = 0;
  let lastTimeSec = 120.0;
  let prevDispPerp = null;
  let maxDispJump = 0;

  for (let i = 0; i < 120; i++) {
    const timeSec = 120.0 + (i + 1) * dt;
    // Rapid ramp up over 0.3s, hold, then rapid ramp down (previously caused ~29px/frame FM jitter)
    const boost = i < 18 ? i / 18 : i < 60 ? 1.0 : Math.max(0, 1 - (i - 60) / 24);
    const nextPhase = advanceTailTravelPhase(phase, timeSec - lastTimeSec, boost);
    const wrappedDelta = (nextPhase - phase + Math.PI * 2) % (Math.PI * 2);
    assert.ok(
      wrappedDelta <= maxAllowedPhaseStep,
      `expected bounded phase step <= ${maxAllowedPhaseStep.toFixed(4)} rad at t=${timeSec.toFixed(2)}s, got ${wrappedDelta.toFixed(4)}`
    );

    evalTailDeformOffsets(1.0, 0.5, 0, 0, 0.5, boost, nextPhase, true, out);
    if (prevDispPerp !== null) {
      maxDispJump = Math.max(maxDispJump, Math.abs(out[0] - prevDispPerp));
    }
    prevDispPerp = out[0];
    phase = nextPhase;
    lastTimeSec = timeSec;
  }

  assert.ok(
    maxDispJump < 3.5,
    `expected smooth traveling-wave displacement at high uptime (< 3.5px/frame), got ${maxDispJump.toFixed(2)}px`
  );

  // Extreme dt hitch (2.0s frame drop) must be clamped to TAIL_TRAVEL_MAX_DT (0.05s)
  const hitchedPhase = advanceTailTravelPhase(0, 2.0, 1.0);
  const expectedMaxHitch = (TAIL_TRAVEL_BASE_FREQ + TAIL_TRAVEL_BOOST_FREQ) * 0.05 + 1e-6;
  assert.ok(
    hitchedPhase <= expectedMaxHitch,
    `expected extreme dt hitch to clamp phase step <= ${expectedMaxHitch.toFixed(4)}, got ${hitchedPhase.toFixed(4)}`
  );

  // Extreme inputs must clamp perpendicular displacement and root rotation within safe bounds
  evalTailDeformOffsets(1.0, 3.0, 2.0, -2.0, 1.0, 1.0, 0, true, out);
  assert.ok(
    Math.abs(out[0]) <= TAIL_MAX_DISP_PERP_PX + 1e-6,
    `expected dispPerp clamped within ±${TAIL_MAX_DISP_PERP_PX}, got ${out[0]}`
  );
  assert.ok(
    Math.abs(out[2]) <= TAIL_MAX_ROT_RAD + 1e-6,
    `expected rotBase clamped within ±${TAIL_MAX_ROT_RAD}, got ${out[2]}`
  );
});

test('chat focus suppresses sleep, startles sleeping pet awake, resets idle timer on blur/close, preserves sleep settings and chat states', () => {
  const stepCtx = (nowMs, dt = 0.05) => ({
    dt,
    nowMs,
    externalFaceActive: false,
    audioActive: false,
    cursorFollowEnabled: true,
  });

  // 1. Staying focused past drowsyStartSec + SLEEP_FULL_OFFSET_SEC never sleeps or spawns zzz
  const focusCtrl = new PetInteractionController(0, () => 0.5);
  assert.equal(focusCtrl.isChatFocused(), false);
  focusCtrl.setChatFocused(true, 1000);
  assert.equal(focusCtrl.isChatFocused(), true);

  let sawZzzWhileFocused = false;
  let lastFocusedRes;
  for (let ms = 1100; ms <= 45000; ms += 100) {
    lastFocusedRes = focusCtrl.step(createDefaultParams(), stepCtx(ms));
    if (lastFocusedRes.spawns.some((s) => s.kind === 'zzz')) {
      sawZzzWhileFocused = true;
    }
    assert.equal(lastFocusedRes.motion.eyeTightClose, 0, 'chat focus must keep eyeTightClose === 0');
  }
  assert.equal(focusCtrl.isCurrentlySleeping(), false);
  assert.equal(lastFocusedRes.stateLabel, 'idle');
  assert.equal(sawZzzWhileFocused, false);

  // 3. Releasing focus after long session does NOT immediately sleep, then sleeps normally after drowsyStartSec
  focusCtrl.setChatFocused(false, 45000);
  assert.equal(focusCtrl.isChatFocused(), false);

  let afterBlur1s;
  let afterBlur20s;
  let afterBlur26s;
  let afterBlur36s;
  for (let ms = 45100; ms <= 81000; ms += 100) {
    const res = focusCtrl.step(createDefaultParams(), stepCtx(ms));
    assert.equal(res.motion.eyeTightClose, 0);
    if (ms === 46000) afterBlur1s = res;
    if (ms === 65000) afterBlur20s = res;
    if (ms === 71000) afterBlur26s = res;
    if (ms === 81000) afterBlur36s = res;
  }
  assert.equal(afterBlur1s.stateLabel, 'idle', 'blur/close must not trigger instant sleep');
  assert.equal(afterBlur20s.stateLabel, 'idle', 'pet stays awake before drowsyStartSec (22s)');
  assert.equal(afterBlur26s.stateLabel, 'drowsy', 'pet enters drowsy after drowsyStartSec');
  assert.equal(afterBlur36s.stateLabel, 'sleeping', 'pet enters sleeping after drowsyStartSec + 10s');
  assert.equal(focusCtrl.isCurrentlySleeping(), true);

  // 2. Transitioning false -> true while sleeping startles awake (waking + excl particle)
  focusCtrl.setChatFocused(true, 81100);
  assert.equal(focusCtrl.isChatFocused(), true);
  let sawExclOnWake = false;
  let sawWakingState = false;
  let settledWakeRes;
  for (let i = 1; i <= 25; i++) {
    const res = focusCtrl.step(createDefaultParams(), stepCtx(81100 + i * 40, 0.04));
    if (res.spawns.some((s) => s.kind === 'excl')) sawExclOnWake = true;
    if (res.stateLabel === 'waking') sawWakingState = true;
    assert.equal(res.motion.eyeTightClose, 0, 'waking from chat focus must keep eyeTightClose === 0');
    settledWakeRes = res;
  }
  assert.equal(sawWakingState, true, 'expected waking state on chat focus while sleeping');
  assert.equal(sawExclOnWake, true, 'expected excl particle on chat focus wake-up');
  assert.equal(focusCtrl.isCurrentlySleeping(), false);
  assert.equal(settledWakeRes.stateLabel, 'idle');

  // reset() clears chatFocused back to false
  focusCtrl.reset(90000);
  assert.equal(focusCtrl.isChatFocused(), false);

  // 4. Consistency with sleepEnabled = false and drowsyStartSeconds updates
  const settingsCtrl = new PetInteractionController(0, () => 0.5);
  settingsCtrl.setSleepSettings({ enabled: false, drowsyStartSeconds: 10 }, 0);
  settingsCtrl.setChatFocused(true, 1000);
  settingsCtrl.setChatFocused(false, 2000);
  let disabledRes;
  for (let ms = 2100; ms <= 30000; ms += 100) {
    disabledRes = settingsCtrl.step(createDefaultParams(), stepCtx(ms));
  }
  assert.equal(settingsCtrl.isCurrentlySleeping(), false);
  assert.equal(disabledRes.stateLabel, 'idle');

  // Re-enable with 10s threshold while chat is focused: stays awake while focused, sleeps after blur
  settingsCtrl.setChatFocused(true, 30000);
  settingsCtrl.setSleepSettings({ enabled: true, drowsyStartSeconds: 10 }, 30000);
  for (let ms = 30100; ms <= 55000; ms += 100) {
    const res = settingsCtrl.step(createDefaultParams(), stepCtx(ms));
    assert.equal(res.stateLabel, 'idle', 'focused chat must stay awake even with 10s drowsy threshold');
  }
  settingsCtrl.setChatFocused(false, 55000);
  let customAt9s;
  let customAt15s;
  let customAt23s;
  for (let ms = 55100; ms <= 78000; ms += 100) {
    const res = settingsCtrl.step(createDefaultParams(), stepCtx(ms));
    if (ms === 64000) customAt9s = res;
    if (ms === 70000) customAt15s = res;
    if (ms === 78000) customAt23s = res;
  }
  assert.equal(customAt9s.stateLabel, 'idle');
  assert.equal(customAt15s.stateLabel, 'drowsy');
  assert.equal(customAt23s.stateLabel, 'sleeping');

  // 5. Toggling chatFocused preserves active chatThinking and chatEmotion without disturbing eyeTightClose
  const chatStateCtrl = new PetInteractionController(0, () => 0.5);
  chatStateCtrl.setChatFocused(true, 1000);
  chatStateCtrl.setChatThinking(true, 1000);
  for (let i = 1; i <= 15; i++) {
    const res = chatStateCtrl.step(createDefaultParams(), stepCtx(1000 + i * 40, 0.04));
    assert.equal(res.motion.eyeTightClose, 0);
  }
  assert.equal(chatStateCtrl.isChatThinking(), true);
  chatStateCtrl.setChatFocused(false, 1650);
  assert.equal(chatStateCtrl.isChatThinking(), true, 'blur must not clear active chatThinking');
  chatStateCtrl.setChatFocused(true, 1700);
  assert.equal(chatStateCtrl.isChatThinking(), true, 'refocus must not clear active chatThinking');

  chatStateCtrl.setChatThinking(false, 2000);
  assert.equal(chatStateCtrl.triggerChatEmotion('happy', 0.9, 2000), true);
  for (let i = 1; i <= 10; i++) {
    const res = chatStateCtrl.step(createDefaultParams(), stepCtx(2000 + i * 40, 0.04));
    assert.equal(res.motion.eyeTightClose, 0);
  }
  chatStateCtrl.setChatFocused(false, 2450);
  assert.equal(chatStateCtrl.getActiveChatEmotion(), 'happy', 'blur must not clear active chatEmotion');
  chatStateCtrl.setChatFocused(true, 2500);
  assert.equal(chatStateCtrl.getActiveChatEmotion(), 'happy', 'refocus must not clear active chatEmotion');
  const emotionStep = chatStateCtrl.step(createDefaultParams(), stepCtx(2540, 0.04));
  assert.equal(emotionStep.stateLabel, 'emotion');
  assert.equal(emotionStep.motion.eyeTightClose, 0);
});

test('triggerInputNod respects 750ms reply-nod cooldown and coexists cleanly with chatEmotion and text lip-sync', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);

  // 1. Reply nod enforces 750ms cooldown against subsequent typing nods
  assert.equal(ctrl.triggerChatReplyNod(1000), true);
  for (let i = 1; i <= 32; i++) {
    ctrl.step(createDefaultParams(), {
      dt: 0.02,
      nowMs: 1000 + i * 20,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  // Reply nod (0.56s) has finished at 1640ms, but 750ms cooldown lasts until 1750ms
  assert.equal(ctrl.isCurrentlyNodding(), false);
  assert.equal(ctrl.triggerInputNod('key', 1700), false);
  assert.equal(ctrl.triggerInputNod('key', 1749), false);

  // Once 750ms has elapsed, key nod triggers normally
  assert.equal(ctrl.triggerInputNod('key', 1750), true);
  assert.equal(ctrl.isCurrentlyNodding(), true);
  for (let i = 1; i <= 30; i++) {
    ctrl.step(createDefaultParams(), {
      dt: 0.02,
      nowMs: 1750 + i * 20,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isCurrentlyNodding(), false);

  // 2. Typing nod during active chatEmotion + text lip-sync (audioActive: true)
  //    preserves chatEmotion, leaves mouth lip-sync undisturbed, and clamps ParamAngleY safely
  for (const emotion of ['happy', 'troubled']) {
    const emoCtrl = new PetInteractionController(0, () => 0.5);
    assert.equal(emoCtrl.triggerChatReplyNod(5000), true);
    assert.equal(emoCtrl.triggerChatEmotion(emotion, 0.9, 5000), true);

    // Advance 800ms (past 750ms reply cooldown, well inside 3.6-4.4s chatEmotion hold)
    for (let i = 1; i <= 20; i++) {
      emoCtrl.step(createDefaultParams(), {
        dt: 0.04,
        nowMs: 5000 + i * 40,
        externalFaceActive: false,
        audioActive: true,
        cursorFollowEnabled: true,
      });
    }
    assert.equal(emoCtrl.getActiveChatEmotion(), emotion);
    assert.equal(emoCtrl.isCurrentlyNodding(), false);

    // Baseline ParamAngleY from emotion alone before typing nod
    const baselineParams = createDefaultParams();
    emoCtrl.step(baselineParams, {
      dt: 0.02,
      nowMs: 5820,
      externalFaceActive: false,
      audioActive: true,
      cursorFollowEnabled: true,
    });

    assert.equal(emoCtrl.triggerInputNod('key', 5840), true);
    let minAngleY = Infinity;
    for (let i = 1; i <= 26; i++) {
      const p = createDefaultParams();
      // Simulated text lip-sync mouth parameters
      p.ParamMouthOpenY = 0.65;
      p.ParamMouthForm = 0.3;
      p.ParamMouthFunnel = 0.2;
      p.ParamMouthPucker = 0.1;
      const res = emoCtrl.step(p, {
        dt: 0.02,
        nowMs: 5840 + i * 20,
        externalFaceActive: false,
        audioActive: true,
        cursorFollowEnabled: true,
      });
      assert.equal(
        emoCtrl.getActiveChatEmotion(),
        emotion,
        `triggerInputNod must not clear active ${emotion} chatEmotion`
      );
      assert.equal(res.stateLabel, 'emotion');
      assert.ok(
        p.ParamAngleY >= -30 && p.ParamAngleY <= 30,
        `ParamAngleY must stay clamped within [-30, 30], got ${p.ParamAngleY}`
      );
      assert.equal(p.ParamMouthOpenY, 0.65, 'text lip-sync ParamMouthOpenY must remain undisturbed');
      assert.equal(p.ParamMouthForm, 0.3, 'text lip-sync ParamMouthForm must remain undisturbed');
      assert.equal(p.ParamMouthFunnel, 0.2, 'text lip-sync ParamMouthFunnel must remain undisturbed');
      assert.equal(p.ParamMouthPucker, 0.1, 'text lip-sync ParamMouthPucker must remain undisturbed');
      minAngleY = Math.min(minAngleY, p.ParamAngleY);
    }

    assert.ok(
      minAngleY < baselineParams.ParamAngleY - 12,
      `expected visible downward nod dip during ${emotion} (min=${minAngleY}, baseline=${baselineParams.ParamAngleY})`
    );
  }
});
