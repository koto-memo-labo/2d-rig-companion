'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

contextBridge.exposeInMainWorld('petChatAPI', {
  getState() {
    return ipcRenderer.invoke('pet-chat:get-state');
  },
  sendMessage(text) {
    return ipcRenderer.invoke('pet-chat:send', typeof text === 'string' ? text : '');
  },
  cancel() {
    return ipcRenderer.invoke('pet-chat:cancel');
  },
  resetConversation(characterId) {
    if (typeof characterId === 'string' && characterId.trim()) {
      return ipcRenderer.invoke('pet-chat:reset', characterId.trim());
    }
    return ipcRenderer.invoke('pet-chat:reset');
  },
  close() {
    ipcRenderer.send('pet-chat:close');
  },
  notifyTyping() {
    ipcRenderer.send('pet-chat:typing');
  },
  onStateUpdated(cb) {
    return subscribe('pet-chat:state', cb);
  },
  onFocusInput(cb) {
    return subscribe('pet-chat:focus-input', cb);
  },
});
