import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cpu,
  Eraser,
  FolderLock,
  Globe,
  Info,
  Loader2,
  MessageSquareText,
  Moon,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  CHARACTER_PACKS,
  DEFAULT_CHARACTER_ID,
  resolvePackCopy,
} from './characters/registry';
import {
  DEFAULT_SLEEP_DROWSY_START_SEC,
  DEFAULT_SLEEP_ENABLED,
  MAX_SLEEP_DROWSY_START_SEC,
  MIN_SLEEP_DROWSY_START_SEC,
  SLEEP_FULL_OFFSET_SEC,
} from './engine/petInteractions';
import {
  PET_TRANSLATIONS,
  detectInitialPetLanguage,
  formatPetMessage,
  type PetLanguageSetting,
  type PetResolvedLanguage,
} from './i18n/petTranslations';
import type {
  PetPersonaPatch,
  PetPersonaPreset,
  PetSettingsCharacterOption,
  PetSettingsState,
  PetSleepPatch,
  PetTtsPatch,
  PetTtsVoice,
} from './types/petBridge';

type SettingsCategoryId = 'general' | 'models' | 'character' | 'workspace';
type SaveSuccessKey = 'saved' | 'savedReset' | 'chatUpdated';
type SaveErrorKey = 'language' | 'model' | 'sleep' | 'tts' | 'persona' | 'chatUi';

interface SettingsCategoryItem {
  id: SettingsCategoryId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const DEFAULT_PRESET_ID = 'friendly';
const DEFAULT_MAX_CUSTOM_INSTRUCTION_LENGTH = 500;
const DEFAULT_MAX_APPEARANCE_LENGTH = 300;
const SLEEP_SLIDER_DEBOUNCE_MS = 180;
const TTS_SLIDER_DEBOUNCE_MS = 160;
const DEFAULT_TTS_ENABLED = false;
const DEFAULT_TTS_SPEED = 1.0;
const MIN_TTS_SPEED = 0.7;
const MAX_TTS_SPEED = 1.5;
const DEFAULT_TTS_VOLUME = 1.0;
const MIN_TTS_VOLUME = 0.0;
const MAX_TTS_VOLUME = 1.0;
const DEFAULT_TTS_VOICE: PetTtsVoice = 'mio';

function clampTtsSpeed(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TTS_SPEED;
  return Math.round(Math.min(MAX_TTS_SPEED, Math.max(MIN_TTS_SPEED, value)) * 100) / 100;
}

function clampTtsVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TTS_VOLUME;
  return Math.round(Math.min(MAX_TTS_VOLUME, Math.max(MIN_TTS_VOLUME, value)) * 100) / 100;
}

function normalizeTtsVoiceOption(value: unknown): PetTtsVoice {
  return value === 'yamato' ? 'yamato' : DEFAULT_TTS_VOICE;
}

function createInitialSettingsState(lang: PetResolvedLanguage): PetSettingsState {
  return {
    language: 'auto',
    resolvedLanguage: lang,
    selectedModel: null,
    sleep: {
      enabled: DEFAULT_SLEEP_ENABLED,
      drowsyStartSeconds: DEFAULT_SLEEP_DROWSY_START_SEC,
    },
    tts: {
      enabled: DEFAULT_TTS_ENABLED,
      speed: DEFAULT_TTS_SPEED,
      volume: DEFAULT_TTS_VOLUME,
    },
    modelsStatus: 'idle',
    models: [],
    modelsError: null,
    agyBinaryPath: 'agy',
    activeCharacterId: DEFAULT_CHARACTER_ID ?? '',
    availableCharacters: [],
    chatUi: {
      showEmotionBadge: false,
    },
    personas: {},
    personaPresets: [],
    defaultPresetId: DEFAULT_PRESET_ID,
    maxCustomInstructionLength: DEFAULT_MAX_CUSTOM_INSTRUCTION_LENGTH,
    maxAppearanceLength: DEFAULT_MAX_APPEARANCE_LENGTH,
  };
}

function clampSleepDrowsyStartSeconds(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SLEEP_DROWSY_START_SEC;
  return Math.min(
    MAX_SLEEP_DROWSY_START_SEC,
    Math.max(MIN_SLEEP_DROWSY_START_SEC, Math.round(value))
  );
}

function clampUnicodeChars(value: string, maxLength: number): string {
  const chars = Array.from(value);
  if (chars.length <= maxLength) {
    return value;
  }
  return chars.slice(0, maxLength).join('');
}

function normalizeInstructionForCompare(value: string, maxLength: number): string {
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  return clampUnicodeChars(normalized, maxLength);
}

export function PetSettingsApp() {
  const [initialLang] = useState<PetResolvedLanguage>(detectInitialPetLanguage);
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>('general');
  const [settingsState, setSettingsState] = useState<PetSettingsState>(() =>
    createInitialSettingsState(initialLang)
  );
  const [saveFeedback, setSaveFeedback] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveSuccessKey, setSaveSuccessKey] = useState<SaveSuccessKey>('saved');
  const [saveErrorState, setSaveErrorState] = useState<{
    key: SaveErrorKey;
    message?: string;
  } | null>(null);
  const [refreshRequested, setRefreshRequested] = useState(false);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>(
    DEFAULT_CHARACTER_ID ?? ''
  );
  const [draftByCharacter, setDraftByCharacter] = useState<Record<string, string>>({});
  const [appearanceDraftByCharacter, setAppearanceDraftByCharacter] = useState<
    Record<string, string>
  >({});
  const [generatingAppearanceForChar, setGeneratingAppearanceForChar] = useState<string | null>(
    null
  );
  const [appearanceGenFeedback, setAppearanceGenFeedback] = useState<{
    characterId: string;
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const [sleepDraftSeconds, setSleepDraftSeconds] = useState<number | null>(null);
  const [sleepInputText, setSleepInputText] = useState<string | null>(null);
  const [ttsDraftSpeed, setTtsDraftSpeed] = useState<number | null>(null);
  const [ttsDraftVolume, setTtsDraftVolume] = useState<number | null>(null);
  const [ttsPreviewPending, setTtsPreviewPending] = useState(false);

  const saveFeedbackTimerRef = useRef<number | null>(null);
  const saveRequestSeqRef = useRef(0);
  const hasUserPickedCharacterRef = useRef(false);
  const sleepDebounceTimerRef = useRef<number | null>(null);
  const pendingSleepSecondsRef = useRef<number | null>(null);
  const ttsSpeedDebounceRef = useRef<number | null>(null);
  const pendingTtsSpeedRef = useRef<number | null>(null);
  const ttsVolumeDebounceRef = useRef<number | null>(null);
  const pendingTtsVolumeRef = useRef<number | null>(null);
  const ttsPreviewTimerRef = useRef<number | null>(null);

  const languageSetting: PetLanguageSetting =
    settingsState.language === 'auto' ||
    settingsState.language === 'ja' ||
    settingsState.language === 'en'
      ? settingsState.language
      : 'auto';
  const resolvedLang: PetResolvedLanguage =
    settingsState.resolvedLanguage === 'ja' || settingsState.resolvedLanguage === 'en'
      ? settingsState.resolvedLanguage
      : initialLang;
  const t = PET_TRANSLATIONS[resolvedLang];

  const settingsCategories = useMemo<SettingsCategoryItem[]>(
    () => [
      {
        id: 'general',
        label: t.catGeneralLabel,
        description: t.catGeneralDesc,
        icon: SlidersHorizontal,
      },
      {
        id: 'models',
        label: t.catModelsLabel,
        description: t.catModelsDesc,
        icon: Cpu,
      },
      {
        id: 'character',
        label: t.catCharacterLabel,
        description: t.catCharacterDesc,
        icon: Sparkles,
      },
      {
        id: 'workspace',
        label: t.catWorkspaceLabel,
        description: t.catWorkspaceDesc,
        icon: FolderLock,
      },
    ],
    [t]
  );

  const saveSuccessLabel =
    saveSuccessKey === 'savedReset'
      ? t.saveStatusSavedReset
      : saveSuccessKey === 'chatUpdated'
        ? t.saveStatusChatUpdated
        : t.saveStatusSaved;

  const saveError = useMemo(() => {
    if (!saveErrorState) return null;
    if (saveErrorState.message && saveErrorState.message.trim()) {
      return saveErrorState.message;
    }
    switch (saveErrorState.key) {
      case 'language':
        return t.saveErrorLanguage;
      case 'model':
        return t.saveErrorModel;
      case 'sleep':
        return t.saveErrorSleep;
      case 'tts':
        return t.saveErrorTts;
      case 'persona':
        return t.saveErrorPersona;
      case 'chatUi':
        return t.saveErrorChatUi;
    }
  }, [saveErrorState, t]);

  // Keep window title and html lang attribute in sync with resolved language
  useEffect(() => {
    document.title = t.settingsWindowTitle;
    document.documentElement.lang = resolvedLang;
  }, [resolvedLang, t.settingsWindowTitle]);

  // Sync light/dark theme with OS appearance
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = (matchesDark: boolean) => {
      document.documentElement.dataset.theme = matchesDark ? 'dark' : 'light';
    };
    applyTheme(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      applyTheme(event.matches);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, []);

  // Load initial state and subscribe to live updates from main process
  useEffect(() => {
    const api = window.petSettingsAPI;
    if (!api) return;

    let cancelled = false;
    void api.getState().then((initial) => {
      if (!cancelled && initial) {
        setSettingsState(initial);
        if (!hasUserPickedCharacterRef.current && initial.activeCharacterId) {
          setSelectedCharacterId(initial.activeCharacterId);
        }
      }
    });

    const offState = api.onStateUpdated((nextState) => {
      if (nextState) {
        setSettingsState(nextState);
        if (!hasUserPickedCharacterRef.current && nextState.activeCharacterId) {
          setSelectedCharacterId(nextState.activeCharacterId);
        }
      }
    });

    return () => {
      cancelled = true;
      offState();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
      }
      if (sleepDebounceTimerRef.current !== null) {
        window.clearTimeout(sleepDebounceTimerRef.current);
      }
      if (ttsSpeedDebounceRef.current !== null) {
        window.clearTimeout(ttsSpeedDebounceRef.current);
      }
      if (ttsVolumeDebounceRef.current !== null) {
        window.clearTimeout(ttsVolumeDebounceRef.current);
      }
      if (ttsPreviewTimerRef.current !== null) {
        window.clearTimeout(ttsPreviewTimerRef.current);
      }
    };
  }, []);

  const scheduleClearFeedback = useCallback((durationMs = 1800) => {
    if (saveFeedbackTimerRef.current !== null) {
      window.clearTimeout(saveFeedbackTimerRef.current);
    }
    saveFeedbackTimerRef.current = window.setTimeout(() => {
      saveFeedbackTimerRef.current = null;
      setSaveFeedback('idle');
    }, durationMs);
  }, []);

  const handleSelectLanguage = useCallback(
    async (nextLanguage: PetLanguageSetting) => {
      if (nextLanguage === languageSetting && saveFeedback !== 'error') {
        return;
      }
      const optimisticResolved: PetResolvedLanguage =
        nextLanguage === 'ja' || nextLanguage === 'en' ? nextLanguage : initialLang;
      const api = window.petSettingsAPI;
      if (!api) {
        setSettingsState((prev) => ({
          ...prev,
          language: nextLanguage,
          resolvedLanguage: optimisticResolved,
        }));
        return;
      }

      const seq = ++saveRequestSeqRef.current;
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
        saveFeedbackTimerRef.current = null;
      }
      setSaveFeedback('saving');
      setSaveErrorState(null);
      setSettingsState((prev) => ({
        ...prev,
        language: nextLanguage,
        ...(nextLanguage === 'ja' || nextLanguage === 'en'
          ? { resolvedLanguage: nextLanguage }
          : {}),
      }));

      try {
        const res = await api.setLanguage(nextLanguage);
        if (seq !== saveRequestSeqRef.current) return;
        if (res?.state) {
          setSettingsState(res.state);
        }
        if (res?.ok) {
          setSaveSuccessKey('saved');
          setSaveFeedback('saved');
          scheduleClearFeedback();
        } else {
          setSaveFeedback('error');
          setSaveErrorState({ key: 'language', message: res?.error });
        }
      } catch (err) {
        if (seq !== saveRequestSeqRef.current) return;
        setSaveFeedback('error');
        setSaveErrorState({
          key: 'language',
          message: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [initialLang, languageSetting, saveFeedback, scheduleClearFeedback]
  );

  const handleSelectModel = useCallback(
    async (modelId: string | null) => {
      if (modelId === settingsState.selectedModel && saveFeedback !== 'error') {
        return;
      }
      const api = window.petSettingsAPI;
      if (!api) {
        setSettingsState((prev) => ({ ...prev, selectedModel: modelId }));
        return;
      }

      const seq = ++saveRequestSeqRef.current;
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
        saveFeedbackTimerRef.current = null;
      }
      setSaveFeedback('saving');
      setSaveErrorState(null);
      setSettingsState((prev) => ({ ...prev, selectedModel: modelId }));

      try {
        const res = await api.setModel(modelId);
        if (seq !== saveRequestSeqRef.current) return;
        if (res?.state) {
          setSettingsState(res.state);
        }
        if (res?.ok) {
          setSaveSuccessKey('saved');
          setSaveFeedback('saved');
          scheduleClearFeedback();
        } else {
          setSaveFeedback('error');
          setSaveErrorState({ key: 'model', message: res?.error });
        }
      } catch (err) {
        if (seq !== saveRequestSeqRef.current) return;
        setSaveFeedback('error');
        setSaveErrorState({
          key: 'model',
          message: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [saveFeedback, scheduleClearFeedback, settingsState.selectedModel]
  );

  const handleRefreshModels = useCallback(async () => {
    const api = window.petSettingsAPI;
    if (!api) return;

    setRefreshRequested(true);
    try {
      const res = await api.refreshModels();
      if (res?.state) {
        setSettingsState(res.state);
      }
    } finally {
      setRefreshRequested(false);
    }
  }, []);

  const maxInstructionLength =
    settingsState.maxCustomInstructionLength ?? DEFAULT_MAX_CUSTOM_INSTRUCTION_LENGTH;
  const maxAppearanceLength =
    settingsState.maxAppearanceLength ?? DEFAULT_MAX_APPEARANCE_LENGTH;

  const builtInCharacters = useMemo<PetSettingsCharacterOption[]>(
    () =>
      CHARACTER_PACKS.map((pack) => ({
        id: pack.id,
        name: resolvePackCopy(pack, resolvedLang).name,
        ...(pack.appearance ? { defaultAppearance: pack.appearance } : {}),
      })),
    [resolvedLang]
  );

  const builtInAppearanceById = useMemo(() => {
    const map = new Map<string, string>();
    for (const pack of CHARACTER_PACKS) {
      if (pack.appearance) {
        map.set(pack.id, pack.appearance);
      }
    }
    return map;
  }, []);

  const visibleCharacters = useMemo<PetSettingsCharacterOption[]>(() => {
    const rawList =
      Array.isArray(settingsState.availableCharacters) &&
      settingsState.availableCharacters.length > 0
        ? settingsState.availableCharacters
        : builtInCharacters;

    const seen = new Set<string>();
    const out: PetSettingsCharacterOption[] = [];
    for (const item of rawList) {
      const id = typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const defaultAppearance =
        typeof item.defaultAppearance === 'string' && item.defaultAppearance.trim()
          ? item.defaultAppearance
          : builtInAppearanceById.get(id);
      out.push({
        id,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id,
        ...(defaultAppearance ? { defaultAppearance } : {}),
      });
    }

    return out;
  }, [builtInAppearanceById, builtInCharacters, settingsState.availableCharacters]);

  const effectiveCharacterId = useMemo<string | null>(() => {
    if (visibleCharacters.length === 0) return null;
    if (selectedCharacterId && visibleCharacters.some((ch) => ch.id === selectedCharacterId)) {
      return selectedCharacterId;
    }
    return visibleCharacters[0]?.id ?? null;
  }, [selectedCharacterId, visibleCharacters]);

  const personaPresets = useMemo<PetPersonaPreset[]>(
    () => (Array.isArray(settingsState.personaPresets) ? settingsState.personaPresets : []),
    [settingsState.personaPresets]
  );

  const defaultPresetId = settingsState.defaultPresetId || DEFAULT_PRESET_ID;

  const selectedCharacterOption = useMemo(
    () => visibleCharacters.find((ch) => ch.id === effectiveCharacterId) ?? null,
    [effectiveCharacterId, visibleCharacters]
  );

  const savedPersona = useMemo(() => {
    const entry = effectiveCharacterId ? settingsState.personas?.[effectiveCharacterId] : undefined;
    const hasAppearanceOverride = typeof entry?.appearance === 'string';
    const packDefaultAppearance = selectedCharacterOption?.defaultAppearance ?? '';
    return {
      presetId: entry?.presetId || defaultPresetId,
      customInstruction: entry?.customInstruction ?? '',
      voice: normalizeTtsVoiceOption(entry?.voice),
      hasAppearanceOverride,
      packDefaultAppearance,
      appearance: hasAppearanceOverride ? (entry?.appearance ?? '') : packDefaultAppearance,
    };
  }, [defaultPresetId, effectiveCharacterId, selectedCharacterOption, settingsState.personas]);

  const selectedPreset = useMemo(() => {
    if (personaPresets.length === 0) return null;
    return (
      personaPresets.find((p) => p.id === savedPersona.presetId) ??
      personaPresets.find((p) => p.id === defaultPresetId) ??
      personaPresets[0]
    );
  }, [defaultPresetId, personaPresets, savedPersona.presetId]);

  const currentInstructionDraft =
    effectiveCharacterId && draftByCharacter[effectiveCharacterId] !== undefined
      ? draftByCharacter[effectiveCharacterId]
      : savedPersona.customInstruction;

  const currentInstructionCharCount = useMemo(
    () => Array.from(currentInstructionDraft).length,
    [currentInstructionDraft]
  );

  const isInstructionDirty = useMemo(() => {
    const normalizedDraft = normalizeInstructionForCompare(
      currentInstructionDraft,
      maxInstructionLength
    );
    const normalizedSaved = normalizeInstructionForCompare(
      savedPersona.customInstruction,
      maxInstructionLength
    );
    return normalizedDraft !== normalizedSaved;
  }, [currentInstructionDraft, maxInstructionLength, savedPersona.customInstruction]);

  const currentAppearanceDraft =
    effectiveCharacterId && appearanceDraftByCharacter[effectiveCharacterId] !== undefined
      ? appearanceDraftByCharacter[effectiveCharacterId]
      : savedPersona.appearance;

  const currentAppearanceCharCount = useMemo(
    () => Array.from(currentAppearanceDraft).length,
    [currentAppearanceDraft]
  );

  const isAppearanceDirty = useMemo(() => {
    const normalizedDraft = normalizeInstructionForCompare(
      currentAppearanceDraft,
      maxAppearanceLength
    );
    const normalizedSaved = normalizeInstructionForCompare(
      savedPersona.appearance,
      maxAppearanceLength
    );
    return normalizedDraft !== normalizedSaved;
  }, [currentAppearanceDraft, maxAppearanceLength, savedPersona.appearance]);

  const isGeneratingCurrentAppearance =
    Boolean(effectiveCharacterId) && generatingAppearanceForChar === effectiveCharacterId;
  const currentAppearanceGenFeedback =
    effectiveCharacterId && appearanceGenFeedback?.characterId === effectiveCharacterId
      ? appearanceGenFeedback
      : null;

  const showEmotionBadge = Boolean(settingsState.chatUi?.showEmotionBadge);
  const sleepEnabled = settingsState.sleep?.enabled ?? DEFAULT_SLEEP_ENABLED;
  const savedSleepSeconds = clampSleepDrowsyStartSeconds(
    settingsState.sleep?.drowsyStartSeconds ?? DEFAULT_SLEEP_DROWSY_START_SEC
  );
  const displaySleepSeconds = sleepDraftSeconds ?? savedSleepSeconds;
  const displaySleepInputText = sleepInputText ?? String(displaySleepSeconds);

  const ttsEnabled = settingsState.tts?.enabled ?? DEFAULT_TTS_ENABLED;
  const savedTtsSpeed = clampTtsSpeed(settingsState.tts?.speed ?? DEFAULT_TTS_SPEED);
  const savedTtsVolume = clampTtsVolume(settingsState.tts?.volume ?? DEFAULT_TTS_VOLUME);
  const displayTtsSpeed = ttsDraftSpeed ?? savedTtsSpeed;
  const displayTtsVolume = ttsDraftVolume ?? savedTtsVolume;

  const clearPendingTtsDebounces = useCallback(() => {
    if (ttsSpeedDebounceRef.current !== null) {
      window.clearTimeout(ttsSpeedDebounceRef.current);
      ttsSpeedDebounceRef.current = null;
    }
    if (ttsVolumeDebounceRef.current !== null) {
      window.clearTimeout(ttsVolumeDebounceRef.current);
      ttsVolumeDebounceRef.current = null;
    }
    pendingTtsSpeedRef.current = null;
    pendingTtsVolumeRef.current = null;
  }, []);

  const saveTtsPatch = useCallback(
    async (patch: PetTtsPatch) => {
      const sanitizedPatch: PetTtsPatch = {};
      if (typeof patch.enabled === 'boolean') {
        sanitizedPatch.enabled = patch.enabled;
      }
      if (typeof patch.speed === 'number' && Number.isFinite(patch.speed)) {
        sanitizedPatch.speed = clampTtsSpeed(patch.speed);
      }
      if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
        sanitizedPatch.volume = clampTtsVolume(patch.volume);
      }
      if (
        sanitizedPatch.enabled === undefined &&
        sanitizedPatch.speed === undefined &&
        sanitizedPatch.volume === undefined
      ) {
        return;
      }

      const api = window.petSettingsAPI;
      if (!api || typeof api.setTts !== 'function') {
        setSettingsState((prev) => ({
          ...prev,
          tts: {
            enabled: sanitizedPatch.enabled ?? prev.tts?.enabled ?? DEFAULT_TTS_ENABLED,
            speed: sanitizedPatch.speed ?? prev.tts?.speed ?? DEFAULT_TTS_SPEED,
            volume: sanitizedPatch.volume ?? prev.tts?.volume ?? DEFAULT_TTS_VOLUME,
          },
        }));
        setTtsDraftSpeed(null);
        setTtsDraftVolume(null);
        return;
      }

      const seq = ++saveRequestSeqRef.current;
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
        saveFeedbackTimerRef.current = null;
      }
      setSaveFeedback('saving');
      setSaveErrorState(null);
      setSettingsState((prev) => ({
        ...prev,
        tts: {
          enabled: sanitizedPatch.enabled ?? prev.tts?.enabled ?? DEFAULT_TTS_ENABLED,
          speed: sanitizedPatch.speed ?? prev.tts?.speed ?? DEFAULT_TTS_SPEED,
          volume: sanitizedPatch.volume ?? prev.tts?.volume ?? DEFAULT_TTS_VOLUME,
        },
      }));

      try {
        const res = await api.setTts(sanitizedPatch);
        if (seq !== saveRequestSeqRef.current) return;
        if (res?.state) {
          setSettingsState(res.state);
        }
        if (pendingTtsSpeedRef.current === null) {
          setTtsDraftSpeed(null);
        }
        if (pendingTtsVolumeRef.current === null) {
          setTtsDraftVolume(null);
        }
        if (res?.ok) {
          setSaveSuccessKey('saved');
          setSaveFeedback('saved');
          scheduleClearFeedback();
        } else {
          setSaveFeedback('error');
          setSaveErrorState({ key: 'tts', message: res?.error });
        }
      } catch (err) {
        if (seq !== saveRequestSeqRef.current) return;
        if (pendingTtsSpeedRef.current === null) {
          setTtsDraftSpeed(null);
        }
        if (pendingTtsVolumeRef.current === null) {
          setTtsDraftVolume(null);
        }
        setSaveFeedback('error');
        setSaveErrorState({
          key: 'tts',
          message: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [scheduleClearFeedback]
  );

  const handleToggleTtsEnabled = useCallback(() => {
    const nextEnabled = !ttsEnabled;
    const pendingSpeed = pendingTtsSpeedRef.current;
    const pendingVolume = pendingTtsVolumeRef.current;
    clearPendingTtsDebounces();
    const patch: PetTtsPatch = {
      enabled: nextEnabled,
      ...(pendingSpeed !== null ? { speed: pendingSpeed } : {}),
      ...(pendingVolume !== null ? { volume: pendingVolume } : {}),
    };
    void saveTtsPatch(patch);
  }, [clearPendingTtsDebounces, saveTtsPatch, ttsEnabled]);

  const flushPendingTtsSpeed = useCallback(() => {
    const pending = pendingTtsSpeedRef.current;
    if (pending === null) return;
    if (ttsSpeedDebounceRef.current !== null) {
      window.clearTimeout(ttsSpeedDebounceRef.current);
      ttsSpeedDebounceRef.current = null;
    }
    pendingTtsSpeedRef.current = null;
    if (pending === savedTtsSpeed && saveFeedback !== 'error') {
      setTtsDraftSpeed(null);
      return;
    }
    void saveTtsPatch({ speed: pending });
  }, [saveFeedback, saveTtsPatch, savedTtsSpeed]);

  const handleTtsSpeedSliderChange = useCallback(
    (rawValue: string) => {
      const clamped = clampTtsSpeed(Number(rawValue));
      setTtsDraftSpeed(clamped);
      pendingTtsSpeedRef.current = clamped;
      if (ttsSpeedDebounceRef.current !== null) {
        window.clearTimeout(ttsSpeedDebounceRef.current);
      }
      ttsSpeedDebounceRef.current = window.setTimeout(() => {
        ttsSpeedDebounceRef.current = null;
        const target = pendingTtsSpeedRef.current;
        pendingTtsSpeedRef.current = null;
        if (target === null) return;
        void saveTtsPatch({ speed: target });
      }, TTS_SLIDER_DEBOUNCE_MS);
    },
    [saveTtsPatch]
  );

  const handleResetTtsSpeed = useCallback(() => {
    if (ttsSpeedDebounceRef.current !== null) {
      window.clearTimeout(ttsSpeedDebounceRef.current);
      ttsSpeedDebounceRef.current = null;
    }
    pendingTtsSpeedRef.current = null;
    if (savedTtsSpeed === DEFAULT_TTS_SPEED && saveFeedback !== 'error') {
      setTtsDraftSpeed(null);
      return;
    }
    setTtsDraftSpeed(DEFAULT_TTS_SPEED);
    void saveTtsPatch({ speed: DEFAULT_TTS_SPEED });
  }, [saveFeedback, saveTtsPatch, savedTtsSpeed]);

  const flushPendingTtsVolume = useCallback(() => {
    const pending = pendingTtsVolumeRef.current;
    if (pending === null) return;
    if (ttsVolumeDebounceRef.current !== null) {
      window.clearTimeout(ttsVolumeDebounceRef.current);
      ttsVolumeDebounceRef.current = null;
    }
    pendingTtsVolumeRef.current = null;
    if (pending === savedTtsVolume && saveFeedback !== 'error') {
      setTtsDraftVolume(null);
      return;
    }
    void saveTtsPatch({ volume: pending });
  }, [saveFeedback, saveTtsPatch, savedTtsVolume]);

  const handleTtsVolumeSliderChange = useCallback(
    (rawValue: string) => {
      const clamped = clampTtsVolume(Number(rawValue) / 100);
      setTtsDraftVolume(clamped);
      pendingTtsVolumeRef.current = clamped;
      if (ttsVolumeDebounceRef.current !== null) {
        window.clearTimeout(ttsVolumeDebounceRef.current);
      }
      ttsVolumeDebounceRef.current = window.setTimeout(() => {
        ttsVolumeDebounceRef.current = null;
        const target = pendingTtsVolumeRef.current;
        pendingTtsVolumeRef.current = null;
        if (target === null) return;
        void saveTtsPatch({ volume: target });
      }, TTS_SLIDER_DEBOUNCE_MS);
    },
    [saveTtsPatch]
  );

  const clearPendingSleepDebounce = useCallback(() => {
    if (sleepDebounceTimerRef.current !== null) {
      window.clearTimeout(sleepDebounceTimerRef.current);
      sleepDebounceTimerRef.current = null;
    }
    pendingSleepSecondsRef.current = null;
  }, []);

  const saveSleepPatch = useCallback(
    async (patch: PetSleepPatch) => {
      const sanitizedPatch: PetSleepPatch = {};
      if (typeof patch.enabled === 'boolean') {
        sanitizedPatch.enabled = patch.enabled;
      }
      if (
        typeof patch.drowsyStartSeconds === 'number' &&
        Number.isFinite(patch.drowsyStartSeconds)
      ) {
        sanitizedPatch.drowsyStartSeconds = clampSleepDrowsyStartSeconds(patch.drowsyStartSeconds);
      }
      if (
        sanitizedPatch.enabled === undefined &&
        sanitizedPatch.drowsyStartSeconds === undefined
      ) {
        return;
      }

      const api = window.petSettingsAPI;
      if (!api) {
        setSettingsState((prev) => ({
          ...prev,
          sleep: {
            enabled: sanitizedPatch.enabled ?? prev.sleep?.enabled ?? DEFAULT_SLEEP_ENABLED,
            drowsyStartSeconds:
              sanitizedPatch.drowsyStartSeconds ??
              prev.sleep?.drowsyStartSeconds ??
              DEFAULT_SLEEP_DROWSY_START_SEC,
          },
        }));
        setSleepDraftSeconds(null);
        return;
      }

      const seq = ++saveRequestSeqRef.current;
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
        saveFeedbackTimerRef.current = null;
      }
      setSaveFeedback('saving');
      setSaveErrorState(null);
      setSettingsState((prev) => ({
        ...prev,
        sleep: {
          enabled: sanitizedPatch.enabled ?? prev.sleep?.enabled ?? DEFAULT_SLEEP_ENABLED,
          drowsyStartSeconds:
            sanitizedPatch.drowsyStartSeconds ??
            prev.sleep?.drowsyStartSeconds ??
            DEFAULT_SLEEP_DROWSY_START_SEC,
        },
      }));

      try {
        const res = await api.setSleep(sanitizedPatch);
        if (seq !== saveRequestSeqRef.current) return;
        if (res?.state) {
          setSettingsState(res.state);
        }
        if (pendingSleepSecondsRef.current === null) {
          setSleepDraftSeconds(null);
        }
        if (res?.ok) {
          setSaveSuccessKey('saved');
          setSaveFeedback('saved');
          scheduleClearFeedback();
        } else {
          setSaveFeedback('error');
          setSaveErrorState({ key: 'sleep', message: res?.error });
        }
      } catch (err) {
        if (seq !== saveRequestSeqRef.current) return;
        if (pendingSleepSecondsRef.current === null) {
          setSleepDraftSeconds(null);
        }
        setSaveFeedback('error');
        setSaveErrorState({
          key: 'sleep',
          message: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [scheduleClearFeedback]
  );

  const handleToggleSleepEnabled = useCallback(() => {
    const nextEnabled = !sleepEnabled;
    const pendingSec = pendingSleepSecondsRef.current;
    clearPendingSleepDebounce();
    setSleepInputText(null);
    const patch: PetSleepPatch =
      pendingSec !== null
        ? { enabled: nextEnabled, drowsyStartSeconds: pendingSec }
        : { enabled: nextEnabled };
    void saveSleepPatch(patch);
  }, [clearPendingSleepDebounce, saveSleepPatch, sleepEnabled]);

  const flushPendingSleepSlider = useCallback(() => {
    const pendingSec = pendingSleepSecondsRef.current;
    if (pendingSec === null) return;
    clearPendingSleepDebounce();
    if (pendingSec === savedSleepSeconds && saveFeedback !== 'error') {
      setSleepDraftSeconds(null);
      return;
    }
    void saveSleepPatch({ drowsyStartSeconds: pendingSec });
  }, [clearPendingSleepDebounce, saveFeedback, saveSleepPatch, savedSleepSeconds]);

  const handleSleepSliderChange = useCallback(
    (rawValue: string) => {
      const clamped = clampSleepDrowsyStartSeconds(Number(rawValue));
      setSleepDraftSeconds(clamped);
      setSleepInputText(null);
      pendingSleepSecondsRef.current = clamped;
      if (sleepDebounceTimerRef.current !== null) {
        window.clearTimeout(sleepDebounceTimerRef.current);
      }
      sleepDebounceTimerRef.current = window.setTimeout(() => {
        sleepDebounceTimerRef.current = null;
        const target = pendingSleepSecondsRef.current;
        pendingSleepSecondsRef.current = null;
        if (target === null) return;
        void saveSleepPatch({ drowsyStartSeconds: target });
      }, SLEEP_SLIDER_DEBOUNCE_MS);
    },
    [saveSleepPatch]
  );

  const handleCommitSleepInput = useCallback(() => {
    if (sleepInputText === null) return;
    const trimmed = sleepInputText.trim();
    setSleepInputText(null);
    if (!trimmed) {
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      return;
    }
    const clamped = clampSleepDrowsyStartSeconds(parsed);
    clearPendingSleepDebounce();
    if (clamped === savedSleepSeconds && saveFeedback !== 'error') {
      setSleepDraftSeconds(null);
      return;
    }
    setSleepDraftSeconds(clamped);
    void saveSleepPatch({ drowsyStartSeconds: clamped });
  }, [clearPendingSleepDebounce, saveFeedback, saveSleepPatch, savedSleepSeconds, sleepInputText]);

  const handleResetSleepSeconds = useCallback(() => {
    clearPendingSleepDebounce();
    setSleepInputText(null);
    if (savedSleepSeconds === DEFAULT_SLEEP_DROWSY_START_SEC && saveFeedback !== 'error') {
      setSleepDraftSeconds(null);
      return;
    }
    setSleepDraftSeconds(DEFAULT_SLEEP_DROWSY_START_SEC);
    void saveSleepPatch({ drowsyStartSeconds: DEFAULT_SLEEP_DROWSY_START_SEC });
  }, [clearPendingSleepDebounce, saveFeedback, saveSleepPatch, savedSleepSeconds]);

  const handleSelectCharacterTab = useCallback((characterId: string) => {
    hasUserPickedCharacterRef.current = true;
    setSelectedCharacterId(characterId);
  }, []);

  const handleSavePersona = useCallback(
    async (
      characterId: string,
      patch: PetPersonaPatch,
      clearDraftKind: false | 'instruction' | 'appearance' = false
    ) => {
      const api = window.petSettingsAPI;
      if (!api) {
        setSettingsState((prev) => {
          const prevEntry = prev.personas?.[characterId];
          const nextEntry = {
            presetId:
              patch.presetId ??
              prevEntry?.presetId ??
              prev.defaultPresetId ??
              DEFAULT_PRESET_ID,
            customInstruction:
              patch.customInstruction !== undefined
                ? normalizeInstructionForCompare(patch.customInstruction, maxInstructionLength)
                : prevEntry?.customInstruction ?? '',
            voice: normalizeTtsVoiceOption(patch.voice ?? prevEntry?.voice),
            ...(typeof prevEntry?.appearance === 'string'
              ? { appearance: prevEntry.appearance }
              : {}),
          };
          if (patch.appearance === null) {
            delete nextEntry.appearance;
          } else if (typeof patch.appearance === 'string') {
            nextEntry.appearance = normalizeInstructionForCompare(
              patch.appearance,
              maxAppearanceLength
            );
          }
          return {
            ...prev,
            personas: {
              ...(prev.personas ?? {}),
              [characterId]: nextEntry,
            },
          };
        });
        if (clearDraftKind === 'instruction') {
          setDraftByCharacter((prev) => {
            if (!(characterId in prev)) return prev;
            const next = { ...prev };
            delete next[characterId];
            return next;
          });
        } else if (clearDraftKind === 'appearance') {
          setAppearanceDraftByCharacter((prev) => {
            if (!(characterId in prev)) return prev;
            const next = { ...prev };
            delete next[characterId];
            return next;
          });
        }
        return;
      }

      const seq = ++saveRequestSeqRef.current;
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
        saveFeedbackTimerRef.current = null;
      }
      setSaveFeedback('saving');
      setSaveErrorState(null);

      try {
        const res = await api.setPersona(characterId, patch);
        if (seq !== saveRequestSeqRef.current) return;
        if (res?.state) {
          setSettingsState(res.state);
        }
        if (res?.ok) {
          if (clearDraftKind === 'instruction') {
            setDraftByCharacter((prev) => {
              if (!(characterId in prev)) return prev;
              const next = { ...prev };
              delete next[characterId];
              return next;
            });
          } else if (clearDraftKind === 'appearance') {
            setAppearanceDraftByCharacter((prev) => {
              if (!(characterId in prev)) return prev;
              const next = { ...prev };
              delete next[characterId];
              return next;
            });
            setAppearanceGenFeedback((prev) =>
              prev && prev.characterId === characterId ? null : prev
            );
          }
          setSaveSuccessKey(res.conversationReset ? 'savedReset' : 'saved');
          setSaveFeedback('saved');
          scheduleClearFeedback(2400);
        } else {
          setSaveFeedback('error');
          setSaveErrorState({ key: 'persona', message: res?.error });
        }
      } catch (err) {
        if (seq !== saveRequestSeqRef.current) return;
        setSaveFeedback('error');
        setSaveErrorState({
          key: 'persona',
          message: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [maxAppearanceLength, maxInstructionLength, scheduleClearFeedback]
  );

  const handleSelectPreset = useCallback(
    (nextPresetId: string) => {
      if (!effectiveCharacterId || !nextPresetId || nextPresetId === savedPersona.presetId) return;
      void handleSavePersona(effectiveCharacterId, { presetId: nextPresetId }, false);
    },
    [effectiveCharacterId, handleSavePersona, savedPersona.presetId]
  );

  const handleSelectVoice = useCallback(
    (rawVoice: string) => {
      if (!effectiveCharacterId) return;
      const nextVoice = normalizeTtsVoiceOption(rawVoice);
      if (nextVoice === savedPersona.voice) return;
      void handleSavePersona(effectiveCharacterId, { voice: nextVoice }, false);
    },
    [effectiveCharacterId, handleSavePersona, savedPersona.voice]
  );

  const handlePreviewVoice = useCallback(async () => {
    const api = window.petSettingsAPI;
    if (!api || typeof api.previewTts !== 'function') return;
    setTtsPreviewPending(true);
    if (ttsPreviewTimerRef.current !== null) {
      window.clearTimeout(ttsPreviewTimerRef.current);
    }
    try {
      await api.previewTts({
        voice: savedPersona.voice,
        speed: displayTtsSpeed,
        volume: displayTtsVolume,
        text: t.ttsPreviewSample,
      });
    } finally {
      ttsPreviewTimerRef.current = window.setTimeout(() => {
        ttsPreviewTimerRef.current = null;
        setTtsPreviewPending(false);
      }, 1200);
    }
  }, [displayTtsSpeed, displayTtsVolume, savedPersona.voice, t.ttsPreviewSample]);

  const handleInstructionChange = useCallback(
    (nextValue: string) => {
      if (!effectiveCharacterId) return;
      const clamped = clampUnicodeChars(nextValue, maxInstructionLength);
      setDraftByCharacter((prev) => ({
        ...prev,
        [effectiveCharacterId]: clamped,
      }));
    },
    [effectiveCharacterId, maxInstructionLength]
  );

  const handleSaveCustomInstruction = useCallback(() => {
    if (!effectiveCharacterId || !isInstructionDirty || saveFeedback === 'saving') return;
    void handleSavePersona(
      effectiveCharacterId,
      { customInstruction: currentInstructionDraft },
      'instruction'
    );
  }, [
    currentInstructionDraft,
    effectiveCharacterId,
    handleSavePersona,
    isInstructionDirty,
    saveFeedback,
  ]);

  const handleClearCustomInstruction = useCallback(() => {
    if (!effectiveCharacterId || saveFeedback === 'saving') return;
    const hasSavedInstruction = savedPersona.customInstruction.length > 0;
    if (hasSavedInstruction) {
      setDraftByCharacter((prev) => ({
        ...prev,
        [effectiveCharacterId]: '',
      }));
      void handleSavePersona(effectiveCharacterId, { customInstruction: '' }, 'instruction');
    } else {
      setDraftByCharacter((prev) => {
        if (!(effectiveCharacterId in prev)) return prev;
        const next = { ...prev };
        delete next[effectiveCharacterId];
        return next;
      });
    }
  }, [effectiveCharacterId, handleSavePersona, saveFeedback, savedPersona.customInstruction]);

  const handleAppearanceChange = useCallback(
    (nextValue: string) => {
      if (!effectiveCharacterId) return;
      const clamped = clampUnicodeChars(nextValue, maxAppearanceLength);
      setAppearanceDraftByCharacter((prev) => ({
        ...prev,
        [effectiveCharacterId]: clamped,
      }));
    },
    [effectiveCharacterId, maxAppearanceLength]
  );

  const handleSaveAppearance = useCallback(() => {
    if (!effectiveCharacterId || !isAppearanceDirty || saveFeedback === 'saving') return;
    void handleSavePersona(
      effectiveCharacterId,
      { appearance: currentAppearanceDraft },
      'appearance'
    );
  }, [
    currentAppearanceDraft,
    effectiveCharacterId,
    handleSavePersona,
    isAppearanceDirty,
    saveFeedback,
  ]);

  const handleClearAppearance = useCallback(() => {
    if (!effectiveCharacterId || saveFeedback === 'saving') return;
    if (savedPersona.appearance.length > 0) {
      setAppearanceDraftByCharacter((prev) => ({
        ...prev,
        [effectiveCharacterId]: '',
      }));
      void handleSavePersona(effectiveCharacterId, { appearance: '' }, 'appearance');
    } else {
      setAppearanceDraftByCharacter((prev) => {
        if (!(effectiveCharacterId in prev)) return prev;
        const next = { ...prev };
        delete next[effectiveCharacterId];
        return next;
      });
    }
  }, [effectiveCharacterId, handleSavePersona, saveFeedback, savedPersona.appearance]);

  const handleResetAppearanceToDefault = useCallback(() => {
    if (!effectiveCharacterId || saveFeedback === 'saving') return;
    if (savedPersona.hasAppearanceOverride) {
      void handleSavePersona(effectiveCharacterId, { appearance: null }, 'appearance');
    } else {
      setAppearanceDraftByCharacter((prev) => {
        if (!(effectiveCharacterId in prev)) return prev;
        const next = { ...prev };
        delete next[effectiveCharacterId];
        return next;
      });
      setAppearanceGenFeedback((prev) =>
        prev && prev.characterId === effectiveCharacterId ? null : prev
      );
    }
  }, [effectiveCharacterId, handleSavePersona, saveFeedback, savedPersona.hasAppearanceOverride]);

  const handleGenerateAppearance = useCallback(async () => {
    if (!effectiveCharacterId || generatingAppearanceForChar !== null) return;
    const api = window.petSettingsAPI;
    if (!api || typeof api.generateAppearance !== 'function') return;

    const targetCharId = effectiveCharacterId;
    setGeneratingAppearanceForChar(targetCharId);
    setAppearanceGenFeedback((prev) =>
      prev && prev.characterId === targetCharId ? null : prev
    );

    try {
      const res = await api.generateAppearance(targetCharId);
      if (res?.cancelled) {
        return;
      }
      if (res?.ok && typeof res.appearance === 'string' && res.appearance.trim()) {
        const clamped = clampUnicodeChars(res.appearance.trim(), maxAppearanceLength);
        setAppearanceDraftByCharacter((prev) => ({
          ...prev,
          [targetCharId]: clamped,
        }));
        setAppearanceGenFeedback({
          characterId: targetCharId,
          kind: 'success',
          message:
            res.sourceKind === 'picked'
              ? t.appearanceGeneratedPickedHint
              : t.appearanceGeneratedDraftHint,
        });
      } else {
        setAppearanceGenFeedback({
          characterId: targetCharId,
          kind: 'error',
          message:
            typeof res?.error === 'string' && res.error.trim()
              ? res.error
              : t.appearanceGenerateError,
        });
      }
    } catch (err) {
      setAppearanceGenFeedback({
        characterId: targetCharId,
        kind: 'error',
        message:
          err instanceof Error && err.message.trim() ? err.message : t.appearanceGenerateError,
      });
    } finally {
      setGeneratingAppearanceForChar((prev) => (prev === targetCharId ? null : prev));
    }
  }, [
    effectiveCharacterId,
    generatingAppearanceForChar,
    maxAppearanceLength,
    t.appearanceGenerateError,
    t.appearanceGeneratedDraftHint,
    t.appearanceGeneratedPickedHint,
  ]);

  const handleToggleEmotionBadge = useCallback(async () => {
    const nextEnabled = !showEmotionBadge;
    const api = window.petSettingsAPI;
    if (!api) {
      setSettingsState((prev) => ({
        ...prev,
        chatUi: { ...(prev.chatUi ?? { showEmotionBadge: false }), showEmotionBadge: nextEnabled },
      }));
      return;
    }

    const seq = ++saveRequestSeqRef.current;
    if (saveFeedbackTimerRef.current !== null) {
      window.clearTimeout(saveFeedbackTimerRef.current);
      saveFeedbackTimerRef.current = null;
    }
    setSaveFeedback('saving');
    setSaveErrorState(null);
    setSettingsState((prev) => ({
      ...prev,
      chatUi: { ...(prev.chatUi ?? { showEmotionBadge: false }), showEmotionBadge: nextEnabled },
    }));

    try {
      const res = await api.setShowEmotionBadge(nextEnabled);
      if (seq !== saveRequestSeqRef.current) return;
      if (res?.state) {
        setSettingsState(res.state);
      }
      if (res?.ok) {
        setSaveSuccessKey('chatUpdated');
        setSaveFeedback('saved');
        scheduleClearFeedback();
      } else {
        setSaveFeedback('error');
        setSaveErrorState({ key: 'chatUi', message: res?.error });
      }
    } catch (err) {
      if (seq !== saveRequestSeqRef.current) return;
      setSaveFeedback('error');
      setSaveErrorState({
        key: 'chatUi',
        message: err instanceof Error ? err.message : undefined,
      });
    }
  }, [scheduleClearFeedback, showEmotionBadge]);

  const matchedSelectedModel = useMemo(() => {
    if (!settingsState.selectedModel) return null;
    return settingsState.models.find((m) => m.id === settingsState.selectedModel) ?? null;
  }, [settingsState.models, settingsState.selectedModel]);

  const hasUnknownSelectedModel = Boolean(
    settingsState.selectedModel && !matchedSelectedModel
  );
  const isLoadingModels = settingsState.modelsStatus === 'loading' || refreshRequested;

  const currentModelDisplay = settingsState.selectedModel
    ? matchedSelectedModel?.label || settingsState.selectedModel
    : t.modelsCliDefaultShort;

  const resolvedLanguageDisplayName =
    resolvedLang === 'ja' ? t.languageNameJa : t.languageNameEn;

  const languageOptions: { id: PetLanguageSetting; label: string; hint?: string }[] = [
    { id: 'auto', label: t.languageOptionAuto, hint: t.languageOptionAutoDesc },
    { id: 'ja', label: t.languageOptionJa },
    { id: 'en', label: t.languageOptionEn },
  ];

  return (
    <div
      className="w-screen h-screen flex overflow-hidden select-none"
      style={{
        backgroundColor: 'var(--md-sys-color-surface)',
        color: 'var(--md-sys-color-on-surface)',
      }}
    >
      {/* Left Sidebar (Category Navigation) */}
      <aside
        className="w-48 shrink-0 flex flex-col py-3.5 px-2.5"
        style={{
          backgroundColor: 'var(--md-sys-color-surface-container-low)',
          borderRight: '1px solid var(--md-sys-color-outline-variant)',
        }}
      >
        <div className="px-2.5 pb-3 mb-1">
          <p
            className="text-[11px] font-semibold tracking-wider uppercase"
            style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
          >
            2D Rig Companion
          </p>
          <h1 className="text-[15px] font-semibold leading-snug mt-0.5">{t.settingsHeading}</h1>
        </div>

        <nav
          role="tablist"
          aria-label={t.settingsNavAria}
          aria-orientation="vertical"
          className="flex flex-col gap-1"
        >
          {settingsCategories.map((category) => {
            const Icon = category.icon;
            const isActive = activeCategory === category.id;
            return (
              <button
                key={category.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveCategory(category.id)}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer"
                style={
                  isActive
                    ? {
                        backgroundColor: 'var(--md-sys-color-primary-container)',
                        color: 'var(--md-sys-color-on-primary-container)',
                      }
                    : {
                        backgroundColor: 'transparent',
                        color: 'var(--md-sys-color-on-surface)',
                      }
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="text-[13px] font-medium truncate">{category.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto px-2.5 pt-3">
          <p
            className="text-[11px] leading-relaxed"
            style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
          >
            {t.settingsAutoSaveNote}
          </p>
        </div>
      </aside>

      {/* Right Content Pane */}
      <main className="flex-1 min-w-0 h-full overflow-y-auto studio-scroll">
        {activeCategory === 'general' ? (
          <section
            role="tabpanel"
            aria-label={t.catGeneralLabel}
            className="p-5 max-w-2xl space-y-4"
          >
            {/* Header Row */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-semibold leading-tight">{t.catGeneralLabel}</h2>
                <p
                  className="text-[12px] mt-1"
                  style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                >
                  {t.generalPageDesc}
                </p>
              </div>
              <div className="shrink-0 flex items-center pt-0.5">
                {saveFeedback === 'saving' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-surface-container)',
                      color: 'var(--md-sys-color-on-surface-variant)',
                    }}
                  >
                    <Loader2 className="w-3 h-3 animate-spin" />
                    {t.saveStatusSaving}
                  </span>
                )}
                {saveFeedback === 'saved' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-tertiary-container)',
                      color: 'var(--md-sys-color-on-tertiary-container)',
                    }}
                  >
                    <Check className="w-3 h-3" />
                    {saveSuccessLabel}
                  </span>
                )}
                {saveFeedback === 'error' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-error-container)',
                      color: 'var(--md-sys-color-on-error-container)',
                    }}
                  >
                    <AlertCircle className="w-3 h-3" />
                    {t.saveStatusFailed}
                  </span>
                )}
              </div>
            </div>

            {saveFeedback === 'error' && saveError && (
              <div
                className="rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
                style={{
                  backgroundColor: 'var(--md-sys-color-error-container)',
                  color: 'var(--md-sys-color-on-error-container)',
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{saveError}</span>
              </div>
            )}

            {/* Display Language Card */}
            <div
              className="rounded-xl p-4 space-y-3.5"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                boxShadow: 'var(--hig-shadow-sm)',
              }}
            >
              <div className="flex items-center gap-2.5">
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: 'var(--md-sys-color-secondary-container)',
                    color: 'var(--md-sys-color-on-secondary-container)',
                  }}
                >
                  <Globe className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[13.5px] font-semibold leading-snug">
                    {t.languageCardTitle}
                  </h3>
                  <p
                    className="text-[11.5px] mt-0.5"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.languageCardDesc}
                  </p>
                </div>
              </div>

              <div
                role="radiogroup"
                aria-label={t.languageRadiogroupAria}
                className="grid grid-cols-3 gap-2 pt-3"
                style={{ borderTop: '1px solid var(--md-sys-color-outline-variant)' }}
              >
                {languageOptions.map((option) => {
                  const isSelected = languageSetting === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => void handleSelectLanguage(option.id)}
                      className="px-3 py-2 rounded-lg text-left transition-colors cursor-pointer flex items-center justify-between gap-2"
                      style={
                        isSelected
                          ? {
                              backgroundColor: 'var(--md-sys-color-primary-container)',
                              border: '1px solid var(--md-sys-color-primary)',
                              color: 'var(--md-sys-color-on-primary-container)',
                            }
                          : {
                              backgroundColor: 'var(--md-sys-color-surface-container-low)',
                              border: '1px solid var(--md-sys-color-outline-variant)',
                              color: 'var(--md-sys-color-on-surface)',
                            }
                      }
                    >
                      <div className="min-w-0">
                        <span className="text-[12.5px] font-semibold block truncate">
                          {option.label}
                        </span>
                        {option.hint && (
                          <span
                            className="text-[10.5px] block truncate mt-0.5"
                            style={{
                              color: isSelected
                                ? 'var(--md-sys-color-on-primary-container)'
                                : 'var(--md-sys-color-on-surface-variant)',
                              opacity: isSelected ? 0.85 : 1,
                            }}
                          >
                            {option.hint}
                          </span>
                        )}
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1">
                {languageSetting === 'auto' && (
                  <p
                    className="text-[11.5px] font-medium"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {formatPetMessage(t.languageAutoResolvedHint, {
                      language: resolvedLanguageDisplayName,
                    })}
                  </p>
                )}
                <p
                  className="text-[11px]"
                  style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                >
                  {t.languageChangeNote}
                </p>
              </div>
            </div>

            {/* Sleep Settings Card */}
            <div
              className="rounded-xl p-4 space-y-4"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                boxShadow: 'var(--hig-shadow-sm)',
              }}
            >
              <div className="flex items-center gap-2.5">
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: 'var(--md-sys-color-secondary-container)',
                    color: 'var(--md-sys-color-on-secondary-container)',
                  }}
                >
                  <Moon className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[13.5px] font-semibold leading-snug">{t.sleepCardTitle}</h3>
                  <p
                    className="text-[11.5px] mt-0.5"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.sleepCardDesc}
                  </p>
                </div>
              </div>

              {/* Toggle Switch Row */}
              <div
                className="pt-3 flex items-center justify-between gap-4"
                style={{ borderTop: '1px solid var(--md-sys-color-outline-variant)' }}
              >
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold leading-snug">{t.sleepToggleTitle}</p>
                  <p
                    className="text-[11.5px] mt-0.5 leading-relaxed"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.sleepToggleDesc}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={sleepEnabled}
                  aria-label={t.sleepToggleTitle}
                  onClick={handleToggleSleepEnabled}
                  className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer"
                  style={{
                    backgroundColor: sleepEnabled
                      ? 'var(--md-sys-color-primary)'
                      : 'var(--md-sys-color-surface-container-highest)',
                    border: sleepEnabled
                      ? '1px solid var(--md-sys-color-primary)'
                      : '1px solid var(--md-sys-color-outline-variant)',
                  }}
                >
                  <span
                    className="inline-block h-4 w-4 rounded-full transition-transform"
                    style={{
                      backgroundColor: sleepEnabled
                        ? 'var(--md-sys-color-on-primary)'
                        : 'var(--md-sys-color-on-surface-variant)',
                      transform: sleepEnabled ? 'translateX(22px)' : 'translateX(3px)',
                    }}
                  />
                </button>
              </div>

              {/* Drowsy Start Seconds Controls (kept visible, disabled + opacity-50 when off) */}
              <div
                aria-disabled={!sleepEnabled}
                className={`pt-3 space-y-2.5 transition-opacity ${
                  sleepEnabled ? '' : 'opacity-50'
                }`}
                style={{ borderTop: '1px solid var(--md-sys-color-outline-variant)' }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label
                    htmlFor="pet-sleep-drowsy-seconds-input"
                    className="text-[13px] font-semibold"
                  >
                    {t.sleepSecondsLabel}
                  </label>
                  {displaySleepSeconds !== DEFAULT_SLEEP_DROWSY_START_SEC && (
                    <button
                      type="button"
                      disabled={!sleepEnabled}
                      onClick={handleResetSleepSeconds}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-default"
                      style={{
                        backgroundColor: 'var(--md-sys-color-surface-container)',
                        border: '1px solid var(--md-sys-color-outline-variant)',
                        color: 'var(--md-sys-color-on-surface)',
                      }}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>
                        {formatPetMessage(t.sleepResetButton, {
                          seconds: DEFAULT_SLEEP_DROWSY_START_SEC,
                        })}
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <input
                      type="range"
                      aria-label={t.sleepSecondsLabel}
                      min={MIN_SLEEP_DROWSY_START_SEC}
                      max={MAX_SLEEP_DROWSY_START_SEC}
                      step={1}
                      value={displaySleepSeconds}
                      disabled={!sleepEnabled}
                      onChange={(e) => handleSleepSliderChange(e.target.value)}
                      onPointerUp={flushPendingSleepSlider}
                      onMouseUp={flushPendingSleepSlider}
                      onTouchEnd={flushPendingSleepSlider}
                      onKeyUp={flushPendingSleepSlider}
                      onBlur={flushPendingSleepSlider}
                      className="studio-slider disabled:cursor-default"
                    />
                    <div
                      className="flex items-center justify-between text-[10.5px] font-mono-num mt-0.5"
                      style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                    >
                      <span>
                        {formatPetMessage(t.sleepSecondsShort, {
                          seconds: MIN_SLEEP_DROWSY_START_SEC,
                        })}
                      </span>
                      <span>
                        {formatPetMessage(t.sleepSecondsShort, {
                          seconds: MAX_SLEEP_DROWSY_START_SEC,
                        })}
                      </span>
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center gap-1.5">
                    <input
                      id="pet-sleep-drowsy-seconds-input"
                      type="number"
                      min={MIN_SLEEP_DROWSY_START_SEC}
                      max={MAX_SLEEP_DROWSY_START_SEC}
                      step={1}
                      value={displaySleepInputText}
                      disabled={!sleepEnabled}
                      onChange={(e) => setSleepInputText(e.target.value)}
                      onBlur={handleCommitSleepInput}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleCommitSleepInput();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setSleepInputText(null);
                        }
                      }}
                      className="w-16 h-8 px-2 rounded-lg text-[13px] font-mono-num text-right outline-none disabled:cursor-default"
                      style={{
                        backgroundColor: 'var(--md-sys-color-surface-container-low)',
                        border: '1px solid var(--md-sys-color-outline-variant)',
                        color: 'var(--md-sys-color-on-surface)',
                        userSelect: 'text',
                        WebkitUserSelect: 'text',
                      }}
                    />
                    <span
                      className="text-[12px] font-medium"
                      style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                    >
                      {t.sleepSecondsUnit}
                    </span>
                  </div>
                </div>

                <p
                  className="text-[11.5px] font-mono-num"
                  style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                >
                  {formatPetMessage(t.sleepTimelineSummary, {
                    drowsy: displaySleepSeconds,
                    full: displaySleepSeconds + SLEEP_FULL_OFFSET_SEC,
                  })}
                </p>
              </div>
            </div>

            {/* Local Japanese TTS Settings Card */}
            <div
              className="rounded-xl p-4 space-y-4"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                boxShadow: 'var(--hig-shadow-sm)',
              }}
            >
              <div className="flex items-center gap-2.5">
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: 'var(--md-sys-color-secondary-container)',
                    color: 'var(--md-sys-color-on-secondary-container)',
                  }}
                >
                  <Volume2 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[13.5px] font-semibold leading-snug">{t.ttsCardTitle}</h3>
                  <p
                    className="text-[11.5px] mt-0.5"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.ttsCardDesc}
                  </p>
                </div>
              </div>

              {/* TTS Toggle Switch Row */}
              <div
                className="pt-3 flex items-center justify-between gap-4"
                style={{ borderTop: '1px solid var(--md-sys-color-outline-variant)' }}
              >
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold leading-snug">{t.ttsToggleTitle}</p>
                  <p
                    className="text-[11.5px] mt-0.5 leading-relaxed"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.ttsToggleDesc}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={ttsEnabled}
                  aria-label={t.ttsToggleTitle}
                  onClick={handleToggleTtsEnabled}
                  className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer"
                  style={{
                    backgroundColor: ttsEnabled
                      ? 'var(--md-sys-color-primary)'
                      : 'var(--md-sys-color-surface-container-highest)',
                    border: ttsEnabled
                      ? '1px solid var(--md-sys-color-primary)'
                      : '1px solid var(--md-sys-color-outline-variant)',
                  }}
                >
                  <span
                    className="inline-block h-4 w-4 rounded-full transition-transform"
                    style={{
                      backgroundColor: ttsEnabled
                        ? 'var(--md-sys-color-on-primary)'
                        : 'var(--md-sys-color-on-surface-variant)',
                      transform: ttsEnabled ? 'translateX(22px)' : 'translateX(3px)',
                    }}
                  />
                </button>
              </div>

              {/* Speed & Volume Sliders */}
              <div
                aria-disabled={!ttsEnabled}
                className={`pt-3 space-y-3.5 transition-opacity ${ttsEnabled ? '' : 'opacity-50'}`}
                style={{ borderTop: '1px solid var(--md-sys-color-outline-variant)' }}
              >
                {/* Speed Slider */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label htmlFor="pet-tts-speed-slider" className="text-[13px] font-semibold">
                      {t.ttsSpeedLabel}
                    </label>
                    <div className="flex items-center gap-2">
                      {displayTtsSpeed !== DEFAULT_TTS_SPEED && (
                        <button
                          type="button"
                          disabled={!ttsEnabled}
                          onClick={handleResetTtsSpeed}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-default"
                          style={{
                            backgroundColor: 'var(--md-sys-color-surface-container)',
                            border: '1px solid var(--md-sys-color-outline-variant)',
                            color: 'var(--md-sys-color-on-surface)',
                          }}
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{t.ttsSpeedResetButton}</span>
                        </button>
                      )}
                      <span className="text-[12px] font-mono-num font-semibold w-12 text-right">
                        {displayTtsSpeed.toFixed(2)}x
                      </span>
                    </div>
                  </div>
                  <input
                    id="pet-tts-speed-slider"
                    type="range"
                    aria-label={t.ttsSpeedLabel}
                    min={MIN_TTS_SPEED}
                    max={MAX_TTS_SPEED}
                    step={0.05}
                    value={displayTtsSpeed}
                    disabled={!ttsEnabled}
                    onChange={(e) => handleTtsSpeedSliderChange(e.target.value)}
                    onPointerUp={flushPendingTtsSpeed}
                    onMouseUp={flushPendingTtsSpeed}
                    onTouchEnd={flushPendingTtsSpeed}
                    onKeyUp={flushPendingTtsSpeed}
                    onBlur={flushPendingTtsSpeed}
                    className="studio-slider disabled:cursor-default"
                  />
                  <div
                    className="flex items-center justify-between text-[10.5px] font-mono-num"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    <span>{MIN_TTS_SPEED.toFixed(1)}x</span>
                    <span>1.0x</span>
                    <span>{MAX_TTS_SPEED.toFixed(1)}x</span>
                  </div>
                </div>

                {/* Volume Slider */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="pet-tts-volume-slider" className="text-[13px] font-semibold">
                      {t.ttsVolumeLabel}
                    </label>
                    <span className="text-[12px] font-mono-num font-semibold w-12 text-right">
                      {Math.round(displayTtsVolume * 100)}%
                    </span>
                  </div>
                  <input
                    id="pet-tts-volume-slider"
                    type="range"
                    aria-label={t.ttsVolumeLabel}
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(displayTtsVolume * 100)}
                    disabled={!ttsEnabled}
                    onChange={(e) => handleTtsVolumeSliderChange(e.target.value)}
                    onPointerUp={flushPendingTtsVolume}
                    onMouseUp={flushPendingTtsVolume}
                    onTouchEnd={flushPendingTtsVolume}
                    onKeyUp={flushPendingTtsVolume}
                    onBlur={flushPendingTtsVolume}
                    className="studio-slider disabled:cursor-default"
                  />
                  <div
                    className="flex items-center justify-between text-[10.5px] font-mono-num"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    <span>0%</span>
                    <span>50%</span>
                    <span>100%</span>
                  </div>
                </div>

                <p
                  className="text-[11px] leading-relaxed"
                  style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                >
                  {t.ttsJapaneseOnlyNote}
                </p>
              </div>
            </div>
          </section>
        ) : activeCategory === 'models' ? (
          <section
            role="tabpanel"
            aria-label={t.catModelsLabel}
            className="p-5 max-w-2xl space-y-4"
          >
            {/* Header Row */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-semibold leading-tight">{t.catModelsLabel}</h2>
                <p
                  className="text-[12px] mt-1"
                  style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                >
                  {t.modelsPageDesc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRefreshModels()}
                disabled={isLoadingModels}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-default"
                style={{
                  backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                  border: '1px solid var(--md-sys-color-outline-variant)',
                  color: 'var(--md-sys-color-on-surface)',
                  boxShadow: 'var(--hig-shadow-sm)',
                }}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingModels ? 'animate-spin' : ''}`} />
                <span>{isLoadingModels ? t.modelsRefreshLoading : t.modelsRefreshButton}</span>
              </button>
            </div>

            {/* Current Selected Model Summary */}
            <div
              className="rounded-xl px-3.5 py-3 flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                boxShadow: 'var(--hig-shadow-sm)',
              }}
            >
              <div className="min-w-0">
                <p
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                >
                  {t.modelsCurrentLabel}
                </p>
                <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
                  <span className="text-[13.5px] font-semibold truncate">
                    {currentModelDisplay}
                  </span>
                  {settingsState.selectedModel &&
                    matchedSelectedModel &&
                    matchedSelectedModel.label !== settingsState.selectedModel && (
                      <span
                        className="text-[11px] font-mono-num truncate"
                        style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                      >
                        {settingsState.selectedModel}
                      </span>
                    )}
                </div>
              </div>

              <div className="shrink-0 flex items-center">
                {saveFeedback === 'saving' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-surface-container)',
                      color: 'var(--md-sys-color-on-surface-variant)',
                    }}
                  >
                    <Loader2 className="w-3 h-3 animate-spin" />
                    {t.saveStatusSaving}
                  </span>
                )}
                {saveFeedback === 'saved' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-tertiary-container)',
                      color: 'var(--md-sys-color-on-tertiary-container)',
                    }}
                  >
                    <Check className="w-3 h-3" />
                    {saveSuccessLabel}
                  </span>
                )}
                {saveFeedback === 'error' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-error-container)',
                      color: 'var(--md-sys-color-on-error-container)',
                    }}
                  >
                    <AlertCircle className="w-3 h-3" />
                    {t.saveStatusFailed}
                  </span>
                )}
              </div>
            </div>

            {saveFeedback === 'error' && saveError && (
              <div
                className="rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
                style={{
                  backgroundColor: 'var(--md-sys-color-error-container)',
                  color: 'var(--md-sys-color-on-error-container)',
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{saveError}</span>
              </div>
            )}

            {/* Fetch Error Banner */}
            {settingsState.modelsStatus === 'error' && (
              <div
                className="rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-[12px]"
                style={{
                  backgroundColor: 'var(--md-sys-color-error-container)',
                  color: 'var(--md-sys-color-on-error-container)',
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-medium">{t.modelsFetchErrorTitle}</p>
                  {settingsState.modelsError && (
                    <p
                      className="text-[11.5px] opacity-90 mt-0.5 break-words"
                      style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
                    >
                      {settingsState.modelsError}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Model Selection Radio List */}
            <div
              role="radiogroup"
              aria-label={t.modelsRadiogroupAria}
              className="rounded-xl overflow-hidden"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                boxShadow: 'var(--hig-shadow-sm)',
              }}
            >
              {/* Option 0: CLI Default */}
              <ModelOptionRow
                title={t.modelsCliDefaultTitle}
                subtitle={t.modelsCliDefaultDesc}
                selected={settingsState.selectedModel === null}
                onSelect={() => void handleSelectModel(null)}
              />

              {/* Preserved unknown/unlisted saved model */}
              {hasUnknownSelectedModel && settingsState.selectedModel && (
                <ModelOptionRow
                  title={settingsState.selectedModel}
                  subtitle={
                    settingsState.modelsStatus === 'ready'
                      ? t.modelsUnknownReadyDesc
                      : t.modelsUnknownSavedDesc
                  }
                  badge={t.modelsCurrentValueBadge}
                  selected
                  isTopBorder
                  onSelect={() => void handleSelectModel(settingsState.selectedModel)}
                />
              )}

              {/* Fetched Models */}
              {settingsState.models.map((model) => {
                const isSelected = settingsState.selectedModel === model.id;
                const showModelIdSubtitle = model.label !== model.id;
                return (
                  <ModelOptionRow
                    key={model.id}
                    title={model.label}
                    subtitle={showModelIdSubtitle ? model.id : undefined}
                    monoSubtitle={showModelIdSubtitle}
                    selected={isSelected}
                    isTopBorder
                    onSelect={() => void handleSelectModel(model.id)}
                  />
                );
              })}

              {/* Loading / Empty footer inside list */}
              {isLoadingModels && (
                <div
                  className="px-3.5 py-3 flex items-center gap-2 text-[12px]"
                  style={{
                    borderTop: '1px solid var(--md-sys-color-outline-variant)',
                    color: 'var(--md-sys-color-on-surface-variant)',
                  }}
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>{t.modelsLoadingMessage}</span>
                </div>
              )}

              {!isLoadingModels &&
                settingsState.modelsStatus === 'ready' &&
                settingsState.models.length === 0 && (
                  <div
                    className="px-3.5 py-3 text-[12px]"
                    style={{
                      borderTop: '1px solid var(--md-sys-color-outline-variant)',
                      color: 'var(--md-sys-color-on-surface-variant)',
                    }}
                  >
                    {t.modelsEmptyMessage}
                  </div>
                )}
            </div>

            {/* Subtle Supplementary Notes */}
            <div
              className="rounded-xl px-3.5 py-3 space-y-2 text-[11.5px]"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-low)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                color: 'var(--md-sys-color-on-surface-variant)',
              }}
            >
              <div className="flex items-start gap-2">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{t.modelsKeepConversationNote}</span>
              </div>
              <div className="flex items-start gap-2">
                <Terminal className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="min-w-0 break-all">
                  {t.modelsAgyPathLabel}{' '}
                  <code
                    className="font-mono-num"
                    style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
                  >
                    {settingsState.agyBinaryPath || 'agy'}
                  </code>
                </span>
              </div>
            </div>
          </section>
        ) : activeCategory === 'character' ? (
          <section
            role="tabpanel"
            aria-label={t.catCharacterLabel}
            className="p-5 max-w-2xl space-y-4"
          >
            {/* Header Row */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-semibold leading-tight">{t.catCharacterLabel}</h2>
                <p
                  className="text-[12px] mt-1"
                  style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                >
                  {t.characterPageDesc}
                </p>
              </div>
              <div className="shrink-0 flex items-center pt-0.5">
                {saveFeedback === 'saving' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-surface-container)',
                      color: 'var(--md-sys-color-on-surface-variant)',
                    }}
                  >
                    <Loader2 className="w-3 h-3 animate-spin" />
                    {t.saveStatusSaving}
                  </span>
                )}
                {saveFeedback === 'saved' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-tertiary-container)',
                      color: 'var(--md-sys-color-on-tertiary-container)',
                    }}
                  >
                    <Check className="w-3 h-3" />
                    {saveSuccessLabel}
                  </span>
                )}
                {saveFeedback === 'error' && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--md-sys-color-error-container)',
                      color: 'var(--md-sys-color-on-error-container)',
                    }}
                  >
                    <AlertCircle className="w-3 h-3" />
                    {t.saveStatusFailed}
                  </span>
                )}
              </div>
            </div>

            {saveFeedback === 'error' && saveError && (
              <div
                className="rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
                style={{
                  backgroundColor: 'var(--md-sys-color-error-container)',
                  color: 'var(--md-sys-color-on-error-container)',
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{saveError}</span>
              </div>
            )}

            {visibleCharacters.length === 0 || !effectiveCharacterId ? (
              <div
                className="rounded-xl p-4 space-y-2.5"
                style={{
                  backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                  border: '1px solid var(--md-sys-color-outline-variant)',
                  boxShadow: 'var(--hig-shadow-sm)',
                }}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: 'var(--md-sys-color-secondary-container)',
                      color: 'var(--md-sys-color-on-secondary-container)',
                    }}
                  >
                    <Sparkles className="w-4 h-4" />
                  </span>
                  <h3 className="text-[13.5px] font-semibold">{t.noCharTitle}</h3>
                </div>
                <p
                  className="text-[12px] leading-relaxed"
                  style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                >
                  {t.characterNoCharDesc}
                </p>
                <div
                  className="rounded-lg px-3 py-2 text-[11.5px] font-mono-num space-y-1"
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container-low)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    color: 'var(--md-sys-color-on-surface)',
                    userSelect: 'text',
                    WebkitUserSelect: 'text',
                  }}
                >
                  <div>src/characters/&lt;id&gt;/pack.json</div>
                  <div>public/characters/&lt;id&gt;/rig.json</div>
                </div>
              </div>
            ) : (
              <>
                {/* Character Selector Tabs */}
                <div
                  role="tablist"
                  aria-label={t.characterTabsAria}
                  className="flex items-center gap-1.5 p-1 rounded-xl flex-wrap"
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                  }}
                >
                  {visibleCharacters.map((ch) => {
                    const isSelected = ch.id === effectiveCharacterId;
                    const isCurrentActivePet = ch.id === settingsState.activeCharacterId;
                    const chSavedInstruction =
                      settingsState.personas?.[ch.id]?.customInstruction ?? '';
                    const chDraft = draftByCharacter[ch.id];
                    const hasUnsavedInstructionDraft =
                      chDraft !== undefined &&
                      normalizeInstructionForCompare(chDraft, maxInstructionLength) !==
                        normalizeInstructionForCompare(chSavedInstruction, maxInstructionLength);
                    const chPersonaEntry = settingsState.personas?.[ch.id];
                    const chSavedAppearance =
                      typeof chPersonaEntry?.appearance === 'string'
                        ? chPersonaEntry.appearance
                        : ch.defaultAppearance ?? '';
                    const chAppearanceDraft = appearanceDraftByCharacter[ch.id];
                    const hasUnsavedAppearanceDraft =
                      chAppearanceDraft !== undefined &&
                      normalizeInstructionForCompare(chAppearanceDraft, maxAppearanceLength) !==
                        normalizeInstructionForCompare(chSavedAppearance, maxAppearanceLength);
                    const hasUnsavedDraft = hasUnsavedInstructionDraft || hasUnsavedAppearanceDraft;

                    return (
                      <button
                        key={ch.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => handleSelectCharacterTab(ch.id)}
                        className="flex-1 min-w-0 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium transition-all cursor-pointer"
                        style={
                          isSelected
                            ? {
                                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                                color: 'var(--md-sys-color-on-surface)',
                                boxShadow: 'var(--hig-shadow-sm)',
                              }
                            : {
                                backgroundColor: 'transparent',
                                color: 'var(--md-sys-color-on-surface-variant)',
                              }
                        }
                      >
                        {isCurrentActivePet && (
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: 'var(--md-sys-color-tertiary)' }}
                            title={t.characterActiveDotTitle}
                          />
                        )}
                        <span className="truncate">{ch.name}</span>
                        {hasUnsavedDraft && (
                          <span
                            className="text-[10px] font-semibold px-1.5 py-[1px] rounded-full shrink-0"
                            style={{
                              backgroundColor: 'var(--md-sys-color-secondary-container)',
                              color: 'var(--md-sys-color-on-secondary-container)',
                            }}
                          >
                            {t.characterUnsavedBadge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Persona Preset Card */}
                <div
                  className="rounded-xl p-4 space-y-3"
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    boxShadow: 'var(--hig-shadow-sm)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <label
                        htmlFor="pet-persona-preset-select"
                        className="text-[13px] font-semibold block"
                      >
                        {t.personaPresetLabel}
                      </label>
                      <p
                        className="text-[11.5px] mt-0.5"
                        style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                      >
                        {t.personaPresetDesc}
                      </p>
                    </div>
                  </div>

                  <select
                    id="pet-persona-preset-select"
                    value={selectedPreset?.id ?? ''}
                    disabled={personaPresets.length === 0 || saveFeedback === 'saving'}
                    onChange={(e) => handleSelectPreset(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg text-[13px] font-medium outline-none cursor-pointer disabled:opacity-55"
                    style={{
                      backgroundColor: 'var(--md-sys-color-surface-container-low)',
                      border: '1px solid var(--md-sys-color-outline-variant)',
                      color: 'var(--md-sys-color-on-surface)',
                    }}
                  >
                    {personaPresets.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>

                  {/* Read-only Preset Preview */}
                  {selectedPreset && (
                    <div
                      className="rounded-lg px-3 py-2.5 space-y-1.5"
                      style={{
                        backgroundColor: 'var(--md-sys-color-surface-container-low)',
                        border: '1px solid var(--md-sys-color-outline-variant)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="text-[11px] font-semibold"
                          style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                        >
                          {t.personaPreviewHeader}
                        </span>
                      </div>
                      <p
                        className="text-[12px] font-medium leading-relaxed"
                        style={{
                          color: 'var(--md-sys-color-on-surface)',
                          userSelect: 'text',
                          WebkitUserSelect: 'text',
                        }}
                      >
                        {selectedPreset.description}
                      </p>
                      <p
                        className="text-[11.5px] leading-relaxed"
                        style={{
                          color: 'var(--md-sys-color-on-surface-variant)',
                          userSelect: 'text',
                          WebkitUserSelect: 'text',
                        }}
                      >
                        {selectedPreset.prompt}
                      </p>
                    </div>
                  )}
                </div>

                {/* Per-Character TTS Voice Card */}
                <div
                  className="rounded-xl p-4 space-y-3"
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    boxShadow: 'var(--hig-shadow-sm)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <label
                        htmlFor="pet-persona-voice-select"
                        className="text-[13px] font-semibold block"
                      >
                        {t.ttsVoiceLabel}
                      </label>
                      <p
                        className="text-[11.5px] mt-0.5"
                        style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                      >
                        {t.ttsVoiceDesc}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      id="pet-persona-voice-select"
                      value={savedPersona.voice}
                      disabled={saveFeedback === 'saving'}
                      onChange={(e) => handleSelectVoice(e.target.value)}
                      className="flex-1 min-w-0 h-9 px-3 rounded-lg text-[13px] font-medium outline-none cursor-pointer disabled:opacity-55"
                      style={{
                        backgroundColor: 'var(--md-sys-color-surface-container-low)',
                        border: '1px solid var(--md-sys-color-outline-variant)',
                        color: 'var(--md-sys-color-on-surface)',
                      }}
                    >
                      <option value="mio">{t.ttsVoiceMioLabel}</option>
                      <option value="yamato">{t.ttsVoiceYamatoLabel}</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => void handlePreviewVoice()}
                      disabled={ttsPreviewPending}
                      className="h-9 px-3 rounded-lg inline-flex items-center gap-1.5 text-[12.5px] font-medium shrink-0 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-default"
                      style={{
                        backgroundColor: 'var(--md-sys-color-secondary-container)',
                        color: 'var(--md-sys-color-on-secondary-container)',
                        border: '1px solid var(--md-sys-color-outline-variant)',
                      }}
                    >
                      {ttsPreviewPending ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>{ttsPreviewPending ? t.ttsPreviewPlaying : t.ttsPreviewButton}</span>
                    </button>
                  </div>
                </div>

                {/* Character Appearance Card */}
                <div
                  className="rounded-xl p-4 space-y-2.5"
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    boxShadow: 'var(--hig-shadow-sm)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                      <label
                        htmlFor="pet-persona-appearance"
                        className="text-[13px] font-semibold"
                      >
                        {t.appearanceLabel}
                      </label>
                      {savedPersona.hasAppearanceOverride ? (
                        <span
                          className="text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: 'var(--md-sys-color-secondary-container)',
                            color: 'var(--md-sys-color-on-secondary-container)',
                          }}
                        >
                          {t.appearanceCustomizedBadge}
                        </span>
                      ) : savedPersona.packDefaultAppearance ? (
                        <span
                          className="text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: 'var(--md-sys-color-surface-container-high)',
                            color: 'var(--md-sys-color-on-surface-variant)',
                          }}
                        >
                          {t.appearancePackDefaultBadge}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className="text-[11px] font-mono-num"
                        style={{
                          color:
                            currentAppearanceCharCount >= maxAppearanceLength
                              ? 'var(--md-sys-color-error)'
                              : 'var(--md-sys-color-on-surface-variant)',
                        }}
                      >
                        {currentAppearanceCharCount} / {maxAppearanceLength}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleGenerateAppearance()}
                        disabled={generatingAppearanceForChar !== null || saveFeedback === 'saving'}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
                        style={{
                          backgroundColor: 'var(--md-sys-color-secondary-container)',
                          color: 'var(--md-sys-color-on-secondary-container)',
                          border: '1px solid var(--md-sys-color-outline-variant)',
                        }}
                      >
                        {isGeneratingCurrentAppearance ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isGeneratingCurrentAppearance
                            ? t.appearanceGeneratingButton
                            : t.appearanceGenerateButton}
                        </span>
                      </button>
                    </div>
                  </div>

                  <p
                    className="text-[11.5px]"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.appearanceDesc}
                  </p>

                  {currentAppearanceGenFeedback && (
                    <div
                      className="rounded-lg px-3 py-2 flex items-start gap-2 text-[11.5px]"
                      style={
                        currentAppearanceGenFeedback.kind === 'error'
                          ? {
                              backgroundColor: 'var(--md-sys-color-error-container)',
                              color: 'var(--md-sys-color-on-error-container)',
                            }
                          : {
                              backgroundColor: 'var(--md-sys-color-tertiary-container)',
                              color: 'var(--md-sys-color-on-tertiary-container)',
                            }
                      }
                    >
                      {currentAppearanceGenFeedback.kind === 'error' ? (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span>{currentAppearanceGenFeedback.message}</span>
                    </div>
                  )}

                  <textarea
                    id="pet-persona-appearance"
                    rows={4}
                    value={currentAppearanceDraft}
                    disabled={isGeneratingCurrentAppearance}
                    onChange={(e) => handleAppearanceChange(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveAppearance();
                      }
                    }}
                    placeholder={t.appearancePlaceholder}
                    className="w-full rounded-lg px-3 py-2 text-[12.5px] leading-relaxed outline-none resize-y min-h-[84px] disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--md-sys-color-surface-container-low)',
                      border: '1px solid var(--md-sys-color-outline-variant)',
                      color: 'var(--md-sys-color-on-surface)',
                      userSelect: 'text',
                      WebkitUserSelect: 'text',
                    }}
                  />

                  <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                    <span
                      className="text-[11px]"
                      style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                    >
                      {isAppearanceDirty ? t.appearanceDirtyHint : t.appearanceRecommendedHint}
                    </span>

                    <div className="flex items-center gap-2 shrink-0">
                      {savedPersona.packDefaultAppearance &&
                        (savedPersona.hasAppearanceOverride ||
                          normalizeInstructionForCompare(
                            currentAppearanceDraft,
                            maxAppearanceLength
                          ) !==
                            normalizeInstructionForCompare(
                              savedPersona.packDefaultAppearance,
                              maxAppearanceLength
                            )) && (
                          <button
                            type="button"
                            onClick={handleResetAppearanceToDefault}
                            disabled={
                              saveFeedback === 'saving' || isGeneratingCurrentAppearance
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-default"
                            style={{
                              backgroundColor: 'var(--md-sys-color-surface-container)',
                              border: '1px solid var(--md-sys-color-outline-variant)',
                              color: 'var(--md-sys-color-on-surface)',
                            }}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{t.appearanceResetDefault}</span>
                          </button>
                        )}

                      <button
                        type="button"
                        onClick={handleClearAppearance}
                        disabled={
                          saveFeedback === 'saving' ||
                          isGeneratingCurrentAppearance ||
                          (currentAppearanceDraft.length === 0 &&
                            savedPersona.appearance.length === 0)
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-default"
                        style={{
                          backgroundColor: 'var(--md-sys-color-surface-container)',
                          border: '1px solid var(--md-sys-color-outline-variant)',
                          color: 'var(--md-sys-color-on-surface)',
                        }}
                      >
                        <Eraser className="w-3.5 h-3.5" />
                        <span>{t.appearanceClear}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleSaveAppearance}
                        disabled={
                          !isAppearanceDirty ||
                          saveFeedback === 'saving' ||
                          isGeneratingCurrentAppearance
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-opacity cursor-pointer disabled:opacity-45 disabled:cursor-default"
                        style={{
                          backgroundColor: 'var(--md-sys-color-primary)',
                          color: 'var(--md-sys-color-on-primary)',
                        }}
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{t.appearanceSave}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Custom Instruction Card */}
                <div
                  className="rounded-xl p-4 space-y-2.5"
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    boxShadow: 'var(--hig-shadow-sm)',
                  }}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="pet-persona-custom-instruction"
                      className="text-[13px] font-semibold"
                    >
                      {t.customInstructionLabel}
                    </label>
                    <span
                      className="text-[11px] font-mono-num"
                      style={{
                        color:
                          currentInstructionCharCount >= maxInstructionLength
                            ? 'var(--md-sys-color-error)'
                            : 'var(--md-sys-color-on-surface-variant)',
                      }}
                    >
                      {currentInstructionCharCount} / {maxInstructionLength}
                    </span>
                  </div>

                  <p
                    className="text-[11.5px]"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.customInstructionDesc}
                  </p>

                  <textarea
                    id="pet-persona-custom-instruction"
                    rows={4}
                    value={currentInstructionDraft}
                    onChange={(e) => handleInstructionChange(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveCustomInstruction();
                      }
                    }}
                    placeholder={t.customInstructionPlaceholder}
                    className="w-full rounded-lg px-3 py-2 text-[12.5px] leading-relaxed outline-none resize-y min-h-[84px]"
                    style={{
                      backgroundColor: 'var(--md-sys-color-surface-container-low)',
                      border: '1px solid var(--md-sys-color-outline-variant)',
                      color: 'var(--md-sys-color-on-surface)',
                      userSelect: 'text',
                      WebkitUserSelect: 'text',
                    }}
                  />

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span
                      className="text-[11px]"
                      style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                    >
                      {isInstructionDirty
                        ? t.customInstructionDirtyHint
                        : t.customInstructionShortcutHint}
                    </span>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleClearCustomInstruction}
                        disabled={
                          saveFeedback === 'saving' ||
                          (currentInstructionDraft.length === 0 &&
                            savedPersona.customInstruction.length === 0)
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-default"
                        style={{
                          backgroundColor: 'var(--md-sys-color-surface-container)',
                          border: '1px solid var(--md-sys-color-outline-variant)',
                          color: 'var(--md-sys-color-on-surface)',
                        }}
                      >
                        <Eraser className="w-3.5 h-3.5" />
                        <span>{t.customInstructionClear}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleSaveCustomInstruction}
                        disabled={!isInstructionDirty || saveFeedback === 'saving'}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-opacity cursor-pointer disabled:opacity-45 disabled:cursor-default"
                        style={{
                          backgroundColor: 'var(--md-sys-color-primary)',
                          color: 'var(--md-sys-color-on-primary)',
                        }}
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{t.customInstructionSave}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Subtle Persona Reset Note */}
                <div
                  className="rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-[11.5px]"
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container-low)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    color: 'var(--md-sys-color-on-surface-variant)',
                  }}
                >
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{t.personaResetNote}</span>
                </div>
              </>
            )}

            {/* Chat Display Settings Card (Emotion Badge Toggle) */}
            <div
              className="rounded-xl p-4 flex items-center justify-between gap-4"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                boxShadow: 'var(--hig-shadow-sm)',
              }}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                  style={{
                    backgroundColor: 'var(--md-sys-color-secondary-container)',
                    color: 'var(--md-sys-color-on-secondary-container)',
                  }}
                >
                  <MessageSquareText className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold leading-snug">{t.emotionBadgeTitle}</p>
                  <p
                    className="text-[11.5px] mt-0.5 leading-relaxed"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.emotionBadgeDesc}
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={showEmotionBadge}
                aria-label={t.emotionBadgeTitle}
                onClick={() => void handleToggleEmotionBadge()}
                className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer"
                style={{
                  backgroundColor: showEmotionBadge
                    ? 'var(--md-sys-color-primary)'
                    : 'var(--md-sys-color-surface-container-highest)',
                  border: showEmotionBadge
                    ? '1px solid var(--md-sys-color-primary)'
                    : '1px solid var(--md-sys-color-outline-variant)',
                }}
              >
                <span
                  className="inline-block h-4 w-4 rounded-full transition-transform"
                  style={{
                    backgroundColor: showEmotionBadge
                      ? 'var(--md-sys-color-on-primary)'
                      : 'var(--md-sys-color-on-surface-variant)',
                    transform: showEmotionBadge ? 'translateX(22px)' : 'translateX(3px)',
                  }}
                />
              </button>
            </div>
          </section>
        ) : (
          <section
            role="tabpanel"
            aria-label={t.catWorkspaceLabel}
            className="p-5 max-w-2xl space-y-4"
          >
            <div>
              <h2 className="text-[16px] font-semibold leading-tight">{t.catWorkspaceLabel}</h2>
              <p
                className="text-[12px] mt-1"
                style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                {t.workspacePageDesc}
              </p>
            </div>

            <div
              className="rounded-xl p-4 space-y-2.5"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                boxShadow: 'var(--hig-shadow-sm)',
              }}
            >
              <div className="flex items-center gap-2">
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: 'var(--md-sys-color-tertiary-container)',
                    color: 'var(--md-sys-color-on-tertiary-container)',
                  }}
                >
                  <ShieldCheck className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-[13.5px] font-semibold">{t.workspaceSandboxTitle}</h3>
                  <p
                    className="text-[11px]"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  >
                    {t.workspaceSandboxModeLabel}
                  </p>
                </div>
              </div>
              <p
                className="text-[12.5px] leading-relaxed"
                style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                {t.workspaceSandboxDesc}
              </p>
            </div>

            <div
              className="rounded-xl p-4 space-y-2"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-low)',
                border: '1px dashed var(--md-sys-color-outline)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FolderLock
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                  />
                  <h3 className="text-[13px] font-semibold">{t.workspaceAllowedDirsTitle}</h3>
                </div>
                <span
                  className="text-[10.5px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container-high)',
                    color: 'var(--md-sys-color-on-surface-variant)',
                  }}
                >
                  {t.workspaceComingSoonBadge}
                </span>
              </div>
              <p
                className="text-[12px] leading-relaxed"
                style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                {t.workspaceAllowedDirsDesc}
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

interface ModelOptionRowProps {
  title: string;
  subtitle?: string;
  monoSubtitle?: boolean;
  badge?: string;
  selected: boolean;
  isTopBorder?: boolean;
  onSelect: () => void;
}

function ModelOptionRow({
  title,
  subtitle,
  monoSubtitle = false,
  badge,
  selected,
  isTopBorder = false,
  onSelect,
}: ModelOptionRowProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className="w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors cursor-pointer"
      style={{
        borderTop: isTopBorder ? '1px solid var(--md-sys-color-outline-variant)' : undefined,
        backgroundColor: selected
          ? 'color-mix(in srgb, var(--md-sys-color-primary-container) 48%, transparent)'
          : 'transparent',
      }}
    >
      {/* Radio Indicator */}
      <span
        className="w-4 h-4 rounded-full flex items-center justify-center shrink-0 transition-colors"
        style={
          selected
            ? {
                backgroundColor: 'var(--md-sys-color-primary)',
                border: '1px solid var(--md-sys-color-primary)',
                color: 'var(--md-sys-color-on-primary)',
              }
            : {
                backgroundColor: 'transparent',
                border: '1.5px solid var(--md-sys-color-outline)',
              }
        }
        aria-hidden="true"
      >
        {selected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[13px] font-medium leading-snug break-all">{title}</span>
          {badge && (
            <span
              className="text-[10px] font-medium px-1.5 py-0.5 rounded-md shrink-0"
              style={{
                backgroundColor: 'var(--md-sys-color-secondary-container)',
                color: 'var(--md-sys-color-on-secondary-container)',
              }}
            >
              {badge}
            </span>
          )}
        </div>
        {subtitle && (
          <p
            className={`text-[11.5px] mt-0.5 break-all ${monoSubtitle ? 'font-mono-num' : ''}`}
            style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
          >
            {subtitle}
          </p>
        )}
      </div>
    </button>
  );
}

export default PetSettingsApp;
