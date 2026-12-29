import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  SCHEMA_VERSION,
  SETTINGS_FILENAME,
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
  createDefaultSettings,
  createPetSettingsStore,
  normalizeSettings,
} = require('../electron/petSettingsStore.cjs');
const {
  DEFAULT_PRESET_ID,
  MAX_CUSTOM_INSTRUCTION_LENGTH,
  createDefaultPersonas,
} = require('../electron/petPersonas.cjs');

function makeTempDir(prefix = 'pet-settings-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('loadSettings returns default v5 schema with language auto, tts defaults, and empty personas when pet-settings.json does not exist', () => {
  const tmpDir = makeTempDir();
  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });
    assert.equal(store.filePath, path.join(tmpDir, SETTINGS_FILENAME));
    assert.equal(SCHEMA_VERSION, 5);
    assert.equal(DEFAULT_SLEEP_ENABLED, true);
    assert.equal(DEFAULT_SLEEP_DROWSY_START_SECONDS, 22);
    assert.equal(MIN_SLEEP_DROWSY_START_SECONDS, 10);
    assert.equal(MAX_SLEEP_DROWSY_START_SECONDS, 60);
    assert.equal(DEFAULT_TTS_ENABLED, false);
    assert.equal(DEFAULT_TTS_SPEED, 1.0);
    assert.equal(MIN_TTS_SPEED, 0.7);
    assert.equal(MAX_TTS_SPEED, 1.5);
    assert.equal(DEFAULT_TTS_VOLUME, 1.0);
    assert.equal(MIN_TTS_VOLUME, 0.0);
    assert.equal(MAX_TTS_VOLUME, 1.0);
    assert.equal(DEFAULT_TTS_VOICE, 'mio');

    const settings = store.loadSettings();
    assert.deepEqual(settings, {
      schemaVersion: 5,
      language: 'auto',
      selectedModel: null,
      sleep: {
        enabled: true,
        drowsyStartSeconds: 22,
      },
      tts: {
        enabled: false,
        speed: 1.0,
        volume: 1.0,
      },
      workspace: {
        allowedDirs: [],
      },
      chatUi: {
        showEmotionBadge: false,
      },
      personas: createDefaultPersonas(),
    });
    assert.deepEqual(settings.personas, {});
    assert.equal(store.getLanguage(), 'auto');
    assert.equal(store.getSelectedModel(), null);
    assert.deepEqual(store.getSleep(), {
      enabled: true,
      drowsyStartSeconds: 22,
    });
    assert.deepEqual(store.getTts(), {
      enabled: false,
      speed: 1.0,
      volume: 1.0,
    });
    assert.deepEqual(store.getChatUi(), { showEmotionBadge: false });
    assert.deepEqual(store.getPersona('any-character'), {
      presetId: DEFAULT_PRESET_ID,
      customInstruction: '',
      voice: 'mio',
    });
    assert.deepEqual(store.getPersona('__proto__'), {
      presetId: DEFAULT_PRESET_ID,
      customInstruction: '',
      voice: 'mio',
    });
    assert.equal(fs.existsSync(store.filePath), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('setSelectedModel and saveSettings persist atomically, create parent dirs, and reload cleanly', () => {
  const tmpDir = makeTempDir();
  const nestedUserData = path.join(tmpDir, 'nested', 'userData');
  try {
    const store = createPetSettingsStore({ userDataPath: nestedUserData });
    const saved = store.setSelectedModel('  gemini-3-flash  ');

    assert.equal(saved.schemaVersion, 5);
    assert.equal(saved.language, 'auto');
    assert.equal(saved.selectedModel, 'gemini-3-flash');
    assert.deepEqual(saved.sleep, { enabled: true, drowsyStartSeconds: 22 });
    assert.deepEqual(saved.tts, { enabled: false, speed: 1.0, volume: 1.0 });
    assert.deepEqual(saved.workspace, { allowedDirs: [] });
    assert.deepEqual(saved.chatUi, { showEmotionBadge: false });
    assert.deepEqual(saved.personas, {});
    assert.equal(store.getSelectedModel(), 'gemini-3-flash');

    const dirEntries = fs.readdirSync(nestedUserData);
    assert.deepEqual(dirEntries, [SETTINGS_FILENAME]);

    const reloadedStore = createPetSettingsStore({ userDataPath: nestedUserData });
    assert.equal(reloadedStore.getSelectedModel(), 'gemini-3-flash');
    assert.deepEqual(reloadedStore.loadSettings(), {
      schemaVersion: 5,
      language: 'auto',
      selectedModel: 'gemini-3-flash',
      sleep: {
        enabled: true,
        drowsyStartSeconds: 22,
      },
      tts: {
        enabled: false,
        speed: 1.0,
        volume: 1.0,
      },
      workspace: {
        allowedDirs: [],
      },
      chatUi: {
        showEmotionBadge: false,
      },
      personas: {},
    });

    // setLanguage persists valid values and safely ignores invalid ones
    assert.equal(reloadedStore.setLanguage('en').language, 'en');
    assert.equal(reloadedStore.getLanguage(), 'en');
    const diskAfterEn = fs.readFileSync(reloadedStore.filePath, 'utf8');
    assert.equal(reloadedStore.setLanguage('fr').language, 'en');
    assert.equal(reloadedStore.setLanguage(' ja ').language, 'en');
    assert.equal(reloadedStore.setLanguage(null).language, 'en');
    assert.equal(fs.readFileSync(reloadedStore.filePath, 'utf8'), diskAfterEn);
    assert.equal(reloadedStore.setLanguage('ja').language, 'ja');
    assert.equal(reloadedStore.setLanguage('auto').language, 'auto');

    reloadedStore.setSelectedModel('   ');
    assert.equal(reloadedStore.getSelectedModel(), null);
    reloadedStore.setSelectedModel('claude-sonnet-4-5');
    assert.equal(reloadedStore.getSelectedModel(), 'claude-sonnet-4-5');
    reloadedStore.setSelectedModel(null);
    assert.equal(reloadedStore.getSelectedModel(), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('migrates v1/v2/v3/v4 settings and legacy preset IDs in-memory without mutating disk on load', () => {
  const tmpDir = makeTempDir();
  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });
    const v1Json = JSON.stringify(
      {
        schemaVersion: 1,
        selectedModel: 'gemini-2.5-pro',
        workspace: {
          allowedDirs: ['/Users/alice/projects'],
        },
      },
      null,
      2
    );
    fs.writeFileSync(store.filePath, v1Json, 'utf8');

    const loadedV1 = store.loadSettings();
    assert.deepEqual(loadedV1, {
      schemaVersion: 5,
      language: 'auto',
      selectedModel: 'gemini-2.5-pro',
      sleep: {
        enabled: true,
        drowsyStartSeconds: 22,
      },
      tts: {
        enabled: false,
        speed: 1.0,
        volume: 1.0,
      },
      workspace: {
        allowedDirs: ['/Users/alice/projects'],
      },
      chatUi: {
        showEmotionBadge: false,
      },
      personas: {},
    });
    assert.equal(fs.readFileSync(store.filePath, 'utf8'), v1Json);

    // v2 file with legacy preset IDs migrates cleanly in memory while preserving unknown subfields
    const v2Json = JSON.stringify(
      {
        schemaVersion: 2,
        selectedModel: 'gemini-2.5-pro',
        workspace: {
          allowedDirs: ['/Users/alice/projects'],
        },
        chatUi: {
          showEmotionBadge: true,
        },
        personas: {
          'char-a': { presetId: 'cyber_buddy', customInstruction: 'a-note', extraMeta: 1 },
          'char-b': { presetId: 'genki', customInstruction: 'b-note' },
          'char-c': { presetId: 'whale_maid', customInstruction: '' },
          'char-d': { presetId: 'deepthink', customInstruction: 'd-note' },
        },
      },
      null,
      2
    );
    fs.writeFileSync(store.filePath, v2Json, 'utf8');

    const loadedV2 = store.loadSettings();
    assert.equal(loadedV2.schemaVersion, 5);
    assert.equal(loadedV2.language, 'auto');
    assert.deepEqual(loadedV2.tts, { enabled: false, speed: 1.0, volume: 1.0 });
    assert.deepEqual(loadedV2.personas, {
      'char-a': { presetId: 'friendly', customInstruction: 'a-note', voice: 'mio', extraMeta: 1 },
      'char-b': { presetId: 'playful', customInstruction: 'b-note', voice: 'mio' },
      'char-c': { presetId: 'polite', customInstruction: '', voice: 'mio' },
      'char-d': { presetId: 'cool', customInstruction: 'd-note', voice: 'mio' },
    });
    // Disk stays untouched on load
    assert.equal(fs.readFileSync(store.filePath, 'utf8'), v2Json);

    // v3 file without language migrates cleanly in memory without touching disk
    const v3Json = JSON.stringify(
      {
        schemaVersion: 3,
        selectedModel: 'gemini-2.5-pro',
        sleep: { enabled: false, drowsyStartSeconds: 18 },
        workspace: { allowedDirs: ['/Users/alice/projects'] },
        chatUi: { showEmotionBadge: true },
        personas: {
          'char-a': { presetId: 'friendly', customInstruction: 'a-note', extraMeta: 1 },
          'char-b': { presetId: 'playful', customInstruction: 'b-note' },
          'char-c': { presetId: 'polite', customInstruction: '' },
          'char-d': { presetId: 'cool', customInstruction: 'd-note' },
        },
      },
      null,
      2
    );
    fs.writeFileSync(store.filePath, v3Json, 'utf8');
    const loadedV3 = store.loadSettings();
    assert.equal(loadedV3.schemaVersion, 5);
    assert.equal(loadedV3.language, 'auto');
    assert.deepEqual(loadedV3.sleep, { enabled: false, drowsyStartSeconds: 18 });
    assert.deepEqual(loadedV3.tts, { enabled: false, speed: 1.0, volume: 1.0 });
    assert.equal(fs.readFileSync(store.filePath, 'utf8'), v3Json);

    // v4 file without tts/voice migrates cleanly in memory without touching disk
    const v4Json = JSON.stringify(
      {
        schemaVersion: 4,
        language: 'ja',
        selectedModel: 'gemini-2.5-pro',
        sleep: { enabled: false, drowsyStartSeconds: 18 },
        workspace: { allowedDirs: ['/Users/alice/projects'] },
        chatUi: { showEmotionBadge: true },
        personas: {
          'char-a': { presetId: 'friendly', customInstruction: 'a-note', extraMeta: 1 },
          'char-b': { presetId: 'playful', customInstruction: 'b-note' },
          'char-c': { presetId: 'polite', customInstruction: '' },
          'char-d': { presetId: 'cool', customInstruction: 'd-note' },
        },
      },
      null,
      2
    );
    fs.writeFileSync(store.filePath, v4Json, 'utf8');
    const loadedV4 = store.loadSettings();
    assert.equal(loadedV4.schemaVersion, 5);
    assert.equal(loadedV4.language, 'ja');
    assert.deepEqual(loadedV4.tts, { enabled: false, speed: 1.0, volume: 1.0 });
    assert.equal(loadedV4.personas['char-a'].voice, 'mio');
    assert.equal(fs.readFileSync(store.filePath, 'utf8'), v4Json);

    // Explicit save persists migrated v5 values atomically
    const saved = store.setSleep({ drowsyStartSeconds: 30 });
    assert.equal(saved.schemaVersion, 5);
    assert.equal(saved.language, 'ja');
    assert.deepEqual(saved.sleep, { enabled: false, drowsyStartSeconds: 30 });
    assert.deepEqual(saved.tts, { enabled: false, speed: 1.0, volume: 1.0 });
    const diskParsed = JSON.parse(fs.readFileSync(store.filePath, 'utf8'));
    assert.equal(diskParsed.schemaVersion, 5);
    assert.equal(diskParsed.language, 'ja');
    assert.deepEqual(diskParsed.tts, { enabled: false, speed: 1.0, volume: 1.0 });
    assert.deepEqual(diskParsed.personas, {
      'char-a': { presetId: 'friendly', customInstruction: 'a-note', voice: 'mio', extraMeta: 1 },
      'char-b': { presetId: 'playful', customInstruction: 'b-note', voice: 'mio' },
      'char-c': { presetId: 'polite', customInstruction: '', voice: 'mio' },
      'char-d': { presetId: 'cool', customInstruction: 'd-note', voice: 'mio' },
    });

    // Future schemaVersion (e.g. v6) is preserved for forward compatibility
    fs.writeFileSync(
      store.filePath,
      JSON.stringify({
        schemaVersion: 6,
        language: 'en',
        selectedModel: 'gemini-next',
      }),
      'utf8'
    );
    const loadedV6 = store.loadSettings();
    assert.equal(loadedV6.schemaVersion, 6);
    assert.equal(loadedV6.language, 'en');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('corrupted JSON and invalid field types safely fall back to defaults without crashing', () => {
  const tmpDir = makeTempDir();
  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });

    fs.writeFileSync(store.filePath, '{ "selectedModel": "gemini", broken', 'utf8');
    assert.deepEqual(store.loadSettings(), createDefaultSettings());

    for (const raw of ['[]', 'null', '"hello"', '42', '']) {
      fs.writeFileSync(store.filePath, raw, 'utf8');
      assert.deepEqual(store.loadSettings(), createDefaultSettings());
    }

    const longInstruction = 'あ'.repeat(MAX_CUSTOM_INSTRUCTION_LENGTH + 50);
    fs.writeFileSync(
      store.filePath,
      JSON.stringify({
        schemaVersion: 'not-a-number',
        language: 'invalid-lang',
        selectedModel: 12345,
        sleep: {
          enabled: 'false',
          drowsyStartSeconds: '30',
        },
        tts: {
          enabled: 'true',
          speed: 'fast',
          volume: 'loud',
        },
        workspace: {
          allowedDirs: [123, null, '', '   ', '/Users/alice/projects', '/Users/alice/projects'],
        },
        chatUi: {
          showEmotionBadge: 'true',
        },
        personas: {
          'avatar-1': {
            presetId: 'nonexistent-preset',
            customInstruction: 999,
            voice: 'unknown-voice',
          },
          'avatar-2': {
            presetId: 'tsundere',
            customInstruction: `  ${longInstruction}  `,
            voice: 'yamato',
          },
          'avatar-3': 'invalid-entry',
          '   ': { presetId: 'cool', customInstruction: 'should-drop' },
          'bad\nid': { presetId: 'cool', customInstruction: 'should-drop' },
        },
      }),
      'utf8'
    );
    assert.deepEqual(store.loadSettings(), {
      schemaVersion: 5,
      language: 'auto',
      selectedModel: null,
      sleep: {
        enabled: true,
        drowsyStartSeconds: 22,
      },
      tts: {
        enabled: false,
        speed: 1.0,
        volume: 1.0,
      },
      workspace: {
        allowedDirs: ['/Users/alice/projects'],
      },
      chatUi: {
        showEmotionBadge: false,
      },
      personas: {
        'avatar-1': {
          presetId: 'friendly',
          customInstruction: '',
          voice: 'mio',
        },
        'avatar-2': {
          presetId: 'tsundere',
          customInstruction: 'あ'.repeat(MAX_CUSTOM_INSTRUCTION_LENGTH),
          voice: 'yamato',
        },
        'avatar-3': {
          presetId: 'friendly',
          customInstruction: '',
          voice: 'mio',
        },
      },
    });

    fs.writeFileSync(
      store.filePath,
      JSON.stringify({
        schemaVersion: 0,
        selectedModel: '',
        sleep: 'invalid-sleep',
        workspace: 'invalid-workspace',
        chatUi: 'invalid-chatUi',
        personas: ['invalid-personas'],
      }),
      'utf8'
    );
    assert.deepEqual(store.loadSettings(), createDefaultSettings());

    // Boundary and rounding normalization for sleep.drowsyStartSeconds
    assert.equal(normalizeSettings({ sleep: { drowsyStartSeconds: 9 } }).sleep.drowsyStartSeconds, 10);
    assert.equal(normalizeSettings({ sleep: { drowsyStartSeconds: 10 } }).sleep.drowsyStartSeconds, 10);
    assert.equal(normalizeSettings({ sleep: { drowsyStartSeconds: 60 } }).sleep.drowsyStartSeconds, 60);
    assert.equal(normalizeSettings({ sleep: { drowsyStartSeconds: 61 } }).sleep.drowsyStartSeconds, 60);
    assert.equal(normalizeSettings({ sleep: { drowsyStartSeconds: 22.6 } }).sleep.drowsyStartSeconds, 23);
    assert.equal(normalizeSettings({ sleep: { drowsyStartSeconds: 22.4 } }).sleep.drowsyStartSeconds, 22);
    assert.equal(normalizeSettings({ sleep: { drowsyStartSeconds: NaN } }).sleep.drowsyStartSeconds, 22);
    assert.equal(
      normalizeSettings({ sleep: { drowsyStartSeconds: Infinity } }).sleep.drowsyStartSeconds,
      22
    );
    assert.equal(
      normalizeSettings({ sleep: { drowsyStartSeconds: 'invalid' } }).sleep.drowsyStartSeconds,
      22
    );
    assert.equal(normalizeSettings({ sleep: { drowsyStartSeconds: null } }).sleep.drowsyStartSeconds, 22);
    assert.equal(normalizeSettings({ sleep: { enabled: 0 } }).sleep.enabled, true);
    assert.equal(normalizeSettings({ sleep: { enabled: false } }).sleep.enabled, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('partial updates merge arbitrary character personas, reject invalid IDs, and preserve unknown fields', () => {
  const tmpDir = makeTempDir();
  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });
    const initialRaw = {
      schemaVersion: 1,
      selectedModel: 'gemini-2.5-pro',
      futureTheme: 'sakura',
      experimental: {
        streaming: true,
        maxTokens: 2048,
      },
      sleep: {
        enabled: true,
        drowsyStartSeconds: 35,
        customSleepMeta: 'keep-sleep',
      },
      workspace: {
        allowedDirs: ['/Users/alice/notes', '/Users/alice/docs'],
        readOnly: true,
        symlinkPolicy: 'deny',
      },
      chatUi: {
        showEmotionBadge: true,
        fontScale: 1.1,
      },
      personas: {
        alpha: {
          presetId: 'tsundere',
          customInstruction: '語尾は短めで',
          customMeta: 'keep-me',
        },
        beta: {
          presetId: 'cool',
          customInstruction: '結論から答えて',
        },
      },
    };
    fs.writeFileSync(store.filePath, JSON.stringify(initialRaw, null, 2), 'utf8');

    const afterModelChange = store.setSelectedModel('gemini-3-pro');
    assert.equal(afterModelChange.schemaVersion, 5);
    assert.equal(afterModelChange.language, 'auto');
    assert.equal(afterModelChange.selectedModel, 'gemini-3-pro');
    assert.equal(afterModelChange.futureTheme, 'sakura');
    assert.deepEqual(afterModelChange.experimental, { streaming: true, maxTokens: 2048 });
    assert.deepEqual(afterModelChange.personas.alpha, {
      presetId: 'tsundere',
      customInstruction: '語尾は短めで',
      voice: 'mio',
      customMeta: 'keep-me',
    });

    // Patch only alpha.presetId -> alpha.customInstruction, customMeta, and beta remain intact
    const afterPersonaPatch = store.saveSettings({
      personas: {
        alpha: {
          presetId: 'polite',
        },
      },
    });
    assert.deepEqual(afterPersonaPatch.personas.alpha, {
      presetId: 'polite',
      customInstruction: '語尾は短めで',
      voice: 'mio',
      customMeta: 'keep-me',
    });
    assert.deepEqual(afterPersonaPatch.personas.beta, {
      presetId: 'cool',
      customInstruction: '結論から答えて',
      voice: 'mio',
    });

    // Patch chatUi.showEmotionBadge via convenience method
    const afterChatUiPatch = store.setShowEmotionBadge(false);
    assert.deepEqual(afterChatUiPatch.chatUi, {
      showEmotionBadge: false,
      fontScale: 1.1,
    });

    // Save arbitrary new character ID via setPersona (legacy presetId migrates cleanly)
    const afterSetPersona = store.setPersona('custom-avatar-99', {
      presetId: 'deepthink',
      customInstruction: '丁寧に整理して',
      voice: 'yamato',
    });
    assert.deepEqual(afterSetPersona.personas['custom-avatar-99'], {
      presetId: 'cool',
      customInstruction: '丁寧に整理して',
      voice: 'yamato',
    });
    assert.deepEqual(store.getPersona('custom-avatar-99'), {
      presetId: 'cool',
      customInstruction: '丁寧に整理して',
      voice: 'yamato',
    });

    // Unregistered character ID returns fresh default without leaking another character's settings
    assert.deepEqual(store.getPersona('unregistered-char'), {
      presetId: 'friendly',
      customInstruction: '',
      voice: 'mio',
    });

    // Invalid IDs, forbidden keys, and non-plain patches in setPersona are safe no-ops
    const beforeNoop = fs.readFileSync(store.filePath, 'utf8');
    store.setPersona('__proto__', { presetId: 'cool', customInstruction: 'nope' });
    store.setPersona('constructor', { presetId: 'cool' });
    store.setPersona('prototype', { presetId: 'cool' });
    store.setPersona('', { presetId: 'cool' });
    store.setPersona('   ', { presetId: 'cool' });
    store.setPersona('bad\nid', { presetId: 'cool' });
    store.setPersona('alpha', null);
    store.setPersona('alpha', ['not-plain']);
    assert.equal(fs.readFileSync(store.filePath, 'utf8'), beforeNoop);

    // Patch workspace.allowedDirs
    const afterWorkspacePatch = store.saveSettings({
      workspace: {
        allowedDirs: ['/Users/alice/work'],
      },
    });
    assert.deepEqual(afterWorkspacePatch.workspace, {
      allowedDirs: ['/Users/alice/work'],
      readOnly: true,
      symlinkPolicy: 'deny',
    });

    // Patch sleep settings
    const afterSleepEnabledPatch = store.setSleep({ enabled: false });
    assert.deepEqual(afterSleepEnabledPatch.sleep, {
      enabled: false,
      drowsyStartSeconds: 35,
      customSleepMeta: 'keep-sleep',
    });
    store.setSleep({ drowsyStartSeconds: 61 });
    assert.equal(store.getSleep().drowsyStartSeconds, 60);
    store.setSleep({ drowsyStartSeconds: 22.6 });
    assert.equal(store.getSleep().drowsyStartSeconds, 23);
    store.setSleep({ drowsyStartSeconds: 9 });
    assert.equal(store.getSleep().drowsyStartSeconds, 10);

    // Defensive clone verification
    afterWorkspacePatch.sleep.enabled = true;
    afterWorkspacePatch.workspace.allowedDirs.push('/tmp/mutated');
    afterWorkspacePatch.chatUi.showEmotionBadge = true;
    afterWorkspacePatch.personas.alpha.presetId = 'mutated';
    const fresh = store.loadSettings();
    assert.equal(fresh.sleep.enabled, false);
    assert.equal(fresh.sleep.drowsyStartSeconds, 10);
    assert.deepEqual(fresh.workspace.allowedDirs, ['/Users/alice/work']);
    assert.equal(fresh.chatUi.showEmotionBadge, false);
    assert.equal(fresh.personas.alpha.presetId, 'polite');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('normalizeSettings and setSleep ignore prototype-pollution keys at all nesting levels', () => {
  const parsed = JSON.parse(
    '{"__proto__":{"polluted":true},"selectedModel":"ok-model","sleep":{"__proto__":{"pollutedSleep":true},"constructor":{"prototype":{"pollutedSleepCtor":true}},"enabled":false,"drowsyStartSeconds":45},"chatUi":{"__proto__":{"pollutedChat":true},"showEmotionBadge":true},"personas":{"__proto__":{"pollutedPersonas":true},"constructor":{"presetId":"cool"},"prototype":{"presetId":"cool"},"alpha":{"constructor":{"prototype":{"pollutedEntry":true}},"presetId":"tsundere"}}}'
  );
  const normalized = normalizeSettings(parsed);
  assert.equal(normalized.selectedModel, 'ok-model');
  assert.deepEqual(normalized.sleep, { enabled: false, drowsyStartSeconds: 45 });
  assert.equal(normalized.chatUi.showEmotionBadge, true);
  assert.deepEqual(Object.keys(normalized.personas), ['alpha']);
  assert.equal(normalized.personas.alpha.presetId, 'tsundere');
  assert.equal(({}).polluted, undefined);
  assert.equal(({}).pollutedSleep, undefined);
  assert.equal(({}).pollutedSleepCtor, undefined);
  assert.equal(({}).pollutedChat, undefined);
  assert.equal(({}).pollutedPersonas, undefined);
  assert.equal(({}).pollutedEntry, undefined);

  const tmpDir = makeTempDir();
  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });
    const maliciousPatch = JSON.parse(
      '{"__proto__":{"pollutedSleepPatch":true},"enabled":false,"drowsyStartSeconds":30}'
    );
    const saved = store.setSleep(maliciousPatch);
    assert.deepEqual(saved.sleep, { enabled: false, drowsyStartSeconds: 30 });
    assert.equal(({}).pollutedSleepPatch, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('setPersona persists, preserves, clears, and resets optional character appearance overrides', () => {
  const tmpDir = makeTempDir();
  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });

    // Default persona omits appearance key (falls back to pack.json default at runtime)
    assert.equal(Object.prototype.hasOwnProperty.call(store.getPersona('alpha'), 'appearance'), false);

    // Save custom appearance
    const withAppearance = store.setPersona('alpha', {
      appearance: '  - 髪型・髪色：黒髪ロング\r\n- 目：赤い瞳  ',
    });
    assert.deepEqual(withAppearance.personas.alpha, {
      presetId: DEFAULT_PRESET_ID,
      customInstruction: '',
      voice: 'mio',
      appearance: '- 髪型・髪色：黒髪ロング\n- 目：赤い瞳',
    });

    // Updating presetId preserves appearance
    store.setPersona('alpha', { presetId: 'cool' });
    assert.deepEqual(store.getPersona('alpha'), {
      presetId: 'cool',
      customInstruction: '',
      voice: 'mio',
      appearance: '- 髪型・髪色：黒髪ロング\n- 目：赤い瞳',
    });

    // Explicit empty string disables appearance override cleanly
    store.setPersona('alpha', { appearance: '   ' });
    assert.deepEqual(store.getPersona('alpha'), {
      presetId: 'cool',
      customInstruction: '',
      voice: 'mio',
      appearance: '',
    });

    // Passing null removes override key so runtime inherits pack.json default again
    store.setPersona('alpha', { appearance: null });
    assert.deepEqual(store.getPersona('alpha'), {
      presetId: 'cool',
      customInstruction: '',
      voice: 'mio',
    });
    assert.equal(Object.prototype.hasOwnProperty.call(store.getPersona('alpha'), 'appearance'), false);

    // Invalid appearance type on disk is dropped safely
    fs.writeFileSync(
      store.filePath,
      JSON.stringify({
        schemaVersion: 5,
        personas: { alpha: { presetId: 'friendly', customInstruction: '', appearance: 12345 } },
      }),
      'utf8'
    );
    assert.deepEqual(store.getPersona('alpha'), {
      presetId: 'friendly',
      customInstruction: '',
      voice: 'mio',
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('setTts persists and clamps speed/volume, preserves unknown tts subfields, and normalizes voices', () => {
  const tmpDir = makeTempDir();
  try {
    const store = createPetSettingsStore({ userDataPath: tmpDir });
    fs.writeFileSync(
      store.filePath,
      JSON.stringify({
        schemaVersion: 5,
        tts: {
          enabled: false,
          speed: 1.0,
          volume: 1.0,
          customTtsMeta: 'keep-tts',
        },
      }),
      'utf8'
    );

    const enabledRes = store.setTts({ enabled: true, speed: 1.8, volume: -0.2 });
    assert.deepEqual(enabledRes.tts, {
      enabled: true,
      speed: 1.5,
      volume: 0.0,
      customTtsMeta: 'keep-tts',
    });

    const lowSpeedRes = store.setTts({ speed: 0.2, volume: 2.5 });
    assert.deepEqual(lowSpeedRes.tts, {
      enabled: true,
      speed: 0.7,
      volume: 1.0,
      customTtsMeta: 'keep-tts',
    });

    const midRes = store.setTts({ speed: 1.15, volume: 0.65 });
    assert.deepEqual(midRes.tts, {
      enabled: true,
      speed: 1.15,
      volume: 0.65,
      customTtsMeta: 'keep-tts',
    });

    assert.deepEqual(store.getTts(), {
      enabled: true,
      speed: 1.15,
      volume: 0.65,
      customTtsMeta: 'keep-tts',
    });

    // Invalid patches are safe no-ops
    const beforeNoop = fs.readFileSync(store.filePath, 'utf8');
    store.setTts({});
    store.setTts(null);
    store.setTts({ enabled: 'yes', speed: NaN, volume: Infinity });
    assert.equal(fs.readFileSync(store.filePath, 'utf8'), beforeNoop);

    // Voice normalization & persistence (including 3rd voice maid-k2-3481)
    assert.equal(normalizeSettings({ personas: { a: { voice: 'yamato' } } }).personas.a.voice, 'yamato');
    assert.equal(normalizeSettings({ personas: { a: { voice: 'mio' } } }).personas.a.voice, 'mio');
    assert.equal(
      normalizeSettings({ personas: { a: { voice: 'maid-k2-3481' } } }).personas.a.voice,
      'maid-k2-3481'
    );
    assert.equal(
      normalizeSettings({ personas: { a: { voice: '  MAID-K2-3481  ' } } }).personas.a.voice,
      'maid-k2-3481'
    );
    assert.equal(normalizeSettings({ personas: { a: { voice: 'other' } } }).personas.a.voice, 'mio');

    const savedMaid = store.setPersona('maid-char', { voice: 'maid-k2-3481' });
    assert.equal(savedMaid.personas['maid-char'].voice, 'maid-k2-3481');
    const reloadedStore = createPetSettingsStore({ userDataPath: tmpDir });
    assert.equal(reloadedStore.getPersona('maid-char').voice, 'maid-k2-3481');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
