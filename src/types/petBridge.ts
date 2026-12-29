import type {
  FaceTrackingConfig,
  ParamValues,
  PhysicsConfig,
  TrackingMode,
  TrackingTelemetry,
} from './live2d';
import type { PetChatEmotion } from '../engine/petInteractions';
import type { PetTtsVoice } from '../engine/petTtsText';
import type { PetLanguageSetting, PetResolvedLanguage } from '../i18n/petTranslations';

export type { PetChatEmotion, PetLanguageSetting, PetResolvedLanguage, PetTtsVoice };

export interface PetCharacterOption {
  id: string;
  name: string;
  names?: Partial<Record<PetResolvedLanguage, string>>;
  rigUrl: string;
  appearance?: string;
}

export interface PetPartStateMap {
  [partId: string]: {
    visible: boolean;
    opacity: number;
  };
}

export interface PetSyncState {
  characterId: string;
  characters: PetCharacterOption[];
  trackingMode: TrackingMode;
  activeExpressionId: string;
  trackingConfig: FaceTrackingConfig;
  physicsConfig: PhysicsConfig;
  partStates: PetPartStateMap;
  manualParams: ParamValues;
  /** Initial handoff flags sent on /api/pet/open; omitted on ongoing state:sync updates */
  webcamEnabled?: boolean;
  audioLipSyncEnabled?: boolean;
}

export interface PetLiveFrame {
  source: 'speech' | 'manual';
  params: Partial<ParamValues>;
  mouthOnly: boolean;
  ts: number;
}

export interface PetRuntimeStatus {
  available: boolean;
  open: boolean;
  visible: boolean;
  clickThroughLocked: boolean;
  characterId: string;
  webcamActive: boolean;
  audioActive: boolean;
  electronAvailable?: boolean;
}

export type PetCommandAction =
  | 'show'
  | 'toggle-visible'
  | 'toggle-lock'
  | 'reset-bounds'
  | 'quit';

export type PetTrackingCommandAction =
  | 'start-webcam'
  | 'stop-webcam'
  | 'calibrate'
  | 'start-audio'
  | 'stop-audio';

export type PetBridgeMessage =
  | { type: 'state:sync'; state: PetSyncState }
  | { type: 'tracking:command'; action: PetTrackingCommandAction }
  | { type: 'frame:params'; frame: PetLiveFrame }
  | { type: 'pet:status'; status: PetRuntimeStatus }
  | { type: 'pet:telemetry'; telemetry: TrackingTelemetry }
  | { type: 'pet:character-changed'; characterId: string }
  | { type: 'studio:connection'; connected: boolean }
  | { type: 'pet:command'; action: PetCommandAction };

export interface PetCursorTick {
  normalized: { x: number; y: number };
  local: { x: number; y: number; insideBounds: boolean };
  screen?: { x: number; y: number };
  ctrlPressed: boolean;
}

export type PetGlobalInputKind = 'key' | 'click';

export interface PetGlobalInputEvent {
  kind: PetGlobalInputKind;
  ts: number;
}

export interface PetTraySyncPayload {
  characterId: string;
  characters: PetCharacterOption[];
  webcamActive: boolean;
  audioActive: boolean;
}

export interface PetSleepSettings {
  enabled: boolean;
  drowsyStartSeconds: number;
}

export interface PetSleepPatch {
  enabled?: boolean;
  drowsyStartSeconds?: number;
}

export interface PetTtsSettings {
  enabled: boolean;
  speed: number;
  volume: number;
}

export interface PetTtsPatch {
  enabled?: boolean;
  speed?: number;
  volume?: number;
}

export interface PetTtsPreviewOptions {
  voice?: PetTtsVoice;
  speed?: number;
  volume?: number;
  text?: string;
}

export interface PetRuntimeSettings {
  language?: PetLanguageSetting;
  resolvedLanguage?: PetResolvedLanguage;
  sleep: PetSleepSettings;
  tts?: PetTtsSettings;
  personaVoices?: Record<string, PetTtsVoice>;
}

export type PetMainAction =
  | { type: 'select-character'; characterId: string }
  | { type: 'toggle-webcam' }
  | { type: 'calibrate' }
  | { type: 'toggle-audio' }
  | { type: 'lock-changed'; locked: boolean }
  | { type: 'nod-on-input-changed'; enabled: boolean }
  | { type: 'sleep-settings-changed'; sleep: PetSleepSettings }
  | { type: 'tts-settings-changed'; tts: PetTtsSettings }
  | { type: 'tts-voice-changed'; characterId: string; voice: PetTtsVoice }
  | {
      type: 'tts-preview';
      voice: PetTtsVoice;
      speed: number;
      volume: number;
      text: string;
    }
  | { type: 'tts-stop' }
  | { type: 'chat-focus-changed'; focused: boolean }
  | {
      type: 'language-changed';
      language: PetLanguageSetting;
      resolvedLanguage: PetResolvedLanguage;
    }
  | { type: 'visibility-changed'; visible: boolean }
  | { type: 'drag-ended' }
  | { type: 'before-quit' };

export type PetChatActivityPhase = 'idle' | 'thinking' | 'speaking';

export interface PetChatActivityEvent {
  phase: PetChatActivityPhase;
  text?: string;
  emotion?: PetChatEmotion;
  intensity?: number | null;
  characterId?: string;
  voice?: PetTtsVoice;
}

export type PetChatMessageRole = 'user' | 'assistant' | 'error';

export interface PetChatMessage {
  id: string;
  role: PetChatMessageRole;
  text: string;
  timestamp: number;
  durationSeconds?: number | null;
  characterId?: string;
  emotion?: PetChatEmotion;
  intensity?: number | null;
}

export interface PetChatState {
  language?: PetLanguageSetting;
  resolvedLanguage?: PetResolvedLanguage;
  messages: PetChatMessage[];
  isBusy: boolean;
  isTtsSpeaking?: boolean;
  busyCharacterId?: string | null;
  busyCharacterName?: string | null;
  selectedModel: string | null;
  selectedModelLabel: string | null;
  hasConversation: boolean;
  hasCharacter?: boolean;
  characterId?: string;
  characterName?: string;
  showEmotionBadge?: boolean;
  emotionLabels?: Partial<Record<PetChatEmotion, string>>;
}

export interface PetChatActionResult {
  ok: boolean;
  code?: string;
  error?: string;
  cancelled?: boolean;
  reply?: string;
  response?: string;
  emotion?: PetChatEmotion;
  intensity?: number | null;
  characterId?: string;
}

export interface PetChatElectronAPI {
  getState: () => Promise<PetChatState | null>;
  sendMessage: (text: string) => Promise<PetChatActionResult>;
  cancel: () => Promise<PetChatActionResult>;
  resetConversation: (characterId?: string) => Promise<PetChatActionResult>;
  close: () => void;
  notifyTyping: () => void;
  onStateUpdated: (cb: (state: PetChatState) => void) => () => void;
  onFocusInput: (cb: () => void) => () => void;
}

export type PetSettingsModelsStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface PetSettingsModelItem {
  id: string;
  label: string;
}

export interface PetPersonaPreset {
  id: string;
  label: string;
  description: string;
  prompt: string;
}

export interface PetPersonaSetting {
  presetId: string;
  customInstruction: string;
  appearance?: string;
  voice?: PetTtsVoice;
}

export interface PetPersonaPatch {
  presetId?: string;
  customInstruction?: string;
  appearance?: string | null;
  voice?: PetTtsVoice;
}

export interface PetChatUiSettings {
  showEmotionBadge: boolean;
}

export interface PetSettingsCharacterOption {
  id: string;
  name: string;
  defaultAppearance?: string;
}

export interface PetSettingsState {
  language?: PetLanguageSetting;
  resolvedLanguage?: PetResolvedLanguage;
  selectedModel: string | null;
  sleep?: PetSleepSettings;
  tts?: PetTtsSettings;
  modelsStatus: PetSettingsModelsStatus;
  models: PetSettingsModelItem[];
  modelsError: string | null;
  agyBinaryPath: string;
  activeCharacterId?: string;
  availableCharacters?: PetSettingsCharacterOption[];
  chatUi?: PetChatUiSettings;
  personas?: Record<string, PetPersonaSetting>;
  personaPresets?: PetPersonaPreset[];
  defaultPresetId?: string;
  maxCustomInstructionLength?: number;
  maxAppearanceLength?: number;
}

export interface PetSettingsActionResult {
  ok: boolean;
  error?: string;
  state?: PetSettingsState;
  conversationReset?: boolean;
}

export interface PetGenerateAppearanceResult {
  ok: boolean;
  appearance?: string;
  sourcePath?: string;
  sourceKind?: 'master' | 'picked';
  cancelled?: boolean;
  code?: string;
  error?: string;
}

export interface PetSettingsElectronAPI {
  getState: () => Promise<PetSettingsState | null>;
  setLanguage: (language: PetLanguageSetting) => Promise<PetSettingsActionResult>;
  setModel: (modelId: string | null) => Promise<PetSettingsActionResult>;
  setPersona: (
    characterId: string,
    patch: PetPersonaPatch
  ) => Promise<PetSettingsActionResult>;
  generateAppearance: (characterId: string) => Promise<PetGenerateAppearanceResult>;
  setShowEmotionBadge: (enabled: boolean) => Promise<PetSettingsActionResult>;
  setSleep: (patch: PetSleepPatch) => Promise<PetSettingsActionResult>;
  setTts: (patch: PetTtsPatch) => Promise<PetSettingsActionResult>;
  previewTts: (options?: PetTtsPreviewOptions) => Promise<PetSettingsActionResult>;
  refreshModels: () => Promise<PetSettingsActionResult>;
  onStateUpdated: (cb: (state: PetSettingsState) => void) => () => void;
}

export interface PetElectronAPI {
  setMousePassthrough: (passthrough: boolean) => void;
  startDrag: () => void;
  dragMove: () => void;
  endDrag: () => void;
  wheelZoom: (deltaY: number) => void;
  startResize: () => void;
  resizeMove: () => void;
  endResize: () => void;
  resetBounds: () => void;
  setVisible: (visible: boolean) => void;
  setClickThroughLocked: (locked: boolean) => void;
  showContextMenu: () => void;
  closePet: () => void;
  syncTrayState: (payload: PetTraySyncPayload) => void;
  syncTtsSpeaking?: (speaking: boolean) => void;
  openChat: () => void;
  getSettings: () => Promise<PetRuntimeSettings | null>;
  onCursorTick: (cb: (tick: PetCursorTick) => void) => () => void;
  onGlobalInput: (cb: (event: PetGlobalInputEvent) => void) => () => void;
  onMainAction: (cb: (action: PetMainAction) => void) => () => void;
  onChatActivity: (cb: (event: PetChatActivityEvent) => void) => () => void;
}

declare global {
  interface Window {
    petAPI?: PetElectronAPI;
    petChatAPI?: PetChatElectronAPI;
    petSettingsAPI?: PetSettingsElectronAPI;
  }
}

export interface CanvasRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Convert CSS client coordinates into clamped WebGL framebuffer pixel coordinates
 * with Y-axis flipped (origin at bottom-left). Returns null when outside the canvas.
 */
export function resolveCanvasPixelCoords(
  clientX: number,
  clientY: number,
  rect: CanvasRectLike,
  canvasWidth: number,
  canvasHeight: number
): { glX: number; glY: number } | null {
  if (rect.width <= 0 || rect.height <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return null;
  }
  const relX = clientX - rect.left;
  const relY = clientY - rect.top;
  if (relX < 0 || relY < 0 || relX >= rect.width || relY >= rect.height) {
    return null;
  }
  const scaleX = canvasWidth / rect.width;
  const scaleY = canvasHeight / rect.height;
  const px = Math.min(canvasWidth - 1, Math.max(0, Math.floor(relX * scaleX)));
  const py = Math.min(canvasHeight - 1, Math.max(0, Math.floor(relY * scaleY)));
  return {
    glX: px,
    glY: canvasHeight - 1 - py,
  };
}
