import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');

function loadPreloadWithMockElectron(preloadRelPath) {
  const exposed = {};
  const invokes = [];
  const sends = [];
  const listeners = new Map();

  const mockElectron = {
    contextBridge: {
      exposeInMainWorld(key, api) {
        exposed[key] = api;
      },
    },
    ipcRenderer: {
      invoke(channel, ...args) {
        invokes.push({ channel, args });
        return Promise.resolve({ channel, args });
      },
      send(channel, ...args) {
        sends.push({ channel, args });
      },
      on(channel, handler) {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel).add(handler);
      },
      removeListener(channel, handler) {
        listeners.get(channel)?.delete(handler);
      },
    },
  };

  const fullPath = path.join(PROJECT_ROOT, preloadRelPath);
  const originalLoad = Module._load;
  delete require.cache[fullPath];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return mockElectron;
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    require(fullPath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[fullPath];
  }

  return {
    exposed,
    invokes,
    sends,
    emit(channel, payload) {
      for (const fn of listeners.get(channel) || []) {
        fn({}, payload);
      }
    },
    listenerCount(channel) {
      return listeners.get(channel)?.size || 0;
    },
  };
}

test('pet-settings-preload.cjs exposes only minimal petSettingsAPI and routes IPC channels cleanly', async () => {
  const harness = loadPreloadWithMockElectron('electron/pet-settings-preload.cjs');

  assert.deepEqual(Object.keys(harness.exposed), ['petSettingsAPI']);
  const api = harness.exposed.petSettingsAPI;
  assert.deepEqual(Object.keys(api).sort(), [
    'generateAppearance',
    'getState',
    'onStateUpdated',
    'previewTts',
    'refreshModels',
    'setLanguage',
    'setModel',
    'setPersona',
    'setShowEmotionBadge',
    'setSleep',
    'setTts',
  ]);

  await api.getState();
  await api.setLanguage('en');
  await api.setLanguage('auto');
  await api.setLanguage(12345);
  await api.setModel('gemini-3-flash');
  await api.setModel(null);
  await api.setModel(12345);
  await api.setPersona('avatar-a', {
    presetId: 'tsundere',
    customInstruction: '語尾は短めでお願いします',
    appearance: '- 髪型・髪色：黒髪ロング',
    voice: 'yamato',
    unexpectedField: 'should-be-dropped',
  });
  await api.setPersona('avatar-a', { appearance: null });
  await api.setPersona(12345, null);
  await api.generateAppearance('avatar-a');
  await api.generateAppearance(12345);
  await api.setShowEmotionBadge(true);
  await api.setShowEmotionBadge(0);
  await api.setSleep({
    enabled: false,
    drowsyStartSeconds: 35,
    unexpectedField: 'should-be-dropped',
  });
  await api.setSleep({ enabled: 'yes', drowsyStartSeconds: NaN });
  await api.setSleep(null);
  await api.setTts({
    enabled: true,
    speed: 1.15,
    volume: 0.8,
    unexpectedField: 'should-be-dropped',
  });
  await api.setTts({ enabled: 'yes', speed: NaN, volume: Infinity });
  await api.setTts(null);
  await api.previewTts({
    voice: 'yamato',
    speed: 1.1,
    volume: 0.75,
    text: 'テストです。',
    extra: 'drop',
  });
  await api.previewTts(null);
  await api.refreshModels();

  assert.deepEqual(harness.invokes, [
    { channel: 'pet-settings:get-state', args: [] },
    { channel: 'pet-settings:set-language', args: ['en'] },
    { channel: 'pet-settings:set-language', args: ['auto'] },
    { channel: 'pet-settings:set-language', args: [''] },
    { channel: 'pet-settings:set-model', args: ['gemini-3-flash'] },
    { channel: 'pet-settings:set-model', args: [null] },
    { channel: 'pet-settings:set-model', args: [null] },
    {
      channel: 'pet-settings:set-persona',
      args: [
        'avatar-a',
        {
          presetId: 'tsundere',
          customInstruction: '語尾は短めでお願いします',
          appearance: '- 髪型・髪色：黒髪ロング',
          voice: 'yamato',
        },
      ],
    },
    {
      channel: 'pet-settings:set-persona',
      args: ['avatar-a', { appearance: null }],
    },
    { channel: 'pet-settings:set-persona', args: ['', {}] },
    { channel: 'pet-settings:generate-appearance', args: ['avatar-a'] },
    { channel: 'pet-settings:generate-appearance', args: [''] },
    { channel: 'pet-settings:set-show-emotion-badge', args: [true] },
    { channel: 'pet-settings:set-show-emotion-badge', args: [false] },
    {
      channel: 'pet-settings:set-sleep',
      args: [{ enabled: false, drowsyStartSeconds: 35 }],
    },
    { channel: 'pet-settings:set-sleep', args: [{}] },
    { channel: 'pet-settings:set-sleep', args: [{}] },
    {
      channel: 'pet-settings:set-tts',
      args: [{ enabled: true, speed: 1.15, volume: 0.8 }],
    },
    { channel: 'pet-settings:set-tts', args: [{}] },
    { channel: 'pet-settings:set-tts', args: [{}] },
    {
      channel: 'pet-settings:preview-tts',
      args: [{ voice: 'yamato', speed: 1.1, volume: 0.75, text: 'テストです。' }],
    },
    { channel: 'pet-settings:preview-tts', args: [{}] },
    { channel: 'pet-settings:refresh-models', args: [] },
  ]);

  const received = [];
  const off = api.onStateUpdated((payload) => received.push(payload));
  assert.equal(harness.listenerCount('pet-settings:state'), 1);

  const sampleState = {
    selectedModel: 'gemini-3-flash',
    modelsStatus: 'ready',
    models: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }],
    modelsError: null,
    agyBinaryPath: '/Applications/Gemini.app/Contents/Helpers/agy',
    chatUi: { showEmotionBadge: true },
  };
  harness.emit('pet-settings:state', sampleState);
  assert.deepEqual(received, [sampleState]);

  off();
  assert.equal(harness.listenerCount('pet-settings:state'), 0);
  harness.emit('pet-settings:state', { ...sampleState, selectedModel: null });
  assert.equal(received.length, 1);
});

test('pet-chat-preload.cjs exposes minimal petChatAPI and routes optional characterId on resetConversation', async () => {
  const harness = loadPreloadWithMockElectron('electron/pet-chat-preload.cjs');

  assert.deepEqual(Object.keys(harness.exposed), ['petChatAPI']);
  const api = harness.exposed.petChatAPI;
  assert.deepEqual(Object.keys(api).sort(), [
    'cancel',
    'close',
    'getState',
    'notifyTyping',
    'onFocusInput',
    'onStateUpdated',
    'resetConversation',
    'sendMessage',
  ]);

  await api.getState();
  await api.sendMessage('こんにちは');
  await api.sendMessage(null);
  await api.cancel();
  await api.resetConversation();
  await api.resetConversation('avatar-b');
  await api.resetConversation('   ');
  api.close();
  api.notifyTyping();

  assert.deepEqual(harness.invokes, [
    { channel: 'pet-chat:get-state', args: [] },
    { channel: 'pet-chat:send', args: ['こんにちは'] },
    { channel: 'pet-chat:send', args: [''] },
    { channel: 'pet-chat:cancel', args: [] },
    { channel: 'pet-chat:reset', args: [] },
    { channel: 'pet-chat:reset', args: ['avatar-b'] },
    { channel: 'pet-chat:reset', args: [] },
  ]);
  assert.deepEqual(harness.sends, [
    { channel: 'pet-chat:close', args: [] },
    { channel: 'pet-chat:typing', args: [] },
  ]);

  const states = [];
  let focused = 0;
  const offState = api.onStateUpdated((payload) => states.push(payload));
  const offFocus = api.onFocusInput(() => {
    focused += 1;
  });

  harness.emit('pet-chat:state', { characterId: 'avatar-b', showEmotionBadge: true });
  harness.emit('pet-chat:focus-input');
  assert.equal(states.length, 1);
  assert.equal(states[0].characterId, 'avatar-b');
  assert.equal(focused, 1);

  offState();
  offFocus();
  assert.equal(harness.listenerCount('pet-chat:state'), 0);
  assert.equal(harness.listenerCount('pet-chat:focus-input'), 0);
});

test('pet-preload.cjs exposes getSettings and routes pet:get-settings IPC cleanly', async () => {
  const harness = loadPreloadWithMockElectron('electron/pet-preload.cjs');

  assert.deepEqual(Object.keys(harness.exposed), ['petAPI']);
  const api = harness.exposed.petAPI;
  assert.equal(typeof api.getSettings, 'function');

  await api.getSettings();
  assert.deepEqual(harness.invokes, [{ channel: 'pet:get-settings', args: [] }]);
});

test('build-mac-pet-app.mjs whitelist includes pet-settings-preload.cjs, petI18n.cjs, petPersonas.cjs and all listed electron files exist', () => {
  const buildScriptPath = path.join(PROJECT_ROOT, 'scripts', 'build-mac-pet-app.mjs');
  const scriptSrc = fs.readFileSync(buildScriptPath, 'utf8');

  const match = scriptSrc.match(
    /destElectronDir[\s\S]*?for\s*\(\s*const\s+file\s+of\s*\[([\s\S]*?)\]\s*\)/
  );
  assert.ok(match, 'Expected electron file whitelist array in build-mac-pet-app.mjs');

  const files = Array.from(match[1].matchAll(/'([^']+)'/g)).map((m) => m[1]);
  assert.ok(
    files.includes('pet-settings-preload.cjs'),
    'pet-settings-preload.cjs must be in build-mac-pet-app.mjs whitelist'
  );
  assert.ok(
    files.includes('petI18n.cjs'),
    'petI18n.cjs must be in build-mac-pet-app.mjs whitelist'
  );
  assert.ok(
    files.includes('petPersonas.cjs'),
    'petPersonas.cjs must be in build-mac-pet-app.mjs whitelist'
  );

  for (const file of files) {
    const absPath = path.join(PROJECT_ROOT, 'electron', file);
    assert.equal(fs.existsSync(absPath), true, `Whitelisted electron file missing: ${file}`);
  }
});

test('changing selectedModel in PetSettingsStore preserves active conversation_id in PetAgyClient', async () => {
  const { createPetSettingsStore } = require('../electron/petSettingsStore.cjs');
  const { createPetAgyClient } = require('../electron/petAgyClient.cjs');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-settings-conv-test-'));
  const spawnedArgs = [];

  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });
    const client = createPetAgyClient({
      userDataPath: tmpDir,
      existsSync: () => false,
      spawn: (_bin, args) => {
        spawnedArgs.push(args);
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.exitCode = null;
        child.signalCode = null;
        child.kill = () => true;
        queueMicrotask(() => {
          child.stdout.emit(
            'data',
            JSON.stringify({
              conversation_id: 'conv-keep-42',
              status: 'success',
              response: 'ok',
            })
          );
          child.exitCode = 0;
          child.emit('exit', 0, null);
          child.emit('close', 0, null);
        });
        return child;
      },
    });

    await client.sendMessage('hello', { model: store.getSelectedModel() });
    assert.equal(client.getConversationId(), 'conv-keep-42');

    // Simulate settings model change without resetting conversation
    store.setSelectedModel('gemini-3-pro');
    assert.equal(store.getSelectedModel(), 'gemini-3-pro');
    assert.equal(client.getConversationId(), 'conv-keep-42');

    await client.sendMessage('follow-up', { model: store.getSelectedModel() });
    assert.equal(spawnedArgs.length, 2);
    assert.ok(spawnedArgs[1].includes('--model'));
    assert.equal(spawnedArgs[1][spawnedArgs[1].indexOf('--model') + 1], 'gemini-3-pro');
    assert.ok(spawnedArgs[1].includes('--conversation'));
    assert.equal(
      spawnedArgs[1][spawnedArgs[1].indexOf('--conversation') + 1],
      'conv-keep-42'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('changing a character persona resets only that character conversation and injects new persona on next turn', async () => {
  const { createPetSettingsStore } = require('../electron/petSettingsStore.cjs');
  const { createPetAgyClient } = require('../electron/petAgyClient.cjs');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-persona-reset-test-'));
  const spawnedArgs = [];
  let callIndex = 0;

  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });
    const client = createPetAgyClient({
      userDataPath: tmpDir,
      existsSync: () => false,
      spawn: (_bin, args) => {
        spawnedArgs.push(args);
        const idx = ++callIndex;
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.exitCode = null;
        child.signalCode = null;
        child.kill = () => true;
        queueMicrotask(() => {
          child.stdout.emit(
            'data',
            JSON.stringify({
              conversation_id: `conv-turn-${idx}`,
              status: 'success',
              response: JSON.stringify({ reply: `reply-${idx}`, emotion: 'happy', intensity: 0.8 }),
            })
          );
          child.exitCode = 0;
          child.emit('exit', 0, null);
          child.emit('close', 0, null);
        });
        return child;
      },
    });

    await client.sendMessage('hello alpha', {
      characterId: 'avatar-a',
      characterName: 'アルファ',
      persona: store.getPersona('avatar-a'),
    });
    await client.sendMessage('hello beta', {
      characterId: 'avatar-b',
      characterName: 'ベータ',
      persona: store.getPersona('avatar-b'),
    });
    assert.equal(client.getConversationId('avatar-a'), 'conv-turn-1');
    assert.equal(client.getConversationId('avatar-b'), 'conv-turn-2');

    // Update avatar-a persona and reset only avatar-a conversation
    store.setPersona('avatar-a', {
      presetId: 'tsundere',
      customInstruction: 'ユーザーのことは先輩と呼んでください。',
    });
    client.resetConversation('avatar-a');

    assert.equal(client.getConversationId('avatar-a'), null);
    assert.equal(client.getConversationId('avatar-b'), 'conv-turn-2');

    // Next turn for avatar-a starts fresh with updated preset + customInstruction + characterName
    await client.sendMessage('次の質問', {
      characterId: 'avatar-a',
      characterName: 'アルファ',
      persona: store.getPersona('avatar-a'),
    });
    const alphaNextArgs = spawnedArgs[2];
    assert.equal(alphaNextArgs.includes('--conversation'), false);
    const alphaPrompt = alphaNextArgs[alphaNextArgs.indexOf('-p') + 1];
    assert.match(alphaPrompt, /「アルファ」/);
    assert.match(alphaPrompt, /ツンデレ/);
    assert.match(alphaPrompt, /ユーザーのことは先輩と呼んでください。/);

    // Next turn for avatar-b keeps its existing conversation_id
    await client.sendMessage('続きの相談', {
      characterId: 'avatar-b',
      characterName: 'ベータ',
      persona: store.getPersona('avatar-b'),
    });
    const betaNextArgs = spawnedArgs[3];
    assert.equal(betaNextArgs.includes('--conversation'), true);
    assert.equal(
      betaNextArgs[betaNextArgs.indexOf('--conversation') + 1],
      'conv-turn-2'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pet-main.cjs handles 0-character state, arbitrary character packs, tray tooltip sync, persona presets, language switching, and in-flight isolation', async () => {
  const {
    DEFAULT_CHARACTER_KEY,
    DEFAULT_PRESET_ID,
    EMOTION_LABELS_JA,
    getEmotionLabels,
    getPersonaPresets,
  } = require('../electron/petPersonas.cjs');
  const { MAIN_MESSAGES } = require('../electron/petI18n.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-main-ipc-test-'));

  const ipcHandlers = new Map();
  const ipcListeners = new Map();
  const createdWindows = [];
  const chatBroadcasts = [];
  const settingsBroadcasts = [];
  const petActivities = [];
  const petMainActions = [];
  const trayTooltips = [];
  const appMenus = [];
  let lastTray = null;
  let mockOsLocale = 'ja-JP';

  class MockWebContents extends EventEmitter {
    constructor(kind) {
      super();
      this._kind = kind;
      this._destroyed = false;
      this._url = '';
    }
    isDestroyed() {
      return this._destroyed;
    }
    isLoading() {
      return false;
    }
    setWindowOpenHandler() {}
    getURL() {
      return this._url;
    }
    send(channel, payload) {
      if (channel === 'pet-chat:state') {
        chatBroadcasts.push(payload);
      } else if (channel === 'pet-settings:state') {
        settingsBroadcasts.push(payload);
      } else if (channel === 'pet:chat-activity') {
        petActivities.push(payload);
      } else if (channel === 'pet:main-action') {
        petMainActions.push(payload);
      }
    }
  }

  class MockBrowserWindow extends EventEmitter {
    constructor(opts = {}) {
      super();
      this._opts = opts;
      this._title = typeof opts.title === 'string' ? opts.title : '';
      this._destroyed = false;
      this._visible = Boolean(opts.show);
      this._bounds = {
        x: opts.x || 0,
        y: opts.y || 0,
        width: opts.width || 340,
        height: opts.height || 460,
      };
      const preloadPath = opts.webPreferences?.preload || '';
      const kind = preloadPath.includes('chat')
        ? 'chat'
        : preloadPath.includes('settings')
          ? 'settings'
          : 'pet';
      this._kind = kind;
      this._alwaysOnTopCalls = [];
      this._visibleOnAllWorkspacesCalls = [];
      this.webContents = new MockWebContents(kind);
      createdWindows.push(this);
    }
    isDestroyed() {
      return this._destroyed;
    }
    isVisible() {
      return this._visible;
    }
    isMinimized() {
      return false;
    }
    isResizable() {
      return Boolean(this._opts.resizable);
    }
    setResizable() {}
    setTitle(title) {
      this._title = title;
    }
    getTitle() {
      return this._title;
    }
    setBounds(b) {
      this._bounds = { ...b };
    }
    getBounds() {
      return { ...this._bounds };
    }
    setShape() {}
    setVisibleOnAllWorkspaces(...args) {
      this._visibleOnAllWorkspacesCalls.push(args);
    }
    setAlwaysOnTop(...args) {
      this._alwaysOnTopCalls.push(args);
    }
    setIgnoreMouseEvents() {}
    show() {
      this._visible = true;
    }
    showInactive() {
      this._visible = true;
    }
    hide() {
      this._visible = false;
    }
    focus() {}
    restore() {}
    destroy() {
      this._destroyed = true;
      this.webContents._destroyed = true;
    }
    loadURL(url) {
      this.webContents._url = url;
      return Promise.resolve();
    }
  }
  MockBrowserWindow.getFocusedWindow = () => null;

  const mockApp = new EventEmitter();
  const commandLineSwitches = [];
  mockApp.name = '2D Rig Companion';
  mockApp.commandLine = {
    appendSwitch(name, value) {
      commandLineSwitches.push([name, value]);
    },
  };
  mockApp.dock = { hide() {} };
  mockApp.getLocale = () => mockOsLocale;
  mockApp.requestSingleInstanceLock = () => true;
  mockApp.getPath = () => tmpDir;
  mockApp.whenReady = () => Promise.resolve();
  mockApp.focus = () => {};
  mockApp.quit = () => {};
  mockApp.exit = () => {};

  const mockMenu = {
    setApplicationMenu(menu) {
      appMenus.push(menu);
    },
    buildFromTemplate(template) {
      return { template, popup() {} };
    },
  };

  class MockTray extends EventEmitter {
    constructor() {
      super();
      lastTray = this;
    }
    setToolTip(tip) {
      trayTooltips.push(tip);
    }
    setContextMenu(menu) {
      this.lastMenu = menu;
    }
    destroy() {}
  }

  let mockDialogResult = { canceled: true, filePaths: [] };
  const dialogCalls = [];
  const mockElectron = {
    app: mockApp,
    BrowserWindow: MockBrowserWindow,
    Menu: mockMenu,
    Tray: MockTray,
    dialog: {
      showOpenDialog(_parentWin, options) {
        dialogCalls.push(options);
        return Promise.resolve(mockDialogResult);
      },
    },
    globalShortcut: {
      register: () => true,
      unregisterAll() {},
    },
    ipcMain: {
      handle(channel, fn) {
        ipcHandlers.set(channel, fn);
      },
      on(channel, fn) {
        ipcListeners.set(channel, fn);
      },
    },
    nativeImage: {
      createFromPath: () => ({
        isEmpty: () => true,
        resize: () => ({ isEmpty: () => true }),
      }),
      createEmpty: () => ({ isEmpty: () => true }),
    },
    screen: {
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 25, width: 1440, height: 875 },
      }),
      getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1440, height: 900 } }],
      getDisplayMatching: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 25, width: 1440, height: 875 },
      }),
      getDisplayNearestPoint: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
      }),
      getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    },
    session: {
      defaultSession: {
        setPermissionCheckHandler() {},
        setPermissionRequestHandler() {},
      },
    },
  };

  // Controlled fake PetAgyClient to simulate in-flight replies across character switches
  const conversationIds = new Map();
  let pendingSend = null;
  let cancelCount = 0;
  let cachedModelsState = {
    status: 'ready',
    models: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }],
    error: null,
    errorCode: null,
    errorMeta: null,
  };
  const fakeAgyClient = {
    workspaceDir: path.join(tmpDir, 'ws'),
    resolveBinaryPath: () => '/mock/agy',
    getCachedModels: () => ({ ...cachedModelsState }),
    listModels: () => Promise.resolve([{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }]),
    isBusy: () => Boolean(pendingSend),
    getConversationId: (characterId = DEFAULT_CHARACTER_KEY) =>
      conversationIds.get(characterId) || null,
    resetConversation: (characterId) => {
      if (characterId) {
        conversationIds.delete(characterId);
      } else {
        conversationIds.clear();
      }
    },
    cancelCurrent: () => {
      if (!pendingSend) return false;
      cancelCount += 1;
      const err = new Error('cancelled');
      err.code = 'CANCELLED';
      const reject = pendingSend.reject;
      pendingSend = null;
      reject(err);
      return true;
    },
    dispose: () => {},
    generateAppearanceFromImage: (imagePath, opts = {}) =>
      Promise.resolve({
        characterId: opts.characterId || DEFAULT_CHARACTER_KEY,
        status: 'SUCCESS',
        appearance: `- 髪型・髪色：画像(${path.basename(imagePath)})由来の青髪`,
        structured: true,
        durationSeconds: 1.2,
        model: opts.model || null,
        elapsedMs: 1200,
        retriedWithoutSchema: false,
      }),
    sendMessage: (text, opts = {}) => {
      const charId = opts.characterId || DEFAULT_CHARACTER_KEY;
      return new Promise((resolve, reject) => {
        pendingSend = { text, opts, charId, resolve, reject };
      });
    },
  };

  const mainPath = path.join(PROJECT_ROOT, 'electron', 'pet-main.cjs');
  const originalLoad = Module._load;
  const originalArgv = process.argv.slice();
  const prevSigterm = process.listeners('SIGTERM');
  const prevSigint = process.listeners('SIGINT');

  const mockDistDir = path.join(tmpDir, 'mock-dist');
  fs.mkdirSync(mockDistDir, { recursive: true });
  fs.writeFileSync(path.join(mockDistDir, 'index.html'), '<!doctype html>', 'utf8');

  delete require.cache[mainPath];
  process.argv = [
    process.argv[0],
    mainPath,
    '--url=http://127.0.0.1:5173/?mode=pet&lang=ja',
    `--dist=${mockDistDir}`,
  ];

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return mockElectron;
    if (request === 'koffi') throw new Error('koffi disabled in test');
    if (request === './petAgyClient.cjs' && parent?.filename === mainPath) {
      return { createPetAgyClient: () => fakeAgyClient };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    require(mainPath);
    // Wait a tick for app.whenReady().then(...) to finish setupIpc + window creation
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const petWin = createdWindows.find((w) => w._kind === 'pet');
    const chatWin = createdWindows.find((w) => w._kind === 'chat');
    assert.ok(petWin, 'Expected pet window');
    assert.ok(chatWin, 'Expected chat window');

    // Verify always-on-top & workspace settings on creation, ready-to-show, show, and open-chat
    petWin.emit('ready-to-show');
    ipcListeners.get('pet:set-visible')({ sender: petWin.webContents }, true);
    ipcListeners.get('pet:open-chat')({ sender: petWin.webContents });

    if (process.platform === 'darwin') {
      const expectedWorkspaceOpts = {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      };
      assert.ok(petWin._visibleOnAllWorkspacesCalls.length >= 3);
      for (const call of petWin._visibleOnAllWorkspacesCalls) {
        assert.deepEqual(call, [true, expectedWorkspaceOpts]);
      }
      assert.ok(petWin._alwaysOnTopCalls.length >= 3);
      for (const call of petWin._alwaysOnTopCalls) {
        assert.deepEqual(call, [true, 'floating', -1]);
      }
      assert.ok(chatWin._visibleOnAllWorkspacesCalls.length >= 3);
      for (const call of chatWin._visibleOnAllWorkspacesCalls) {
        assert.deepEqual(call, [true, expectedWorkspaceOpts]);
      }
      assert.ok(chatWin._alwaysOnTopCalls.length >= 3);
      for (const call of chatWin._alwaysOnTopCalls) {
        assert.deepEqual(call, [true, 'floating', 0]);
      }
    } else {
      assert.ok(petWin._alwaysOnTopCalls.length >= 3);
      for (const call of petWin._alwaysOnTopCalls) {
        assert.deepEqual(call, [true, 'screen-saver']);
      }
      assert.ok(chatWin._alwaysOnTopCalls.length >= 3);
      for (const call of chatWin._alwaysOnTopCalls) {
        assert.deepEqual(call, [true, 'screen-saver']);
      }
    }

    const chatEvent = { sender: chatWin.webContents };

    // 0. Before any character pack is synced: tooltip is neutral, chat reports hasCharacter=false, send is rejected
    assert.equal(trayTooltips[0], 'デスクトップペット');
    const emptyChatState = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(emptyChatState.hasCharacter, false);
    assert.equal(emptyChatState.characterId, '');
    assert.equal(emptyChatState.characterName, 'デスクトップペット');
    const emptySendRes = await ipcHandlers.get('pet-chat:send')(chatEvent, '未配置テスト');
    assert.equal(emptySendRes.ok, false);
    assert.match(emptySendRes.error || '', /キャラクターパック/);
    assert.equal(pendingSend, null);

    // Sync arbitrary custom characters (alpha with localized names + beta without names) from pet renderer
    ipcListeners.get('pet:sync-tray')(
      { sender: petWin.webContents },
      {
        characterId: 'alpha-pack',
        characters: [
          {
            id: 'alpha-pack',
            name: 'アルファちゃん',
            names: { ja: 'アルファちゃん', en: 'Alpha-chan' },
            rigUrl: './characters/alpha-pack/rig.json',
          },
          { id: 'beta-pack', name: 'ベータさん', rigUrl: './characters/beta-pack/rig.json' },
        ],
        webcamActive: false,
        audioActive: false,
      }
    );
    assert.equal(trayTooltips[trayTooltips.length - 1], 'アルファちゃん');

    // 1. Start sending to alpha-pack, then switch active character to beta-pack while in-flight
    const alphaSendPromise = ipcHandlers.get('pet-chat:send')(chatEvent, 'おはようアルファ');
    await new Promise((r) => setImmediate(r));
    assert.ok(pendingSend, 'Expected pending send for alpha-pack');
    assert.equal(pendingSend.charId, 'alpha-pack');
    assert.equal(pendingSend.opts.characterName, 'アルファちゃん');
    assert.equal(pendingSend.opts.locale, 'ja');

    // Concurrent send while busy returns code='BUSY' and localized message
    const busyRes = await ipcHandlers.get('pet-chat:send')(chatEvent, '重ね送信');
    assert.equal(busyRes.ok, false);
    assert.equal(busyRes.code, 'BUSY');
    assert.equal(busyRes.error, MAIN_MESSAGES.ja.errorBusy);

    // Switch active character to beta-pack mid-flight
    ipcListeners.get('pet:sync-tray')(
      { sender: petWin.webContents },
      { characterId: 'beta-pack' }
    );
    assert.equal(trayTooltips[trayTooltips.length - 1], 'ベータさん');

    const betaMidFlightState = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(betaMidFlightState.hasCharacter, true);
    assert.equal(betaMidFlightState.characterId, 'beta-pack');
    assert.equal(betaMidFlightState.characterName, 'ベータさん');
    assert.equal(betaMidFlightState.messages.length, 0);
    assert.equal(betaMidFlightState.isBusy, true);
    assert.equal(betaMidFlightState.busyCharacterId, 'alpha-pack');
    assert.equal(betaMidFlightState.busyCharacterName, 'アルファちゃん');

    // Resolve alpha-pack reply while beta-pack is active
    conversationIds.set('alpha-pack', 'conv-alpha-1');
    pendingSend.resolve({
      reply: 'おはよう！今日もよろしくね！',
      response: 'おはよう！今日もよろしくね！',
      emotion: 'happy',
      intensity: 0.9,
      characterId: 'alpha-pack',
    });
    pendingSend = null;
    const sendRes = await alphaSendPromise;
    assert.equal(sendRes.ok, true);
    assert.equal(sendRes.characterId, 'alpha-pack');

    // beta-pack view must still have empty history (alpha-pack's reply must not leak into beta-pack)
    const betaAfterReply = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(betaAfterReply.characterId, 'beta-pack');
    assert.equal(betaAfterReply.messages.length, 0);
    assert.equal(betaAfterReply.isBusy, false);

    // Send a message to beta-pack so both characters have separate histories
    const betaSendPromise = ipcHandlers.get('pet-chat:send')(chatEvent, 'ベータさんテスト');
    await new Promise((r) => setImmediate(r));
    assert.equal(pendingSend.opts.characterName, 'ベータさん');
    conversationIds.set('beta-pack', 'conv-beta-1');
    pendingSend.resolve({
      reply: '了解です！',
      response: '了解です！',
      emotion: 'smug',
      intensity: 0.7,
      characterId: 'beta-pack',
    });
    pendingSend = null;
    await betaSendPromise;

    const betaPopulated = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(betaPopulated.messages.length, 2);
    assert.equal(betaPopulated.messages[1].text, '了解です！');
    assert.equal(betaPopulated.messages[1].emotion, 'smug');
    assert.equal(betaPopulated.hasConversation, true);
    assert.equal(betaPopulated.showEmotionBadge, false);
    assert.deepEqual(betaPopulated.emotionLabels, EMOTION_LABELS_JA);

    // Switch back to alpha-pack and verify alpha-pack's reply was stored in alpha-pack's history
    ipcListeners.get('pet:sync-tray')(
      { sender: petWin.webContents },
      { characterId: 'alpha-pack' }
    );
    const alphaState = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(alphaState.characterId, 'alpha-pack');
    assert.equal(alphaState.characterName, 'アルファちゃん');
    assert.equal(alphaState.messages.length, 2);
    assert.equal(alphaState.messages[0].text, 'おはようアルファ');
    assert.equal(alphaState.messages[1].text, 'おはよう！今日もよろしくね！');
    assert.equal(alphaState.messages[1].emotion, 'happy');
    assert.equal(alphaState.hasConversation, true);

    // Open settings window via context menu callback so settings IPC sender check succeeds
    let settingsWin = createdWindows.find((w) => w._kind === 'settings');
    if (!settingsWin) {
      let capturedTemplate = null;
      mockMenu.buildFromTemplate = (tpl) => {
        capturedTemplate = tpl;
        return { template: tpl, popup() {} };
      };
      ipcListeners.get('pet:show-context-menu')({ sender: petWin.webContents });
      const openSettingsItem = capturedTemplate.find((item) => item.label === '設定...');
      assert.ok(openSettingsItem, 'Expected 設定... context menu item');
      openSettingsItem.click();
      settingsWin = createdWindows.find((w) => w._kind === 'settings');
    }
    assert.ok(settingsWin, 'Expected settings window to be created');
    const settingsEvent = { sender: settingsWin.webContents };

    // Verify new IPC shape: personaPresets (5) + defaultPresetId, no personaCatalog
    const settingsSnapshot = ipcHandlers.get('pet-settings:get-state')(settingsEvent);
    assert.equal(settingsSnapshot.personaCatalog, undefined);
    assert.equal(settingsSnapshot.defaultPresetId, DEFAULT_PRESET_ID);
    assert.deepEqual(settingsSnapshot.personaPresets, getPersonaPresets());
    assert.deepEqual(settingsSnapshot.availableCharacters, [
      { id: 'alpha-pack', name: 'アルファちゃん' },
      { id: 'beta-pack', name: 'ベータさん' },
    ]);

    // Reject invalid / forbidden characterIds in pet-settings:set-persona
    assert.equal(
      ipcHandlers.get('pet-settings:set-persona')(settingsEvent, '__proto__', { presetId: 'cool' }).ok,
      false
    );
    assert.equal(
      ipcHandlers.get('pet-settings:set-persona')(settingsEvent, 'constructor', { presetId: 'cool' }).ok,
      false
    );
    assert.equal(
      ipcHandlers.get('pet-settings:set-persona')(settingsEvent, '   ', { presetId: 'cool' }).ok,
      false
    );

    // 2. Toggle showEmotionBadge ON -> immediately reflected in pet-chat:state
    chatBroadcasts.length = 0;
    const badgeRes = ipcHandlers.get('pet-settings:set-show-emotion-badge')(settingsEvent, true);
    assert.equal(badgeRes.ok, true);
    assert.equal(badgeRes.state.chatUi.showEmotionBadge, true);
    assert.ok(chatBroadcasts.length >= 1);
    assert.equal(chatBroadcasts[chatBroadcasts.length - 1].showEmotionBadge, true);

    // 3. While alpha-pack is sending in-flight, changing beta-pack persona must reset ONLY beta-pack
    //    and must NOT cancel alpha-pack's in-flight request!
    const inFlightAlpha = ipcHandlers.get('pet-chat:send')(chatEvent, '進行中テスト');
    await new Promise((r) => setImmediate(r));
    assert.equal(pendingSend?.charId, 'alpha-pack');

    const personaRes = ipcHandlers.get('pet-settings:set-persona')(settingsEvent, 'beta-pack', {
      presetId: 'cool',
      customInstruction: '箇条書きで答えてください。',
    });
    assert.equal(personaRes.ok, true);
    assert.equal(personaRes.conversationReset, true);
    assert.equal(cancelCount, 0, 'Changing beta-pack persona must not cancel alpha-pack request');
    assert.equal(conversationIds.get('beta-pack'), undefined);
    assert.equal(conversationIds.get('alpha-pack'), 'conv-alpha-1');

    // Finish alpha-pack in-flight request cleanly
    pendingSend.resolve({
      reply: '完了したよ！',
      response: '完了したよ！',
      emotion: 'neutral',
      intensity: 0.5,
      characterId: 'alpha-pack',
    });
    pendingSend = null;
    await inFlightAlpha;

    // Verify beta-pack history was cleared while alpha-pack history remained intact
    ipcListeners.get('pet:sync-tray')(
      { sender: petWin.webContents },
      { characterId: 'beta-pack' }
    );
    const betaCleared = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(betaCleared.messages.length, 0);
    assert.equal(betaCleared.hasConversation, false);

    ipcListeners.get('pet:sync-tray')(
      { sender: petWin.webContents },
      { characterId: 'alpha-pack' }
    );
    const alphaKept = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(alphaKept.messages.length, 4);
    assert.equal(alphaKept.hasConversation, true);

    // 4. Resetting active character (alpha-pack) clears alpha-pack only
    await ipcHandlers.get('pet-chat:reset')(chatEvent);
    const alphaResetState = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(alphaResetState.messages.length, 0);
    assert.equal(alphaResetState.hasConversation, false);
    assert.ok(settingsBroadcasts.length >= 1);
    assert.ok(petActivities.some((evt) => evt.phase === 'speaking' && evt.emotion === 'happy'));

    // Sync back to 0 characters and confirm tooltip reverts to 'デスクトップペット'
    ipcListeners.get('pet:sync-tray')(
      { sender: petWin.webContents },
      { characterId: '', characters: [] }
    );
    assert.equal(trayTooltips[trayTooltips.length - 1], 'デスクトップペット');
    const zeroAgain = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(zeroAgain.hasCharacter, false);
    assert.equal(zeroAgain.characterId, '');

    // 5. Sleep settings IPC: sender verification, persistence, and immediate pet:main-action delivery
    const petEvent = { sender: petWin.webContents };
    assert.ok(
      commandLineSwitches.some(
        ([k, v]) => k === 'autoplay-policy' && v === 'no-user-gesture-required'
      )
    );
    assert.equal(ipcHandlers.get('pet:get-settings')(chatEvent), null);
    assert.equal(ipcHandlers.get('pet:get-settings')(settingsEvent), null);
    assert.deepEqual(ipcHandlers.get('pet:get-settings')(petEvent), {
      language: 'auto',
      resolvedLanguage: 'ja',
      sleep: { enabled: true, drowsyStartSeconds: 22 },
      tts: { enabled: false, speed: 1.0, volume: 1.0 },
      personaVoices: { 'beta-pack': 'mio' },
    });

    // Unauthorized sender and invalid/empty patches are rejected
    assert.deepEqual(
      ipcHandlers.get('pet-settings:set-sleep')(petEvent, { enabled: false }),
      { ok: false, error: 'Unauthorized sender' }
    );
    assert.deepEqual(
      ipcHandlers.get('pet-settings:set-sleep')(chatEvent, { enabled: false }),
      { ok: false, error: 'Unauthorized sender' }
    );
    assert.deepEqual(ipcHandlers.get('pet-settings:set-sleep')(settingsEvent, null), {
      ok: false,
      error: 'Invalid sleep patch',
    });
    assert.deepEqual(ipcHandlers.get('pet-settings:set-sleep')(settingsEvent, {}), {
      ok: false,
      error: 'Empty sleep patch',
    });

    // Valid update persists to disk, broadcasts settings state, and notifies pet window immediately
    settingsBroadcasts.length = 0;
    petMainActions.length = 0;
    const sleepRes = ipcHandlers.get('pet-settings:set-sleep')(settingsEvent, {
      enabled: false,
      drowsyStartSeconds: 45,
    });
    assert.equal(sleepRes.ok, true);
    assert.deepEqual(sleepRes.state.sleep, { enabled: false, drowsyStartSeconds: 45 });
    assert.ok(settingsBroadcasts.length >= 1);
    assert.deepEqual(settingsBroadcasts[settingsBroadcasts.length - 1].sleep, {
      enabled: false,
      drowsyStartSeconds: 45,
    });
    assert.deepEqual(petMainActions, [
      {
        type: 'sleep-settings-changed',
        sleep: { enabled: false, drowsyStartSeconds: 45 },
      },
    ]);

    // Subsequent pet:get-settings and persisted JSON file reflect normalized v5 settings
    assert.deepEqual(ipcHandlers.get('pet:get-settings')(petEvent), {
      language: 'auto',
      resolvedLanguage: 'ja',
      sleep: { enabled: false, drowsyStartSeconds: 45 },
      tts: { enabled: false, speed: 1.0, volume: 1.0 },
      personaVoices: { 'beta-pack': 'mio' },
    });
    const savedOnDisk = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'pet-settings.json'), 'utf8')
    );
    assert.equal(savedOnDisk.schemaVersion, 5);
    assert.equal(savedOnDisk.language, 'auto');
    assert.deepEqual(savedOnDisk.sleep, { enabled: false, drowsyStartSeconds: 45 });
    assert.deepEqual(savedOnDisk.tts, { enabled: false, speed: 1.0, volume: 1.0 });

    // Partial update preserves existing enabled=false and clamps out-of-range seconds
    petMainActions.length = 0;
    const sleepPartialRes = ipcHandlers.get('pet-settings:set-sleep')(settingsEvent, {
      drowsyStartSeconds: 9,
    });
    assert.equal(sleepPartialRes.ok, true);
    assert.deepEqual(sleepPartialRes.state.sleep, { enabled: false, drowsyStartSeconds: 10 });
    assert.deepEqual(petMainActions, [
      {
        type: 'sleep-settings-changed',
        sleep: { enabled: false, drowsyStartSeconds: 10 },
      },
    ]);

    // 6. Language switching IPC: immediate reflection across menus, tooltip, title, broadcasts,
    //    names localization, modelsError localization, and preservation of active chat history/conversation
    ipcListeners.get('pet:sync-tray')(
      { sender: petWin.webContents },
      {
        characterId: 'alpha-pack',
        characters: [
          {
            id: 'alpha-pack',
            name: 'アルファちゃん',
            names: { ja: 'アルファちゃん', en: 'Alpha-chan' },
            rigUrl: './characters/alpha-pack/rig.json',
          },
          { id: 'beta-pack', name: 'ベータさん', rigUrl: './characters/beta-pack/rig.json' },
        ],
      }
    );

    // Populate a conversation on alpha-pack before switching language
    const preLangSend = ipcHandlers.get('pet-chat:send')(chatEvent, '切り替え前のメッセージ');
    await new Promise((r) => setImmediate(r));
    conversationIds.set('alpha-pack', 'conv-keep-lang-1');
    pendingSend.resolve({
      reply: 'こんにちは！',
      response: 'こんにちは！',
      emotion: 'happy',
      characterId: 'alpha-pack',
    });
    pendingSend = null;
    await preLangSend;

    // Simulate a cached ENOENT error on models to verify live re-translation on language switch
    cachedModelsState = {
      status: 'error',
      models: [],
      error: 'spawn agy ENOENT',
      errorCode: 'ENOENT',
      errorMeta: null,
    };

    // Unauthorized sender & invalid language are rejected
    assert.deepEqual(ipcHandlers.get('pet-settings:set-language')(petEvent, 'en'), {
      ok: false,
      error: 'Unauthorized sender',
    });
    assert.deepEqual(ipcHandlers.get('pet-settings:set-language')(chatEvent, 'en'), {
      ok: false,
      error: 'Unauthorized sender',
    });
    assert.deepEqual(ipcHandlers.get('pet-settings:set-language')(settingsEvent, 'fr'), {
      ok: false,
      error: 'Invalid language',
    });
    assert.deepEqual(ipcHandlers.get('pet-settings:set-language')(settingsEvent, ' en '), {
      ok: false,
      error: 'Invalid language',
    });

    // Switch to 'en'
    settingsBroadcasts.length = 0;
    chatBroadcasts.length = 0;
    petMainActions.length = 0;
    const langEnRes = ipcHandlers.get('pet-settings:set-language')(settingsEvent, 'en');
    assert.equal(langEnRes.ok, true);
    assert.equal(langEnRes.state.language, 'en');
    assert.equal(langEnRes.state.resolvedLanguage, 'en');
    assert.deepEqual(langEnRes.state.personaPresets, getPersonaPresets('en'));
    assert.deepEqual(langEnRes.state.availableCharacters, [
      { id: 'alpha-pack', name: 'Alpha-chan' },
      { id: 'beta-pack', name: 'ベータさん' },
    ]);
    assert.equal(langEnRes.state.modelsError, MAIN_MESSAGES.en.errorAgyNotFound);
    assert.equal(settingsWin.getTitle(), MAIN_MESSAGES.en.settingsWindowTitle);
    assert.equal(trayTooltips[trayTooltips.length - 1], 'Alpha-chan');
    assert.ok(
      lastTray.lastMenu.template.some((item) => item.label === MAIN_MESSAGES.en.menuSettings)
    );
    const switchSubmenu = lastTray.lastMenu.template.find(
      (item) => item.label === MAIN_MESSAGES.en.menuSwitchCharacter
    );
    assert.ok(switchSubmenu, 'Expected localized Switch Character submenu');
    assert.deepEqual(
      switchSubmenu.submenu.map((item) => item.label),
      ['Alpha-chan', 'ベータさん']
    );
    assert.deepEqual(petMainActions, [
      { type: 'language-changed', language: 'en', resolvedLanguage: 'en' },
    ]);
    assert.equal(
      chatBroadcasts[chatBroadcasts.length - 1].resolvedLanguage,
      'en'
    );
    assert.equal(
      chatBroadcasts[chatBroadcasts.length - 1].characterName,
      'Alpha-chan'
    );
    assert.deepEqual(
      chatBroadcasts[chatBroadcasts.length - 1].emotionLabels,
      getEmotionLabels('en')
    );

    // Chat history & conversation_id MUST remain intact after language switch
    const alphaEnState = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(alphaEnState.messages.length, 2);
    assert.equal(alphaEnState.hasConversation, true);
    assert.equal(conversationIds.get('alpha-pack'), 'conv-keep-lang-1');

    // Sending a message while in 'en' passes English characterName & locale='en'
    const enFollowUp = ipcHandlers.get('pet-chat:send')(chatEvent, 'Hello in English');
    await new Promise((r) => setImmediate(r));
    assert.equal(pendingSend.opts.characterName, 'Alpha-chan');
    assert.equal(pendingSend.opts.locale, 'en');
    // Busy error while in 'en' is returned in English with code='BUSY'
    const busyEnRes = await ipcHandlers.get('pet-chat:send')(chatEvent, 'second');
    assert.equal(busyEnRes.ok, false);
    assert.equal(busyEnRes.code, 'BUSY');
    assert.equal(busyEnRes.error, MAIN_MESSAGES.en.errorBusy);
    pendingSend.resolve({
      reply: 'Hi there!',
      response: 'Hi there!',
      emotion: 'happy',
      characterId: 'alpha-pack',
    });
    pendingSend = null;
    await enFollowUp;

    // Switch back to 'auto' with OS locale 'en-US' -> resolves to 'en', then 'ja-JP' -> resolves to 'ja'
    mockOsLocale = 'en-US';
    const langAutoEn = ipcHandlers.get('pet-settings:set-language')(settingsEvent, 'auto');
    assert.equal(langAutoEn.ok, true);
    assert.equal(langAutoEn.state.language, 'auto');
    assert.equal(langAutoEn.state.resolvedLanguage, 'en');

    mockOsLocale = 'ja-JP';
    const langAutoJa = ipcHandlers.get('pet-settings:set-language')(settingsEvent, 'auto');
    assert.equal(langAutoJa.ok, true);
    assert.equal(langAutoJa.state.language, 'auto');
    assert.equal(langAutoJa.state.resolvedLanguage, 'ja');
    assert.equal(langAutoJa.state.modelsError, MAIN_MESSAGES.ja.errorAgyNotFound);
    assert.equal(settingsWin.getTitle(), MAIN_MESSAGES.ja.settingsWindowTitle);
    assert.equal(trayTooltips[trayTooltips.length - 1], 'アルファちゃん');
    assert.deepEqual(ipcHandlers.get('pet:get-settings')(petEvent), {
      language: 'auto',
      resolvedLanguage: 'ja',
      sleep: { enabled: false, drowsyStartSeconds: 10 },
      tts: { enabled: false, speed: 1.0, volume: 1.0 },
      personaVoices: { 'beta-pack': 'mio' },
    });

    // 7. TTS settings, voice-only persona update (must NOT reset conversation), preview, and cancel-while-idle
    assert.deepEqual(
      ipcHandlers.get('pet-settings:set-tts')(chatEvent, { enabled: true }),
      { ok: false, error: 'Unauthorized sender' }
    );
    assert.deepEqual(ipcHandlers.get('pet-settings:set-tts')(settingsEvent, {}), {
      ok: false,
      error: 'Empty tts patch',
    });

    petMainActions.length = 0;
    const ttsUpdateRes = ipcHandlers.get('pet-settings:set-tts')(settingsEvent, {
      enabled: true,
      speed: 1.65,
      volume: 0.75,
    });
    assert.equal(ttsUpdateRes.ok, true);
    assert.deepEqual(ttsUpdateRes.state.tts, { enabled: true, speed: 1.5, volume: 0.75 });
    assert.deepEqual(petMainActions, [
      {
        type: 'tts-settings-changed',
        tts: { enabled: true, speed: 1.5, volume: 0.75 },
      },
    ]);

    // Changing ONLY voice on alpha-pack must NOT reset alpha-pack's active conversation or chat history
    const preVoiceChatState = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(preVoiceChatState.messages.length, 4);
    assert.equal(preVoiceChatState.hasConversation, true);
    assert.equal(conversationIds.get('alpha-pack'), 'conv-keep-lang-1');

    // Invalid voice is rejected
    assert.deepEqual(
      ipcHandlers.get('pet-settings:set-persona')(settingsEvent, 'alpha-pack', {
        voice: 'invalid-voice',
      }),
      { ok: false, error: 'Invalid voice' }
    );

    petMainActions.length = 0;
    const voiceOnlyRes = ipcHandlers.get('pet-settings:set-persona')(
      settingsEvent,
      'alpha-pack',
      { voice: 'yamato' }
    );
    assert.equal(voiceOnlyRes.ok, true);
    assert.equal(voiceOnlyRes.conversationReset, false);
    assert.equal(voiceOnlyRes.state.personas['alpha-pack'].voice, 'yamato');
    assert.deepEqual(petMainActions, [
      { type: 'tts-voice-changed', characterId: 'alpha-pack', voice: 'yamato' },
    ]);
    // Verify conversation_id and messages are completely preserved
    const postVoiceChatState = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(postVoiceChatState.messages.length, 4);
    assert.equal(postVoiceChatState.hasConversation, true);
    assert.equal(conversationIds.get('alpha-pack'), 'conv-keep-lang-1');

    // Switch voice to 3rd voice maid-k2-3481 without resetting conversation history
    petMainActions.length = 0;
    const maidVoiceRes = ipcHandlers.get('pet-settings:set-persona')(
      settingsEvent,
      'alpha-pack',
      { voice: 'maid-k2-3481' }
    );
    assert.equal(maidVoiceRes.ok, true);
    assert.equal(maidVoiceRes.conversationReset, false);
    assert.equal(maidVoiceRes.state.personas['alpha-pack'].voice, 'maid-k2-3481');
    assert.deepEqual(petMainActions, [
      { type: 'tts-voice-changed', characterId: 'alpha-pack', voice: 'maid-k2-3481' },
    ]);
    const postMaidChatState = ipcHandlers.get('pet-chat:get-state')(chatEvent);
    assert.equal(postMaidChatState.messages.length, 4);
    assert.equal(postMaidChatState.hasConversation, true);
    assert.equal(conversationIds.get('alpha-pack'), 'conv-keep-lang-1');

    // Preview TTS forwards tts-preview main action to pet window
    petMainActions.length = 0;
    const previewRes = ipcHandlers.get('pet-settings:preview-tts')(settingsEvent, {
      voice: 'maid-k2-3481',
      speed: 1.1,
      volume: 0.6,
      text: 'テスト読み上げです。',
    });
    assert.equal(previewRes.ok, true);
    assert.deepEqual(petMainActions, [
      {
        type: 'tts-preview',
        voice: 'maid-k2-3481',
        speed: 1.1,
        volume: 0.6,
        text: 'テスト読み上げです。',
      },
    ]);

    // pet:tts-speaking syncs isTtsSpeaking to chat window, and pet-chat:cancel stops TTS even when not busy
    ipcListeners.get('pet:tts-speaking')(petEvent, true);
    assert.equal(ipcHandlers.get('pet-chat:get-state')(chatEvent).isTtsSpeaking, true);

    petMainActions.length = 0;
    petActivities.length = 0;
    const cancelWhileSpeakingRes = ipcHandlers.get('pet-chat:cancel')(chatEvent);
    assert.equal(cancelWhileSpeakingRes.ok, true);
    assert.equal(cancelWhileSpeakingRes.cancelled, true);
    assert.equal(ipcHandlers.get('pet-chat:get-state')(chatEvent).isTtsSpeaking, false);
    assert.ok(petMainActions.some((a) => a.type === 'tts-stop'));
    assert.ok(petActivities.some((a) => a.phase === 'idle'));

    // Hiding pet window also emits tts-stop
    petMainActions.length = 0;
    ipcListeners.get('pet:set-visible')(petEvent, false);
    assert.ok(petMainActions.some((a) => a.type === 'tts-stop'));
    ipcListeners.get('pet:set-visible')(petEvent, true);

    // Turn TTS back off cleanly before subsequent appearance tests
    ipcHandlers.get('pet-settings:set-tts')(settingsEvent, { enabled: false, speed: 1.0, volume: 1.0 });
    if (process.platform === 'darwin') {
      assert.ok(appMenus.length >= 3);
    }

    // Appearance two-layer fallback (pack default -> user override -> explicit clear -> null reset) & generate-appearance IPC
    ipcListeners.get('pet:sync-tray')(petEvent, {
      characterId: 'alpha-pack',
      characters: [
        {
          id: 'alpha-pack',
          name: 'アルファちゃん',
          names: { ja: 'アルファちゃん', en: 'Alpha-chan' },
          appearance: '- 髪型・髪色：銀髪セミロング\n- 目：青い瞳',
        },
        {
          id: 'beta-pack',
          name: 'ベータさん',
        },
      ],
      webcamActive: false,
      audioActive: false,
    });

    const settingsWithDefaultApp = ipcHandlers.get('pet-settings:get-state')(settingsEvent);
    assert.equal(
      settingsWithDefaultApp.availableCharacters[0].defaultAppearance,
      '- 髪型・髪色：銀髪セミロング\n- 目：青い瞳'
    );
    assert.equal(settingsWithDefaultApp.availableCharacters[1].defaultAppearance, undefined);
    assert.equal(settingsWithDefaultApp.maxAppearanceLength, 300);

    // Chat send uses pack default appearance when user has not overridden
    const sendPackApp = ipcHandlers.get('pet-chat:send')(chatEvent, '見た目について');
    await new Promise((r) => setImmediate(r));
    assert.equal(pendingSend.opts.appearance, '- 髪型・髪色：銀髪セミロング\n- 目：青い瞳');
    pendingSend.resolve({ reply: 'はい！', response: 'はい！', emotion: 'happy', characterId: 'alpha-pack' });
    pendingSend = null;
    await sendPackApp;

    // User edits appearance -> overrides default and resets conversation
    const setAppRes = ipcHandlers.get('pet-settings:set-persona')(settingsEvent, 'alpha-pack', {
      appearance: '- 髪型・髪色：黒髪ロング\n- 特徴パーツ：猫耳',
    });
    assert.equal(setAppRes.ok, true);
    assert.equal(setAppRes.conversationReset, true);
    assert.equal(conversationIds.has('alpha-pack'), false);

    const sendCustomApp = ipcHandlers.get('pet-chat:send')(chatEvent, '上書き確認');
    await new Promise((r) => setImmediate(r));
    assert.equal(pendingSend.opts.appearance, '- 髪型・髪色：黒髪ロング\n- 特徴パーツ：猫耳');
    pendingSend.resolve({ reply: 'にゃん', response: 'にゃん', emotion: 'happy', characterId: 'alpha-pack' });
    pendingSend = null;
    await sendCustomApp;

    // Explicit clear ("") disables appearance injection
    const clearAppRes = ipcHandlers.get('pet-settings:set-persona')(settingsEvent, 'alpha-pack', {
      appearance: '',
    });
    assert.equal(clearAppRes.ok, true);
    assert.equal(clearAppRes.conversationReset, true);
    const sendClearedApp = ipcHandlers.get('pet-chat:send')(chatEvent, '無効化確認');
    await new Promise((r) => setImmediate(r));
    assert.equal(pendingSend.opts.appearance, '');
    pendingSend.resolve({ reply: 'ok', response: 'ok', emotion: 'neutral', characterId: 'alpha-pack' });
    pendingSend = null;
    await sendClearedApp;

    // Resetting override with null reverts to pack default
    const resetAppRes = ipcHandlers.get('pet-settings:set-persona')(settingsEvent, 'alpha-pack', {
      appearance: null,
    });
    assert.equal(resetAppRes.ok, true);
    assert.equal(resetAppRes.conversationReset, true);
    assert.equal(
      Object.prototype.hasOwnProperty.call(resetAppRes.state.personas['alpha-pack'], 'appearance'),
      false
    );

    // generate-appearance opens file picker when assets-src/<id>/master.png does not exist
    mockDialogResult = { canceled: true, filePaths: [] };
    const genCancelRes = await ipcHandlers.get('pet-settings:generate-appearance')(
      settingsEvent,
      'alpha-pack'
    );
    assert.deepEqual(genCancelRes, { ok: false, cancelled: true });
    assert.equal(dialogCalls.length, 1);

    const pickedImagePath = path.join(tmpDir, 'picked-master.png');
    fs.writeFileSync(pickedImagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    mockDialogResult = { canceled: false, filePaths: [pickedImagePath] };
    const genPickedRes = await ipcHandlers.get('pet-settings:generate-appearance')(
      settingsEvent,
      'alpha-pack'
    );
    assert.equal(genPickedRes.ok, true);
    assert.equal(genPickedRes.sourceKind, 'picked');
    assert.equal(genPickedRes.sourcePath, pickedImagePath);
    assert.match(genPickedRes.appearance, /picked-master\.png/);
    assert.equal(dialogCalls.length, 2);

    // Priority 2: bundled dist/characters/<packId>/master.png is auto-detected without file dialog
    const bundledMasterPath = path.join(mockDistDir, 'characters', 'alpha-pack', 'master.png');
    fs.mkdirSync(path.dirname(bundledMasterPath), { recursive: true });
    fs.writeFileSync(bundledMasterPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const genBundledRes = await ipcHandlers.get('pet-settings:generate-appearance')(
      settingsEvent,
      'alpha-pack'
    );
    assert.equal(genBundledRes.ok, true);
    assert.equal(genBundledRes.sourceKind, 'master');
    assert.equal(genBundledRes.sourcePath, bundledMasterPath);
    assert.equal(dialogCalls.length, 2);

    // Priority 1: dev assets-src/<packId>/master.png takes precedence over bundled dist/characters/<packId>/master.png
    const devWorkspaceDir = path.join(tmpDir, 'mock-dev-root');
    const devMasterPath = path.join(devWorkspaceDir, 'assets-src', 'alpha-pack', 'master.png');
    fs.mkdirSync(path.dirname(devMasterPath), { recursive: true });
    fs.writeFileSync(devMasterPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const originalCwd = process.cwd();
    try {
      process.chdir(devWorkspaceDir);
      const genDevRes = await ipcHandlers.get('pet-settings:generate-appearance')(
        settingsEvent,
        'alpha-pack'
      );
      assert.equal(genDevRes.ok, true);
      assert.equal(genDevRes.sourceKind, 'master');
      assert.equal(fs.realpathSync(genDevRes.sourcePath), fs.realpathSync(devMasterPath));
      assert.equal(dialogCalls.length, 2);
    } finally {
      process.chdir(originalCwd);
    }
  } finally {
    mockApp.emit('before-quit');
    for (const fn of process.listeners('SIGTERM')) {
      if (!prevSigterm.includes(fn)) process.removeListener('SIGTERM', fn);
    }
    for (const fn of process.listeners('SIGINT')) {
      if (!prevSigint.includes(fn)) process.removeListener('SIGINT', fn);
    }
    Module._load = originalLoad;
    process.argv = originalArgv;
    delete require.cache[mainPath];
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pet-main always-on-top uses macOS floating relative levels (pet=-1, chat=0) and preserves non-macOS screen-saver', async () => {
  const mainPath = path.join(PROJECT_ROOT, 'electron', 'pet-main.cjs');
  const originalPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');

  async function runForPlatform(targetPlatform) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `pet-aot-${targetPlatform}-`));
    const createdWindows = [];
    const ipcListeners = new Map();

    class MockWebContents extends EventEmitter {
      constructor() {
        super();
        this._destroyed = false;
      }
      isDestroyed() {
        return this._destroyed;
      }
      isLoading() {
        return false;
      }
      getURL() {
        return 'http://127.0.0.1:5173/';
      }
      setWindowOpenHandler() {}
      send() {}
    }

    class MockBrowserWindow extends EventEmitter {
      constructor(opts = {}) {
        super();
        this._opts = opts;
        this._destroyed = false;
        this._visible = Boolean(opts.show);
        this._bounds = { x: opts.x || 0, y: opts.y || 0, width: opts.width || 340, height: opts.height || 460 };
        const preloadPath = opts.webPreferences?.preload || '';
        this._kind = preloadPath.includes('chat')
          ? 'chat'
          : preloadPath.includes('settings')
            ? 'settings'
            : 'pet';
        this._alwaysOnTopCalls = [];
        this._visibleOnAllWorkspacesCalls = [];
        this.webContents = new MockWebContents();
        createdWindows.push(this);
      }
      isDestroyed() { return this._destroyed; }
      isVisible() { return this._visible; }
      isMinimized() { return false; }
      isResizable() { return Boolean(this._opts.resizable); }
      setResizable() {}
      setTitle() {}
      setBounds(b) { this._bounds = { ...b }; }
      getBounds() { return { ...this._bounds }; }
      setShape() {}
      setVisibleOnAllWorkspaces(...args) { this._visibleOnAllWorkspacesCalls.push(args); }
      setAlwaysOnTop(...args) { this._alwaysOnTopCalls.push(args); }
      setIgnoreMouseEvents() {}
      show() { this._visible = true; }
      showInactive() { this._visible = true; }
      hide() { this._visible = false; }
      focus() {}
      restore() {}
      destroy() {
        this._destroyed = true;
        this.webContents._destroyed = true;
      }
      loadURL() { return Promise.resolve(); }
    }
    MockBrowserWindow.getFocusedWindow = () => null;

    const mockApp = new EventEmitter();
    mockApp.name = '2D Rig Companion';
    mockApp.dock = { hide() {} };
    mockApp.getLocale = () => 'ja-JP';
    mockApp.requestSingleInstanceLock = () => true;
    mockApp.getPath = () => tmpDir;
    mockApp.whenReady = () => Promise.resolve();
    mockApp.focus = () => {};
    mockApp.quit = () => {};
    mockApp.exit = () => {};

    const mockElectron = {
      app: mockApp,
      BrowserWindow: MockBrowserWindow,
      Menu: {
        setApplicationMenu() {},
        buildFromTemplate: () => ({ popup() {} }),
      },
      Tray: class extends EventEmitter {
        setToolTip() {}
        setContextMenu() {}
        destroy() {}
      },
      dialog: { showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] }) },
      globalShortcut: { register: () => true, unregisterAll() {} },
      ipcMain: {
        handle() {},
        on(channel, fn) { ipcListeners.set(channel, fn); },
      },
      nativeImage: {
        createFromPath: () => ({ isEmpty: () => true, resize: () => ({ isEmpty: () => true }) }),
        createEmpty: () => ({ isEmpty: () => true }),
      },
      screen: {
        getPrimaryDisplay: () => ({
          bounds: { x: 0, y: 0, width: 1440, height: 900 },
          workArea: { x: 0, y: 25, width: 1440, height: 875 },
        }),
        getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1440, height: 900 } }],
        getDisplayMatching: () => ({
          bounds: { x: 0, y: 0, width: 1440, height: 900 },
          workArea: { x: 0, y: 25, width: 1440, height: 875 },
        }),
        getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1440, height: 900 } }),
        getCursorScreenPoint: () => ({ x: 100, y: 100 }),
      },
      session: {
        defaultSession: {
          setPermissionCheckHandler() {},
          setPermissionRequestHandler() {},
        },
      },
    };

    const fakeAgyClient = {
      workspaceDir: path.join(tmpDir, 'ws'),
      resolveBinaryPath: () => '/mock/agy',
      getCachedModels: () => ({ status: 'ready', models: [], error: null, errorCode: null, errorMeta: null }),
      listModels: () => Promise.resolve([]),
      isBusy: () => false,
      getConversationId: () => null,
      resetConversation() {},
      cancelCurrent: () => false,
      dispose() {},
    };

    const originalLoad = Module._load;
    const originalArgv = process.argv.slice();
    const prevSigterm = process.listeners('SIGTERM');
    const prevSigint = process.listeners('SIGINT');

    const mockDistDir = path.join(tmpDir, 'mock-dist');
    fs.mkdirSync(mockDistDir, { recursive: true });
    fs.writeFileSync(path.join(mockDistDir, 'index.html'), '<!doctype html>', 'utf8');

    delete require.cache[mainPath];
    Object.defineProperty(process, 'platform', { value: targetPlatform, configurable: true });
    process.argv = [
      process.argv[0],
      mainPath,
      '--url=http://127.0.0.1:5173/?mode=pet&lang=ja',
      `--dist=${mockDistDir}`,
    ];
    Module._load = function patchedLoad(request, parent, isMain) {
      if (request === 'electron') return mockElectron;
      if (request === 'koffi') throw new Error('koffi disabled in test');
      if (request === './petAgyClient.cjs' && parent?.filename === mainPath) {
        return { createPetAgyClient: () => fakeAgyClient };
      }
      return originalLoad.call(this, request, parent, isMain);
    };

    try {
      require(mainPath);
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));

      const petWin = createdWindows.find((w) => w._kind === 'pet');
      const chatWin = createdWindows.find((w) => w._kind === 'chat');
      assert.ok(petWin && chatWin);

      petWin.emit('ready-to-show');
      ipcListeners.get('pet:set-visible')({ sender: petWin.webContents }, true);
      ipcListeners.get('pet:open-chat')({ sender: petWin.webContents });

      return { petWin, chatWin };
    } finally {
      mockApp.emit('before-quit');
      for (const fn of process.listeners('SIGTERM')) {
        if (!prevSigterm.includes(fn)) process.removeListener('SIGTERM', fn);
      }
      for (const fn of process.listeners('SIGINT')) {
        if (!prevSigint.includes(fn)) process.removeListener('SIGINT', fn);
      }
      Module._load = originalLoad;
      process.argv = originalArgv;
      if (originalPlatformDesc) {
        Object.defineProperty(process, 'platform', originalPlatformDesc);
      }
      delete require.cache[mainPath];
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // macOS: floating level with pet=-1, chat=0, plus visibleOnFullScreen workspace option
  const mac = await runForPlatform('darwin');
  assert.deepEqual(mac.petWin._alwaysOnTopCalls, [
    [true, 'floating', -1],
    [true, 'floating', -1],
    [true, 'floating', -1],
  ]);
  assert.deepEqual(mac.chatWin._alwaysOnTopCalls, [
    [true, 'floating', 0],
    [true, 'floating', 0],
    [true, 'floating', 0],
  ]);
  assert.deepEqual(mac.petWin._visibleOnAllWorkspacesCalls[0], [
    true,
    { visibleOnFullScreen: true, skipTransformProcessType: true },
  ]);
  assert.deepEqual(mac.chatWin._visibleOnAllWorkspacesCalls[0], [
    true,
    { visibleOnFullScreen: true, skipTransformProcessType: true },
  ]);

  // Non-macOS (Windows): preserves 'screen-saver' level and skips macOS workspace API
  const win32 = await runForPlatform('win32');
  assert.deepEqual(win32.petWin._alwaysOnTopCalls, [
    [true, 'screen-saver'],
    [true, 'screen-saver'],
    [true, 'screen-saver'],
  ]);
  assert.deepEqual(win32.chatWin._alwaysOnTopCalls, [
    [true, 'screen-saver'],
    [true, 'screen-saver'],
    [true, 'screen-saver'],
  ]);
  assert.equal(win32.petWin._visibleOnAllWorkspacesCalls.length, 0);
  assert.equal(win32.chatWin._visibleOnAllWorkspacesCalls.length, 0);
});

test('default app/tray icons exist and build-mac-pet-app resolves PET_APP_ICON with fallback & validation', async () => {
  const {
    APP_BUNDLE_NAME,
    EXECUTABLE_NAME,
    DISPLAY_NAME,
    BUNDLE_ID,
    USER_DATA_APP_NAME,
    DEFAULT_APP_ICON_PNG,
    resolveAppIconPath,
  } = await import('../scripts/build-mac-pet-app.mjs');

  assert.equal(APP_BUNDLE_NAME, '2DRigCompanion.app');
  assert.equal(EXECUTABLE_NAME, '2DRigCompanion');
  assert.equal(DISPLAY_NAME, '2D Rig Companion');
  assert.equal(BUNDLE_ID, 'com.koto-memo-labo.2d-rig-companion');
  assert.equal(USER_DATA_APP_NAME, '2d-rig-companion');

  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const appIconPath = path.join(PROJECT_ROOT, 'electron', 'app-icon.png');
  const trayIconPath = path.join(PROJECT_ROOT, 'electron', 'tray-icon.png');

  assert.equal(DEFAULT_APP_ICON_PNG, appIconPath);
  assert.equal(fs.statSync(appIconPath).isFile(), true);
  assert.equal(fs.statSync(trayIconPath).isFile(), true);
  assert.deepEqual(fs.readFileSync(appIconPath).subarray(0, 8), pngMagic);
  assert.deepEqual(fs.readFileSync(trayIconPath).subarray(0, 8), pngMagic);

  // Unset or blank PET_APP_ICON falls back to electron/app-icon.png
  assert.equal(resolveAppIconPath({ env: {}, projectRoot: PROJECT_ROOT }), appIconPath);
  assert.equal(
    resolveAppIconPath({ env: { PET_APP_ICON: '   ' }, projectRoot: PROJECT_ROOT }),
    appIconPath
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-icon-resolve-'));
  try {
    const customPng = path.join(tmpDir, 'custom-icon.png');
    fs.writeFileSync(customPng, pngMagic);

    // Absolute path override
    assert.equal(
      resolveAppIconPath({ env: { PET_APP_ICON: customPng }, projectRoot: PROJECT_ROOT }),
      customPng
    );

    // Relative path override
    assert.equal(
      resolveAppIconPath({
        env: { PET_APP_ICON: 'custom-icon.png' },
        projectRoot: PROJECT_ROOT,
        cwd: tmpDir,
      }),
      customPng
    );

    // Nonexistent path throws
    assert.throws(
      () =>
        resolveAppIconPath({
          env: { PET_APP_ICON: path.join(tmpDir, 'missing.png') },
          projectRoot: PROJECT_ROOT,
        }),
      /not found/i
    );

    // Directory path (non-file) throws
    assert.throws(
      () =>
        resolveAppIconPath({
          env: { PET_APP_ICON: tmpDir },
          projectRoot: PROJECT_ROOT,
        }),
      /not a file/i
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bundlePackMasterImages copies existing assets-src/<packId>/master.png into app dist and skips missing ones cleanly', async () => {
  const { bundlePackMasterImages } = await import('../scripts/build-mac-pet-app.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-bundle-master-test-'));

  try {
    const projectRoot = path.join(tmpDir, 'repo');
    const appDistDir = path.join(tmpDir, 'app-dist');

    // 0-pack / missing dist/characters/ exits cleanly with empty result
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.mkdirSync(appDistDir, { recursive: true });
    assert.deepEqual(bundlePackMasterImages({ projectRoot, appDistDir }), {
      bundled: [],
      skipped: [],
    });

    // Create two bundled packs in appDistDir/characters/:
    // - pack-with-master has assets-src/pack-with-master/master.png
    // - pack-without-master has NO master.png
    // - orphan-pack exists ONLY in assets-src/ (not in appDistDir/characters/) and must be ignored
    const alphaDist = path.join(appDistDir, 'characters', 'pack-with-master');
    const betaDist = path.join(appDistDir, 'characters', 'pack-without-master');
    fs.mkdirSync(alphaDist, { recursive: true });
    fs.mkdirSync(betaDist, { recursive: true });

    const alphaSrcMaster = path.join(projectRoot, 'assets-src', 'pack-with-master', 'master.png');
    const orphanSrcMaster = path.join(projectRoot, 'assets-src', 'orphan-pack', 'master.png');
    fs.mkdirSync(path.dirname(alphaSrcMaster), { recursive: true });
    fs.mkdirSync(path.dirname(orphanSrcMaster), { recursive: true });
    const samplePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    fs.writeFileSync(alphaSrcMaster, samplePng);
    fs.writeFileSync(orphanSrcMaster, samplePng);

    const result = bundlePackMasterImages({ projectRoot, appDistDir });
    const expectedDest = path.join(alphaDist, 'master.png');
    assert.deepEqual(result.bundled, [
      { packId: 'pack-with-master', src: alphaSrcMaster, dest: expectedDest },
    ]);
    assert.deepEqual(result.skipped, ['pack-without-master']);
    assert.equal(fs.existsSync(expectedDest), true);
    assert.deepEqual(fs.readFileSync(expectedDest), samplePng);
    assert.equal(fs.existsSync(path.join(betaDist, 'master.png')), false);
    assert.equal(fs.existsSync(path.join(appDistDir, 'characters', 'orphan-pack')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pet-main.cjs synchronizes chat-focus-changed across open paths, close/blur/hide/visibility transitions, deduplication, and did-finish-load', async () => {
  const mainPath = path.join(PROJECT_ROOT, 'electron', 'pet-main.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-chat-focus-sync-test-'));

  const ipcListeners = new Map();
  const createdWindows = [];
  const registeredShortcuts = new Map();
  const petMainActions = [];
  let lastTray = null;

  class MockWebContents extends EventEmitter {
    constructor(kind) {
      super();
      this._kind = kind;
      this._destroyed = false;
      this._url = 'http://127.0.0.1:5173/';
    }
    isDestroyed() {
      return this._destroyed;
    }
    isLoading() {
      return false;
    }
    setWindowOpenHandler() {}
    getURL() {
      return this._url;
    }
    send(channel, payload) {
      if (channel === 'pet:main-action') {
        petMainActions.push(payload);
      }
    }
  }

  class MockBrowserWindow extends EventEmitter {
    constructor(opts = {}) {
      super();
      this._opts = opts;
      this._destroyed = false;
      this._visible = Boolean(opts.show);
      this._focused = false;
      this._bounds = {
        x: opts.x || 0,
        y: opts.y || 0,
        width: opts.width || 340,
        height: opts.height || 460,
      };
      const preloadPath = opts.webPreferences?.preload || '';
      this._kind = preloadPath.includes('chat')
        ? 'chat'
        : preloadPath.includes('settings')
          ? 'settings'
          : 'pet';
      this.webContents = new MockWebContents(this._kind);
      createdWindows.push(this);
    }
    isDestroyed() {
      return this._destroyed;
    }
    isVisible() {
      return this._visible;
    }
    isFocused() {
      return this._focused;
    }
    isMinimized() {
      return false;
    }
    isResizable() {
      return Boolean(this._opts.resizable);
    }
    setResizable() {}
    setTitle() {}
    setBounds(b) {
      this._bounds = { ...b };
    }
    getBounds() {
      return { ...this._bounds };
    }
    setShape() {}
    setVisibleOnAllWorkspaces() {}
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    show() {
      this._visible = true;
      this.emit('show');
    }
    showInactive() {
      this._visible = true;
      this.emit('show');
    }
    hide() {
      const wasFocused = this._focused;
      this._visible = false;
      this._focused = false;
      if (wasFocused) {
        this.emit('blur');
      }
      this.emit('hide');
    }
    focus() {
      this._focused = true;
      this.emit('focus');
    }
    restore() {}
    destroy() {
      this._destroyed = true;
      this._visible = false;
      this._focused = false;
      this.webContents._destroyed = true;
      this.emit('closed');
    }
    loadURL(url) {
      this.webContents._url = url;
      return Promise.resolve();
    }
  }
  MockBrowserWindow.getFocusedWindow = () => createdWindows.find((w) => w._focused) || null;

  const mockApp = new EventEmitter();
  const commandLineSwitches = [];
  mockApp.name = '2D Rig Companion';
  mockApp.commandLine = {
    appendSwitch(name, value) {
      commandLineSwitches.push([name, value]);
    },
  };
  mockApp.dock = { hide() {} };
  mockApp.getLocale = () => 'ja-JP';
  mockApp.requestSingleInstanceLock = () => true;
  mockApp.getPath = () => tmpDir;
  mockApp.whenReady = () => Promise.resolve();
  mockApp.focus = () => {};
  mockApp.quit = () => {};
  mockApp.exit = () => {};

  const mockElectron = {
    app: mockApp,
    BrowserWindow: MockBrowserWindow,
    Menu: {
      setApplicationMenu() {},
      buildFromTemplate: (template) => ({ template, popup() {} }),
    },
    Tray: class extends EventEmitter {
      constructor() {
        super();
        lastTray = this;
      }
      setToolTip() {}
      setContextMenu(menu) {
        this.lastMenu = menu;
      }
      destroy() {}
    },
    dialog: { showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] }) },
    globalShortcut: {
      register(accelerator, handler) {
        registeredShortcuts.set(accelerator, handler);
        return true;
      },
      unregisterAll() {
        registeredShortcuts.clear();
      },
    },
    ipcMain: {
      handle() {},
      on(channel, fn) {
        ipcListeners.set(channel, fn);
      },
    },
    nativeImage: {
      createFromPath: () => ({ isEmpty: () => true, resize: () => ({ isEmpty: () => true }) }),
      createEmpty: () => ({ isEmpty: () => true }),
    },
    screen: {
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 25, width: 1440, height: 875 },
      }),
      getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1440, height: 900 } }],
      getDisplayMatching: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 25, width: 1440, height: 875 },
      }),
      getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1440, height: 900 } }),
      getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    },
    session: {
      defaultSession: {
        setPermissionCheckHandler() {},
        setPermissionRequestHandler() {},
      },
    },
  };

  const fakeAgyClient = {
    workspaceDir: path.join(tmpDir, 'ws'),
    resolveBinaryPath: () => '/mock/agy',
    getCachedModels: () => ({ status: 'ready', models: [], error: null, errorCode: null, errorMeta: null }),
    listModels: () => Promise.resolve([]),
    isBusy: () => false,
    getConversationId: () => null,
    resetConversation() {},
    cancelCurrent: () => false,
    dispose() {},
  };

  const originalLoad = Module._load;
  const originalArgv = process.argv.slice();
  const prevSigterm = process.listeners('SIGTERM');
  const prevSigint = process.listeners('SIGINT');

  const mockDistDir = path.join(tmpDir, 'mock-dist');
  fs.mkdirSync(mockDistDir, { recursive: true });
  fs.writeFileSync(path.join(mockDistDir, 'index.html'), '<!doctype html>', 'utf8');

  delete require.cache[mainPath];
  process.argv = [
    process.argv[0],
    mainPath,
    '--url=http://127.0.0.1:5173/?mode=pet&lang=ja',
    `--dist=${mockDistDir}`,
  ];

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return mockElectron;
    if (request === 'koffi') throw new Error('koffi disabled in test');
    if (request === './petAgyClient.cjs' && parent?.filename === mainPath) {
      return { createPetAgyClient: () => fakeAgyClient };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  const drainFocusActions = () => {
    const actions = petMainActions.filter((a) => a.type === 'chat-focus-changed');
    petMainActions.length = 0;
    return actions;
  };

  try {
    require(mainPath);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const petWin = createdWindows.find((w) => w._kind === 'pet');
    const chatWin = createdWindows.find((w) => w._kind === 'chat');
    assert.ok(petWin && chatWin, 'Expected pet and chat windows');
    const petEvent = { sender: petWin.webContents };
    const chatEvent = { sender: chatWin.webContents };

    // Boot state: no spurious chat-focus-changed notifications on initial load
    petWin.emit('ready-to-show');
    petWin.webContents.emit('did-finish-load');
    assert.deepEqual(drainFocusActions(), []);

    // Path 1: Double-click (pet:open-chat) -> single focused:true (deduped across focus event + explicit notify)
    ipcListeners.get('pet:open-chat')(petEvent);
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: true }]);

    // Redundant focus while already focused is deduplicated
    chatWin.emit('focus');
    assert.deepEqual(drainFocusActions(), []);

    // Closing via pet-chat:close (Esc / ×) -> single focused:false (deduped across blur + hide + explicit notify)
    ipcListeners.get('pet-chat:close')(chatEvent);
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: false }]);

    // Redundant close/blur/hide while already unfocused is deduplicated
    ipcListeners.get('pet-chat:close')(chatEvent);
    chatWin.emit('blur');
    chatWin.emit('hide');
    assert.deepEqual(drainFocusActions(), []);

    // Path 2: Global shortcut (CommandOrControl+Shift+Space) open -> focused:true, toggle again -> focused:false
    const toggleShortcut = registeredShortcuts.get('CommandOrControl+Shift+Space');
    assert.equal(typeof toggleShortcut, 'function', 'Expected global chat toggle shortcut');
    toggleShortcut();
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: true }]);
    toggleShortcut();
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: false }]);

    // Path 3: Tray / context menu "話しかける" -> focused:true, "会話を閉じる" -> focused:false
    const findTalkMenuItem = () =>
      lastTray?.lastMenu?.template?.find(
        (item) => item.label === '話しかける' || item.label === '会話を閉じる'
      );
    const openMenuItem = findTalkMenuItem();
    assert.equal(openMenuItem?.label, '話しかける');
    openMenuItem.click();
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: true }]);

    // blur -> focus while chat window stays visible emits false -> true
    chatWin._focused = false;
    chatWin.emit('blur');
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: false }]);
    chatWin._focused = true;
    chatWin.emit('focus');
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: true }]);

    // Pet did-finish-load re-synchronizes focused:true when chat window is visible & focused
    petWin.webContents.emit('did-finish-load');
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: true }]);

    // Close via tray menu "会話を閉じる" -> focused:false
    const closeMenuItem = findTalkMenuItem();
    assert.equal(closeMenuItem?.label, '会話を閉じる');
    closeMenuItem.click();
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: false }]);

    // Hiding the pet window while chat is open hides chat and emits focused:false
    ipcListeners.get('pet:open-chat')(petEvent);
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: true }]);
    ipcListeners.get('pet:set-visible')(petEvent, false);
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: false }]);
    assert.equal(chatWin.isVisible(), false);

    // Direct hide event (without blur) still clears focus state
    ipcListeners.get('pet:open-chat')(petEvent);
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: true }]);
    chatWin._visible = false;
    chatWin._focused = false;
    chatWin.emit('hide');
    assert.deepEqual(drainFocusActions(), [{ type: 'chat-focus-changed', focused: false }]);
  } finally {
    mockApp.emit('before-quit');
    for (const fn of process.listeners('SIGTERM')) {
      if (!prevSigterm.includes(fn)) process.removeListener('SIGTERM', fn);
    }
    for (const fn of process.listeners('SIGINT')) {
      if (!prevSigint.includes(fn)) process.removeListener('SIGINT', fn);
    }
    Module._load = originalLoad;
    process.argv = originalArgv;
    delete require.cache[mainPath];
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pet-main.cjs routes pet-chat:typing to pet:global-input with sender, nodOnInput, busy, visibility, and gesture guards', async () => {
  const mainPath = path.join(PROJECT_ROOT, 'electron', 'pet-main.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-chat-typing-nod-test-'));

  const ipcHandlers = new Map();
  const ipcListeners = new Map();
  const createdWindows = [];
  const globalInputEvents = [];
  let lastTray = null;

  class MockWebContents extends EventEmitter {
    constructor(kind) {
      super();
      this._kind = kind;
      this._destroyed = false;
      this._url = 'http://127.0.0.1:5173/';
    }
    isDestroyed() {
      return this._destroyed;
    }
    isLoading() {
      return false;
    }
    setWindowOpenHandler() {}
    getURL() {
      return this._url;
    }
    send(channel, payload) {
      if (this._kind === 'pet' && channel === 'pet:global-input') {
        globalInputEvents.push(payload);
      }
    }
  }

  class MockBrowserWindow extends EventEmitter {
    constructor(opts = {}) {
      super();
      this._opts = opts;
      this._destroyed = false;
      this._visible = Boolean(opts.show);
      this._focused = false;
      this._bounds = {
        x: opts.x || 0,
        y: opts.y || 0,
        width: opts.width || 340,
        height: opts.height || 460,
      };
      const preloadPath = opts.webPreferences?.preload || '';
      this._kind = preloadPath.includes('chat')
        ? 'chat'
        : preloadPath.includes('settings')
          ? 'settings'
          : 'pet';
      this.webContents = new MockWebContents(this._kind);
      createdWindows.push(this);
    }
    isDestroyed() {
      return this._destroyed;
    }
    isVisible() {
      return this._visible;
    }
    isFocused() {
      return this._focused;
    }
    isMinimized() {
      return false;
    }
    isResizable() {
      return Boolean(this._opts.resizable);
    }
    setResizable() {}
    setTitle() {}
    setBounds(b) {
      this._bounds = { ...b };
    }
    getBounds() {
      return { ...this._bounds };
    }
    setShape() {}
    setVisibleOnAllWorkspaces() {}
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    show() {
      this._visible = true;
      this.emit('show');
    }
    showInactive() {
      this._visible = true;
      this.emit('show');
    }
    hide() {
      const wasFocused = this._focused;
      this._visible = false;
      this._focused = false;
      if (wasFocused) {
        this.emit('blur');
      }
      this.emit('hide');
    }
    focus() {
      this._focused = true;
      this.emit('focus');
    }
    restore() {}
    destroy() {
      this._destroyed = true;
      this._visible = false;
      this._focused = false;
      this.webContents._destroyed = true;
      this.emit('closed');
    }
    loadURL(url) {
      this.webContents._url = url;
      return Promise.resolve();
    }
  }
  MockBrowserWindow.getFocusedWindow = () => createdWindows.find((w) => w._focused) || null;

  const mockApp = new EventEmitter();
  const commandLineSwitches = [];
  mockApp.name = '2D Rig Companion';
  mockApp.commandLine = {
    appendSwitch(name, value) {
      commandLineSwitches.push([name, value]);
    },
  };
  mockApp.dock = { hide() {} };
  mockApp.getLocale = () => 'ja-JP';
  mockApp.requestSingleInstanceLock = () => true;
  mockApp.getPath = () => tmpDir;
  mockApp.whenReady = () => Promise.resolve();
  mockApp.focus = () => {};
  mockApp.quit = () => {};
  mockApp.exit = () => {};

  const mockElectron = {
    app: mockApp,
    BrowserWindow: MockBrowserWindow,
    Menu: {
      setApplicationMenu() {},
      buildFromTemplate: (template) => ({ template, popup() {} }),
    },
    Tray: class extends EventEmitter {
      constructor() {
        super();
        lastTray = this;
      }
      setToolTip() {}
      setContextMenu(menu) {
        this.lastMenu = menu;
      }
      destroy() {}
    },
    dialog: { showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] }) },
    globalShortcut: {
      register: () => true,
      unregisterAll() {},
    },
    ipcMain: {
      handle(channel, fn) {
        ipcHandlers.set(channel, fn);
      },
      on(channel, fn) {
        ipcListeners.set(channel, fn);
      },
    },
    nativeImage: {
      createFromPath: () => ({ isEmpty: () => true, resize: () => ({ isEmpty: () => true }) }),
      createEmpty: () => ({ isEmpty: () => true }),
    },
    screen: {
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 25, width: 1440, height: 875 },
      }),
      getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1440, height: 900 } }],
      getDisplayMatching: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 25, width: 1440, height: 875 },
      }),
      getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1440, height: 900 } }),
      getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    },
    session: {
      defaultSession: {
        setPermissionCheckHandler() {},
        setPermissionRequestHandler() {},
      },
    },
  };

  let pendingReplyResolve = null;
  let clientBusy = false;
  const fakeAgyClient = {
    workspaceDir: path.join(tmpDir, 'ws'),
    resolveBinaryPath: () => '/mock/agy',
    getCachedModels: () => ({ status: 'ready', models: [], error: null, errorCode: null, errorMeta: null }),
    listModels: () => Promise.resolve([]),
    isBusy: () => clientBusy,
    getConversationId: () => null,
    resetConversation() {},
    cancelCurrent: () => false,
    sendMessage: () => {
      clientBusy = true;
      return new Promise((resolve) => {
        pendingReplyResolve = (value) => {
          clientBusy = false;
          pendingReplyResolve = null;
          resolve(value);
        };
      });
    },
    dispose() {},
  };

  const originalLoad = Module._load;
  const originalArgv = process.argv.slice();
  const prevSigterm = process.listeners('SIGTERM');
  const prevSigint = process.listeners('SIGINT');

  const mockDistDir = path.join(tmpDir, 'mock-dist');
  fs.mkdirSync(mockDistDir, { recursive: true });
  fs.writeFileSync(path.join(mockDistDir, 'index.html'), '<!doctype html>', 'utf8');

  delete require.cache[mainPath];
  process.argv = [
    process.argv[0],
    mainPath,
    '--url=http://127.0.0.1:5173/?mode=pet&lang=ja',
    `--dist=${mockDistDir}`,
  ];

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return mockElectron;
    if (request === 'koffi') throw new Error('koffi disabled in test');
    if (request === './petAgyClient.cjs' && parent?.filename === mainPath) {
      return { createPetAgyClient: () => fakeAgyClient };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  const drainGlobalInputs = () => globalInputEvents.splice(0, globalInputEvents.length);

  try {
    require(mainPath);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const petWin = createdWindows.find((w) => w._kind === 'pet');
    const chatWin = createdWindows.find((w) => w._kind === 'chat');
    assert.ok(petWin && chatWin, 'Expected pet and chat windows');

    const petEvent = { sender: petWin.webContents };
    const chatEvent = { sender: chatWin.webContents };
    const typingListener = ipcListeners.get('pet-chat:typing');
    assert.equal(typeof typingListener, 'function', 'Expected pet-chat:typing IPC listener');

    // Sync a character so pet-chat:send can enter busy state later
    ipcListeners.get('pet:sync-tray')(petEvent, {
      characterId: 'avatar-a',
      characters: [{ id: 'avatar-a', name: 'Avatar A' }],
      webcamActive: false,
      audioActive: false,
    });

    // Before pet window is visible, typing must not emit pet:global-input
    typingListener(chatEvent);
    assert.deepEqual(drainGlobalInputs(), []);

    // Show pet window and open chat -> valid chatWin typing forwards pet:global-input { kind: 'key', ts }
    petWin.emit('ready-to-show');
    ipcListeners.get('pet:open-chat')(petEvent);
    typingListener(chatEvent);
    const firstBatch = drainGlobalInputs();
    assert.equal(firstBatch.length, 1);
    assert.equal(firstBatch[0].kind, 'key');
    assert.equal(typeof firstBatch[0].ts, 'number');
    assert.ok(Number.isFinite(firstBatch[0].ts));

    // Unauthorized senders (petWin, settingsWin, arbitrary sender) are ignored
    const settingsItem = lastTray?.lastMenu?.template?.find((item) => item.label === '設定...');
    assert.ok(settingsItem, 'Expected settings tray menu item');
    settingsItem.click();
    const settingsWin = createdWindows.find((w) => w._kind === 'settings');
    assert.ok(settingsWin, 'Expected settings window to be created');

    typingListener(petEvent);
    typingListener({ sender: settingsWin.webContents });
    typingListener({ sender: {} });
    typingListener(null);
    assert.deepEqual(drainGlobalInputs(), []);

    // Tray menu "入力に連動して頷く" OFF suppresses typing nods, ON restores them
    const findNodMenuItem = () =>
      lastTray?.lastMenu?.template?.find((item) => item.label === '入力に連動して頷く');
    const nodItemOff = findNodMenuItem();
    assert.equal(nodItemOff?.checked, true);
    nodItemOff.click();
    assert.equal(findNodMenuItem()?.checked, false);
    typingListener(chatEvent);
    assert.deepEqual(drainGlobalInputs(), []);

    findNodMenuItem().click();
    assert.equal(findNodMenuItem()?.checked, true);
    typingListener(chatEvent);
    assert.equal(drainGlobalInputs().length, 1);

    // While chatBusy === true (in-flight pet-chat:send), typing is suppressed; recovers after reply
    const sendPromise = ipcHandlers.get('pet-chat:send')(chatEvent, 'こんにちは');
    await new Promise((r) => setImmediate(r));
    assert.equal(typeof pendingReplyResolve, 'function', 'Expected in-flight chat request');
    typingListener(chatEvent);
    assert.deepEqual(drainGlobalInputs(), []);

    pendingReplyResolve({ reply: 'やっほー', emotion: 'happy', intensity: 0.8 });
    const sendRes = await sendPromise;
    assert.equal(sendRes.ok, true);
    typingListener(chatEvent);
    assert.equal(drainGlobalInputs().length, 1);

    // Hidden pet window suppresses typing nods, showing restores them
    ipcListeners.get('pet:set-visible')(petEvent, false);
    typingListener(chatEvent);
    assert.deepEqual(drainGlobalInputs(), []);
    ipcListeners.get('pet:set-visible')(petEvent, true);
    typingListener(chatEvent);
    assert.equal(drainGlobalInputs().length, 1);

    // Drag gesture suppresses typing nods, drag-end restores them
    ipcListeners.get('pet:drag-start')(petEvent);
    typingListener(chatEvent);
    assert.deepEqual(drainGlobalInputs(), []);
    ipcListeners.get('pet:drag-end')(petEvent);
    typingListener(chatEvent);
    assert.equal(drainGlobalInputs().length, 1);

    // Resize gesture suppresses typing nods, resize-end restores them
    ipcListeners.get('pet:resize-start')(petEvent);
    typingListener(chatEvent);
    assert.deepEqual(drainGlobalInputs(), []);
    ipcListeners.get('pet:resize-end')(petEvent);
    typingListener(chatEvent);
    assert.equal(drainGlobalInputs().length, 1);
  } finally {
    mockApp.emit('before-quit');
    for (const fn of process.listeners('SIGTERM')) {
      if (!prevSigterm.includes(fn)) process.removeListener('SIGTERM', fn);
    }
    for (const fn of process.listeners('SIGINT')) {
      if (!prevSigint.includes(fn)) process.removeListener('SIGINT', fn);
    }
    Module._load = originalLoad;
    process.argv = originalArgv;
    delete require.cache[mainPath];
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test(
  'pet-main.cjs polls macOS global input when nodOnInput OR sleep.enabled is ON, stops when both are OFF, and resets tracker on sleep re-enable',
  { skip: process.platform !== 'darwin' },
  async () => {
    const mainPath = path.join(PROJECT_ROOT, 'electron', 'pet-main.cjs');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-global-input-sleep-poll-test-'));

    const ipcHandlers = new Map();
    const ipcListeners = new Map();
    const createdWindows = [];
    const globalInputEvents = [];
    let lastTray = null;

    class MockWebContents extends EventEmitter {
      constructor(kind) {
        super();
        this._kind = kind;
        this._destroyed = false;
        this._url = 'http://127.0.0.1:5173/';
      }
      isDestroyed() {
        return this._destroyed;
      }
      isLoading() {
        return false;
      }
      setWindowOpenHandler() {}
      getURL() {
        return this._url;
      }
      send(channel, payload) {
        if (this._kind === 'pet' && channel === 'pet:global-input') {
          globalInputEvents.push(payload);
        }
      }
    }

    class MockBrowserWindow extends EventEmitter {
      constructor(opts = {}) {
        super();
        this._opts = opts;
        this._destroyed = false;
        this._visible = Boolean(opts.show);
        this._focused = false;
        this._bounds = {
          x: opts.x || 0,
          y: opts.y || 0,
          width: opts.width || 340,
          height: opts.height || 460,
        };
        const preloadPath = opts.webPreferences?.preload || '';
        this._kind = preloadPath.includes('chat')
          ? 'chat'
          : preloadPath.includes('settings')
            ? 'settings'
            : 'pet';
        this.webContents = new MockWebContents(this._kind);
        createdWindows.push(this);
      }
      isDestroyed() {
        return this._destroyed;
      }
      isVisible() {
        return this._visible;
      }
      isFocused() {
        return this._focused;
      }
      isMinimized() {
        return false;
      }
      isResizable() {
        return Boolean(this._opts.resizable);
      }
      setResizable() {}
      setTitle() {}
      setBounds(b) {
        this._bounds = { ...b };
      }
      getBounds() {
        return { ...this._bounds };
      }
      setShape() {}
      setVisibleOnAllWorkspaces() {}
      setAlwaysOnTop() {}
      setIgnoreMouseEvents() {}
      show() {
        this._visible = true;
        this.emit('show');
      }
      showInactive() {
        this._visible = true;
        this.emit('show');
      }
      hide() {
        const wasFocused = this._focused;
        this._visible = false;
        this._focused = false;
        if (wasFocused) {
          this.emit('blur');
        }
        this.emit('hide');
      }
      focus() {
        this._focused = true;
        this.emit('focus');
      }
      restore() {}
      destroy() {
        this._destroyed = true;
        this._visible = false;
        this._focused = false;
        this.webContents._destroyed = true;
        this.emit('closed');
      }
      loadURL(url) {
        this.webContents._url = url;
        return Promise.resolve();
      }
    }
    MockBrowserWindow.getFocusedWindow = () => createdWindows.find((w) => w._focused) || null;

    const mockApp = new EventEmitter();
    mockApp.name = '2D Rig Companion';
    mockApp.commandLine = { appendSwitch() {} };
    mockApp.dock = { hide() {} };
    mockApp.getLocale = () => 'ja-JP';
    mockApp.requestSingleInstanceLock = () => true;
    mockApp.getPath = () => tmpDir;
    mockApp.whenReady = () => Promise.resolve();
    mockApp.focus = () => {};
    mockApp.quit = () => {};
    mockApp.exit = () => {};

    const mockElectron = {
      app: mockApp,
      BrowserWindow: MockBrowserWindow,
      Menu: {
        setApplicationMenu() {},
        buildFromTemplate: (template) => ({ template, popup() {} }),
      },
      Tray: class extends EventEmitter {
        constructor() {
          super();
          lastTray = this;
        }
        setToolTip() {}
        setContextMenu(menu) {
          this.lastMenu = menu;
        }
        destroy() {}
      },
      dialog: { showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] }) },
      globalShortcut: {
        register: () => true,
        unregisterAll() {},
      },
      ipcMain: {
        handle(channel, fn) {
          ipcHandlers.set(channel, fn);
        },
        on(channel, fn) {
          ipcListeners.set(channel, fn);
        },
      },
      nativeImage: {
        createFromPath: () => ({ isEmpty: () => true, resize: () => ({ isEmpty: () => true }) }),
        createEmpty: () => ({ isEmpty: () => true }),
      },
      screen: {
        getPrimaryDisplay: () => ({
          bounds: { x: 0, y: 0, width: 1440, height: 900 },
          workArea: { x: 0, y: 25, width: 1440, height: 875 },
        }),
        getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1440, height: 900 } }],
        getDisplayMatching: () => ({
          bounds: { x: 0, y: 0, width: 1440, height: 900 },
          workArea: { x: 0, y: 25, width: 1440, height: 875 },
        }),
        getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1440, height: 900 } }),
        getCursorScreenPoint: () => ({ x: 900, y: 500 }),
      },
      session: {
        defaultSession: {
          setPermissionCheckHandler() {},
          setPermissionRequestHandler() {},
        },
      },
    };

    const fakeAgyClient = {
      workspaceDir: path.join(tmpDir, 'ws'),
      resolveBinaryPath: () => '/mock/agy',
      getCachedModels: () => ({
        status: 'ready',
        models: [],
        error: null,
        errorCode: null,
        errorMeta: null,
      }),
      listModels: () => Promise.resolve([]),
      isBusy: () => false,
      getConversationId: () => null,
      resetConversation() {},
      cancelCurrent: () => false,
      sendMessage: () => Promise.resolve({ reply: 'ok', emotion: 'neutral', intensity: 0 }),
      dispose() {},
    };

    const mockCounts = { 1: 10, 3: 5, 10: 100 };
    let keyCounterPollCalls = 0;
    const mockKoffi = {
      load() {
        return {
          func(signature) {
            if (signature.includes('CGEventSourceCounterForEventType')) {
              return (_stateID, eventType) => {
                if (eventType === 10) keyCounterPollCalls += 1;
                return mockCounts[eventType] ?? 0;
              };
            }
            if (signature.includes('CGEventSourceSecondsSinceLastEventType')) {
              return () => 10.0;
            }
            if (signature.includes('CGEventSourceFlagsState')) {
              return () => 0n;
            }
            if (signature.includes('CGEventSourceButtonState')) {
              return () => false;
            }
            return () => 0;
          },
        };
      },
    };

    let capturedCursorTick = null;
    const originalSetInterval = globalThis.setInterval;
    const originalClearInterval = globalThis.clearInterval;
    globalThis.setInterval = (fn, delay, ...args) => {
      if (delay === 33) {
        capturedCursorTick = fn;
        return { __mockCursorTimer: true };
      }
      return originalSetInterval(fn, delay, ...args);
    };
    globalThis.clearInterval = (handle) => {
      if (handle && handle.__mockCursorTimer) {
        capturedCursorTick = null;
        return;
      }
      return originalClearInterval(handle);
    };

    const originalLoad = Module._load;
    const originalArgv = process.argv.slice();
    const prevSigterm = process.listeners('SIGTERM');
    const prevSigint = process.listeners('SIGINT');

    const mockDistDir = path.join(tmpDir, 'mock-dist');
    fs.mkdirSync(mockDistDir, { recursive: true });
    fs.writeFileSync(path.join(mockDistDir, 'index.html'), '<!doctype html>', 'utf8');

    delete require.cache[mainPath];
    process.argv = [
      process.argv[0],
      mainPath,
      '--url=http://127.0.0.1:5173/?mode=pet&lang=ja',
      `--dist=${mockDistDir}`,
    ];

    Module._load = function patchedLoad(request, parent, isMain) {
      if (request === 'electron') return mockElectron;
      if (request === 'koffi') return mockKoffi;
      if (request === './petAgyClient.cjs' && parent?.filename === mainPath) {
        return { createPetAgyClient: () => fakeAgyClient };
      }
      return originalLoad.call(this, request, parent, isMain);
    };

    const drainGlobalInputs = () => globalInputEvents.splice(0, globalInputEvents.length);

    try {
      require(mainPath);
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));

      const petWin = createdWindows.find((w) => w._kind === 'pet');
      assert.ok(petWin, 'Expected pet window');

      petWin.emit('ready-to-show');
      assert.equal(typeof capturedCursorTick, 'function', 'Expected 33ms cursor polling callback');

      // Open settings window (then unfocus it so global input simulates another app being focused)
      const settingsItem = lastTray?.lastMenu?.template?.find((item) => item.label === '設定...');
      assert.ok(settingsItem, 'Expected settings tray menu item');
      settingsItem.click();
      const settingsWin = createdWindows.find((w) => w._kind === 'settings');
      assert.ok(settingsWin, 'Expected settings window');
      settingsWin._focused = false;
      const settingsEvent = { sender: settingsWin.webContents };

      const findNodMenuItem = () =>
        lastTray?.lastMenu?.template?.find((item) => item.label === '入力に連動して頷く');

      // 1. Default (nodOnInput=true, sleep.enabled=true): baseline poll + increment emits key
      capturedCursorTick();
      assert.deepEqual(drainGlobalInputs(), []);
      mockCounts[10] = 101;
      capturedCursorTick();
      assert.equal(drainGlobalInputs().length, 1);

      // 2. Turn nodOnInput OFF while sleep.enabled=true -> polling continues and emits key
      const nodItem = findNodMenuItem();
      assert.equal(nodItem?.checked, true);
      nodItem.click();
      assert.equal(findNodMenuItem()?.checked, false);

      const callsBeforeNodOff = keyCounterPollCalls;
      mockCounts[10] = 102;
      capturedCursorTick();
      assert.equal(keyCounterPollCalls, callsBeforeNodOff + 1);
      const nodOffBatch = drainGlobalInputs();
      assert.equal(nodOffBatch.length, 1);
      assert.equal(nodOffBatch[0].kind, 'key');

      // 3. Turn sleep.enabled OFF while nodOnInput=false -> both OFF, polling stops completely
      const disableRes = ipcHandlers.get('pet-settings:set-sleep')(settingsEvent, { enabled: false });
      assert.equal(disableRes.ok, true);

      const callsWhenBothOff = keyCounterPollCalls;
      mockCounts[10] = 110;
      capturedCursorTick();
      mockCounts[10] = 115;
      capturedCursorTick();
      assert.equal(
        keyCounterPollCalls,
        callsWhenBothOff,
        'sampleMacGlobalInput must not be called when both nodOnInput and sleep.enabled are false'
      );
      assert.deepEqual(drainGlobalInputs(), []);

      // 4. Re-enable sleep.enabled=true while nodOnInput=false -> tracker resets so first poll does not spuriously emit
      mockCounts[10] = 120;
      const reenableRes = ipcHandlers.get('pet-settings:set-sleep')(settingsEvent, { enabled: true });
      assert.equal(reenableRes.ok, true);

      capturedCursorTick();
      assert.equal(keyCounterPollCalls, callsWhenBothOff + 1);
      assert.deepEqual(
        drainGlobalInputs(),
        [],
        'first poll after re-enabling sleep must only establish baseline without spurious key event'
      );

      // Subsequent real key increment emits normally
      mockCounts[10] = 121;
      capturedCursorTick();
      const resumedBatch = drainGlobalInputs();
      assert.equal(resumedBatch.length, 1);
      assert.equal(resumedBatch[0].kind, 'key');
    } finally {
      globalThis.setInterval = originalSetInterval;
      globalThis.clearInterval = originalClearInterval;
      mockApp.emit('before-quit');
      for (const fn of process.listeners('SIGTERM')) {
        if (!prevSigterm.includes(fn)) process.removeListener('SIGTERM', fn);
      }
      for (const fn of process.listeners('SIGINT')) {
        if (!prevSigint.includes(fn)) process.removeListener('SIGINT', fn);
      }
      Module._load = originalLoad;
      process.argv = originalArgv;
      delete require.cache[mainPath];
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
);
