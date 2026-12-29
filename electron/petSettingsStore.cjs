'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_PET_LANGUAGE,
  isValidPetLanguage,
  normalizePetLanguage,
} = require('./petI18n.cjs');
const {
  DEFAULT_PRESET_ID,
  FORBIDDEN_CHARACTER_KEYS,
  createDefaultPersonas,
  normalizeAppearance,
  normalizeCharacterId,
  normalizeCustomInstruction,
  normalizePresetId,
} = require('./petPersonas.cjs');

const SETTINGS_FILENAME = 'pet-settings.json';
const SCHEMA_VERSION = 5;
const DEFAULT_SLEEP_ENABLED = true;
const DEFAULT_SLEEP_DROWSY_START_SECONDS = 22;
const MIN_SLEEP_DROWSY_START_SECONDS = 10;
const MAX_SLEEP_DROWSY_START_SECONDS = 60;
const DEFAULT_TTS_ENABLED = false;
const DEFAULT_TTS_SPEED = 1.0;
const MIN_TTS_SPEED = 0.7;
const MAX_TTS_SPEED = 1.5;
const DEFAULT_TTS_VOLUME = 1.0;
const MIN_TTS_VOLUME = 0.0;
const MAX_TTS_VOLUME = 1.0;
const DEFAULT_TTS_VOICE = 'mio';
const SUPPORTED_TTS_VOICES = Object.freeze(['mio', 'yamato', 'maid-k2-3481']);
const SUPPORTED_TTS_VOICE_SET = new Set(SUPPORTED_TTS_VOICES);
const FORBIDDEN_KEYS = FORBIDDEN_CHARACTER_KEYS;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneValue(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(cloneValue);
  }
  const out = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    out[key] = cloneValue(value[key]);
  }
  return out;
}

function createDefaultSettings() {
  return {
    schemaVersion: SCHEMA_VERSION,
    language: DEFAULT_PET_LANGUAGE,
    selectedModel: null,
    sleep: {
      enabled: DEFAULT_SLEEP_ENABLED,
      drowsyStartSeconds: DEFAULT_SLEEP_DROWSY_START_SECONDS,
    },
    tts: {
      enabled: DEFAULT_TTS_ENABLED,
      speed: DEFAULT_TTS_SPEED,
      volume: DEFAULT_TTS_VOLUME,
    },
    workspace: {
      allowedDirs: [],
    },
    chatUi: {
      showEmotionBadge: false,
    },
    personas: createDefaultPersonas(),
  };
}

function normalizeSelectedModel(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeAllowedDirs(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeSleepDrowsyStartSeconds(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_SLEEP_DROWSY_START_SECONDS;
  }
  const rounded = Math.round(value);
  if (rounded < MIN_SLEEP_DROWSY_START_SECONDS) return MIN_SLEEP_DROWSY_START_SECONDS;
  if (rounded > MAX_SLEEP_DROWSY_START_SECONDS) return MAX_SLEEP_DROWSY_START_SECONDS;
  return rounded;
}

function normalizeSleep(rawSleep) {
  const result = {};
  if (isPlainObject(rawSleep)) {
    for (const key of Object.keys(rawSleep)) {
      if (FORBIDDEN_KEYS.has(key) || key === 'enabled' || key === 'drowsyStartSeconds') continue;
      result[key] = cloneValue(rawSleep[key]);
    }
    result.enabled =
      typeof rawSleep.enabled === 'boolean' ? rawSleep.enabled : DEFAULT_SLEEP_ENABLED;
    result.drowsyStartSeconds = normalizeSleepDrowsyStartSeconds(rawSleep.drowsyStartSeconds);
  } else {
    result.enabled = DEFAULT_SLEEP_ENABLED;
    result.drowsyStartSeconds = DEFAULT_SLEEP_DROWSY_START_SECONDS;
  }
  return result;
}

function isValidTtsVoice(value) {
  return typeof value === 'string' && SUPPORTED_TTS_VOICE_SET.has(value);
}

function normalizeTtsVoice(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (SUPPORTED_TTS_VOICE_SET.has(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_TTS_VOICE;
}

function normalizeTtsSpeed(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TTS_SPEED;
  }
  const clamped = Math.min(MAX_TTS_SPEED, Math.max(MIN_TTS_SPEED, value));
  return Math.round(clamped * 100) / 100;
}

function normalizeTtsVolume(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TTS_VOLUME;
  }
  const clamped = Math.min(MAX_TTS_VOLUME, Math.max(MIN_TTS_VOLUME, value));
  return Math.round(clamped * 100) / 100;
}

function normalizeTts(rawTts) {
  const result = {};
  if (isPlainObject(rawTts)) {
    for (const key of Object.keys(rawTts)) {
      if (FORBIDDEN_KEYS.has(key) || key === 'enabled' || key === 'speed' || key === 'volume') {
        continue;
      }
      result[key] = cloneValue(rawTts[key]);
    }
    result.enabled =
      typeof rawTts.enabled === 'boolean' ? rawTts.enabled : DEFAULT_TTS_ENABLED;
    result.speed = normalizeTtsSpeed(rawTts.speed);
    result.volume = normalizeTtsVolume(rawTts.volume);
  } else {
    result.enabled = DEFAULT_TTS_ENABLED;
    result.speed = DEFAULT_TTS_SPEED;
    result.volume = DEFAULT_TTS_VOLUME;
  }
  return result;
}

function normalizeWorkspace(rawWorkspace) {
  const result = {};
  if (isPlainObject(rawWorkspace)) {
    for (const key of Object.keys(rawWorkspace)) {
      if (FORBIDDEN_KEYS.has(key) || key === 'allowedDirs') continue;
      result[key] = cloneValue(rawWorkspace[key]);
    }
    result.allowedDirs = normalizeAllowedDirs(rawWorkspace.allowedDirs);
  } else {
    result.allowedDirs = [];
  }
  return result;
}

function normalizeChatUi(rawChatUi) {
  const result = {};
  if (isPlainObject(rawChatUi)) {
    for (const key of Object.keys(rawChatUi)) {
      if (FORBIDDEN_KEYS.has(key) || key === 'showEmotionBadge') continue;
      result[key] = cloneValue(rawChatUi[key]);
    }
    result.showEmotionBadge =
      typeof rawChatUi.showEmotionBadge === 'boolean' ? rawChatUi.showEmotionBadge : false;
  } else {
    result.showEmotionBadge = false;
  }
  return result;
}

function normalizePersonaEntry(rawEntry) {
  const result = {};
  if (isPlainObject(rawEntry)) {
    for (const key of Object.keys(rawEntry)) {
      if (
        FORBIDDEN_KEYS.has(key) ||
        key === 'presetId' ||
        key === 'customInstruction' ||
        key === 'appearance' ||
        key === 'voice'
      ) {
        continue;
      }
      result[key] = cloneValue(rawEntry[key]);
    }
    result.presetId = normalizePresetId(rawEntry.presetId);
    result.customInstruction = normalizeCustomInstruction(rawEntry.customInstruction);
    if (typeof rawEntry.appearance === 'string') {
      result.appearance = normalizeAppearance(rawEntry.appearance);
    }
    result.voice = normalizeTtsVoice(rawEntry.voice);
  } else {
    result.presetId = DEFAULT_PRESET_ID;
    result.customInstruction = '';
    result.voice = DEFAULT_TTS_VOICE;
  }
  return result;
}

function normalizePersonas(rawPersonas) {
  const result = {};
  if (!isPlainObject(rawPersonas)) {
    return result;
  }

  for (const key of Object.keys(rawPersonas)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const normalizedId = normalizeCharacterId(key);
    if (!normalizedId) continue;
    result[normalizedId] = normalizePersonaEntry(rawPersonas[key]);
  }

  return result;
}

/**
 * Normalize an arbitrary parsed JSON value into a valid v5 settings object,
 * migrating v1/v2/v3/v4 settings in-memory and preserving unknown fields for forward compatibility.
 */
function normalizeSettings(raw) {
  const defaults = createDefaultSettings();
  if (!isPlainObject(raw)) {
    return defaults;
  }

  const result = {};
  for (const key of Object.keys(raw)) {
    if (
      FORBIDDEN_KEYS.has(key) ||
      key === 'schemaVersion' ||
      key === 'language' ||
      key === 'selectedModel' ||
      key === 'sleep' ||
      key === 'tts' ||
      key === 'workspace' ||
      key === 'chatUi' ||
      key === 'personas'
    ) {
      continue;
    }
    result[key] = cloneValue(raw[key]);
  }

  result.schemaVersion =
    typeof raw.schemaVersion === 'number' &&
    Number.isInteger(raw.schemaVersion) &&
    raw.schemaVersion >= SCHEMA_VERSION
      ? raw.schemaVersion
      : SCHEMA_VERSION;
  result.language = normalizePetLanguage(raw.language);
  result.selectedModel = normalizeSelectedModel(raw.selectedModel);
  result.sleep = normalizeSleep(raw.sleep);
  result.tts = normalizeTts(raw.tts);
  result.workspace = normalizeWorkspace(raw.workspace);
  result.chatUi = normalizeChatUi(raw.chatUi);
  result.personas = normalizePersonas(raw.personas);

  return result;
}

function mergeSettings(baseSettings, patch) {
  const merged = cloneValue(baseSettings);
  if (!isPlainObject(patch)) {
    return normalizeSettings(merged);
  }

  for (const key of Object.keys(patch)) {
    if (
      FORBIDDEN_KEYS.has(key) ||
      key === 'sleep' ||
      key === 'tts' ||
      key === 'workspace' ||
      key === 'chatUi' ||
      key === 'personas'
    ) {
      continue;
    }
    merged[key] = cloneValue(patch[key]);
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'sleep')) {
    if (isPlainObject(patch.sleep)) {
      const nextSleep = isPlainObject(merged.sleep) ? cloneValue(merged.sleep) : {};
      for (const key of Object.keys(patch.sleep)) {
        if (FORBIDDEN_KEYS.has(key)) continue;
        nextSleep[key] = cloneValue(patch.sleep[key]);
      }
      merged.sleep = nextSleep;
    } else if (patch.sleep === null || patch.sleep === undefined) {
      merged.sleep = normalizeSleep(merged.sleep);
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'tts')) {
    if (isPlainObject(patch.tts)) {
      const nextTts = isPlainObject(merged.tts) ? cloneValue(merged.tts) : {};
      for (const key of Object.keys(patch.tts)) {
        if (FORBIDDEN_KEYS.has(key)) continue;
        nextTts[key] = cloneValue(patch.tts[key]);
      }
      merged.tts = nextTts;
    } else if (patch.tts === null || patch.tts === undefined) {
      merged.tts = normalizeTts(merged.tts);
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'workspace')) {
    if (isPlainObject(patch.workspace)) {
      const nextWorkspace = isPlainObject(merged.workspace) ? cloneValue(merged.workspace) : {};
      for (const key of Object.keys(patch.workspace)) {
        if (FORBIDDEN_KEYS.has(key)) continue;
        nextWorkspace[key] = cloneValue(patch.workspace[key]);
      }
      merged.workspace = nextWorkspace;
    } else if (patch.workspace === null || patch.workspace === undefined) {
      merged.workspace = normalizeWorkspace(merged.workspace);
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'chatUi')) {
    if (isPlainObject(patch.chatUi)) {
      const nextChatUi = isPlainObject(merged.chatUi) ? cloneValue(merged.chatUi) : {};
      for (const key of Object.keys(patch.chatUi)) {
        if (FORBIDDEN_KEYS.has(key)) continue;
        nextChatUi[key] = cloneValue(patch.chatUi[key]);
      }
      merged.chatUi = nextChatUi;
    } else if (patch.chatUi === null || patch.chatUi === undefined) {
      merged.chatUi = normalizeChatUi(merged.chatUi);
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'personas')) {
    if (isPlainObject(patch.personas)) {
      const nextPersonas = isPlainObject(merged.personas) ? cloneValue(merged.personas) : {};
      for (const rawCharId of Object.keys(patch.personas)) {
        if (FORBIDDEN_KEYS.has(rawCharId)) continue;
        const charId = normalizeCharacterId(rawCharId);
        if (!charId) continue;
        const charPatch = patch.personas[rawCharId];
        if (isPlainObject(charPatch)) {
          const nextEntry = isPlainObject(nextPersonas[charId])
            ? cloneValue(nextPersonas[charId])
            : {};
          for (const field of Object.keys(charPatch)) {
            if (FORBIDDEN_KEYS.has(field)) continue;
            if (field === 'appearance' && charPatch[field] === null) {
              delete nextEntry.appearance;
              continue;
            }
            nextEntry[field] = cloneValue(charPatch[field]);
          }
          nextPersonas[charId] = nextEntry;
        } else if (charPatch !== null && charPatch !== undefined) {
          nextPersonas[charId] = cloneValue(charPatch);
        }
      }
      merged.personas = nextPersonas;
    } else if (patch.personas === null || patch.personas === undefined) {
      merged.personas = normalizePersonas(merged.personas);
    }
  }

  return normalizeSettings(merged);
}

class PetSettingsStore {
  /**
   * @param {string | { userDataPath?: string, filePath?: string, fs?: typeof fs }} options
   */
  constructor(options = {}) {
    const normalizedOptions =
      typeof options === 'string' ? { userDataPath: options } : options || {};
    this._fs = normalizedOptions.fs || fs;

    if (typeof normalizedOptions.filePath === 'string' && normalizedOptions.filePath.trim()) {
      this.filePath = path.resolve(normalizedOptions.filePath);
    } else if (
      typeof normalizedOptions.userDataPath === 'string' &&
      normalizedOptions.userDataPath.trim()
    ) {
      this.filePath = path.join(path.resolve(normalizedOptions.userDataPath), SETTINGS_FILENAME);
    } else {
      throw new Error('PetSettingsStore requires userDataPath or filePath');
    }
  }

  _readRawObject() {
    try {
      const rawText = this._fs.readFileSync(this.filePath, 'utf8');
      if (typeof rawText !== 'string' || !rawText.trim()) {
        return null;
      }
      const parsed = JSON.parse(rawText);
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  _writeAtomic(data) {
    const dir = path.dirname(this.filePath);
    this._fs.mkdirSync(dir, { recursive: true });
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    const tmpName = `${path.basename(this.filePath)}.${process.pid}.${Date.now()}.${Math.random()
      .toString(16)
      .slice(2)}.tmp`;
    const tmpPath = path.join(dir, tmpName);

    try {
      this._fs.writeFileSync(tmpPath, serialized, 'utf8');
      this._fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      try {
        if (this._fs.existsSync(tmpPath)) {
          this._fs.unlinkSync(tmpPath);
        }
      } catch {
        // Ignore temp file cleanup failures
      }
      throw err;
    }
  }

  loadSettings() {
    const raw = this._readRawObject();
    return normalizeSettings(raw);
  }

  saveSettings(patch = {}) {
    const current = this.loadSettings();
    const next = mergeSettings(current, patch);
    this._writeAtomic(next);
    return cloneValue(next);
  }

  getLanguage() {
    return this.loadSettings().language;
  }

  setLanguage(language) {
    if (!isValidPetLanguage(language)) {
      return this.loadSettings();
    }
    return this.saveSettings({ language });
  }

  getSelectedModel() {
    return this.loadSettings().selectedModel;
  }

  setSelectedModel(modelId) {
    return this.saveSettings({
      selectedModel: normalizeSelectedModel(modelId),
    });
  }

  getSleep() {
    return cloneValue(this.loadSettings().sleep);
  }

  setSleep(patch = {}) {
    if (!isPlainObject(patch)) {
      return this.loadSettings();
    }
    const safePatch = {};
    if (
      Object.prototype.hasOwnProperty.call(patch, 'enabled') &&
      typeof patch.enabled === 'boolean'
    ) {
      safePatch.enabled = patch.enabled;
    }
    if (
      Object.prototype.hasOwnProperty.call(patch, 'drowsyStartSeconds') &&
      typeof patch.drowsyStartSeconds === 'number' &&
      Number.isFinite(patch.drowsyStartSeconds)
    ) {
      safePatch.drowsyStartSeconds = normalizeSleepDrowsyStartSeconds(patch.drowsyStartSeconds);
    }
    if (Object.keys(safePatch).length === 0) {
      return this.loadSettings();
    }
    return this.saveSettings({
      sleep: safePatch,
    });
  }

  getTts() {
    return cloneValue(this.loadSettings().tts);
  }

  setTts(patch = {}) {
    if (!isPlainObject(patch)) {
      return this.loadSettings();
    }
    const safePatch = {};
    if (
      Object.prototype.hasOwnProperty.call(patch, 'enabled') &&
      typeof patch.enabled === 'boolean'
    ) {
      safePatch.enabled = patch.enabled;
    }
    if (
      Object.prototype.hasOwnProperty.call(patch, 'speed') &&
      typeof patch.speed === 'number' &&
      Number.isFinite(patch.speed)
    ) {
      safePatch.speed = normalizeTtsSpeed(patch.speed);
    }
    if (
      Object.prototype.hasOwnProperty.call(patch, 'volume') &&
      typeof patch.volume === 'number' &&
      Number.isFinite(patch.volume)
    ) {
      safePatch.volume = normalizeTtsVolume(patch.volume);
    }
    if (Object.keys(safePatch).length === 0) {
      return this.loadSettings();
    }
    return this.saveSettings({
      tts: safePatch,
    });
  }

  getChatUi() {
    return cloneValue(this.loadSettings().chatUi);
  }

  setShowEmotionBadge(enabled) {
    return this.saveSettings({
      chatUi: {
        showEmotionBadge: Boolean(enabled),
      },
    });
  }

  getPersona(characterId) {
    const normalizedId = normalizeCharacterId(characterId);
    if (!normalizedId) {
      return {
        presetId: DEFAULT_PRESET_ID,
        customInstruction: '',
        voice: DEFAULT_TTS_VOICE,
      };
    }
    const settings = this.loadSettings();
    if (Object.prototype.hasOwnProperty.call(settings.personas, normalizedId)) {
      return cloneValue(settings.personas[normalizedId]);
    }
    return {
      presetId: DEFAULT_PRESET_ID,
      customInstruction: '',
      voice: DEFAULT_TTS_VOICE,
    };
  }

  setPersona(characterId, patch = {}) {
    const normalizedId = normalizeCharacterId(characterId);
    if (!normalizedId || !isPlainObject(patch)) {
      return this.loadSettings();
    }
    return this.saveSettings({
      personas: {
        [normalizedId]: patch,
      },
    });
  }
}

function createPetSettingsStore(options) {
  return new PetSettingsStore(options);
}

module.exports = {
  SETTINGS_FILENAME,
  SCHEMA_VERSION,
  DEFAULT_PET_LANGUAGE,
  DEFAULT_SLEEP_ENABLED,
  DEFAULT_SLEEP_DROWSY_START_SECONDS,
  MIN_SLEEP_DROWSY_START_SECONDS,
  MAX_SLEEP_DROWSY_START_SECONDS,
  DEFAULT_TTS_ENABLED,
  DEFAULT_TTS_SPEED,
  MIN_TTS_SPEED,
  MAX_TTS_SPEED,
  DEFAULT_TTS_VOLUME,
  MIN_TTS_VOLUME,
  MAX_TTS_VOLUME,
  DEFAULT_TTS_VOICE,
  SUPPORTED_TTS_VOICES,
  isValidTtsVoice,
  normalizeTtsVoice,
  normalizeTtsSpeed,
  normalizeTtsVolume,
  normalizeTts,
  createDefaultSettings,
  normalizeSleep,
  normalizeSettings,
  PetSettingsStore,
  createPetSettingsStore,
};
