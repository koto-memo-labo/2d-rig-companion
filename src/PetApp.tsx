import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createDefaultParams,
  type CharacterId,
  type FaceTrackingConfig,
  type ParamId,
  type ParamValues,
  type PhysicsConfig,
  type RenderOptions,
  type TrackingMode,
  type TrackingTelemetry,
} from './types/live2d';
import {
  CHARACTER_PACKS,
  DEFAULT_CHARACTER_ID,
  findCharacterPack,
  resolvePackCopy,
} from './characters/registry';
import { parseRigManifest } from './characters/parseRig';
import type {
  PetBridgeMessage,
  PetCharacterOption,
  PetLiveFrame,
  PetMainAction,
  PetPartStateMap,
  PetSyncState,
  PetTtsVoice,
} from './types/petBridge';
import { Live2DPhysicsEngine } from './engine/physics';
import {
  createCursorLagState,
  stepCursorLag3Stage,
  type CursorLagState,
} from './engine/organicMotion';
import { Live2DWebGLRenderer } from './engine/webglRenderer';
import { AudioLipSyncAnalyzer, WebcamFaceTracker } from './engine/faceTracker';
import { PetTtsPlayer } from './engine/petTtsPlayer';
import { DEFAULT_TTS_VOICE, normalizeTtsVoice } from './engine/petTtsText';
import type { MouthShape } from './engine/speech';
import {
  buildVisemeTimeline,
  findSegmentAt,
  type Viseme,
  type VisemeTimeline,
} from './engine/viseme';
import {
  classifyPetHitZone,
  isModelPointInHeadPatZone,
  PetInteractionController,
  type PetHitZone,
  type PetParticleSpawn,
} from './engine/petInteractions';
import { PetParticleSystem } from './engine/petParticles';
import { PetBridgeSocket } from './bridge/petBridgeClient';
import {
  PET_TRANSLATIONS,
  detectInitialPetLanguage,
  formatPetMessage,
  type PetResolvedLanguage,
} from './i18n/petTranslations';

const DEFAULT_PHYSICS: PhysicsConfig = {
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

const DEFAULT_TRACKING_CONFIG: FaceTrackingConfig = {
  mode: 'cursor',
  mirror: true,
  privacyMode: false,
  smoothing: 0.35,
  headSensitivity: 1.15,
  eyeSensitivity: 1.15,
  mouthSensitivity: 1.15,
  showLandmarks: false,
  audioLipSync: false,
};

const PET_RENDER_OPTIONS: RenderOptions = {
  showMeshWireframe: false,
  showPivots: false,
  showBounds: false,
  backgroundStyle: 'transparent',
  zoom: 0.98,
  panX: 0,
  panY: -0.04,
};

const DRAG_THRESHOLD_PX = 5;
const CLICK_MAX_DURATION_MS = 420;
const DOUBLE_CLICK_MAX_INTERVAL_MS = 280;
const DOUBLE_CLICK_MAX_DISTANCE_PX = 20;
const CHAT_LIPSYNC_MAX_MS = 4500;
const CHAT_LIPSYNC_FADE_OUT_MS = 350;

interface ChatMouthShape {
  open: number;
  form: number;
  funnel: number;
  pucker: number;
}

const CHAT_VISEME_SHAPES: Record<Viseme, ChatMouthShape> = {
  REST: { open: 0, form: 0.25, funnel: 0, pucker: 0 },
  A: { open: 0.84, form: 0.42, funnel: 0.14, pucker: 0 },
  I: { open: 0.32, form: 0.92, funnel: 0, pucker: 0 },
  U: { open: 0.4, form: -0.4, funnel: 0.5, pucker: 0.85 },
  E: { open: 0.58, form: 0.62, funnel: 0.05, pucker: 0 },
  O: { open: 0.74, form: -0.32, funnel: 0.86, pucker: 0.44 },
};

interface ActiveChatLipSync {
  timeline: VisemeTimeline;
  startMs: number;
  durationMs: number;
  open: number;
  form: number;
  funnel: number;
  pucker: number;
}

interface LastShortClickState {
  time: number;
  clientX: number;
  clientY: number;
  zone: PetHitZone;
}

function sanitizeTextForLipSync(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

const IDLE_TELEMETRY: TrackingTelemetry = {
  active: false,
  fps: 0,
  faceDetected: false,
  confidence: 0,
  headYaw: 0,
  headPitch: 0,
  headRoll: 0,
  jawOpen: 0,
  eyeBlinkL: 0,
  eyeBlinkR: 0,
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function getInitialCharacterId(): string {
  const param = new URLSearchParams(window.location.search).get('character');
  const matched = findCharacterPack(param);
  return matched?.id ?? DEFAULT_CHARACTER_ID ?? '';
}

function charactersEqual(a: PetCharacterOption[], b: PetCharacterOption[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].name !== b[i].name ||
      a[i].rigUrl !== b[i].rigUrl ||
      a[i].names?.ja !== b[i].names?.ja ||
      a[i].names?.en !== b[i].names?.en
    ) {
      return false;
    }
  }
  return true;
}

function attachPackNames(
  option: PetCharacterOption,
  lang: PetResolvedLanguage
): PetCharacterOption {
  const pack = findCharacterPack(option.id);
  const packNames: Partial<Record<PetResolvedLanguage, string>> | undefined = pack
    ? {
        ja: resolvePackCopy(pack, 'ja').name,
        en: resolvePackCopy(pack, 'en').name,
      }
    : undefined;
  const mergedNames: Partial<Record<PetResolvedLanguage, string>> | undefined =
    option.names || packNames
      ? {
          ...(packNames ?? {}),
          ...(option.names ?? {}),
        }
      : undefined;
  const resolvedName = mergedNames?.[lang]?.trim() || option.name;
  return {
    id: option.id,
    name: resolvedName,
    ...(mergedNames ? { names: mergedNames } : {}),
    rigUrl: option.rigUrl,
  };
}

function pointInElement(el: HTMLElement | null, x: number, y: number, pad = 6): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
}

const IS_MAC_PLATFORM =
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent);

interface PendingPointerState {
  pointerId: number;
  clientX: number;
  clientY: number;
  screenX: number;
  screenY: number;
  downTime: number;
  zone: PetHitZone;
}

export function PetApp() {
  const [petLang, setPetLang] = useState<PetResolvedLanguage>(detectInitialPetLanguage);
  const t = PET_TRANSLATIONS[petLang];
  const tRef = useRef(t);
  tRef.current = t;
  const petLangRef = useRef(petLang);
  petLangRef.current = petLang;
  const unlockShortcutLabel = IS_MAC_PLATFORM ? t.unlockShortcutMac : t.unlockShortcutOther;
  const unlockShortcutLabelRef = useRef(unlockShortcutLabel);
  unlockShortcutLabelRef.current = unlockShortcutLabel;

  const defaultCharacters = useMemo<PetCharacterOption[]>(
    () =>
      CHARACTER_PACKS.map((c) => {
        const names: Partial<Record<PetResolvedLanguage, string>> = {
          ja: resolvePackCopy(c, 'ja').name,
          en: resolvePackCopy(c, 'en').name,
        };
        return {
          id: c.id,
          name: names[petLang] ?? resolvePackCopy(c, petLang).name,
          names,
          rigUrl: c.rigUrl,
          ...(c.appearance ? { appearance: c.appearance } : {}),
        };
      }),
    [petLang]
  );

  const [characters, setCharacters] = useState<PetCharacterOption[]>(defaultCharacters);
  const [characterId, setCharacterId] = useState<string>(getInitialCharacterId);
  const [trackingMode, setTrackingMode] = useState<TrackingMode>('cursor');
  const [visible, setVisible] = useState(true);
  const [clickThroughLocked, setClickThroughLocked] = useState(false);
  const [ctrlUnlockReady, setCtrlUnlockReady] = useState(false);
  const [petToast, setPetToast] = useState<string | null>(null);
  const [webcamActive, setWebcamActive] = useState(false);
  const [audioActive, setAudioActive] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [loading, setLoading] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const resizeGripRef = useRef<HTMLDivElement | null>(null);
  const emptyCardRef = useRef<HTMLDivElement | null>(null);

  const rendererRef = useRef<Live2DWebGLRenderer | null>(null);
  const physicsRef = useRef<Live2DPhysicsEngine>(new Live2DPhysicsEngine());
  const interactionsRef = useRef<PetInteractionController>(
    new PetInteractionController(typeof performance !== 'undefined' ? performance.now() : 0)
  );
  const particlesRef = useRef<PetParticleSystem>(new PetParticleSystem());
  const trackerRef = useRef<WebcamFaceTracker>(new WebcamFaceTracker());
  const audioRef = useRef<AudioLipSyncAnalyzer>(new AudioLipSyncAnalyzer());
  const ttsPlayerRef = useRef<PetTtsPlayer | null>(null);
  if (!ttsPlayerRef.current) {
    ttsPlayerRef.current = new PetTtsPlayer({
      onSpeakingChange: (speaking) => {
        interactionsRef.current.setTtsSpeaking(speaking, performance.now());
        window.petAPI?.syncTtsSpeaking?.(speaking);
      },
      onPlaybackEnded: () => {
        interactionsRef.current.recordActivity(performance.now(), 'move');
      },
    });
  }
  const socketRef = useRef<PetBridgeSocket | null>(null);

  const manualParamsRef = useRef<ParamValues>(createDefaultParams());
  const targetParamsRef = useRef<ParamValues | null>(null);
  const trackingModeRef = useRef<TrackingMode>('cursor');
  const trackingConfigRef = useRef<FaceTrackingConfig>(DEFAULT_TRACKING_CONFIG);
  const physicsConfigRef = useRef<PhysicsConfig>(DEFAULT_PHYSICS);
  const partStatesRef = useRef<PetPartStateMap>({});
  const remoteFrameRef = useRef<PetLiveFrame | null>(null);
  const cursorTargetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const cursorLagRef = useRef<CursorLagState>(createCursorLagState());

  const characterIdRef = useRef(characterId);
  characterIdRef.current = characterId;
  const webcamActiveRef = useRef(false);
  webcamActiveRef.current = webcamActive;
  const audioActiveRef = useRef(false);
  audioActiveRef.current = audioActive;
  const clickThroughLockedRef = useRef(false);
  clickThroughLockedRef.current = clickThroughLocked;
  const hoveredRef = useRef(false);
  hoveredRef.current = hovered;
  const ctrlPressedRef = useRef(false);
  const ctrlUnlockReadyRef = useRef(false);
  ctrlUnlockReadyRef.current = ctrlUnlockReady;
  const nodOnInputRef = useRef(true);
  const hasLiveSleepSettingsRef = useRef(false);
  const hasLiveTtsSettingsRef = useRef(false);
  const hasLiveLanguageRef = useRef(false);
  const personaVoicesRef = useRef<Record<string, PetTtsVoice>>({});
  const ttsMouthScratchRef = useRef<MouthShape>({ open: 0, form: 0.25, funnel: 0, pucker: 0 });

  const isDraggingRef = useRef(false);
  const isResizingRef = useRef(false);
  const pendingPointerRef = useRef<PendingPointerState | null>(null);
  const lastShortClickRef = useRef<LastShortClickState | null>(null);
  const pendingSingleClickTimerRef = useRef<number | null>(null);
  const chatLipSyncRef = useRef<ActiveChatLipSync | null>(null);
  const chatSpeechTokenRef = useRef(0);
  const lastScreenCursorRef = useRef<{ x: number; y: number } | null>(null);
  const hoverHideTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastPassthroughRef = useRef<boolean>(true);
  const lastPointerHitCheckRef = useRef<number>(0);
  const lastPointerMoveMsRef = useRef<number>(-Infinity);
  const webcamStartPromiseRef = useRef<Promise<void> | null>(null);
  const audioStartPromiseRef = useRef<Promise<void> | null>(null);
  const publishStatusRef = useRef<() => void>(() => {});

  useEffect(() => {
    document.title = '';
  }, []);

  useEffect(() => {
    document.documentElement.lang = petLang;
    setCharacters((prev) => {
      const next = prev.map((ch) => attachPackNames(ch, petLang));
      return charactersEqual(prev, next) ? prev : next;
    });
  }, [petLang]);

  const showPetToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setPetToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setPetToast(null);
    }, 1500);
  }, []);

  const publishStatus = useCallback(
    (overrides?: {
      visible?: boolean;
      clickThroughLocked?: boolean;
      characterId?: string;
      webcamActive?: boolean;
      audioActive?: boolean;
    }) => {
      const nextVisible = overrides?.visible ?? visible;
      const nextLocked = overrides?.clickThroughLocked ?? clickThroughLocked;
      const nextChar = overrides?.characterId ?? characterId;
      const nextWebcam = overrides?.webcamActive ?? webcamActive;
      const nextAudio = overrides?.audioActive ?? audioActive;

      window.petAPI?.syncTrayState({
        characterId: nextChar,
        characters,
        webcamActive: nextWebcam,
        audioActive: nextAudio,
      });

      socketRef.current?.send({
        type: 'pet:status',
        status: {
          available: true,
          open: true,
          visible: nextVisible,
          clickThroughLocked: nextLocked,
          characterId: nextChar,
          webcamActive: nextWebcam,
          audioActive: nextAudio,
          electronAvailable: true,
        },
      });
    },
    [audioActive, characterId, characters, clickThroughLocked, visible, webcamActive]
  );

  publishStatusRef.current = publishStatus;

  useEffect(() => {
    publishStatus();
  }, [publishStatus]);

  const stopPetWebcam = useCallback(() => {
    webcamStartPromiseRef.current = null;
    trackerRef.current.stop();
    setWebcamActive(false);
    socketRef.current?.send({ type: 'pet:telemetry', telemetry: IDLE_TELEMETRY });
  }, []);

  const startPetWebcam = useCallback(async () => {
    const video = videoRef.current;
    if (!video || trackerRef.current.isRunning() || webcamStartPromiseRef.current) return;
    const start = trackerRef.current.start(video, tRef.current.cameraUnsupported);
    webcamStartPromiseRef.current = start;
    try {
      await start;
      if (webcamStartPromiseRef.current !== start || !trackerRef.current.isRunning()) return;
      setWebcamActive(true);
      trackingModeRef.current = 'webcam';
      setTrackingMode('webcam');
      socketRef.current?.send({
        type: 'pet:telemetry',
        telemetry: { ...IDLE_TELEMETRY, active: true },
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : tRef.current.toastCameraFailed;
      setWebcamActive(false);
      socketRef.current?.send({
        type: 'pet:telemetry',
        telemetry: { ...IDLE_TELEMETRY, error },
      });
    } finally {
      if (webcamStartPromiseRef.current === start) {
        webcamStartPromiseRef.current = null;
      }
    }
  }, []);

  const stopPetAudio = useCallback(() => {
    audioStartPromiseRef.current = null;
    audioRef.current.stop();
    setAudioActive(false);
  }, []);

  const startPetAudio = useCallback(async () => {
    if (audioActiveRef.current || audioStartPromiseRef.current) return;
    const start = audioRef.current.start();
    audioStartPromiseRef.current = start;
    try {
      await start;
      if (audioStartPromiseRef.current !== start || !audioRef.current.isRunning()) return;
      setAudioActive(true);
    } catch {
      if (audioStartPromiseRef.current === start) {
        setAudioActive(false);
      }
    } finally {
      if (audioStartPromiseRef.current === start) {
        audioStartPromiseRef.current = null;
      }
    }
  }, []);

  const handleSelectCharacterLocal = useCallback((nextId: string) => {
    ttsPlayerRef.current?.stop();
    setCharacterId(nextId);
    socketRef.current?.send({ type: 'pet:character-changed', characterId: nextId });
  }, []);

  const clearPendingSingleClick = useCallback(() => {
    if (pendingSingleClickTimerRef.current !== null) {
      window.clearTimeout(pendingSingleClickTimerRef.current);
      pendingSingleClickTimerRef.current = null;
    }
    lastShortClickRef.current = null;
  }, []);

  const stopChatLipSync = useCallback(() => {
    chatSpeechTokenRef.current += 1;
    chatLipSyncRef.current = null;
  }, []);

  const startChatLipSync = useCallback((rawText: string) => {
    const token = ++chatSpeechTokenRef.current;
    const snippet = sanitizeTextForLipSync(rawText);
    const launchFallback = () => {
      if (chatSpeechTokenRef.current !== token) return;
      const fallbackTimeline: VisemeTimeline = {
        totalMs: 920,
        segments: [
          { viseme: 'A', startMs: 0, durMs: 180, charIndex: 0 },
          { viseme: 'I', startMs: 180, durMs: 150, charIndex: 0 },
          { viseme: 'O', startMs: 330, durMs: 190, charIndex: 0 },
          { viseme: 'E', startMs: 520, durMs: 160, charIndex: 0 },
          { viseme: 'REST', startMs: 680, durMs: 240, charIndex: 0 },
        ],
      };
      chatLipSyncRef.current = {
        timeline: fallbackTimeline,
        startMs: performance.now(),
        durationMs: fallbackTimeline.totalMs,
        open: 0,
        form: 0.25,
        funnel: 0,
        pucker: 0,
      };
    };

    if (!snippet) {
      launchFallback();
      return;
    }

    void buildVisemeTimeline(snippet, 1.35)
      .then((timeline) => {
        if (chatSpeechTokenRef.current !== token) return;
        if (!timeline || timeline.segments.length === 0 || timeline.totalMs <= 0) {
          launchFallback();
          return;
        }
        const durationMs = Math.min(CHAT_LIPSYNC_MAX_MS, Math.max(700, timeline.totalMs));
        chatLipSyncRef.current = {
          timeline,
          startMs: performance.now(),
          durationMs,
          open: 0,
          form: 0.25,
          funnel: 0,
          pucker: 0,
        };
      })
      .catch(() => {
        launchFallback();
      });
  }, []);

  // Initialize WebGL2 renderer once
  useEffect(() => {
    if (canvasRef.current && !rendererRef.current) {
      rendererRef.current = new Live2DWebGLRenderer(canvasRef.current);
    }
    return () => {
      clearPendingSingleClick();
      stopChatLipSync();
      ttsPlayerRef.current?.dispose();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      rendererRef.current?.dispose();
      rendererRef.current = null;
      trackerRef.current.stop();
      audioRef.current.stop();
    };
  }, [clearPendingSingleClick, stopChatLipSync]);

  const activeRigUrl = useMemo(() => {
    const activeChar =
      characters.find((c) => c.id === characterId) ??
      defaultCharacters.find((c) => c.id === characterId) ??
      defaultCharacters[0];
    return activeChar?.rigUrl ?? '';
  }, [characterId, characters, defaultCharacters]);
  const hasActiveRigRef = useRef(Boolean(activeRigUrl));
  hasActiveRigRef.current = Boolean(activeRigUrl);

  // Load / hot-swap character rig (strictly keyed on primitive activeRigUrl)
  useEffect(() => {
    if (!activeRigUrl) {
      stopChatLipSync();
      ttsPlayerRef.current?.stop();
      interactionsRef.current.clearChatEmotion();
      setLoading(false);
      return;
    }
    let cancelled = false;

    async function loadRig() {
      setLoading(true);
      stopChatLipSync();
      ttsPlayerRef.current?.stop();
      interactionsRef.current.clearChatEmotion();
      try {
        const pack = findCharacterPack(characterId) ?? findCharacterPack(DEFAULT_CHARACTER_ID);
        const res = await fetch(activeRigUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rawJson: unknown = await res.json();
        const data = parseRigManifest(rawJson, (pack?.id ?? characterId) as CharacterId);
        if (cancelled) return;
        physicsRef.current.reset();
        if (rendererRef.current) {
          await rendererRef.current.loadRig(data, pack?.render);
          if (!cancelled && Object.keys(partStatesRef.current).length > 0) {
            rendererRef.current.updatePartState(partStatesRef.current);
          }
        }
      } catch {
        // Keep transparent canvas on transient fetch error
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadRig();
    return () => {
      cancelled = true;
    };
  }, [activeRigUrl, characterId, stopChatLipSync]);

  // Apply synced state from Studio WebUI
  const applySyncState = useCallback(
    (state: PetSyncState) => {
      if (Array.isArray(state.characters) && state.characters.length > 0) {
        const normalizedCharacters = state.characters.map((ch) =>
          attachPackNames(ch, petLangRef.current)
        );
        setCharacters((prev) =>
          charactersEqual(prev, normalizedCharacters) ? prev : normalizedCharacters
        );
      }
      if (state.characterId) {
        setCharacterId((prev) => (prev === state.characterId ? prev : state.characterId));
      }
      if (state.trackingMode) {
        trackingModeRef.current = state.trackingMode;
        setTrackingMode(state.trackingMode);
      }
      if (state.trackingConfig) {
        trackingConfigRef.current = state.trackingConfig;
      }
      if (state.physicsConfig) {
        physicsConfigRef.current = state.physicsConfig;
      }
      if (state.partStates) {
        partStatesRef.current = state.partStates;
        rendererRef.current?.updatePartState(state.partStates);
      }
      if (state.manualParams) {
        targetParamsRef.current = { ...createDefaultParams(), ...state.manualParams };
      }
      // Only honor explicit handoff booleans (initial boot/reconnect); runtime toggles use tracking:command
      if (typeof state.webcamEnabled === 'boolean') {
        if (state.webcamEnabled && !trackerRef.current.isRunning()) {
          void startPetWebcam();
        } else if (!state.webcamEnabled && trackerRef.current.isRunning()) {
          stopPetWebcam();
        }
      }
      if (typeof state.audioLipSyncEnabled === 'boolean') {
        if (state.audioLipSyncEnabled && !audioActiveRef.current) {
          void startPetAudio();
        } else if (!state.audioLipSyncEnabled && audioActiveRef.current) {
          stopPetAudio();
        }
      }
    },
    [startPetAudio, startPetWebcam, stopPetAudio, stopPetWebcam]
  );

  // Connect to local Vite bridge WebSocket (role=pet) only when attached to Studio dev server
  useEffect(() => {
    const standaloneParam = new URLSearchParams(window.location.search).get('standalone') === '1';
    if (standaloneParam || !import.meta.env.DEV) {
      return;
    }

    const sock = new PetBridgeSocket(
      'pet',
      (msg: PetBridgeMessage) => {
        if (msg.type === 'state:sync') {
          applySyncState(msg.state);
        } else if (msg.type === 'frame:params') {
          remoteFrameRef.current = msg.frame;
          if (msg.frame.source === 'manual' && !msg.frame.mouthOnly) {
            for (const [k, v] of Object.entries(msg.frame.params)) {
              if (typeof v === 'number') {
                manualParamsRef.current[k as ParamId] = v;
              }
            }
            targetParamsRef.current = null;
          }
        } else if (msg.type === 'tracking:command') {
          if (msg.action === 'start-webcam') {
            void startPetWebcam();
          } else if (msg.action === 'stop-webcam') {
            stopPetWebcam();
            if (trackingModeRef.current === 'webcam') {
              trackingModeRef.current = 'cursor';
              setTrackingMode('cursor');
            }
          } else if (msg.action === 'calibrate') {
            trackerRef.current.calibrateNeutral();
            showPetToast(tRef.current.toastCalibrated);
          } else if (msg.action === 'start-audio') {
            void startPetAudio();
          } else if (msg.action === 'stop-audio') {
            stopPetAudio();
          }
        } else if (msg.type === 'studio:connection') {
          if (!msg.connected) {
            remoteFrameRef.current = null;
          }
        }
      },
      (connected) => {
        if (connected) {
          publishStatusRef.current();
        }
      }
    );

    socketRef.current = sock;
    return () => {
      sock.dispose();
      socketRef.current = null;
    };
  }, [applySyncState, showPetToast, startPetAudio, startPetWebcam, stopPetAudio, stopPetWebcam]);

  // Dual-insured pixel-accurate passthrough evaluation + Ctrl-unlock readiness
  const setPassthrough = useCallback((passthrough: boolean) => {
    if (lastPassthroughRef.current === passthrough) return;
    lastPassthroughRef.current = passthrough;
    window.petAPI?.setMousePassthrough(passthrough);
  }, []);

  const scheduleHoverHide = useCallback(() => {
    if (hoverHideTimerRef.current !== null) return;
    hoverHideTimerRef.current = window.setTimeout(() => {
      hoverHideTimerRef.current = null;
      if (!isDraggingRef.current && !isResizingRef.current) {
        setHovered(false);
      }
    }, 260);
  }, []);

  const cancelHoverHide = useCallback(() => {
    if (hoverHideTimerRef.current !== null) {
      window.clearTimeout(hoverHideTimerRef.current);
      hoverHideTimerRef.current = null;
    }
  }, []);

  const resolveHitZone = useCallback((clientX: number, clientY: number): PetHitZone => {
    const renderer = rendererRef.current;
    const metrics = renderer?.getRigMetrics();
    if (renderer && metrics) {
      const modelPt = renderer.clientPointToModelPoint(clientX, clientY, PET_RENDER_OPTIONS);
      if (modelPt) {
        return classifyPetHitZone(modelPt.y, metrics.neckPivot[1]);
      }
    }
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect && rect.height > 0) {
      return clientY - rect.top <= rect.height * 0.36 ? 'head' : 'body';
    }
    return 'body';
  }, []);

  const feedHeadPatMove = useCallback((clientX: number, clientY: number, nowMs: number) => {
    if (isDraggingRef.current || isResizingRef.current || clickThroughLockedRef.current) return;
    const renderer = rendererRef.current;
    const metrics = renderer?.getRigMetrics();
    let inHead = false;
    if (renderer && metrics) {
      const modelPt = renderer.clientPointToModelPoint(clientX, clientY, PET_RENDER_OPTIONS);
      if (modelPt) {
        inHead = isModelPointInHeadPatZone(
          modelPt.x,
          modelPt.y,
          metrics.headPivot,
          metrics.neckPivot,
          metrics.canvasWidth
        );
      }
    }
    interactionsRef.current.recordHeadHoverMove(clientX, clientY, inHead, nowMs);
  }, []);

  const spawnOverlayParticle = useCallback((spawn: PetParticleSpawn) => {
    const canvas = particleCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const scale = Math.max(0.6, Math.min(1.6, rect.width / 340));
    let x = rect.width * 0.5;
    let y = rect.height * 0.22;

    if (spawn.anchor === 'click' && typeof spawn.clientX === 'number' && typeof spawn.clientY === 'number') {
      x = spawn.clientX - rect.left;
      y = spawn.clientY - rect.top;
    } else {
      const renderer = rendererRef.current;
      const metrics = renderer?.getRigMetrics();
      if (renderer && metrics) {
        const targetModelY =
          spawn.anchor === 'head-top'
            ? Math.max(36, metrics.headPivot[1] - 205)
            : Math.max(60, metrics.headPivot[1] - 100);
        const mapped = renderer.modelPointToClientPoint(
          metrics.headPivot[0],
          targetModelY,
          PET_RENDER_OPTIONS
        );
        if (mapped) {
          x = mapped.x;
          y = mapped.y;
        }
      }
    }

    x += (spawn.offsetX ?? 0) * scale;
    y += (spawn.offsetY ?? 0) * scale;

    const pad = 18;
    x = Math.max(pad, Math.min(rect.width - pad, x));
    y = Math.max(pad, Math.min(rect.height - pad, y));
    particlesRef.current.spawn(spawn.kind, x, y, spawn.count ?? 1);
  }, []);

  const evaluatePointerAt = useCallback(
    (x: number, y: number, insideBounds: boolean, ctrlPressed: boolean) => {
      if (isDraggingRef.current || isResizingRef.current || pendingPointerRef.current !== null) {
        cancelHoverHide();
        setPassthrough(false);
        return;
      }

      if (clickThroughLockedRef.current) {
        cancelHoverHide();
        if (hoveredRef.current) setHovered(false);
        // Only arm Ctrl+Click unlock when Ctrl is held AND cursor is over opaque character pixels
        if (!insideBounds || !ctrlPressed) {
          if (ctrlUnlockReadyRef.current) setCtrlUnlockReady(false);
          setPassthrough(true);
          return;
        }
        const overEmptyCard = !hasActiveRigRef.current && pointInElement(emptyCardRef.current, x, y, 4);
        const overChar = overEmptyCard || Boolean(rendererRef.current?.isOpaqueAtClientPoint(x, y, 12));
        if (overChar) {
          if (!ctrlUnlockReadyRef.current) setCtrlUnlockReady(true);
          setPassthrough(false);
        } else {
          if (ctrlUnlockReadyRef.current) setCtrlUnlockReady(false);
          setPassthrough(true);
        }
        return;
      }

      if (ctrlUnlockReadyRef.current) setCtrlUnlockReady(false);

      if (!insideBounds) {
        setPassthrough(true);
        if (hoveredRef.current) scheduleHoverHide();
        return;
      }

      const overResizeGrip = hoveredRef.current && pointInElement(resizeGripRef.current, x, y, 8);
      const overEmptyCard = !hasActiveRigRef.current && pointInElement(emptyCardRef.current, x, y, 4);
      const overCharacter =
        overResizeGrip || overEmptyCard || Boolean(rendererRef.current?.isOpaqueAtClientPoint(x, y, 12));

      if (overCharacter) {
        cancelHoverHide();
        if (!hoveredRef.current) setHovered(true);
        setPassthrough(false);
      } else {
        setPassthrough(true);
        if (hoveredRef.current) scheduleHoverHide();
      }
    },
    [cancelHoverHide, scheduleHoverHide, setPassthrough]
  );

  const cancelActiveGestures = useCallback(() => {
    clearPendingSingleClick();
    pendingPointerRef.current = null;
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      window.petAPI?.endDrag();
      interactionsRef.current.endDrag(performance.now());
    }
    if (isResizingRef.current) {
      isResizingRef.current = false;
      window.petAPI?.endResize();
    }
  }, [clearPendingSingleClick]);

  // Cancel active drag/resize if OS focus is lost mid-gesture (Alt+Tab, UAC, etc.)
  useEffect(() => {
    window.addEventListener('blur', cancelActiveGestures);
    return () => window.removeEventListener('blur', cancelActiveGestures);
  }, [cancelActiveGestures]);

  // Load initial pet runtime settings (e.g. sleep behavior and language) on mount
  useEffect(() => {
    const api = window.petAPI;
    if (!api?.getSettings) return;
    let cancelled = false;
    void api
      .getSettings()
      .then((runtimeSettings) => {
        if (cancelled) return;
        if (!hasLiveSleepSettingsRef.current && runtimeSettings?.sleep) {
          interactionsRef.current.setSleepSettings(runtimeSettings.sleep, performance.now());
        }
        if (!hasLiveTtsSettingsRef.current && runtimeSettings?.tts) {
          ttsPlayerRef.current?.updateConfig(runtimeSettings.tts);
        }
        if (runtimeSettings?.personaVoices && typeof runtimeSettings.personaVoices === 'object') {
          personaVoicesRef.current = {
            ...runtimeSettings.personaVoices,
            ...personaVoicesRef.current,
          };
        }
        if (
          !hasLiveLanguageRef.current &&
          (runtimeSettings?.resolvedLanguage === 'ja' || runtimeSettings?.resolvedLanguage === 'en')
        ) {
          setPetLang(runtimeSettings.resolvedLanguage);
        }
      })
      .catch(() => {
        // Ignore transient IPC read failures and keep default settings
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Electron IPC listeners (global cursor tick + tray/main actions)
  useEffect(() => {
    const api = window.petAPI;
    if (!api) return;

    const offCursor = api.onCursorTick((tick) => {
      const nowMs = performance.now();
      cursorTargetRef.current = tick.normalized;
      ctrlPressedRef.current = Boolean(tick.ctrlPressed);

      if (tick.screen) {
        if (isDraggingRef.current) {
          interactionsRef.current.updateDragScreenPosition(tick.screen.x, tick.screen.y, nowMs);
        } else {
          const prev = lastScreenCursorRef.current;
          if (prev) {
            const movedPx = Math.hypot(tick.screen.x - prev.x, tick.screen.y - prev.y);
            if (movedPx >= 10) {
              interactionsRef.current.recordActivity(nowMs, 'move');
            }
          }
          lastScreenCursorRef.current = { x: tick.screen.x, y: tick.screen.y };
        }
      }

      if (
        tick.local.insideBounds &&
        !isDraggingRef.current &&
        !isResizingRef.current &&
        nowMs - lastPointerMoveMsRef.current > 40
      ) {
        feedHeadPatMove(tick.local.x, tick.local.y, nowMs);
      }

      evaluatePointerAt(
        tick.local.x,
        tick.local.y,
        tick.local.insideBounds,
        Boolean(tick.ctrlPressed)
      );
    });

    const offGlobalInput = api.onGlobalInput?.((evt) => {
      if (isDraggingRef.current || isResizingRef.current) return;
      if (
        evt.kind === 'click' &&
        (pendingPointerRef.current !== null || !lastPassthroughRef.current)
      ) {
        return;
      }
      interactionsRef.current.triggerInputNod(evt.kind, performance.now(), {
        allowNod: nodOnInputRef.current,
      });
    });

    const offChatActivity = api.onChatActivity?.((evt) => {
      if (!evt) return;
      const nowMs = performance.now();
      if (evt.phase === 'thinking') {
        stopChatLipSync();
        ttsPlayerRef.current?.stop();
        interactionsRef.current.clearChatEmotion();
        interactionsRef.current.setChatThinking(true, nowMs);
      } else if (evt.phase === 'speaking') {
        interactionsRef.current.setChatThinking(false, nowMs);
        if (evt.characterId && evt.characterId !== characterIdRef.current) {
          return;
        }
        stopChatLipSync();
        ttsPlayerRef.current?.stop();
        interactionsRef.current.triggerChatReplyNod(nowMs);
        if (evt.emotion) {
          interactionsRef.current.triggerChatEmotion(evt.emotion, evt.intensity ?? null, nowMs);
        }
        const replyText = typeof evt.text === 'string' ? evt.text : '';
        const targetCharId = evt.characterId || characterIdRef.current;
        const voice = normalizeTtsVoice(
          evt.voice ?? personaVoicesRef.current[targetCharId] ?? DEFAULT_TTS_VOICE
        );
        const acceptedByTts = Boolean(
          ttsPlayerRef.current?.speak(replyText, {
            voice,
            language: petLangRef.current,
            emotion: evt.emotion,
            intensity: evt.intensity ?? null,
            onFallback: () => {
              startChatLipSync(replyText);
            },
          })
        );
        if (!acceptedByTts) {
          startChatLipSync(replyText);
        }
      } else {
        stopChatLipSync();
        ttsPlayerRef.current?.stop();
        interactionsRef.current.setChatThinking(false, nowMs);
        interactionsRef.current.clearChatEmotion();
      }
    });

    const offAction = api.onMainAction((action: PetMainAction) => {
      if (action.type === 'select-character') {
        handleSelectCharacterLocal(action.characterId);
      } else if (action.type === 'toggle-webcam') {
        if (webcamActiveRef.current) {
          stopPetWebcam();
        } else {
          void startPetWebcam();
        }
      } else if (action.type === 'calibrate') {
        trackerRef.current.calibrateNeutral();
        showPetToast(tRef.current.toastCalibrated);
      } else if (action.type === 'toggle-audio') {
        if (audioActiveRef.current) {
          stopPetAudio();
        } else {
          void startPetAudio();
        }
      } else if (action.type === 'lock-changed') {
        cancelActiveGestures();
        lastPassthroughRef.current = true;
        setCtrlUnlockReady(false);
        setClickThroughLocked(action.locked);
        if (action.locked) {
          setHovered(false);
          showPetToast(
            formatPetMessage(tRef.current.toastLocked, {
              shortcut: unlockShortcutLabelRef.current,
            })
          );
        } else {
          showPetToast(tRef.current.toastUnlocked);
        }
      } else if (action.type === 'nod-on-input-changed') {
        nodOnInputRef.current = action.enabled;
        showPetToast(action.enabled ? tRef.current.toastNodOn : tRef.current.toastNodOff);
      } else if (action.type === 'sleep-settings-changed') {
        hasLiveSleepSettingsRef.current = true;
        interactionsRef.current.setSleepSettings(action.sleep, performance.now());
      } else if (action.type === 'tts-settings-changed') {
        hasLiveTtsSettingsRef.current = true;
        ttsPlayerRef.current?.updateConfig(action.tts);
      } else if (action.type === 'tts-voice-changed') {
        personaVoicesRef.current = {
          ...personaVoicesRef.current,
          [action.characterId]: action.voice,
        };
      } else if (action.type === 'tts-preview') {
        stopChatLipSync();
        ttsPlayerRef.current?.speak(action.text, {
          voice: action.voice,
          speed: action.speed,
          volume: action.volume,
          isPreview: true,
        });
      } else if (action.type === 'tts-stop') {
        stopChatLipSync();
        ttsPlayerRef.current?.stop();
      } else if (action.type === 'chat-focus-changed') {
        interactionsRef.current.setChatFocused(action.focused, performance.now());
      } else if (action.type === 'language-changed') {
        hasLiveLanguageRef.current = true;
        if (action.resolvedLanguage === 'ja' || action.resolvedLanguage === 'en') {
          setPetLang(action.resolvedLanguage);
        }
      } else if (action.type === 'drag-ended') {
        pendingPointerRef.current = null;
        if (isDraggingRef.current) {
          isDraggingRef.current = false;
          interactionsRef.current.endDrag(performance.now());
        }
      } else if (action.type === 'visibility-changed') {
        if (!action.visible) {
          cancelActiveGestures();
          stopChatLipSync();
          ttsPlayerRef.current?.stop();
          setHovered(false);
          setCtrlUnlockReady(false);
        }
        setVisible(action.visible);
      } else if (action.type === 'before-quit') {
        cancelActiveGestures();
        stopChatLipSync();
        ttsPlayerRef.current?.dispose();
        stopPetWebcam();
        stopPetAudio();
      }
    });

    return () => {
      offCursor();
      offGlobalInput?.();
      offChatActivity?.();
      offAction();
      cancelHoverHide();
    };
  }, [
    cancelActiveGestures,
    cancelHoverHide,
    evaluatePointerAt,
    feedHeadPatMove,
    handleSelectCharacterLocal,
    showPetToast,
    startChatLipSync,
    startPetAudio,
    startPetWebcam,
    stopChatLipSync,
    stopPetAudio,
    stopPetWebcam,
  ]);

  // 60fps independent WebGL2 + Physics + Pet-side MediaPipe Face Tracking loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let telemetryAccum = 0;

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      if (targetParamsRef.current) {
        const alpha = 1 - Math.exp(-11 * dt);
        let maxDiff = 0;
        for (const [k, targetVal] of Object.entries(targetParamsRef.current)) {
          const id = k as ParamId;
          const cur = manualParamsRef.current[id];
          const next = lerp(cur, targetVal, alpha);
          manualParamsRef.current[id] = next;
          maxDiff = Math.max(maxDiff, Math.abs(next - targetVal));
        }
        if (maxDiff < 0.004) {
          manualParamsRef.current = { ...targetParamsRef.current };
          targetParamsRef.current = null;
        }
      }

      const working: ParamValues = { ...manualParamsRef.current };
      const mode = trackingModeRef.current;
      let allowAutoBlink = true;

      // 1. Pet-side MediaPipe webcam face tracking with downward-gaze anti-squint & centering
      let faceApplied = false;
      if (trackerRef.current.isRunning()) {
        const { params: tracked, telemetry: tel } = trackerRef.current.step(
          trackingConfigRef.current,
          { petEyeCompensation: true }
        );
        if (tracked && tel.faceDetected) {
          allowAutoBlink = false;
          faceApplied = true;
          Object.assign(working, tracked);
        }
        telemetryAccum += dt;
        if (telemetryAccum >= 0.066) {
          telemetryAccum = 0;
          socketRef.current?.send({ type: 'pet:telemetry', telemetry: tel });
        }
      }

      // 2. Global cursor follow or demo curve when webcam isn't actively driving head
      if (!faceApplied) {
        if (mode === 'demo') {
          const tSec = now / 1000;
          working.ParamAngleX = Math.sin(tSec * 0.92) * 16 + Math.sin(tSec * 0.37) * 4;
          working.ParamAngleY = Math.sin(tSec * 1.2) * 8;
          working.ParamAngleZ = Math.cos(tSec * 0.78) * 7.5;
          working.ParamBodyAngleX = Math.sin(tSec * 0.92 - 0.35) * 7.5;
          working.ParamBodyAngleY = Math.sin(tSec * 1.2 - 0.4) * 3.5;
          working.ParamBodyAngleZ = Math.cos(tSec * 0.78 - 0.32) * 5.2;
          working.ParamArmL = Math.sin(tSec * 1.15) * 0.2;
          working.ParamArmR = Math.sin(tSec * 1.15 + 0.6) * 0.2;
          working.ParamEyeBallX = Math.sin(tSec * 1.35) * 0.7;
          working.ParamEyeBallY = Math.sin(tSec * 0.85) * 0.32;
          const talkGate = Math.max(0, Math.sin(tSec * 0.85));
          const syllable = Math.max(0, Math.sin(tSec * 5.2) * 0.5 + 0.5) * talkGate;
          working.ParamMouthOpenY = Math.max(working.ParamMouthOpenY, syllable * 0.68);
          working.ParamMouthFunnel = Math.max(
            working.ParamMouthFunnel,
            Math.max(0, Math.cos(tSec * 2.1)) * 0.4 * talkGate
          );
          working.ParamMouthForm = lerp(
            working.ParamMouthForm,
            0.35 + Math.sin(tSec * 1.7) * 0.5,
            talkGate * 0.6
          );
        } else if (mode !== 'manual') {
          const petSuppression = smoothstep(0, 1, interactionsRef.current.getPetBlend());
          const cursorLag = cursorLagRef.current;
          const followScale = stepCursorLag3Stage(
            cursorLag,
            cursorTargetRef.current.x,
            cursorTargetRef.current.y,
            dt,
            petSuppression
          );
          const eyeX = cursorLag.eyeX * followScale;
          const eyeY = cursorLag.eyeY * followScale;
          const headX = cursorLag.headX * followScale;
          const headY = cursorLag.headY * followScale;
          const bodyX = cursorLag.bodyX * followScale;
          const bodyY = cursorLag.bodyY * followScale;

          working.ParamAngleX = headX * 24;
          working.ParamAngleY = headY * 18;
          working.ParamAngleZ = headX * -7.5;
          working.ParamBodyAngleX = bodyX * 9.5;
          working.ParamBodyAngleY = bodyY * 4.5;
          working.ParamBodyAngleZ = bodyX * -5.5;
          working.ParamEyeBallX = eyeX * 0.88;
          working.ParamEyeBallY = eyeY * 0.75;
          working.ParamArmL = -bodyX * 0.14 + bodyY * 0.08;
          working.ParamArmR = bodyX * 0.14 + bodyY * 0.08;
        }
      }

      // 3. Lip-sync priority: Mic lip-sync > Local TTS lip-sync > Silent chat text lip-sync
      //    (Step 4 remoteFrame overrides all of these with highest priority)
      let chatLipSyncActive = false;
      let ttsLipSyncActive = false;
      const ttsPlayer = ttsPlayerRef.current;
      const ttsMouth = ttsMouthScratchRef.current;
      const ttsSampled = ttsPlayer ? ttsPlayer.sampleMouth(ttsMouth, dt) : false;

      if (audioActiveRef.current) {
        const lip = audioRef.current.getMouthOpen();
        if (lip > 0.03) {
          working.ParamMouthOpenY = Math.max(working.ParamMouthOpenY, lip);
        }
      } else if (ttsSampled) {
        ttsLipSyncActive = true;
        working.ParamMouthOpenY = Math.max(working.ParamMouthOpenY, ttsMouth.open);
        working.ParamMouthForm = ttsMouth.form;
        working.ParamMouthFunnel = Math.max(working.ParamMouthFunnel, ttsMouth.funnel);
        working.ParamMouthPucker = Math.max(working.ParamMouthPucker, ttsMouth.pucker);
      } else if (chatLipSyncRef.current) {
        const lip = chatLipSyncRef.current;
        const elapsedMs = now - lip.startMs;
        let targetShape: ChatMouthShape = CHAT_VISEME_SHAPES.REST;
        let fade = 0;
        if (elapsedMs >= 0 && elapsedMs < lip.durationMs) {
          const seg = findSegmentAt(lip.timeline, elapsedMs);
          targetShape = CHAT_VISEME_SHAPES[seg?.viseme ?? 'REST'];
          const remainingMs = lip.durationMs - elapsedMs;
          fade =
            remainingMs < CHAT_LIPSYNC_FADE_OUT_MS
              ? Math.max(0, remainingMs / CHAT_LIPSYNC_FADE_OUT_MS)
              : 1;
        }
        const mAlpha = 1 - Math.exp(-22 * dt);
        lip.open = lerp(lip.open, targetShape.open * fade, mAlpha);
        lip.form = lerp(lip.form, lerp(0.25, targetShape.form, fade), mAlpha);
        lip.funnel = lerp(lip.funnel, targetShape.funnel * fade, mAlpha);
        lip.pucker = lerp(lip.pucker, targetShape.pucker * fade, mAlpha);

        if (elapsedMs >= lip.durationMs && lip.open < 0.015) {
          chatLipSyncRef.current = null;
        } else {
          chatLipSyncActive = true;
          working.ParamMouthOpenY = Math.max(working.ParamMouthOpenY, lip.open);
          working.ParamMouthForm = lip.form;
          working.ParamMouthFunnel = Math.max(working.ParamMouthFunnel, lip.funnel);
          working.ParamMouthPucker = Math.max(working.ParamMouthPucker, lip.pucker);
        }
      }

      // 4. Remote live frame from WebUI (TTS mouth highest priority; TTL 250ms)
      const remote = remoteFrameRef.current;
      const remoteActive = Boolean(remote && Date.now() - remote.ts <= 250);
      if (remote && remoteActive) {
        if (remote.mouthOnly) {
          if (typeof remote.params.ParamMouthOpenY === 'number') {
            working.ParamMouthOpenY = remote.params.ParamMouthOpenY;
          }
          if (typeof remote.params.ParamMouthForm === 'number') {
            working.ParamMouthForm = remote.params.ParamMouthForm;
          }
          if (typeof remote.params.ParamMouthFunnel === 'number') {
            working.ParamMouthFunnel = remote.params.ParamMouthFunnel;
          }
          if (typeof remote.params.ParamMouthPucker === 'number') {
            working.ParamMouthPucker = remote.params.ParamMouthPucker;
          }
        } else {
          Object.assign(working, remote.params);
        }
      }

      // 5. Desktop pet reactions (click hop, head-pat, idle doze, ear twitch, drag flail)
      const externalFaceActive = faceApplied || Boolean(remoteActive && remote && !remote.mouthOnly);
      const audioMouthActive =
        audioActiveRef.current ||
        ttsLipSyncActive ||
        Boolean(ttsPlayer?.isSpeaking()) ||
        chatLipSyncActive ||
        Boolean(remoteActive && remote && remote.mouthOnly);
      const interaction = interactionsRef.current.step(working, {
        dt,
        nowMs: now,
        externalFaceActive,
        audioActive: audioMouthActive,
        cursorFollowEnabled: mode !== 'manual' && mode !== 'demo',
      });

      const finalParams = physicsRef.current.update(
        dt,
        working,
        physicsConfigRef.current,
        allowAutoBlink && interaction.allowAutoBlink,
        interaction.physicsForces
      );
      rendererRef.current?.render(finalParams, PET_RENDER_OPTIONS, interaction.motion);

      if (interaction.spawns.length > 0) {
        for (let i = 0; i < interaction.spawns.length; i++) {
          spawnOverlayParticle(interaction.spawns[i]);
        }
      }
      if (particleCanvasRef.current) {
        particlesRef.current.updateAndDraw(particleCanvasRef.current, dt);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [spawnOverlayParticle]);

  // Pointer drag vs. short click, Ctrl/Option+Left-Click passthrough toggle, right-click menu & wheel zoom
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const isUnlockMod = e.ctrlKey || (IS_MAC_PLATFORM && e.altKey) || ctrlPressedRef.current;
    const overEmptyCard =
      !hasActiveRigRef.current && pointInElement(emptyCardRef.current, e.clientX, e.clientY, 4);
    const overChar =
      overEmptyCard || Boolean(rendererRef.current?.isOpaqueAtClientPoint(e.clientX, e.clientY, 12));

    // Ctrl (or Option on macOS) + Left Click toggles click-through lock without triggering a drag
    if (isUnlockMod && overChar) {
      e.preventDefault();
      clearPendingSingleClick();
      window.petAPI?.setClickThroughLocked(!clickThroughLockedRef.current);
      return;
    }

    if (clickThroughLockedRef.current || !overChar) return;
    const nowMs = performance.now();
    const zone = resolveHitZone(e.clientX, e.clientY);
    pendingPointerRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      screenX: e.screenX,
      screenY: e.screenY,
      downTime: nowMs,
      zone,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setPassthrough(false);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const nowMs = performance.now();
    if (isDraggingRef.current) {
      window.petAPI?.dragMove();
      interactionsRef.current.updateDragScreenPosition(e.screenX, e.screenY, nowMs);
      return;
    }

    const pending = pendingPointerRef.current;
    if (pending && pending.pointerId === e.pointerId) {
      const distClient = Math.hypot(e.clientX - pending.clientX, e.clientY - pending.clientY);
      const distScreen = Math.hypot(e.screenX - pending.screenX, e.screenY - pending.screenY);
      if (Math.max(distClient, distScreen) >= DRAG_THRESHOLD_PX) {
        clearPendingSingleClick();
        pendingPointerRef.current = null;
        isDraggingRef.current = true;
        window.petAPI?.startDrag();
        interactionsRef.current.beginDrag(e.screenX, e.screenY, nowMs);
      }
      return;
    }

    if (isResizingRef.current) {
      window.petAPI?.resizeMove();
      return;
    }

    if (!clickThroughLockedRef.current) {
      lastPointerMoveMsRef.current = nowMs;
      interactionsRef.current.recordActivity(nowMs, 'move');
      feedHeadPatMove(e.clientX, e.clientY, nowMs);
    }

    if (nowMs - lastPointerHitCheckRef.current < 20) return;
    lastPointerHitCheckRef.current = nowMs;
    evaluatePointerAt(
      e.clientX,
      e.clientY,
      true,
      e.ctrlKey || (IS_MAC_PLATFORM && e.altKey) || ctrlPressedRef.current
    );
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const nowMs = performance.now();
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      window.petAPI?.endDrag();
      interactionsRef.current.endDrag(nowMs);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      return;
    }

    const pending = pendingPointerRef.current;
    if (pending && (pending.pointerId === e.pointerId || e.type !== 'pointerup')) {
      pendingPointerRef.current = null;
      if (e.type === 'pointerup' && nowMs - pending.downTime <= CLICK_MAX_DURATION_MS) {
        const prevTap = lastShortClickRef.current;
        const isDoubleTap =
          prevTap !== null &&
          nowMs - prevTap.time <= DOUBLE_CLICK_MAX_INTERVAL_MS &&
          Math.hypot(e.clientX - prevTap.clientX, e.clientY - prevTap.clientY) <=
            DOUBLE_CLICK_MAX_DISTANCE_PX;

        if (isDoubleTap) {
          clearPendingSingleClick();
          if (
            !clickThroughLockedRef.current &&
            rendererRef.current?.isOpaqueAtClientPoint(e.clientX, e.clientY, 12)
          ) {
            window.petAPI?.openChat();
          }
        } else {
          clearPendingSingleClick();
          const tapZone = pending.zone;
          const tapX = e.clientX;
          const tapY = e.clientY;
          lastShortClickRef.current = {
            time: nowMs,
            clientX: tapX,
            clientY: tapY,
            zone: tapZone,
          };
          pendingSingleClickTimerRef.current = window.setTimeout(() => {
            pendingSingleClickTimerRef.current = null;
            lastShortClickRef.current = null;
            if (
              hasActiveRigRef.current &&
              !isDraggingRef.current &&
              !isResizingRef.current &&
              !clickThroughLockedRef.current
            ) {
              interactionsRef.current.triggerClick(tapZone, performance.now(), tapX, tapY);
            }
          }, DOUBLE_CLICK_MAX_INTERVAL_MS);
        }
      }
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleStageContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (IS_MAC_PLATFORM && e.ctrlKey && e.button !== 2) return;
    if (clickThroughLockedRef.current) return;
    const overEmptyCard =
      !hasActiveRigRef.current && pointInElement(emptyCardRef.current, e.clientX, e.clientY, 4);
    if (!overEmptyCard && !rendererRef.current?.isOpaqueAtClientPoint(e.clientX, e.clientY, 12)) {
      return;
    }
    clearPendingSingleClick();
    window.petAPI?.showContextMenu();
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (clickThroughLockedRef.current) return;
    if (!rendererRef.current?.isOpaqueAtClientPoint(e.clientX, e.clientY, 12)) return;
    window.petAPI?.wheelZoom(e.deltaY);
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || clickThroughLockedRef.current) return;
    e.stopPropagation();
    clearPendingSingleClick();
    isResizingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    window.petAPI?.startResize();
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isResizingRef.current) return;
    e.stopPropagation();
    window.petAPI?.resizeMove();
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isResizingRef.current) return;
    e.stopPropagation();
    isResizingRef.current = false;
    window.petAPI?.endResize();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const showResizeGrip = hovered && !clickThroughLocked && !loading;
  const badgeText = ctrlUnlockReady
    ? formatPetMessage(t.unlockBadge, { shortcut: unlockShortcutLabel })
    : petToast;

  return (
    <div
      className={`relative w-screen h-screen overflow-hidden select-none bg-transparent ${
        ctrlUnlockReady
          ? 'cursor-pointer'
          : clickThroughLocked
            ? 'cursor-default'
            : 'cursor-grab active:cursor-grabbing'
      }`}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
      onLostPointerCapture={handleStagePointerUp}
      onContextMenu={handleStageContextMenu}
      onWheel={handleStageWheel}
    >
      <video ref={videoRef} playsInline muted className="hidden" />
      <canvas ref={canvasRef} className="w-full h-full block bg-transparent" />
      <canvas
        ref={particleCanvasRef}
        className="fixed inset-0 w-full h-full pointer-events-none z-20 bg-transparent"
      />

      {!activeRigUrl && !loading && (
        <div className="fixed inset-0 z-10 flex items-center justify-center p-4 pointer-events-none">
          <div
            ref={emptyCardRef}
            className="pointer-events-auto w-full max-w-[280px] rounded-2xl p-4 text-center shadow-xl"
            style={{
              background: 'rgba(15, 23, 42, 0.86)',
              backdropFilter: 'blur(18px) saturate(160%)',
              WebkitBackdropFilter: 'blur(18px) saturate(160%)',
              border: '1px solid rgba(255, 255, 255, 0.16)',
              color: '#f8fafc',
            }}
          >
            <p className="text-[13px] font-semibold">{t.noCharTitle}</p>
            <p className="text-[11px] text-slate-300 mt-1.5 leading-relaxed">
              {t.noCharPetDesc}
            </p>
            <div
              className="mt-2.5 rounded-lg px-2.5 py-2 text-left text-[10.5px] font-mono text-sky-200 space-y-1"
              style={{
                background: 'rgba(255, 255, 255, 0.07)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
              }}
            >
              <div className="truncate">src/characters/&lt;id&gt;/pack.json</div>
              <div className="truncate">public/characters/&lt;id&gt;/rig.json</div>
            </div>
            <p className="text-[10px] text-slate-400 mt-2.5">{t.noCharPetHint}</p>
          </div>
        </div>
      )}

      {/* Minimal non-interactive status badge (Ctrl-unlock readiness or 1.5s toast) */}
      {badgeText && (
        <div
          className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap pointer-events-none shadow-md"
          style={{
            background: 'rgba(15, 23, 42, 0.78)',
            color: '#f8fafc',
            backdropFilter: 'blur(10px)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
          }}
        >
          {badgeText}
        </div>
      )}

      {/* Subtle Bottom-Right Proportional Resize Corner Handle (only when unlocked & hovered) */}
      <div
        ref={resizeGripRef}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        onLostPointerCapture={handleResizePointerUp}
        title={t.resizeHint}
        className={`fixed bottom-1.5 right-1.5 z-30 w-4 h-4 rounded flex items-end justify-end p-0.5 cursor-nwse-resize transition-opacity duration-200 ${
          showResizeGrip ? 'opacity-65 hover:opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        style={{
          background: 'rgba(15, 23, 42, 0.28)',
          border: '1px solid rgba(255, 255, 255, 0.22)',
        }}
      >
        <span
          className="block w-2 h-2 border-r-[1.5px] border-b-[1.5px] rounded-br-[1px]"
          style={{ borderColor: 'rgba(255, 255, 255, 0.85)' }}
        />
      </div>

      <span className="sr-only">{trackingMode}</span>
    </div>
  );
}

export default PetApp;
