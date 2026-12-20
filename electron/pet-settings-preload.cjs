'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

contextBridge.exposeInMainWorld('petSettingsAPI', {
  getState() {
    return ipcRenderer.invoke('pet-settings:get-state');
  },
  setLanguage(language) {
    return ipcRenderer.invoke(
      'pet-settings:set-language',
      typeof language === 'string' ? language : ''
    );
  },
  setModel(modelId) {
    return ipcRenderer.invoke(
      'pet-settings:set-model',
      typeof modelId === 'string' ? modelId : null
    );
  },
  setPersona(characterId, patch) {
    const safeCharacterId = typeof characterId === 'string' ? characterId : '';
    const safePatch = {};
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      if (typeof patch.presetId === 'string') {
        safePatch.presetId = patch.presetId;
      }
      if (typeof patch.customInstruction === 'string') {
        safePatch.customInstruction = patch.customInstruction;
      }
      if (typeof patch.appearance === 'string' || patch.appearance === null) {
        safePatch.appearance = patch.appearance;
      }
      if (typeof patch.voice === 'string') {
        safePatch.voice = patch.voice;
      }
    }
    return ipcRenderer.invoke('pet-settings:set-persona', safeCharacterId, safePatch);
  },
  generateAppearance(characterId) {
    return ipcRenderer.invoke(
      'pet-settings:generate-appearance',
      typeof characterId === 'string' ? characterId : ''
    );
  },
  setShowEmotionBadge(enabled) {
    return ipcRenderer.invoke('pet-settings:set-show-emotion-badge', Boolean(enabled));
  },
  setSleep(patch) {
    const safePatch = {};
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      if (typeof patch.enabled === 'boolean') {
        safePatch.enabled = patch.enabled;
      }
      if (
        typeof patch.drowsyStartSeconds === 'number' &&
        Number.isFinite(patch.drowsyStartSeconds)
      ) {
        safePatch.drowsyStartSeconds = patch.drowsyStartSeconds;
      }
    }
    return ipcRenderer.invoke('pet-settings:set-sleep', safePatch);
  },
  setTts(patch) {
    const safePatch = {};
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      if (typeof patch.enabled === 'boolean') {
        safePatch.enabled = patch.enabled;
      }
      if (typeof patch.speed === 'number' && Number.isFinite(patch.speed)) {
        safePatch.speed = patch.speed;
      }
      if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
        safePatch.volume = patch.volume;
      }
    }
    return ipcRenderer.invoke('pet-settings:set-tts', safePatch);
  },
  previewTts(options) {
    const safeOptions = {};
    if (options && typeof options === 'object' && !Array.isArray(options)) {
      if (typeof options.voice === 'string') {
        safeOptions.voice = options.voice;
      }
      if (typeof options.speed === 'number' && Number.isFinite(options.speed)) {
        safeOptions.speed = options.speed;
      }
      if (typeof options.volume === 'number' && Number.isFinite(options.volume)) {
        safeOptions.volume = options.volume;
      }
      if (typeof options.text === 'string') {
        safeOptions.text = options.text;
      }
    }
    return ipcRenderer.invoke('pet-settings:preview-tts', safeOptions);
  },
  refreshModels() {
    return ipcRenderer.invoke('pet-settings:refresh-models');
  },
  onStateUpdated(cb) {
    return subscribe('pet-settings:state', cb);
  },
});
