import {
  buildVisemeTimeline,
  findSegmentAt,
  scaleTimeline,
  type Viseme,
  type VisemeTimeline,
} from './viseme';
import type { MouthShape } from './speech';
import {
  DEFAULT_TTS_VOICE,
  normalizeTtsVoice,
  prepareTtsInput,
  type PetTtsVoice,
} from './petTtsText';
import { buildPhonemeVisemeTimeline, type PetTtsPhonemeTiming } from './petTtsTiming';
import type { PetTtsWorkerRequest, PetTtsWorkerResponse } from './petTtsWorker';

export interface PetTtsConfig {
  enabled: boolean;
  speed: number;
  volume: number;
}

export interface PetTtsSpeakOptions {
  voice?: PetTtsVoice | string;
  speed?: number;
  volume?: number;
  language?: string | null;
  emotion?: string;
  intensity?: number | null;
  /** Ignore config.enabled and language gate (used by Settings voice preview). */
  isPreview?: boolean;
  /** Called if synthesis produces 0 playable chunks or fails before any audio plays. */
  onFallback?: () => void;
}

export interface PetTtsPlayerCallbacks {
  onSpeakingChange?: (speaking: boolean) => void;
  onPlaybackEnded?: () => void;
  onError?: (message: string) => void;
}

const VISEME_SHAPES: Record<Viseme, MouthShape> = {
  REST: { open: 0, form: 0.25, funnel: 0, pucker: 0 },
  A: { open: 0.95, form: 0.45, funnel: 0.15, pucker: 0 },
  I: { open: 0.34, form: 1.0, funnel: 0, pucker: 0 },
  U: { open: 0.42, form: -0.45, funnel: 0.55, pucker: 0.92 },
  E: { open: 0.62, form: 0.65, funnel: 0.05, pucker: 0 },
  O: { open: 0.82, form: -0.35, funnel: 0.95, pucker: 0.48 },
};

const RELEASE_MS = 180;
const CHUNK_GAP_SEC = 0.04;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function resolveTtsBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location?.href) {
    try {
      return new URL('./tts', window.location.href).href;
    } catch {
      return './tts';
    }
  }
  return './tts';
}

interface PendingChunk {
  gen: number;
  sentence: string;
  samples: Float32Array;
  sampleRate: number;
  timing?: PetTtsPhonemeTiming;
}

interface ScheduledChunk {
  startTimeSec: number;
  endTimeSec: number;
  timeline: VisemeTimeline;
  source: AudioBufferSourceNode;
}

export class PetTtsPlayer {
  private worker: Worker | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private pcmBuf: Uint8Array<ArrayBuffer> | null = null;

  private config: PetTtsConfig = {
    enabled: false,
    speed: 1.0,
    volume: 1.0,
  };

  private gen = 0;
  private activeSpeakGen = 0;
  private activeSpeakSpeed = 1.0;
  private activeFallback: (() => void) | null = null;
  private workerFinishedGen = 0;
  private playedAnyAudioForGen = false;

  private pendingChunks: PendingChunk[] = [];
  private draining = false;
  private scheduled: ScheduledChunk[] = [];
  private nextStartTimeSec = 0;

  private speaking = false;
  private audioActive = false;
  private endedAtMs = 0;
  private lastAmplitude = 0;
  private readonly shape: MouthShape = { open: 0, form: 0.25, funnel: 0, pucker: 0 };

  private readonly callbacks: PetTtsPlayerCallbacks;

  constructor(callbacks: PetTtsPlayerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getConfig(): PetTtsConfig {
    return { ...this.config };
  }

  public updateConfig(next: Partial<PetTtsConfig>): void {
    const prevEnabled = this.config.enabled;
    if (typeof next.enabled === 'boolean') {
      this.config.enabled = next.enabled;
    }
    if (typeof next.speed === 'number' && Number.isFinite(next.speed)) {
      this.config.speed = clamp(next.speed, 0.7, 1.5);
    }
    if (typeof next.volume === 'number' && Number.isFinite(next.volume)) {
      this.config.volume = clamp(next.volume, 0.0, 1.0);
      this.applyGainVolume(this.config.volume);
    }

    if (prevEnabled && !this.config.enabled) {
      this.stop();
      this.terminateWorker();
    }
  }

  public isSpeaking(): boolean {
    return this.speaking;
  }

  public isAudioPlaying(): boolean {
    return this.audioActive;
  }

  /**
   * Attempt to speak `text` using local Japanese TTS.
   * Returns `true` if TTS accepted the utterance, or `false` if skipped (disabled, English mode, or no Japanese text)
   * so callers can fall back to silent viseme lip-sync.
   */
  public speak(text: string, options: PetTtsSpeakOptions = {}): boolean {
    const isPreview = Boolean(options.isPreview);
    if (!isPreview && !this.config.enabled) {
      return false;
    }

    const prepared = prepareTtsInput(text, {
      language: options.language,
      ignoreLanguageCheck: isPreview,
    });
    if (!prepared.speakable || prepared.sentences.length === 0) {
      return false;
    }

    this.stopInternal(false);

    const gen = ++this.gen;
    const voice = normalizeTtsVoice(options.voice ?? DEFAULT_TTS_VOICE);
    const speed = clamp(
      typeof options.speed === 'number' && Number.isFinite(options.speed)
        ? options.speed
        : this.config.speed,
      0.7,
      1.5
    );
    const volume = clamp(
      typeof options.volume === 'number' && Number.isFinite(options.volume)
        ? options.volume
        : this.config.volume,
      0.0,
      1.0
    );

    this.activeSpeakGen = gen;
    this.activeSpeakSpeed = speed;
    this.activeFallback = options.onFallback ?? null;
    this.workerFinishedGen = 0;
    this.playedAnyAudioForGen = false;
    this.applyGainVolume(volume);

    const worker = this.ensureWorker();
    if (!worker) {
      this.activeSpeakGen = 0;
      this.activeFallback = null;
      return false;
    }

    this.setSpeaking(true);

    const req: PetTtsWorkerRequest = {
      type: 'speak',
      gen,
      sentences: prepared.sentences,
      voice,
      speed,
      emotion: options.emotion,
      intensity: options.intensity,
      isPreview,
    };
    worker.postMessage(req);
    return true;
  }

  public stop(): void {
    this.stopInternal(true);
  }

  public dispose(): void {
    this.stopInternal(false);
    this.terminateWorker();
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.analyser = null;
      this.gainNode = null;
      this.pcmBuf = null;
    }
  }

  /**
   * Sample TTS-driven lip-sync mouth shape (VisemeTimeline scaled to real audio duration + AnalyserNode amplitude).
   * Returns true while audio is actively playing or within the brief mouth release tail.
   */
  public sampleMouth(out: MouthShape, dtSec: number): boolean {
    const nowMs = performance.now();
    const ctx = this.audioCtx;
    const hasAudio = this.audioActive && ctx !== null && this.scheduled.length > 0;

    if (!hasAudio) {
      if (this.endedAtMs === 0 || nowMs > this.endedAtMs + RELEASE_MS) {
        return false;
      }
    }

    let targetOpen = 0;
    let targetForm = VISEME_SHAPES.REST.form;
    let targetFunnel = 0;
    let targetPucker = 0;

    if (hasAudio && ctx) {
      const nowSec = ctx.currentTime;
      let current: ScheduledChunk | null = null;
      for (let i = 0; i < this.scheduled.length; i++) {
        const item = this.scheduled[i];
        if (nowSec >= item.startTimeSec - 0.02 && nowSec <= item.endTimeSec + 0.02) {
          current = item;
          break;
        }
      }

      if (current) {
        const elapsedMs = Math.max(0, (nowSec - current.startTimeSec) * 1000);
        const seg = findSegmentAt(current.timeline, elapsedMs);
        if (seg) {
          const shape = VISEME_SHAPES[seg.viseme];
          targetOpen = shape.open;
          targetForm = shape.form;
          targetFunnel = shape.funnel;
          targetPucker = shape.pucker;
        }
      }

      const amp = this.readAmplitude();
      // Modulate viseme openness with live waveform RMS while keeping vowel articulation clear
      targetOpen = clamp(targetOpen * (0.42 + 0.85 * amp), 0, 1);
    }

    const rate = hasAudio ? 28 : 16;
    const alpha = 1 - Math.exp(-rate * Math.max(0.001, dtSec));
    const s = this.shape;
    s.open += (targetOpen - s.open) * alpha;
    s.form += (targetForm - s.form) * alpha;
    s.funnel += (targetFunnel - s.funnel) * alpha;
    s.pucker += (targetPucker - s.pucker) * alpha;

    out.open = s.open;
    out.form = s.form;
    out.funnel = s.funnel;
    out.pucker = s.pucker;
    return true;
  }

  private stopInternal(notifyEnded: boolean): void {
    const wasSpeaking = this.speaking;
    this.gen += 1;
    this.activeSpeakGen = 0;
    this.activeFallback = null;
    this.pendingChunks = [];
    this.workerFinishedGen = 0;

    if (this.worker) {
      const cancelMsg: PetTtsWorkerRequest = {
        type: 'cancel',
        gen: this.gen,
      };
      try {
        this.worker.postMessage(cancelMsg);
      } catch {
        // Ignore postMessage failure on terminating worker
      }
    }

    this.stopScheduledAudio();

    if (wasSpeaking) {
      this.setSpeaking(false);
      if (notifyEnded) {
        this.callbacks.onPlaybackEnded?.();
      }
    }
    if (!this.config.enabled) {
      this.terminateWorker();
    }
  }

  private stopScheduledAudio(): void {
    const items = this.scheduled;
    this.scheduled = [];
    this.nextStartTimeSec = 0;
    for (const item of items) {
      item.source.onended = null;
      try {
        item.source.stop();
      } catch {
        // Ignore if source already ended
      }
      try {
        item.source.disconnect();
      } catch {
        // Ignore disconnect failures
      }
    }
    if (this.audioActive) {
      this.audioActive = false;
      this.endedAtMs = performance.now();
    }
  }

  private terminateWorker(): void {
    if (!this.worker) return;
    try {
      this.worker.terminate();
    } catch {
      // Ignore terminate failures
    }
    this.worker = null;
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') return null;

    const worker = new Worker(new URL('./petTtsWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<PetTtsWorkerResponse>) => {
      this.handleWorkerMessage(event.data);
    };

    worker.onerror = (event: ErrorEvent) => {
      const msg = event.message || 'TTS worker error';
      this.handleWorkerFailure(this.activeSpeakGen, msg);
    };

    this.worker = worker;
    const initMsg: PetTtsWorkerRequest = {
      type: 'init',
      baseUrl: resolveTtsBaseUrl(),
    };
    worker.postMessage(initMsg);
    return worker;
  }

  private ensureAudioGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.audioCtx) {
      const ctx = new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      const gain = ctx.createGain();
      gain.gain.value = this.config.volume;

      analyser.connect(gain);
      gain.connect(ctx.destination);

      this.audioCtx = ctx;
      this.analyser = analyser;
      this.gainNode = gain;
      this.pcmBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    }

    return this.audioCtx;
  }

  private applyGainVolume(volume: number): void {
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setTargetAtTime(clamp(volume, 0, 1), this.audioCtx.currentTime, 0.015);
    }
  }

  private handleWorkerMessage(msg: PetTtsWorkerResponse): void {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ready') {
      return;
    }

    if (msg.type === 'error') {
      this.handleWorkerFailure(msg.gen ?? this.activeSpeakGen, msg.message);
      return;
    }

    if (msg.type === 'chunk') {
      if (msg.gen !== this.activeSpeakGen) return;
      this.pendingChunks.push({
        gen: msg.gen,
        sentence: msg.sentence,
        samples: msg.samples,
        sampleRate: msg.sampleRate,
        timing: msg.timing,
      });
      void this.drainPendingChunks();
      return;
    }

    if (msg.type === 'done') {
      if (msg.gen !== this.activeSpeakGen) return;
      this.workerFinishedGen = msg.gen;
      if (msg.spokenChunks === 0 && !this.playedAnyAudioForGen && this.pendingChunks.length === 0) {
        const fallback = this.activeFallback;
        this.activeSpeakGen = 0;
        this.activeFallback = null;
        this.setSpeaking(false);
        fallback?.();
        return;
      }
      this.checkPlaybackCompleted(msg.gen);
    }
  }

  private handleWorkerFailure(gen: number, message: string): void {
    this.callbacks.onError?.(message);
    if (gen !== this.activeSpeakGen) return;

    const fallback = !this.playedAnyAudioForGen ? this.activeFallback : null;
    this.activeSpeakGen = 0;
    this.activeFallback = null;
    this.pendingChunks = [];
    this.stopScheduledAudio();
    this.setSpeaking(false);
    if (fallback) {
      fallback();
    } else {
      this.callbacks.onPlaybackEnded?.();
    }
  }

  private async drainPendingChunks(): Promise<void> {
    if (this.draining) return;
    this.draining = true;

    try {
      while (this.pendingChunks.length > 0) {
        const chunk = this.pendingChunks.shift()!;
        if (chunk.gen !== this.activeSpeakGen) continue;

        const ctx = this.ensureAudioGraph();
        if (!ctx || !this.analyser) {
          this.handleWorkerFailure(chunk.gen, 'Web Audio API unavailable');
          return;
        }

        if (ctx.state === 'suspended') {
          try {
            await ctx.resume();
          } catch {
            // Continue attempting playback
          }
        }
        if (chunk.gen !== this.activeSpeakGen) continue;

        let rawTimeline: VisemeTimeline | null = chunk.timing
          ? buildPhonemeVisemeTimeline(chunk.timing)
          : null;
        if (!rawTimeline) {
          rawTimeline = await buildVisemeTimeline(chunk.sentence, this.activeSpeakSpeed);
          if (chunk.gen !== this.activeSpeakGen) continue;
        }

        const sampleRate = chunk.sampleRate > 0 ? chunk.sampleRate : 24000;
        const audioBuffer = ctx.createBuffer(1, chunk.samples.length, sampleRate);
        audioBuffer.copyToChannel(
          new Float32Array(chunk.samples.buffer as ArrayBuffer, chunk.samples.byteOffset, chunk.samples.length),
          0
        );

        const durationSec = audioBuffer.duration;
        const durationMs = durationSec * 1000;
        const scaledTimeline =
          rawTimeline.totalMs > 0
            ? scaleTimeline(rawTimeline, durationMs / rawTimeline.totalMs)
            : rawTimeline;

        const nowSec = ctx.currentTime;
        const startTimeSec = Math.max(nowSec + 0.015, this.nextStartTimeSec);
        const endTimeSec = startTimeSec + durationSec;
        this.nextStartTimeSec = endTimeSec + CHUNK_GAP_SEC;

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(this.analyser);

        const entry: ScheduledChunk = {
          startTimeSec,
          endTimeSec,
          timeline: scaledTimeline,
          source,
        };
        this.scheduled.push(entry);
        this.playedAnyAudioForGen = true;
        this.audioActive = true;

        const genForChunk = chunk.gen;
        source.onended = () => {
          const idx = this.scheduled.indexOf(entry);
          if (idx >= 0) {
            this.scheduled.splice(idx, 1);
          }
          try {
            source.disconnect();
          } catch {
            // Ignore
          }
          if (this.scheduled.length === 0) {
            this.audioActive = false;
            this.endedAtMs = performance.now();
          }
          this.checkPlaybackCompleted(genForChunk);
        };

        source.start(startTimeSec);
      }
    } finally {
      this.draining = false;
      if (this.activeSpeakGen > 0) {
        this.checkPlaybackCompleted(this.activeSpeakGen);
      }
    }
  }

  private checkPlaybackCompleted(gen: number): void {
    if (gen !== this.activeSpeakGen) return;
    if (this.workerFinishedGen !== gen) return;
    if (this.draining || this.pendingChunks.length > 0 || this.scheduled.length > 0) return;

    this.activeSpeakGen = 0;
    this.activeFallback = null;
    this.audioActive = false;
    this.endedAtMs = performance.now();
    this.setSpeaking(false);
    this.callbacks.onPlaybackEnded?.();
    if (!this.config.enabled) {
      this.terminateWorker();
    }
  }

  private setSpeaking(next: boolean): void {
    if (this.speaking === next) return;
    this.speaking = next;
    this.callbacks.onSpeakingChange?.(next);
  }

  private readAmplitude(): number {
    if (!this.analyser || !this.pcmBuf) return 0;
    this.analyser.getByteTimeDomainData(this.pcmBuf);
    let sumSq = 0;
    for (let i = 0; i < this.pcmBuf.length; i++) {
      const v = (this.pcmBuf[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.pcmBuf.length);
    const target = clamp(rms * 3.8, 0, 1);
    this.lastAmplitude += (target - this.lastAmplitude) * 0.45;
    return this.lastAmplitude;
  }
}
