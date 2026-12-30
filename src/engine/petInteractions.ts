import type { ParamValues } from '../types/live2d';
import { sampleSmoothNoise1D } from './organicMotion.ts';
import type { PhysicsExternalForces } from './physics';
import type { PetMotionState } from './webglRenderer';

export type PetHitZone = 'head' | 'body';

export type PetInputNodKind = 'key' | 'click';

export interface PetInputNodOptions {
  allowNod?: boolean;
}

export type PetClickReactionKind =
  | 'head-happy'
  | 'head-starry'
  | 'body-shy'
  | 'body-wink';

export type PetChatEmotion =
  | 'neutral'
  | 'happy'
  | 'shy'
  | 'surprised'
  | 'troubled'
  | 'smug';

export const PET_CHAT_EMOTIONS: readonly PetChatEmotion[] = [
  'neutral',
  'happy',
  'shy',
  'surprised',
  'troubled',
  'smug',
];

const PET_CHAT_EMOTION_SET: ReadonlySet<string> = new Set(PET_CHAT_EMOTIONS);
const DEFAULT_CHAT_EMOTION_INTENSITY = 0.85;

export function normalizePetChatEmotion(value: unknown): PetChatEmotion {
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (PET_CHAT_EMOTION_SET.has(trimmed)) {
      return trimmed as PetChatEmotion;
    }
  }
  return 'neutral';
}

export type PetParticleKind = 'heart' | 'star' | 'note' | 'zzz' | 'sweat' | 'excl';

export interface PetParticleSpawn {
  kind: PetParticleKind;
  anchor: 'head' | 'head-top' | 'click';
  offsetX?: number;
  offsetY?: number;
  clientX?: number;
  clientY?: number;
  count?: number;
}

export interface PetInteractionStepContext {
  dt: number;
  nowMs: number;
  /** True when webcam face tracking or remote studio live frame is actively driving the face */
  externalFaceActive: boolean;
  /** True when mic audio lip-sync or speech is actively driving the mouth */
  audioActive: boolean;
  /** True when cursor follow is active (vs manual/demo) */
  cursorFollowEnabled: boolean;
}

export interface PetInteractionStepResult {
  motion: PetMotionState;
  physicsForces: PhysicsExternalForces;
  allowAutoBlink: boolean;
  spawns: PetParticleSpawn[];
  stateLabel:
    | 'idle'
    | 'click'
    | 'petting'
    | 'thinking'
    | 'emotion'
    | 'drowsy'
    | 'sleeping'
    | 'waking'
    | 'dragging';
}

interface RubSample {
  x: number;
  y: number;
  t: number;
}

const HEAD_CLICK_VARIANTS: readonly PetClickReactionKind[] = ['head-happy', 'head-starry'];
const BODY_CLICK_VARIANTS: readonly PetClickReactionKind[] = ['body-shy', 'body-wink'];

export const DEFAULT_SLEEP_ENABLED = true;
export const DEFAULT_SLEEP_DROWSY_START_SEC = 22;
export const MIN_SLEEP_DROWSY_START_SEC = 10;
export const MAX_SLEEP_DROWSY_START_SEC = 60;
export const SLEEP_FULL_OFFSET_SEC = 10;

export const SLEEP_NOD_AMPLITUDE_SCALE = 0.4;
export const SLEEP_NOD_IMPULSE_SCALE = 0.38;
export const SLEEP_NOD_DURATION_SEC = 0.64;
export const TYPING_WAKE_MIN_INTERVAL_MS = 180;
export const TYPING_WAKE_WINDOW_MS = 3000;
export const TYPING_WAKE_THRESHOLD = 5;
export const TYPING_WAKE_NOD_COOLDOWN_MS = 750;

export interface PetInteractionSleepSettings {
  enabled: boolean;
  drowsyStartSeconds: number;
}

export interface PetInteractionSleepPatch {
  enabled?: boolean;
  drowsyStartSeconds?: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Classifies whether a model-space Y coordinate is in the head zone or body zone.
 * Uses the rig manifest's neckPivotY so it works cleanly across all characters.
 */
export function classifyPetHitZone(modelY: number, neckPivotY: number): PetHitZone {
  return modelY <= neckPivotY + 26 ? 'head' : 'body';
}

/**
 * Checks whether a model-space point is within the generous head-patting region
 * around the character's head/hair.
 */
export function isModelPointInHeadPatZone(
  modelX: number,
  modelY: number,
  headPivot: readonly [number, number],
  neckPivot: readonly [number, number],
  canvasWidth: number
): boolean {
  const headCenterX = headPivot[0];
  const halfWidth = Math.max(130, canvasWidth * 0.2);
  const topY = Math.max(0, headPivot[1] - 255);
  const bottomY = neckPivot[1] + 10;
  return (
    Math.abs(modelX - headCenterX) <= halfWidth &&
    modelY >= topY &&
    modelY <= bottomY
  );
}

export class PetInteractionController {
  // Click reaction state
  private clickKind: PetClickReactionKind | null = null;
  private clickElapsed = 0;
  private clickDuration = 2.5;
  private headClickIndex = 0;
  private bodyClickIndex = 0;

  // Hop / landing squash state
  private hopPhase = -1; // -1 = inactive, 0..hopDuration
  private hopDuration = 0.56;
  private hopLandingImpulseFired = false;
  private landingSquashPhase = -1; // separate landing bounce after drag release
  private landingSquashDuration = 0.32;

  // Head-patting state
  private rubSamples: RubSample[] = [];
  private pettingActiveUntilMs = 0;
  private petBlend = 0;
  private petInputDrive = 0;
  private petSwayPos = 0;
  private petSwayVel = 0;
  private petNuzzleSign: -1 | 1 = 1;
  private petElapsed = 0;
  private lastRubMoveMs = -Infinity;
  private petParticleTimer = 0;

  // Idle / sleep / wake state
  private sleepEnabled = DEFAULT_SLEEP_ENABLED;
  private drowsyStartSec = DEFAULT_SLEEP_DROWSY_START_SEC;
  private lastActivityMs = 0;
  private sleepBlend = 0;
  private zzzTimer = 0;
  private wakeElapsed = -1;
  private wakeDuration = 0.45;
  private sleepTime = 0;

  // Alive idle micro-animations
  private earTwitchTimer = 3.2;
  private earTwitchElapsed = -1;
  private earTwitchSide: -1 | 1 = 1;
  private swayCooldown = 7.5;
  private swayElapsed = -1;
  private swayDuration = 3.8;
  private idleDriftTime = 0;
  private idleDriftBlend = 0;
  private idleCalmElapsed = 0;

  // Chat thinking state
  private chatThinking = false;
  private chatThinkingBlend = 0;
  private chatThinkingTime = 0;

  // Chat window focus state (suppresses sleep while user interacts with chat)
  private chatFocused = false;

  // Local TTS playback state (suppresses sleep while speaking)
  private ttsSpeaking = false;

  // Chat reply emotion expression state
  private chatEmotion: Exclude<PetChatEmotion, 'neutral'> | null = null;
  private chatEmotionElapsed = 0;
  private chatEmotionDuration = 4.0;
  private chatEmotionIntensity = 0;
  private chatEmotionParticlePending = false;

  // Global input-reactive nodding state
  private nodElapsed = -1;
  private nodDuration = 0.52;
  private nodCooldownUntilMs = 0;
  private nodAmplitude = 1;
  private nodPitchDepth = 22.0;
  private nodBodyDepth = 5.2;
  private nodOffsetDepth = 7.5;
  private nodTiltDeg = 3.2;
  private nodTiltSign: -1 | 1 = 1;
  private nodSleepScale = 1;
  private sleepKeyTimestamps: number[] = [];
  private lastSleepKeyAcceptedMs = -Infinity;

  // Drag / picked-up flail state
  private isDragging = false;
  private dragBlend = 0;
  private dragElapsed = 0;
  private dragParticleTimer = 0;
  private lastDragScreenX = 0;
  private lastDragScreenY = 0;
  private lastDragSampleMs = 0;
  private dragVelX = 0;
  private dragVelY = 0;
  private dragSwingPos = 0;
  private dragSwingVel = 0;

  // Pending one-shot physics impulses
  private pendingLateralImpulse = 0;
  private pendingVerticalImpulse = 0;

  // Pending particle spawns queued by event handlers
  private queuedSpawns: PetParticleSpawn[] = [];

  private rng: () => number;

  constructor(initialNowMs = 0, rng: () => number = Math.random) {
    this.lastActivityMs = initialNowMs;
    this.rng = rng;
  }

  public reset(nowMs = 0): void {
    this.clickKind = null;
    this.clickElapsed = 0;
    this.hopPhase = -1;
    this.landingSquashPhase = -1;
    this.rubSamples = [];
    this.pettingActiveUntilMs = 0;
    this.petBlend = 0;
    this.petInputDrive = 0;
    this.petSwayPos = 0;
    this.petSwayVel = 0;
    this.petNuzzleSign = 1;
    this.petElapsed = 0;
    this.lastRubMoveMs = -Infinity;
    this.lastActivityMs = nowMs;
    this.sleepBlend = 0;
    this.wakeElapsed = -1;
    this.isDragging = false;
    this.dragBlend = 0;
    this.dragElapsed = 0;
    this.dragVelX = 0;
    this.dragVelY = 0;
    this.dragSwingPos = 0;
    this.dragSwingVel = 0;
    this.pendingLateralImpulse = 0;
    this.pendingVerticalImpulse = 0;
    this.nodElapsed = -1;
    this.nodCooldownUntilMs = nowMs;
    this.nodAmplitude = 1;
    this.nodSleepScale = 1;
    this.resetSleepKeyHistory();
    this.chatThinking = false;
    this.chatThinkingBlend = 0;
    this.chatThinkingTime = 0;
    this.chatFocused = false;
    this.ttsSpeaking = false;
    this.idleDriftTime = 0;
    this.idleDriftBlend = 0;
    this.idleCalmElapsed = 0;
    this.clearChatEmotion();
    this.queuedSpawns = [];
  }

  public getSleepSettings(): PetInteractionSleepSettings {
    return {
      enabled: this.sleepEnabled,
      drowsyStartSeconds: this.drowsyStartSec,
    };
  }

  public setSleepSettings(
    patch: PetInteractionSleepPatch | null | undefined,
    nowMs?: number
  ): PetInteractionSleepSettings {
    if (!patch || typeof patch !== 'object') {
      return this.getSleepSettings();
    }
    const prevEnabled = this.sleepEnabled;
    if (typeof patch.enabled === 'boolean') {
      this.sleepEnabled = patch.enabled;
    }
    if (typeof patch.drowsyStartSeconds === 'number' && Number.isFinite(patch.drowsyStartSeconds)) {
      this.drowsyStartSec = clamp(
        Math.round(patch.drowsyStartSeconds),
        MIN_SLEEP_DROWSY_START_SEC,
        MAX_SLEEP_DROWSY_START_SEC
      );
    }
    if (
      typeof nowMs === 'number' &&
      Number.isFinite(nowMs) &&
      (!this.sleepEnabled || (!prevEnabled && this.sleepEnabled))
    ) {
      this.lastActivityMs = Math.max(this.lastActivityMs, nowMs);
    }
    return this.getSleepSettings();
  }

  private resetSleepKeyHistory(): void {
    this.sleepKeyTimestamps.length = 0;
    this.lastSleepKeyAcceptedMs = -Infinity;
  }

  public recordActivity(nowMs: number, trigger: 'move' | 'click' | 'drag' = 'move'): void {
    this.lastActivityMs = nowMs;
    this.resetSleepKeyHistory();
    if (this.sleepBlend > 0.28 && trigger !== 'drag' && this.wakeElapsed < 0) {
      this.wakeElapsed = 0;
      this.pendingVerticalImpulse += 22;
      this.queuedSpawns.push({
        kind: 'excl',
        anchor: 'head-top',
        offsetX: 28,
        offsetY: -8,
        count: 1,
      });
    }
  }

  public triggerClick(zone: PetHitZone, nowMs: number, clientX?: number, clientY?: number): PetClickReactionKind {
    this.recordActivity(nowMs, 'click');
    this.pettingActiveUntilMs = 0;
    this.nodElapsed = -1;
    this.clearChatEmotion();

    let kind: PetClickReactionKind;
    if (zone === 'head') {
      kind = HEAD_CLICK_VARIANTS[this.headClickIndex % HEAD_CLICK_VARIANTS.length];
      this.headClickIndex++;
    } else {
      kind = BODY_CLICK_VARIANTS[this.bodyClickIndex % BODY_CLICK_VARIANTS.length];
      this.bodyClickIndex++;
    }

    this.clickKind = kind;
    this.clickElapsed = 0;
    this.clickDuration = 2.55;

    // Trigger cute little hop + landing squash
    this.hopPhase = 0;
    this.hopLandingImpulseFired = false;
    this.pendingVerticalImpulse -= 16;

    // Emit celebratory burst of hearts / stars / notes
    if (zone === 'head') {
      this.queuedSpawns.push(
        { kind: 'heart', anchor: 'click', clientX, clientY, count: 2 },
        { kind: 'star', anchor: 'click', clientX, clientY, count: 2 },
        { kind: 'note', anchor: 'head', count: 1 }
      );
    } else {
      this.queuedSpawns.push(
        { kind: kind === 'body-shy' ? 'heart' : 'star', anchor: 'click', clientX, clientY, count: 3 },
        { kind: 'note', anchor: 'click', clientX, clientY, count: 2 }
      );
    }

    return kind;
  }

  public recordHeadHoverMove(
    clientX: number,
    clientY: number,
    inHeadZone: boolean,
    nowMs: number
  ): boolean {
    if (this.isDragging) return false;

    if (!inHeadZone) {
      // Clear stale rub strokes if cursor leaves the head area
      if (this.rubSamples.length > 0 && nowMs - this.rubSamples[this.rubSamples.length - 1].t > 240) {
        this.rubSamples.length = 0;
      }
      return this.pettingActiveUntilMs > nowMs;
    }

    const prev = this.rubSamples[this.rubSamples.length - 1];
    if (prev) {
      const dx = clientX - prev.x;
      const dy = clientY - prev.y;
      const dtMs = nowMs - prev.t;
      if (Math.hypot(dx, dy) < 2 || dtMs < 6) {
        return this.pettingActiveUntilMs > nowMs;
      }
      const dtSec = clamp(dtMs / 1000, 0.008, 0.12);
      const vx = clamp(dx / dtSec, -1200, 1200);
      const normVel = Math.tanh(vx / 340);
      const alpha = 1 - Math.exp(-14.0 * dtSec);
      this.petInputDrive = lerp(this.petInputDrive, normVel, alpha);
      this.lastRubMoveMs = nowMs;
    }

    this.rubSamples.push({ x: clientX, y: clientY, t: nowMs });
    // Keep last 950ms of samples
    const cutoff = nowMs - 950;
    while (this.rubSamples.length > 0 && this.rubSamples[0].t < cutoff) {
      this.rubSamples.shift();
    }

    // Measure horizontal rubbing strokes & left-right reversals
    let totalAbsDx = 0;
    let totalAbsDy = 0;
    let reversals = 0;
    let lastDir = 0;
    let segAccum = 0;

    for (let i = 1; i < this.rubSamples.length; i++) {
      const dx = this.rubSamples[i].x - this.rubSamples[i - 1].x;
      const dy = this.rubSamples[i].y - this.rubSamples[i - 1].y;
      totalAbsDx += Math.abs(dx);
      totalAbsDy += Math.abs(dy);

      if (Math.abs(dx) >= 1.5) {
        const dir = dx > 0 ? 1 : -1;
        if (lastDir === 0) {
          lastDir = dir;
          segAccum = Math.abs(dx);
        } else if (dir === lastDir) {
          segAccum += Math.abs(dx);
        } else if (segAccum >= 8) {
          reversals++;
          lastDir = dir;
          segAccum = Math.abs(dx);
        }
      }
    }

    const horizontalDominant = totalAbsDx > totalAbsDy * 0.85;
    if (horizontalDominant && ((reversals >= 2 && totalAbsDx >= 34) || (reversals >= 1 && totalAbsDx >= 52))) {
      const wasPetting = this.pettingActiveUntilMs > nowMs;
      this.pettingActiveUntilMs = nowMs + 1050;
      this.lastActivityMs = nowMs;
      if (!wasPetting) {
        this.queuedSpawns.push(
          { kind: 'heart', anchor: 'head', count: 2 },
          { kind: 'note', anchor: 'head', count: 1 }
        );
        this.petParticleTimer = 0.22;
      }
      return true;
    }

    return this.pettingActiveUntilMs > nowMs;
  }

  public beginDrag(screenX: number, screenY: number, nowMs: number): void {
    this.isDragging = true;
    this.dragElapsed = 0;
    this.dragParticleTimer = 0.08;
    this.lastDragScreenX = screenX;
    this.lastDragScreenY = screenY;
    this.lastDragSampleMs = nowMs;
    this.dragVelX = 0;
    this.dragVelY = 0;
    this.lastActivityMs = nowMs;
    this.clickKind = null;
    this.pettingActiveUntilMs = 0;
    this.nodElapsed = -1;
    this.clearChatEmotion();
    this.hopPhase = -1;
    this.landingSquashPhase = -1;
    this.sleepBlend = 0;
    this.wakeElapsed = -1;
    this.pendingVerticalImpulse -= 18;
    this.queuedSpawns.push(
      { kind: 'excl', anchor: 'head-top', offsetX: 30, offsetY: -6, count: 1 },
      { kind: 'sweat', anchor: 'head-top', offsetX: -32, offsetY: 6, count: 1 }
    );
  }

  public updateDragScreenPosition(screenX: number, screenY: number, nowMs: number): void {
    if (!this.isDragging) return;
    this.lastActivityMs = nowMs;
    const dtMs = nowMs - this.lastDragSampleMs;
    if (dtMs < 4) return;
    const dtSec = Math.min(0.1, dtMs / 1000);
    const instVx = clamp((screenX - this.lastDragScreenX) / dtSec, -2600, 2600);
    const instVy = clamp((screenY - this.lastDragScreenY) / dtSec, -2600, 2600);

    const alpha = 1 - Math.exp(-16 * dtSec);
    this.dragVelX = lerp(this.dragVelX, instVx, alpha);
    this.dragVelY = lerp(this.dragVelY, instVy, alpha);
    this.lastDragScreenX = screenX;
    this.lastDragScreenY = screenY;
    this.lastDragSampleMs = nowMs;
  }

  public endDrag(nowMs: number): void {
    if (!this.isDragging) return;
    this.isDragging = false;
    this.lastActivityMs = nowMs;
    this.landingSquashPhase = 0;
    this.pendingVerticalImpulse += 34;
    this.pendingLateralImpulse += clamp(-this.dragVelX * 0.014, -22, 22);
    this.dragVelX *= 0.25;
    this.dragVelY *= 0.25;
  }

  public isCurrentlyDragging(): boolean {
    return this.isDragging;
  }

  public isCurrentlySleeping(): boolean {
    return this.sleepBlend > 0.35;
  }

  public isCurrentlyPetting(nowMs: number): boolean {
    return this.pettingActiveUntilMs > nowMs || this.petBlend > 0.15;
  }

  public getPetBlend(): number {
    return this.petBlend;
  }

  public isCurrentlyNodding(): boolean {
    return this.nodElapsed >= 0;
  }

  public isChatThinking(): boolean {
    return this.chatThinking || this.chatThinkingBlend > 0.15;
  }

  public isChatFocused(): boolean {
    return this.chatFocused;
  }

  public isTtsSpeaking(): boolean {
    return this.ttsSpeaking;
  }

  /**
   * Track whether local TTS is actively synthesizing or speaking.
   * Suppresses idle sleep transitions during playback and refreshes the idle timer when playback ends.
   */
  public setTtsSpeaking(speaking: boolean, nowMs?: number): void {
    const prev = this.ttsSpeaking;
    const next = Boolean(speaking);
    this.ttsSpeaking = next;
    const hasNow = typeof nowMs === 'number' && Number.isFinite(nowMs);
    const ts = hasNow ? Math.max(this.lastActivityMs, nowMs) : this.lastActivityMs;
    if (next) {
      this.recordActivity(ts, 'move');
    } else if (prev && hasNow) {
      this.recordActivity(ts, 'move');
    }
  }

  /**
   * Track whether the chat overlay window is currently focused.
   * While focused, idle sleep transitions are suppressed.
   * Transitioning from unfocused to focused wakes a sleeping pet with a startled reaction
   * without disturbing ongoing chat thinking or emotion states.
   */
  public setChatFocused(focused: boolean, nowMs?: number): void {
    const prev = this.chatFocused;
    const next = Boolean(focused);
    this.chatFocused = next;
    const hasNow = typeof nowMs === 'number' && Number.isFinite(nowMs);
    const ts = hasNow ? Math.max(this.lastActivityMs, nowMs) : this.lastActivityMs;

    if (!prev && next) {
      if (this.sleepBlend > 0.28 && this.wakeElapsed < 0) {
        this.recordActivity(ts, 'move');
      } else if (hasNow) {
        this.lastActivityMs = ts;
      }
    } else if (hasNow) {
      this.lastActivityMs = ts;
    }
  }

  public getActiveChatEmotion(): PetChatEmotion | null {
    return this.chatEmotion;
  }

  public isChatEmotionActive(): boolean {
    return this.chatEmotion !== null;
  }

  public clearChatEmotion(): void {
    this.chatEmotion = null;
    this.chatEmotionElapsed = 0;
    this.chatEmotionIntensity = 0;
    this.chatEmotionParticlePending = false;
  }

  /**
   * Toggle the chat thinking posture (gentle head tilt + upward gaze).
   * While thinking, sleep transitions are suppressed and an already-sleeping pet wakes naturally.
   */
  public setChatThinking(active: boolean, nowMs?: number): void {
    const next = Boolean(active);
    this.chatThinking = next;
    if (next) {
      this.clearChatEmotion();
      if (typeof nowMs === 'number' && Number.isFinite(nowMs)) {
        this.lastActivityMs = Math.max(this.lastActivityMs, nowMs);
      }
    }
    if (!next) {
      this.chatThinkingTime = 0;
    }
  }

  /**
   * Trigger a chat reply emotion expression (~3.6-4.4s smooth fade-in / hold / fade-out envelope).
   * - 'neutral' clears any lingering chat emotion and acts as a no-op (existing nod + lip-sync only).
   * - Yields to drag / click / petting / wake states and suppresses sleep transitions while active.
   */
  public triggerChatEmotion(
    emotion: PetChatEmotion | string | null | undefined,
    intensity?: number | null,
    nowMs?: number
  ): boolean {
    const normalized = normalizePetChatEmotion(emotion);
    if (typeof nowMs === 'number' && Number.isFinite(nowMs)) {
      this.lastActivityMs = Math.max(this.lastActivityMs, nowMs);
    }

    if (normalized === 'neutral') {
      this.clearChatEmotion();
      return false;
    }

    const effIntensity =
      typeof intensity === 'number' && Number.isFinite(intensity)
        ? clamp(intensity, 0, 1)
        : DEFAULT_CHAT_EMOTION_INTENSITY;

    if (effIntensity <= 0.001) {
      this.clearChatEmotion();
      return false;
    }

    const effectiveNow =
      typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : this.lastActivityMs;
    if (
      this.isDragging ||
      this.dragBlend > 0.05 ||
      this.clickKind !== null ||
      this.pettingActiveUntilMs > effectiveNow ||
      this.petBlend > 0.15 ||
      this.wakeElapsed >= 0
    ) {
      return false;
    }

    this.chatEmotion = normalized;
    this.chatEmotionElapsed = 0;
    this.chatEmotionDuration = lerp(3.6, 4.4, effIntensity);
    this.chatEmotionIntensity = effIntensity;
    this.chatEmotionParticlePending = true;

    if (normalized === 'happy') {
      this.pendingVerticalImpulse -= 8 * effIntensity;
    } else if (normalized === 'surprised') {
      this.pendingVerticalImpulse += 18 * effIntensity;
    }

    return true;
  }

  /**
   * Trigger a warm acknowledgment nod when a chat reply arrives.
   * Coexists cleanly with global input nods and yields to drag / click / petting / wake states.
   */
  public triggerChatReplyNod(nowMs: number): boolean {
    this.lastActivityMs = Math.max(this.lastActivityMs, nowMs);
    if (
      this.isDragging ||
      this.dragBlend > 0.05 ||
      this.clickKind !== null ||
      this.pettingActiveUntilMs > nowMs ||
      this.petBlend > 0.15 ||
      this.wakeElapsed >= 0
    ) {
      return false;
    }

    this.nodElapsed = 0;
    this.nodDuration = 0.56;
    this.nodPitchDepth = 20.0;
    this.nodBodyDepth = 4.8;
    this.nodOffsetDepth = 6.5;
    this.nodTiltSign = this.nodTiltSign === 1 ? -1 : 1;
    this.nodTiltDeg = 3.4 * this.nodTiltSign;
    this.nodAmplitude = 1.0;
    this.nodSleepScale = 1.0;
    this.nodCooldownUntilMs = Math.max(this.nodCooldownUntilMs, nowMs + 750);

    this.pendingVerticalImpulse += 16.0;
    this.pendingLateralImpulse += this.nodTiltSign * 9.0;
    return true;
  }

  /**
   * Handle global typing or mouse clicks:
   * - While awake (sleepBlend <= 0.15): refreshes the idle timer and clears sleepy-typing history
   *   independently of nod cooldown or allowNod.
   * - While drowsy/sleeping (sleepBlend > 0.15): tracks debounced keystrokes in a sliding window
   *   independently of nod cooldown; continuous typing wakes the pet cleanly (with excl if sleepBlend > 0.28)
   *   without colliding with a nod, while brief keystrokes produce a clearer sleepy nod (~40% scale + soft physics).
   * - When allowNod is false: suppresses all nod animations and impulses while preserving idle-timer & wake behavior.
   */
  public triggerInputNod(
    kind: PetInputNodKind,
    nowMs: number,
    options?: PetInputNodOptions
  ): boolean {
    const allowNod = options?.allowNod ?? true;
    const isSleepy = this.sleepBlend > 0.15;

    if (!isSleepy) {
      this.resetSleepKeyHistory();
      this.lastActivityMs = Math.max(this.lastActivityMs, nowMs);
    } else if (kind === 'key') {
      const cutoff = nowMs - TYPING_WAKE_WINDOW_MS;
      while (this.sleepKeyTimestamps.length > 0 && this.sleepKeyTimestamps[0] < cutoff) {
        this.sleepKeyTimestamps.shift();
      }
      if (nowMs - this.lastSleepKeyAcceptedMs >= TYPING_WAKE_MIN_INTERVAL_MS) {
        this.lastSleepKeyAcceptedMs = nowMs;
        this.sleepKeyTimestamps.push(nowMs);
      }
      if (this.sleepKeyTimestamps.length >= TYPING_WAKE_THRESHOLD) {
        this.resetSleepKeyHistory();
        this.nodElapsed = -1;
        this.nodCooldownUntilMs = Math.max(
          this.nodCooldownUntilMs,
          nowMs + TYPING_WAKE_NOD_COOLDOWN_MS
        );
        this.recordActivity(nowMs, 'move');
        return false;
      }
    }

    if (!allowNod) {
      return false;
    }

    if (
      this.isDragging ||
      this.dragBlend > 0.05 ||
      this.clickKind !== null ||
      this.pettingActiveUntilMs > nowMs ||
      this.petBlend > 0.15 ||
      this.wakeElapsed >= 0 ||
      this.chatThinking
    ) {
      return false;
    }

    if (this.nodElapsed >= 0 || nowMs < this.nodCooldownUntilMs) {
      return false;
    }

    const sleepScale = lerp(1.0, SLEEP_NOD_AMPLITUDE_SCALE, this.sleepBlend);

    this.nodElapsed = 0;
    this.nodDuration = isSleepy
      ? SLEEP_NOD_DURATION_SEC
      : kind === 'key'
        ? 0.52
        : 0.46;
    this.nodPitchDepth = kind === 'key' ? 22.0 : 18.5;
    this.nodBodyDepth = kind === 'key' ? 5.2 : 4.2;
    this.nodOffsetDepth = kind === 'key' ? 7.5 : 6.0;
    this.nodTiltSign = this.nodTiltSign === 1 ? -1 : 1;
    this.nodTiltDeg = (kind === 'key' ? 3.2 : 2.6) * this.nodTiltSign;
    this.nodAmplitude = 0.92 + this.rng() * 0.16;
    this.nodSleepScale = sleepScale;

    const cooldownMs = isSleepy ? 1650 + this.rng() * 450 : 900 + this.rng() * 240;
    this.nodCooldownUntilMs = nowMs + cooldownMs;

    // Lively onset impulses while awake, and softer follow-through (~38%) while sleepy
    const impulseScale = lerp(1.0, SLEEP_NOD_IMPULSE_SCALE, this.sleepBlend);
    const amp = this.nodAmplitude * impulseScale;
    this.pendingVerticalImpulse += (kind === 'key' ? 18.0 : 14.5) * amp;
    this.pendingLateralImpulse += this.nodTiltSign * (kind === 'key' ? 10.5 : 8.5) * amp;

    return true;
  }

  public step(
    working: ParamValues,
    ctx: PetInteractionStepContext
  ): PetInteractionStepResult {
    const dt = clamp(ctx.dt, 0.001, 0.05);
    const nowMs = ctx.nowMs;

    const spawns: PetParticleSpawn[] = [];
    if (this.queuedSpawns.length > 0) {
      spawns.push(...this.queuedSpawns);
      this.queuedSpawns.length = 0;
    }

    let offsetX = 0;
    let offsetY = 0;
    let scaleX = 1;
    let scaleY = 1;
    let earTwitchL = 0;
    let earTwitchR = 0;
    let armFlailL = 0;
    let armFlailR = 0;
    let legKickL = 0;
    let legKickR = 0;
    let legFlailBlend = 0;
    let tailWagBoost = 0;
    let eyeTightClose = 0;
    let allowAutoBlink = true;
    let breathSpeedMult = 1;

    let lateralImpulse = this.pendingLateralImpulse;
    let verticalImpulse = this.pendingVerticalImpulse;
    this.pendingLateralImpulse = 0;
    this.pendingVerticalImpulse = 0;

    // ------------------------------------------------------------------
    // 1. Update drag blend & hanging pendulum physics
    // ------------------------------------------------------------------
    const dragTarget = this.isDragging ? 1 : 0;
    const dragRate = this.isDragging ? 18 : 10;
    this.dragBlend = lerp(this.dragBlend, dragTarget, 1 - Math.exp(-dragRate * dt));
    if (!this.isDragging && this.dragBlend < 0.004) {
      this.dragBlend = 0;
    }

    // Decay drag velocity if pointer pauses mid-drag
    if (this.isDragging && nowMs - this.lastDragSampleMs > 45) {
      const decay = Math.exp(-9 * dt);
      this.dragVelX *= decay;
      this.dragVelY *= decay;
    } else if (!this.isDragging) {
      const decay = Math.exp(-10 * dt);
      this.dragVelX *= decay;
      this.dragVelY *= decay;
    }

    // Spring-damper hanging body swing driven by horizontal drag velocity
    const targetSwing = this.isDragging ? clamp(-this.dragVelX / 1150, -1, 1) : 0;
    const swingAccel = (targetSwing - this.dragSwingPos) * 44 - this.dragSwingVel * 6.8;
    this.dragSwingVel += swingAccel * dt;
    this.dragSwingPos = clamp(this.dragSwingPos + this.dragSwingVel * dt, -1.25, 1.25);

    if (this.dragBlend > 0.004) {
      this.dragElapsed += dt;
      const b = this.dragBlend;
      const t = this.dragElapsed;

      // Arms spread outward & flap at a cute, lively tempo within a rigid-shoulder-safe range (~0.02..0.25 rad)
      const flapL = Math.sin(t * 24.0);
      const flapR = Math.sin(t * 24.0 + 0.85);
      armFlailL = (0.135 + flapL * 0.115) * b;
      armFlailR = (0.135 + flapR * 0.115) * b;
      working.ParamArmL = lerp(working.ParamArmL, 0, b);
      working.ParamArmR = lerp(working.ParamArmR, 0, b);

      // Legs kick alternately (0..1 each, 180° out of phase -> cute バタバタ!)
      const kickWave = Math.sin(t * 25.0);
      legKickR = 0.5 + 0.5 * kickWave;
      legKickL = 0.5 - 0.5 * kickWave;
      legFlailBlend = b;

      // Slight lifted dangle feel + vertical inertia squash/stretch
      const vertStretch = clamp(-this.dragVelY / 3800, -0.05, 0.05) * b;
      offsetY += (-14 + Math.sin(t * 11.0) * 3.5) * b;
      offsetX += this.dragSwingPos * 10 * b;
      scaleX *= 1 - vertStretch * 0.6;
      scaleY *= 1 + vertStretch;

      // Feed horizontal inertia into hair, twintails, skirt & tail physics!
      lateralImpulse += clamp(-this.dragVelX * 0.022, -32, 32) * b;
      verticalImpulse += clamp(this.dragVelY * 0.012, -16, 16) * b;

      // Body & head sway + flustered wiggle
      const wiggle = Math.sin(t * 11.5) * 2.2 * b;
      working.ParamBodyAngleZ = lerp(
        working.ParamBodyAngleZ,
        clamp(this.dragSwingPos * 11.5 + wiggle * 0.5, -12, 12),
        b
      );
      working.ParamBodyAngleX = lerp(
        working.ParamBodyAngleX,
        clamp(this.dragSwingPos * 8.5 + Math.sin(t * 7.8) * 2.8, -15, 15),
        b
      );
      working.ParamBodyAngleY = lerp(
        working.ParamBodyAngleY,
        clamp(2.2 + clamp(-this.dragVelY / 900, -3.5, 3.5), -10, 10),
        b
      );

      // Flustered lifted expression (tightly closed non-smiling eyes, worried brows, "い→あー" mouth)
      allowAutoBlink = false;
      eyeTightClose = b;
      working.ParamAngleX = lerp(working.ParamAngleX, Math.sin(t * 6.2) * 9.5 + this.dragSwingPos * 6, b);
      working.ParamAngleY = lerp(working.ParamAngleY, 3.5 + Math.sin(t * 8.5) * 4.5, b);
      working.ParamAngleZ = lerp(
        working.ParamAngleZ,
        clamp(this.dragSwingPos * 14.0 + Math.sin(t * 11.0) * 4.5, -24, 24),
        b
      );
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0, b);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 0, b);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 0, b);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0, b);
      working.ParamEyeStarry = lerp(working.ParamEyeStarry, 0, b);
      working.ParamEyeBallX = lerp(working.ParamEyeBallX, 0, b);
      working.ParamEyeBallY = lerp(working.ParamEyeBallY, 0, b);

      // Worried / flustered brows (ハの字・困り眉)
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.18, b);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.18, b);
      working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, -0.92, b);
      working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, -0.92, b);
      working.ParamBrowLForm = lerp(working.ParamBrowLForm, -0.28, b);
      working.ParamBrowRForm = lerp(working.ParamBrowRForm, -0.28, b);

      // "い→あー" 1.20s cyclic mouth loop
      if (!ctx.audioActive) {
        const u = (t % 1.2) / 1.2;
        let iToA: number;
        if (u < 0.2) {
          iToA = 0;
        } else if (u < 0.3) {
          iToA = smoothstep(0.2, 0.3, u);
        } else if (u < 0.88) {
          iToA = 1;
        } else {
          iToA = 1 - smoothstep(0.88, 1.0, u);
        }
        const aTremor = iToA * Math.sin(t * 16.0) * 0.04;
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, lerp(0.3, 0.84, iToA) + aTremor, b);
        working.ParamMouthForm = lerp(working.ParamMouthForm, lerp(0.78, -0.15, iToA), b);
        working.ParamMouthFunnel = lerp(working.ParamMouthFunnel, lerp(0.0, 0.18, iToA), b);
        working.ParamMouthPucker = lerp(working.ParamMouthPucker, 0, b);
        working.ParamMouthX = lerp(working.ParamMouthX, 0, b);
      }
      working.ParamCheek = lerp(working.ParamCheek, 0.38, b);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 1.35, b);

      // Panic sweat & exclamation particles above head
      if (this.isDragging) {
        this.dragParticleTimer -= dt;
        if (this.dragParticleTimer <= 0) {
          this.dragParticleTimer = 0.34 + this.rng() * 0.16;
          const isSweat = this.rng() < 0.62;
          spawns.push({
            kind: isSweat ? 'sweat' : 'excl',
            anchor: 'head-top',
            offsetX: (this.rng() < 0.5 ? -1 : 1) * (24 + this.rng() * 26),
            offsetY: -8 + this.rng() * 18,
            count: 1,
          });
        }
      }
    }

    // ------------------------------------------------------------------
    // 2. Hop & Landing Squash-Stretch Envelope (click hop or drag land)
    // ------------------------------------------------------------------
    if (this.hopPhase >= 0) {
      this.hopPhase += dt;
      const t = this.hopPhase;
      if (t >= this.hopDuration) {
        this.hopPhase = -1;
      } else if (t < 0.07) {
        // Quick anticipation crouch
        const p = Math.sin((t / 0.07) * (Math.PI * 0.5));
        scaleX *= 1 + 0.05 * p;
        scaleY *= 1 - 0.055 * p;
        offsetY += 4 * p;
      } else if (t < 0.32) {
        // Upward parabolic jump
        const u = (t - 0.07) / 0.25;
        const arc = Math.sin(u * Math.PI);
        offsetY -= 44 * arc;
        const stretch = Math.sin(u * Math.PI) * 0.055;
        scaleX *= 1 - stretch * 0.8;
        scaleY *= 1 + stretch;
        working.ParamArmL = clamp(working.ParamArmL + 0.35 * arc, -1, 1);
        working.ParamArmR = clamp(working.ParamArmR + 0.35 * arc, -1, 1);
      } else if (t < 0.44) {
        // Crisp landing impact squash + secondary physics bounce
        if (!this.hopLandingImpulseFired) {
          this.hopLandingImpulseFired = true;
          verticalImpulse += 34;
          lateralImpulse += (this.rng() < 0.5 ? -1 : 1) * 9;
        }
        const u = (t - 0.32) / 0.12;
        const impact = Math.sin(u * Math.PI);
        scaleX *= 1 + 0.085 * impact;
        scaleY *= 1 - 0.095 * impact;
        offsetY += 5 * impact;
        working.ParamBodyAngleY = clamp(working.ParamBodyAngleY - 2.4 * impact, -10, 10);
      } else {
        // Gentle elastic rebound
        const u = (t - 0.44) / (this.hopDuration - 0.44);
        const rebound = Math.sin(u * Math.PI) * 0.022;
        scaleX *= 1 - rebound;
        scaleY *= 1 + rebound;
      }
    }

    if (this.landingSquashPhase >= 0) {
      this.landingSquashPhase += dt;
      const t = this.landingSquashPhase;
      if (t >= this.landingSquashDuration) {
        this.landingSquashPhase = -1;
      } else {
        const u = t / this.landingSquashDuration;
        const squash = Math.sin(u * Math.PI) * Math.exp(-u * 1.4);
        scaleX *= 1 + 0.095 * squash;
        scaleY *= 1 - 0.105 * squash;
        offsetY += 6 * squash;
      }
    }

    // ------------------------------------------------------------------
    // 3. Head-patting reaction (narrowed smiling eyes + soft spring sway + fast tail wag)
    // ------------------------------------------------------------------
    const pettingWanted = !this.isDragging && this.pettingActiveUntilMs > nowMs;
    const prevPetBlend = this.petBlend;
    const petRate = pettingWanted ? 7.0 : 3.2;
    this.petBlend = lerp(this.petBlend, pettingWanted ? 1 : 0, 1 - Math.exp(-petRate * dt));
    if (!pettingWanted && this.petBlend < 0.004) {
      this.petBlend = 0;
      this.petInputDrive = 0;
      this.petSwayPos = 0;
      this.petSwayVel = 0;
      this.petElapsed = 0;
    }

    if (prevPetBlend < 0.004 && this.petBlend >= 0.004 && pettingWanted) {
      this.petNuzzleSign = this.petInputDrive >= 0 ? 1 : -1;
      this.petElapsed = 0;
      this.petSwayPos = 0;
      this.petSwayVel = 0;
    }

    if (pettingWanted) {
      if (nowMs - this.lastRubMoveMs > 120) {
        const restTarget = 0.52 * this.petNuzzleSign;
        this.petInputDrive = lerp(this.petInputDrive, restTarget, 1 - Math.exp(-3.2 * dt));
      }
    } else if (this.petBlend > 0) {
      this.petInputDrive = lerp(this.petInputDrive, 0, 1 - Math.exp(-4.0 * dt));
    }

    if (this.petBlend > 0.004 && this.dragBlend < 0.5) {
      this.petElapsed += dt;
      const targetSway = pettingWanted ? this.petInputDrive : 0;
      const swayAccel = (targetSway - this.petSwayPos) * 46.2 - this.petSwayVel * 12.0;
      this.petSwayVel += swayAccel * dt;
      this.petSwayPos = clamp(this.petSwayPos + this.petSwayVel * dt, -1.15, 1.15);

      const b = this.petBlend * (1 - this.dragBlend);
      const poseBlend = smoothstep(0, 1, b);
      tailWagBoost = Math.max(tailWagBoost, b);

      if (!ctx.externalFaceActive) {
        allowAutoBlink = false;
        const microSway = Math.sin(this.petElapsed * 1.9) * 1.6;
        const petAngleZ = this.petSwayPos * 10.5 + microSway;
        const petAngleX = this.petSwayPos * 7.0;
        const petAngleY =
          6.0 + Math.sin(this.petElapsed * 1.5) * 1.4 - Math.abs(this.petSwayPos) * 1.5;

        working.ParamAngleZ = lerp(working.ParamAngleZ, petAngleZ, poseBlend);
        working.ParamAngleX = lerp(working.ParamAngleX, petAngleX, poseBlend);
        working.ParamAngleY = lerp(working.ParamAngleY, petAngleY, poseBlend * 0.92);
        working.ParamBodyAngleZ = lerp(working.ParamBodyAngleZ, petAngleZ * 0.36, poseBlend * 0.88);
        working.ParamBodyAngleX = lerp(working.ParamBodyAngleX, this.petSwayPos * 3.5, poseBlend * 0.82);
        working.ParamBodyAngleY = lerp(working.ParamBodyAngleY, 1.5, poseBlend * 0.78);
        working.ParamEyeBallX = lerp(working.ParamEyeBallX, 0, poseBlend * 0.85);
        working.ParamEyeBallY = lerp(working.ParamEyeBallY, 0, poseBlend * 0.85);

        // Happy narrowed crescent eyes
        working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0.06, b);
        working.ParamEyeROpen = lerp(working.ParamEyeROpen, 0.06, b);
        working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 1.0, b);
        working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 1.0, b);
        working.ParamBrowLY = lerp(working.ParamBrowLY, 0.32, b);
        working.ParamBrowRY = lerp(working.ParamBrowRY, 0.32, b);
        working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, 0.25, b);
        working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, 0.25, b);
        working.ParamCheek = lerp(working.ParamCheek, 0.9, b);
        working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 1.32, b);
        if (!ctx.audioActive) {
          working.ParamMouthForm = lerp(working.ParamMouthForm, 0.95, b);
          working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.14, b);
          working.ParamMouthFunnel = lerp(working.ParamMouthFunnel, 0, b);
          working.ParamMouthPucker = lerp(working.ParamMouthPucker, 0, b);
        }
      }

      if (pettingWanted) {
        this.petParticleTimer -= dt;
        if (this.petParticleTimer <= 0) {
          this.petParticleTimer = 0.25 + this.rng() * 0.14;
          const r = this.rng();
          spawns.push({
            kind: r < 0.5 ? 'heart' : r < 0.8 ? 'star' : 'note',
            anchor: 'head',
            count: 1,
          });
        }
      }
    }

    // ------------------------------------------------------------------
    // 4. Short-click facial expression (2.5s smooth envelope)
    // ------------------------------------------------------------------
    if (this.clickKind && this.dragBlend < 0.5) {
      this.clickElapsed += dt;
      if (this.clickElapsed >= this.clickDuration) {
        this.clickKind = null;
      } else if (!ctx.externalFaceActive) {
        const fadeIn = smoothstep(0, 0.16, this.clickElapsed);
        const fadeOut = 1 - smoothstep(this.clickDuration - 0.42, this.clickDuration, this.clickElapsed);
        const w = fadeIn * fadeOut * (1 - this.dragBlend) * (1 - this.petBlend * 0.7);
        if (w > 0.004) {
          this.applyClickExpression(working, this.clickKind, w, ctx.audioActive);
          if (this.clickKind === 'body-wink' || this.clickKind === 'head-happy') {
            allowAutoBlink = false;
          }
          tailWagBoost = Math.max(tailWagBoost, w * 0.45);
        }
      }
    }

    // ------------------------------------------------------------------
    // 5. Idle Drowsy -> Dozing ("うとうと居眠り") & Startled Wake-up
    // ------------------------------------------------------------------
    if (
      !this.sleepEnabled ||
      this.chatThinking ||
      this.chatEmotion !== null ||
      this.chatFocused ||
      this.ttsSpeaking
    ) {
      this.lastActivityMs = Math.max(this.lastActivityMs, nowMs);
    }

    const canSleep =
      this.sleepEnabled &&
      !this.isDragging &&
      this.dragBlend < 0.05 &&
      !ctx.externalFaceActive &&
      !ctx.audioActive &&
      !this.chatThinking &&
      this.chatEmotion === null &&
      !this.chatFocused &&
      !this.ttsSpeaking &&
      this.clickKind === null &&
      this.petBlend < 0.05;

    const idleSec = Math.max(0, (nowMs - this.lastActivityMs) / 1000);
    const sleepFullSec = this.drowsyStartSec + SLEEP_FULL_OFFSET_SEC;
    const targetSleep = canSleep
      ? smoothstep(this.drowsyStartSec, sleepFullSec, idleSec)
      : 0;
    const sleepRate = targetSleep > this.sleepBlend ? 1.4 : 9.0;
    this.sleepBlend = lerp(this.sleepBlend, targetSleep, 1 - Math.exp(-sleepRate * dt));
    if (this.sleepBlend < 0.004) {
      this.sleepBlend = 0;
      if (this.sleepKeyTimestamps.length > 0) {
        this.resetSleepKeyHistory();
      }
    }

    if (this.sleepBlend > 0.004) {
      this.sleepTime += dt;
      const s = this.sleepBlend;
      breathSpeedMult = lerp(1, 0.62, s);
      allowAutoBlink = s < 0.55;

      // Slow nodding head droop ("首がゆっくりカクンと下がる")
      const nodPhase = (this.sleepTime % 4.6) / 4.6;
      // Slow drift down over 0..0.72, sudden little head-bob catch around 0.75..0.92
      let nodDroop: number;
      if (nodPhase < 0.74) {
        nodDroop = smoothstep(0, 0.74, nodPhase);
      } else {
        nodDroop = 1 - Math.sin(((nodPhase - 0.74) / 0.26) * Math.PI) * 0.34;
      }
      const headPitch = -11.5 - nodDroop * 10.5;
      const headRoll = 6.5 + Math.sin(this.sleepTime * 0.7) * 2.5;

      working.ParamAngleX = lerp(working.ParamAngleX, Math.sin(this.sleepTime * 0.35) * 3.0, s);
      working.ParamAngleY = lerp(working.ParamAngleY, headPitch, s);
      working.ParamAngleZ = lerp(working.ParamAngleZ, headRoll, s);
      working.ParamBodyAngleY = lerp(working.ParamBodyAngleY, -3.2, s * 0.8);
      working.ParamBodyAngleZ = lerp(working.ParamBodyAngleZ, 2.2, s * 0.7);

      // Droopy -> closed sleepy eyes
      const eyeTarget = s > 0.65 ? 0 : lerp(0.55, 0.05, s / 0.65);
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, eyeTarget, s);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, eyeTarget, s);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 0.14, s);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0.14, s);
      working.ParamEyeBallX = lerp(working.ParamEyeBallX, 0, s);
      working.ParamEyeBallY = lerp(working.ParamEyeBallY, -0.35, s);
      working.ParamBrowLY = lerp(working.ParamBrowLY, -0.22, s);
      working.ParamBrowRY = lerp(working.ParamBrowRY, -0.22, s);
      working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, -0.35, s);
      working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, -0.35, s);
      working.ParamMouthOpenY = lerp(
        working.ParamMouthOpenY,
        0.14 + 0.06 * Math.sin(this.sleepTime * 1.15),
        s
      );
      working.ParamMouthForm = lerp(working.ParamMouthForm, -0.1, s);
      working.ParamMouthFunnel = lerp(working.ParamMouthFunnel, 0.36, s);
      working.ParamCheek = lerp(working.ParamCheek, 0.45, s);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 0.32, s);

      // Floating "Zzz" above head once dozing
      if (s > 0.62) {
        this.zzzTimer -= dt;
        if (this.zzzTimer <= 0) {
          this.zzzTimer = 1.25 + this.rng() * 0.35;
          spawns.push({
            kind: 'zzz',
            anchor: 'head-top',
            offsetX: 24 + this.rng() * 14,
            offsetY: -6,
            count: 1,
          });
        }
      }
    } else {
      this.zzzTimer = 0.25;
    }

    // Startled wake-up snap ("ハッと起きる")
    if (this.wakeElapsed >= 0) {
      this.wakeElapsed += dt;
      if (this.wakeElapsed >= this.wakeDuration) {
        this.wakeElapsed = -1;
      } else {
        const u = this.wakeElapsed / this.wakeDuration;
        const env = Math.sin(u * Math.PI);
        if (!ctx.externalFaceActive && this.dragBlend < 0.2) {
          working.ParamEyeLOpen = clamp(Math.max(working.ParamEyeLOpen, 1.16 * env), 0, 1.25);
          working.ParamEyeROpen = clamp(Math.max(working.ParamEyeROpen, 1.16 * env), 0, 1.25);
          working.ParamBrowLY = clamp(working.ParamBrowLY + 0.58 * env, -1, 1);
          working.ParamBrowRY = clamp(working.ParamBrowRY + 0.58 * env, -1, 1);
          working.ParamAngleY = clamp(working.ParamAngleY + 7.5 * env, -30, 30);
        }
        offsetY -= 12 * env;
        scaleX *= 1 - 0.03 * env;
        scaleY *= 1 + 0.035 * env;
      }
    }

    // ------------------------------------------------------------------
    // 5.25. Chat Thinking Pose (gentle head tilt + upward gaze)
    // ------------------------------------------------------------------
    const thinkingWanted =
      this.chatThinking &&
      !this.isDragging &&
      this.dragBlend < 0.25 &&
      this.petBlend < 0.2 &&
      this.clickKind === null;
    const thinkingRate = thinkingWanted ? 5.4 : 6.8;
    this.chatThinkingBlend = lerp(
      this.chatThinkingBlend,
      thinkingWanted ? 1 : 0,
      1 - Math.exp(-thinkingRate * dt)
    );
    if (!thinkingWanted && this.chatThinkingBlend < 0.004) {
      this.chatThinkingBlend = 0;
    }

    if (this.chatThinkingBlend > 0.004) {
      this.chatThinkingTime += dt;
      if (!ctx.externalFaceActive) {
        const tb = this.chatThinkingBlend * (1 - this.dragBlend) * (1 - this.sleepBlend);
        if (tb > 0.004) {
          const t = this.chatThinkingTime;
          const tiltZ = 10.5 + Math.sin(t * 1.15) * 1.8;
          const gazePitch = 6.8 + Math.sin(t * 0.85) * 1.3;
          const eyeY = 0.56 + Math.sin(t * 0.9) * 0.08;
          const eyeX = 0.24 + Math.sin(t * 0.65) * 0.12;

          working.ParamAngleZ = lerp(working.ParamAngleZ, tiltZ, tb * 0.85);
          working.ParamAngleY = lerp(working.ParamAngleY, gazePitch, tb * 0.72);
          working.ParamBodyAngleZ = lerp(working.ParamBodyAngleZ, 3.2 + Math.sin(t * 1.15) * 0.6, tb * 0.55);
          working.ParamEyeBallY = lerp(working.ParamEyeBallY, eyeY, tb * 0.85);
          working.ParamEyeBallX = lerp(working.ParamEyeBallX, eyeX, tb * 0.6);
          working.ParamBrowLY = lerp(working.ParamBrowLY, 0.22, tb * 0.5);
          working.ParamBrowRY = lerp(working.ParamBrowRY, 0.22, tb * 0.5);
          working.ParamCatEarGlow = lerp(
            working.ParamCatEarGlow,
            1.15 + 0.18 * Math.sin(t * 3.0),
            tb * 0.6
          );
        }
      }
    }

    // ------------------------------------------------------------------
    // 5.35. Chat Reply Emotion Expression (3.6-4.4s smooth envelope)
    // ------------------------------------------------------------------
    let chatEmotionWeight = 0;
    if (this.chatEmotion !== null) {
      this.chatEmotionElapsed += dt;
      if (this.chatEmotionElapsed >= this.chatEmotionDuration) {
        this.clearChatEmotion();
      } else if (
        !ctx.externalFaceActive &&
        !this.isDragging &&
        this.dragBlend < 0.5 &&
        this.petBlend < 0.5 &&
        this.clickKind === null &&
        this.wakeElapsed < 0
      ) {
        const fadeIn = smoothstep(0, 0.22, this.chatEmotionElapsed);
        const fadeOut =
          1 -
          smoothstep(
            this.chatEmotionDuration - 0.7,
            this.chatEmotionDuration,
            this.chatEmotionElapsed
          );
        const w =
          fadeIn *
          fadeOut *
          this.chatEmotionIntensity *
          (1 - this.dragBlend) *
          (1 - this.petBlend) *
          (1 - this.chatThinkingBlend);

        if (this.chatEmotionParticlePending) {
          this.chatEmotionParticlePending = false;
          this.emitChatEmotionParticles(this.chatEmotion, this.chatEmotionIntensity, spawns);
        }

        if (w > 0.004) {
          chatEmotionWeight = w;
          const outcome = this.applyChatEmotionExpression(
            working,
            this.chatEmotion,
            w,
            this.chatEmotionElapsed,
            ctx.audioActive
          );
          if (outcome.suppressAutoBlink) {
            allowAutoBlink = false;
          }
          if (outcome.tailWagBoost > 0) {
            tailWagBoost = Math.max(tailWagBoost, outcome.tailWagBoost);
          }
          if (outcome.offsetY !== 0) {
            offsetY += outcome.offsetY;
          }
          if (outcome.earTwitchL !== 0) {
            earTwitchL += outcome.earTwitchL;
          }
          if (outcome.earTwitchR !== 0) {
            earTwitchR += outcome.earTwitchR;
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // 5.5. Global Input-Reactive Nodding ("うんうん" rhythmic nod)
    // ------------------------------------------------------------------
    if (this.nodElapsed >= 0) {
      if (
        this.isDragging ||
        this.dragBlend > 0.05 ||
        this.clickKind !== null ||
        this.petBlend > 0.15 ||
        this.wakeElapsed >= 0
      ) {
        this.nodElapsed = -1;
      } else {
        this.nodElapsed += dt;
        if (this.nodElapsed >= this.nodDuration) {
          this.nodElapsed = -1;
        } else if (!ctx.externalFaceActive) {
          const u = this.nodElapsed / this.nodDuration;
          // Crisp downward dip (0..0.28) followed by smooth elastic return (0.28..1.0)
          let curve: number;
          if (u < 0.28) {
            curve = Math.sin((u / 0.28) * (Math.PI * 0.5));
          } else {
            const q = (u - 0.28) / 0.72;
            curve = 0.5 * (1 + Math.cos(q * Math.PI));
          }

          const liveSleepScale = Math.min(
            this.nodSleepScale,
            lerp(1.0, SLEEP_NOD_AMPLITUDE_SCALE, this.sleepBlend)
          );
          const eff = curve * this.nodAmplitude * liveSleepScale;

          // Temporarily soften upward cursor gaze so the nod visibly dips downward even from bottom-corner placement
          const basePitch =
            working.ParamAngleY > 0 ? working.ParamAngleY * (1 - 0.35 * eff) : working.ParamAngleY;
          working.ParamAngleY = clamp(basePitch - this.nodPitchDepth * eff, -30, 30);
          working.ParamBodyAngleY = clamp(
            working.ParamBodyAngleY - this.nodBodyDepth * eff,
            -10,
            10
          );
          working.ParamAngleZ = clamp(working.ParamAngleZ + this.nodTiltDeg * eff, -30, 30);
          offsetY += this.nodOffsetDepth * eff;
          scaleY *= 1 - 0.007 * eff;
          scaleX *= 1 + 0.005 * eff;
        }
      }
    }

    // ------------------------------------------------------------------
    // 6. Alive Idle Micro-Animations (single cat-ear twitch + rhythmic sway)
    // ------------------------------------------------------------------
    const awakeCalm = this.dragBlend < 0.1 && this.sleepBlend < 0.25;
    if (awakeCalm) {
      // Single cat-ear twitch
      if (this.earTwitchElapsed < 0) {
        this.earTwitchTimer -= dt;
        if (this.earTwitchTimer <= 0) {
          this.earTwitchElapsed = 0;
          this.earTwitchSide = this.rng() < 0.5 ? -1 : 1;
          this.earTwitchTimer = 4.0 + this.rng() * 5.0;
        }
      } else {
        this.earTwitchElapsed += dt;
        const twitchDur = 0.32;
        if (this.earTwitchElapsed >= twitchDur) {
          this.earTwitchElapsed = -1;
        } else {
          // Crisp double-flick envelope like a real cat ear!
          const u = this.earTwitchElapsed / twitchDur;
          const flick =
            Math.sin(u * Math.PI * 2.0) * (1 - u * 0.45) * 0.23;
          if (this.earTwitchSide > 0) {
            earTwitchL += flick;
          } else {
            earTwitchR -= flick;
          }
        }
      }

      // Occasional gentle rhythmic sway (when not overridden by webcam/click/petting/thinking/emotion)
      const canRhythmSway =
        !ctx.externalFaceActive &&
        ctx.cursorFollowEnabled &&
        this.clickKind === null &&
        this.petBlend < 0.2 &&
        this.chatThinkingBlend < 0.1 &&
        this.chatEmotion === null &&
        this.wakeElapsed < 0;

      if (canRhythmSway) {
        if (this.swayElapsed < 0) {
          this.swayCooldown -= dt;
          if (this.swayCooldown <= 0 && this.nodElapsed < 0 && this.petBlend < 0.05) {
            this.swayElapsed = 0;
            this.swayDuration = 3.2 + this.rng() * 1.6;
            this.swayCooldown = 9.5 + this.rng() * 7.5;
          }
        } else {
          this.swayElapsed += dt;
          if (this.swayElapsed >= this.swayDuration) {
            this.swayElapsed = -1;
          } else {
            const u = this.swayElapsed / this.swayDuration;
            const env = Math.sin(u * Math.PI);
            const petFade = 1 - smoothstep(0, 0.2, this.petBlend);
            const envSmooth = env * env * petFade;
            const beat = this.swayElapsed * Math.PI * 2 * 0.85;
            const swaySin = Math.sin(beat);
            const bobCos = Math.abs(Math.cos(beat));

            working.ParamBodyAngleZ = clamp(working.ParamBodyAngleZ + swaySin * 3.0 * envSmooth, -12, 12);
            working.ParamAngleZ = clamp(working.ParamAngleZ + swaySin * 4.8 * envSmooth, -30, 30);
            working.ParamAngleY = clamp(working.ParamAngleY + (bobCos - 0.5) * 4.2 * envSmooth, -30, 30);
            working.ParamArmL = clamp(working.ParamArmL + swaySin * 0.14 * envSmooth, -1, 1);
            working.ParamArmR = clamp(working.ParamArmR - swaySin * 0.14 * envSmooth, -1, 1);
            working.ParamMouthForm = clamp(working.ParamMouthForm + 0.18 * envSmooth, -1, 1);
            offsetY -= bobCos * 4.5 * envSmooth;
          }
        }
      } else {
        this.swayElapsed = -1;
      }
    }

    // Subtle aperiodic idle micro-drift while awake & calm
    this.idleDriftTime += dt;
    const canIdleDrift =
      !ctx.externalFaceActive &&
      this.dragBlend < 0.1 &&
      this.sleepBlend < 0.15 &&
      this.petBlend < 0.15 &&
      this.clickKind === null &&
      this.chatThinkingBlend < 0.1 &&
      this.chatEmotion === null &&
      this.wakeElapsed < 0;

    if (ctx.externalFaceActive) {
      this.idleCalmElapsed = 0;
      this.idleDriftBlend = 0;
    } else {
      const idleCalmActive = canIdleDrift && this.nodElapsed < 0;
      if (idleCalmActive) {
        this.idleCalmElapsed = Math.min(2.0, this.idleCalmElapsed + dt);
      } else {
        this.idleCalmElapsed = 0;
      }
      const calmFactor = idleCalmActive
        ? smoothstep(0.25, 1.25, this.idleCalmElapsed) *
          (1 - smoothstep(0, 0.1, this.dragBlend)) *
          (1 - smoothstep(0, 0.15, this.sleepBlend)) *
          (1 - smoothstep(0, 0.15, this.petBlend)) *
          (1 - smoothstep(0, 0.1, this.chatThinkingBlend))
        : 0;
      const driftRate = calmFactor > this.idleDriftBlend ? 2.5 : 8.0;
      this.idleDriftBlend = lerp(
        this.idleDriftBlend,
        calmFactor,
        1 - Math.exp(-driftRate * dt)
      );
      if (calmFactor === 0 && this.idleDriftBlend < 0.002) {
        this.idleDriftBlend = 0;
      }
    }

    if (canIdleDrift && this.idleDriftBlend > 0.002) {
      const t = this.idleDriftTime;
      const w = this.idleDriftBlend;
      working.ParamAngleX = clamp(
        working.ParamAngleX + sampleSmoothNoise1D(t * 0.23, 101) * 1.8 * w,
        -30,
        30
      );
      working.ParamAngleY = clamp(
        working.ParamAngleY + sampleSmoothNoise1D(t * 0.19, 211) * 1.1 * w,
        -30,
        30
      );
      working.ParamAngleZ = clamp(
        working.ParamAngleZ + sampleSmoothNoise1D(t * 0.17, 307) * 1.4 * w,
        -30,
        30
      );
      working.ParamBodyAngleZ = clamp(
        working.ParamBodyAngleZ + sampleSmoothNoise1D(t * 0.13, 401) * 0.9 * w,
        -12,
        12
      );
    }

    let stateLabel: PetInteractionStepResult['stateLabel'] = 'idle';
    if (this.isDragging || this.dragBlend > 0.2) stateLabel = 'dragging';
    else if (this.wakeElapsed >= 0) stateLabel = 'waking';
    else if (this.sleepBlend > 0.6) stateLabel = 'sleeping';
    else if (this.sleepBlend > 0.15) stateLabel = 'drowsy';
    else if (this.petBlend > 0.15) stateLabel = 'petting';
    else if (this.clickKind !== null) stateLabel = 'click';
    else if (this.chatThinkingBlend > 0.15) stateLabel = 'thinking';
    else if (chatEmotionWeight > 0.05) stateLabel = 'emotion';

    return {
      motion: {
        offsetX,
        offsetY,
        scaleX,
        scaleY,
        earTwitchL,
        earTwitchR,
        armFlailL,
        armFlailR,
        legKickL,
        legKickR,
        legFlailBlend,
        tailWagBoost,
        eyeTightClose,
      },
      physicsForces: {
        lateralImpulse,
        verticalImpulse,
        tailWagBoost,
        breathSpeedMult,
      },
      allowAutoBlink,
      spawns,
      stateLabel,
    };
  }

  private applyClickExpression(
    working: ParamValues,
    kind: PetClickReactionKind,
    w: number,
    audioActive: boolean
  ): void {
    if (kind === 'head-happy') {
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0.15, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 0.15, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 1.0, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 1.0, w);
      working.ParamEyeStarry = lerp(working.ParamEyeStarry, 0.35, w);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.45, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.45, w);
      working.ParamAngleZ = lerp(working.ParamAngleZ, 8.5, w * 0.65);
      working.ParamCheek = lerp(working.ParamCheek, 0.88, w);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 1.4, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.68, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, 1.0, w);
        working.ParamMouthFunnel = lerp(working.ParamMouthFunnel, 0.08, w);
      }
    } else if (kind === 'head-starry') {
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 1.15, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 1.15, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 0.42, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0.42, w);
      working.ParamEyeStarry = lerp(working.ParamEyeStarry, 1.0, w);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.68, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.68, w);
      working.ParamAngleY = lerp(working.ParamAngleY, 6.5, w * 0.6);
      working.ParamAngleZ = lerp(working.ParamAngleZ, -6.0, w * 0.55);
      working.ParamCheek = lerp(working.ParamCheek, 0.78, w);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 1.48, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.52, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, 0.92, w);
      }
    } else if (kind === 'body-shy') {
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0.88, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 0.88, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 0.35, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0.35, w);
      working.ParamEyeBallX = lerp(working.ParamEyeBallX, -0.45, w * 0.75);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.25, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.25, w);
      working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, -0.58, w);
      working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, -0.58, w);
      working.ParamAngleZ = lerp(working.ParamAngleZ, -7.5, w * 0.65);
      working.ParamBodyAngleX = lerp(working.ParamBodyAngleX, 6.0, w * 0.6);
      working.ParamCheek = lerp(working.ParamCheek, 1.0, w);
      working.ParamCheekPuff = lerp(working.ParamCheekPuff, 0.45, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.14, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, -0.2, w);
        working.ParamMouthPucker = lerp(working.ParamMouthPucker, 0.55, w);
      }
    } else {
      // body-wink
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0.0, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 1.05, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 1.0, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0.45, w);
      working.ParamEyeStarry = lerp(working.ParamEyeStarry, 0.45, w);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.24, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.52, w);
      working.ParamAngleZ = lerp(working.ParamAngleZ, 9.5, w * 0.7);
      working.ParamCheek = lerp(working.ParamCheek, 0.76, w);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 1.32, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.42, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, 0.94, w);
        working.ParamMouthX = lerp(working.ParamMouthX, 0.35, w);
      }
    }
  }

  private emitChatEmotionParticles(
    emotion: Exclude<PetChatEmotion, 'neutral'>,
    intensity: number,
    spawns: PetParticleSpawn[]
  ): void {
    if (emotion === 'happy' && intensity >= 0.35) {
      spawns.push(
        { kind: 'heart', anchor: 'head', count: 2 },
        { kind: 'note', anchor: 'head', count: 1 }
      );
    } else if (emotion === 'shy' && intensity >= 0.4) {
      spawns.push({ kind: 'heart', anchor: 'head', offsetX: 18, count: 1 });
    } else if (emotion === 'surprised' && intensity >= 0.3) {
      spawns.push(
        { kind: 'excl', anchor: 'head-top', offsetX: 28, offsetY: -8, count: 1 },
        { kind: 'star', anchor: 'head', count: 1 }
      );
    } else if (emotion === 'troubled' && intensity >= 0.35) {
      spawns.push({ kind: 'sweat', anchor: 'head-top', offsetX: -28, offsetY: 6, count: 1 });
    } else if (emotion === 'smug' && intensity >= 0.4) {
      spawns.push({ kind: 'star', anchor: 'head', count: 2 });
    }
  }

  private applyChatEmotionExpression(
    working: ParamValues,
    emotion: Exclude<PetChatEmotion, 'neutral'>,
    w: number,
    elapsed: number,
    audioActive: boolean
  ): {
    suppressAutoBlink: boolean;
    tailWagBoost: number;
    offsetY: number;
    earTwitchL: number;
    earTwitchR: number;
  } {
    let suppressAutoBlink = false;
    let tailWagBoost = 0;
    let offsetY = 0;
    let earTwitchL = 0;
    let earTwitchR = 0;

    if (emotion === 'happy') {
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0.18, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 0.18, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 1.0, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 1.0, w);
      working.ParamEyeStarry = lerp(working.ParamEyeStarry, 0.45, w);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.45, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.45, w);
      working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, 0.25, w);
      working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, 0.25, w);
      working.ParamBrowLForm = lerp(working.ParamBrowLForm, 0.35, w);
      working.ParamBrowRForm = lerp(working.ParamBrowRForm, 0.35, w);
      working.ParamCheek = lerp(working.ParamCheek, 0.85, w);
      working.ParamAngleZ = lerp(working.ParamAngleZ, 7.5 + Math.sin(elapsed * 3.0) * 1.8, w * 0.65);
      working.ParamAngleY = lerp(working.ParamAngleY, 3.5, w * 0.6);
      working.ParamBodyAngleZ = lerp(working.ParamBodyAngleZ, 2.8, w * 0.6);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 1.42, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.45, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, 1.0, w);
        working.ParamMouthFunnel = lerp(working.ParamMouthFunnel, 0.06, w);
      }
      suppressAutoBlink = w > 0.25;
      tailWagBoost = w * 0.72;
    } else if (emotion === 'shy') {
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0.86, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 0.86, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 0.35, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0.35, w);
      working.ParamEyeBallX = lerp(working.ParamEyeBallX, -0.45, w * 0.75);
      working.ParamEyeBallY = lerp(working.ParamEyeBallY, -0.18, w * 0.65);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.22, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.22, w);
      working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, -0.52, w);
      working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, -0.52, w);
      working.ParamBrowLForm = lerp(working.ParamBrowLForm, 0.3, w);
      working.ParamBrowRForm = lerp(working.ParamBrowRForm, 0.3, w);
      working.ParamCheek = lerp(working.ParamCheek, 1.0, w);
      working.ParamCheekPuff = lerp(working.ParamCheekPuff, 0.35, w);
      working.ParamAngleZ = lerp(working.ParamAngleZ, -7.0, w * 0.65);
      working.ParamAngleY = lerp(working.ParamAngleY, -3.5, w * 0.6);
      working.ParamBodyAngleX = lerp(working.ParamBodyAngleX, 5.5, w * 0.6);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 0.78, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.1, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, -0.18, w);
        working.ParamMouthPucker = lerp(working.ParamMouthPucker, 0.48, w);
        working.ParamMouthX = lerp(working.ParamMouthX, -0.2, w);
      }
      tailWagBoost = w * 0.25;
    } else if (emotion === 'surprised') {
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 1.22, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 1.22, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 0.08, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0.08, w);
      working.ParamEyeStarry = lerp(working.ParamEyeStarry, 0.85, w);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.88, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.88, w);
      working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, 0.32, w);
      working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, 0.32, w);
      working.ParamBrowLForm = lerp(working.ParamBrowLForm, 0.62, w);
      working.ParamBrowRForm = lerp(working.ParamBrowRForm, 0.62, w);
      working.ParamCheek = lerp(working.ParamCheek, 0.52, w);
      working.ParamAngleY = lerp(working.ParamAngleY, 6.5, w * 0.65);
      working.ParamBodyAngleY = lerp(working.ParamBodyAngleY, 2.5, w * 0.6);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 1.5, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.72, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, -0.22, w);
        working.ParamMouthFunnel = lerp(working.ParamMouthFunnel, 0.88, w);
        working.ParamMouthPucker = lerp(working.ParamMouthPucker, 0.38, w);
      }
      if (elapsed < 0.32) {
        const u = elapsed / 0.32;
        const pop = Math.sin(u * Math.PI);
        const flick = Math.sin(u * Math.PI * 2.0) * (1 - u * 0.35) * 0.24 * this.chatEmotionIntensity;
        offsetY = -6 * pop * this.chatEmotionIntensity;
        earTwitchL = flick;
        earTwitchR = -flick;
      }
      suppressAutoBlink = w > 0.25;
    } else if (emotion === 'troubled') {
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0.78, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 0.78, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 0, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0, w);
      working.ParamEyeStarry = lerp(working.ParamEyeStarry, 0, w);
      working.ParamEyeBallX = lerp(working.ParamEyeBallX, 0.22, w * 0.65);
      working.ParamEyeBallY = lerp(working.ParamEyeBallY, -0.28, w * 0.7);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.35, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, 0.35, w);
      working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, -0.82, w);
      working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, -0.82, w);
      working.ParamBrowLForm = lerp(working.ParamBrowLForm, -0.25, w);
      working.ParamBrowRForm = lerp(working.ParamBrowRForm, -0.25, w);
      working.ParamCheek = lerp(working.ParamCheek, 0.36, w);
      working.ParamAngleY = lerp(working.ParamAngleY, -5.5, w * 0.65);
      working.ParamAngleZ = lerp(working.ParamAngleZ, -6.5, w * 0.65);
      working.ParamBodyAngleY = lerp(working.ParamBodyAngleY, -2.2, w * 0.6);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 0.55, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.14, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, -0.58, w);
        working.ParamMouthFunnel = lerp(working.ParamMouthFunnel, 0.25, w);
        working.ParamMouthPucker = lerp(working.ParamMouthPucker, 0.18, w);
      }
    } else {
      // smug
      working.ParamEyeLOpen = lerp(working.ParamEyeLOpen, 0.72, w);
      working.ParamEyeROpen = lerp(working.ParamEyeROpen, 0.64, w);
      working.ParamEyeLSmile = lerp(working.ParamEyeLSmile, 0.48, w);
      working.ParamEyeRSmile = lerp(working.ParamEyeRSmile, 0.48, w);
      working.ParamEyeStarry = lerp(working.ParamEyeStarry, 0.2, w);
      working.ParamBrowLY = lerp(working.ParamBrowLY, 0.36, w);
      working.ParamBrowRY = lerp(working.ParamBrowRY, -0.22, w);
      working.ParamBrowLAngle = lerp(working.ParamBrowLAngle, -0.32, w);
      working.ParamBrowRAngle = lerp(working.ParamBrowRAngle, -0.15, w);
      working.ParamBrowLForm = lerp(working.ParamBrowLForm, 0.28, w);
      working.ParamBrowRForm = lerp(working.ParamBrowRForm, -0.22, w);
      working.ParamCheek = lerp(working.ParamCheek, 0.38, w);
      working.ParamAngleX = lerp(working.ParamAngleX, -5.0, w * 0.6);
      working.ParamAngleY = lerp(working.ParamAngleY, 4.5, w * 0.65);
      working.ParamAngleZ = lerp(working.ParamAngleZ, 6.5, w * 0.65);
      working.ParamBodyAngleZ = lerp(working.ParamBodyAngleZ, 3.0, w * 0.6);
      working.ParamCatEarGlow = lerp(working.ParamCatEarGlow, 1.25, w);
      if (!audioActive) {
        working.ParamMouthOpenY = lerp(working.ParamMouthOpenY, 0.08, w);
        working.ParamMouthForm = lerp(working.ParamMouthForm, 0.88, w);
        working.ParamMouthX = lerp(working.ParamMouthX, 0.68, w);
      }
      suppressAutoBlink = w > 0.25;
      tailWagBoost = w * 0.4;
    }

    return {
      suppressAutoBlink,
      tailWagBoost,
      offsetY,
      earTwitchL,
      earTwitchR,
    };
  }
}
