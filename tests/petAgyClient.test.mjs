import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DEFAULT_MAC_AGY_PATH,
  FALLBACK_AGY_COMMAND,
  PET_CHAT_WORKSPACE_DIRNAME,
  createPetAgyClient,
  isJsonSchemaUnsupportedError,
  normalizeIntensity,
  parseAppearanceJsonOutput,
  parseChatJsonOutput,
  parseModelsOutput,
  parseStructuredReply,
  resolveAgyBinaryPath,
} = require('../electron/petAgyClient.cjs');
const {
  DEFAULT_CHARACTER_KEY,
  buildInitialTurnPrompt,
  getResponseJsonSchema,
} = require('../electron/petPersonas.cjs');

const EXPECTED_SCHEMA_JSON = JSON.stringify(getResponseJsonSchema());

/**
 * Create a lightweight fake ChildProcess with stdout/stderr EventEmitters and kill tracking.
 */
function createMockChild({ autoExitOnSigterm = true, autoExitOnSigkill = true } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.signals = [];

  // Mirror real ChildProcess behavior by keeping the event loop alive until close/error.
  const keepAliveTimer = setTimeout(() => {}, 5000);
  const clearKeepAlive = () => {
    clearTimeout(keepAliveTimer);
  };
  child.once("close", clearKeepAlive);
  child.once("error", clearKeepAlive);

  child.finish = (code = 0, signal = null) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    clearKeepAlive();
    child.exitCode = code;
    child.signalCode = signal;
    child.emit('exit', code, signal);
    child.emit('close', code, signal);
  };

  child.kill = (signal = 'SIGTERM') => {
    child.killed = true;
    child.signals.push(signal);
    if (signal === 'SIGTERM' && autoExitOnSigterm) {
      queueMicrotask(() => child.finish(null, 'SIGTERM'));
    } else if (signal === 'SIGKILL' && autoExitOnSigkill) {
      queueMicrotask(() => child.finish(null, 'SIGKILL'));
    }
    return true;
  };

  return child;
}

test('resolveAgyBinaryPath follows PET_AGY_PATH -> macOS Helper -> PATH priority', () => {
  const existing = new Set(['/custom/bin/agy', DEFAULT_MAC_AGY_PATH]);
  const existsSync = (p) => existing.has(p);

  // 1. PET_AGY_PATH wins when specified and exists
  assert.equal(
    resolveAgyBinaryPath({
      env: { PET_AGY_PATH: '/custom/bin/agy' },
      existsSync,
    }),
    '/custom/bin/agy'
  );

  // 2. Falls through to DEFAULT_MAC_AGY_PATH when PET_AGY_PATH is missing or does not exist
  assert.equal(
    resolveAgyBinaryPath({
      env: { PET_AGY_PATH: '/does/not/exist/agy' },
      existsSync,
    }),
    DEFAULT_MAC_AGY_PATH
  );
  assert.equal(
    resolveAgyBinaryPath({
      env: {},
      existsSync,
    }),
    DEFAULT_MAC_AGY_PATH
  );

  // 3. Falls back to 'agy' on PATH when neither exists
  assert.equal(
    resolveAgyBinaryPath({
      env: { PET_AGY_PATH: '/does/not/exist/agy' },
      existsSync: () => false,
    }),
    FALLBACK_AGY_COMMAND
  );
});

test('parseModelsOutput parses agy models table, ignores blank lines, trims spacing, and deduplicates', () => {
  const sampleOutput = [
    '',
    '  gemini-3-pro-high      Gemini 3 Pro (High)   ',
    'gemini-3-flash\t\tGemini 3 Flash\r',
    '   ',
    '\x1b[32mclaude-sonnet-4-5\x1b[0m   Claude Sonnet 4.5 (Thinking)',
    'gemini-3-flash           Duplicate Should Be Ignored',
    'bare-model-id',
    '',
  ].join('\n');

  assert.deepEqual(parseModelsOutput(sampleOutput), [
    { id: 'gemini-3-pro-high', label: 'Gemini 3 Pro (High)' },
    { id: 'gemini-3-flash', label: 'Gemini 3 Flash' },
    { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5 (Thinking)' },
    { id: 'bare-model-id', label: 'bare-model-id' },
  ]);

  assert.deepEqual(parseModelsOutput(''), []);
  assert.deepEqual(parseModelsOutput('   \n\t\n'), []);
  assert.deepEqual(parseModelsOutput(null), []);
});

test('parseChatJsonOutput handles valid JSON, status errors, and invalid JSON', () => {
  const valid = parseChatJsonOutput(
    JSON.stringify({
      conversation_id: 'conv-123',
      status: 'success',
      response: 'にゃー！お手伝いするよ！',
      duration_seconds: 1.42,
      num_turns: 1,
    })
  );
  assert.equal(valid.conversationId, 'conv-123');
  assert.equal(valid.status, 'success');
  assert.equal(valid.response, 'にゃー！お手伝いするよ！');
  assert.equal(valid.reply, 'にゃー！お手伝いするよ！');
  assert.equal(valid.emotion, 'neutral');
  assert.equal(valid.intensity, null);
  assert.equal(valid.structured, false);
  assert.equal(valid.durationSeconds, 1.42);
  assert.equal(valid.numTurns, 1);

  // Status error payload
  assert.throws(
    () =>
      parseChatJsonOutput(
        JSON.stringify({
          conversation_id: 'conv-123',
          status: 'error',
          error: 'Quota exceeded',
        })
      ),
    (err) => err.code === 'AGY_STATUS_ERROR' && /Quota exceeded/.test(err.message)
  );

  // Invalid / malformed JSON
  assert.throws(
    () => parseChatJsonOutput('{broken json'),
    (err) => err.code === 'INVALID_JSON'
  );
  assert.throws(
    () => parseChatJsonOutput(''),
    (err) => err.code === 'INVALID_JSON'
  );
  assert.throws(
    () => parseChatJsonOutput('["not-an-object"]'),
    (err) => err.code === 'INVALID_JSON'
  );
});

test('listModels populates and updates cached state and uses isolated workspace cwd', async () => {
  const userDataPath = '/virtual/user-data';
  const expectedWorkspace = path.join(userDataPath, PET_CHAT_WORKSPACE_DIRNAME);
  const createdDirs = [];
  const calls = [];

  let nextBehavior = 'ok';
  const mockSpawn = (bin, args, opts) => {
    calls.push({ bin, args, opts });
    const child = createMockChild();
    queueMicrotask(() => {
      if (nextBehavior === 'ok') {
        child.stdout.emit('data', 'gemini-3-flash   Gemini 3 Flash\ngemini-3-pro   Gemini 3 Pro\n');
        child.finish(0);
      } else {
        child.stderr.emit('data', 'not authenticated');
        child.finish(1);
      }
    });
    return child;
  };

  const client = createPetAgyClient({
    userDataPath,
    env: { PET_AGY_PATH: '/opt/agy' },
    existsSync: (p) => p === '/opt/agy',
    mkdirSync: (dir, opts) => createdDirs.push({ dir, opts }),
    spawn: mockSpawn,
  });

  assert.equal(client.getCachedModels().status, 'idle');
  assert.deepEqual(client.getCachedModels().models, []);

  const models = await client.listModels();
  assert.deepEqual(models, [
    { id: 'gemini-3-flash', label: 'Gemini 3 Flash' },
    { id: 'gemini-3-pro', label: 'Gemini 3 Pro' },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].bin, '/opt/agy');
  assert.deepEqual(calls[0].args, ['models']);
  assert.equal(calls[0].opts.cwd, expectedWorkspace);
  assert.equal(createdDirs[0].dir, expectedWorkspace);
  assert.deepEqual(createdDirs[0].opts, { recursive: true });

  const cacheReady = client.getCachedModels();
  assert.equal(cacheReady.status, 'ready');
  assert.equal(cacheReady.error, null);
  assert.equal(cacheReady.errorCode, null);
  assert.equal(cacheReady.errorMeta, null);
  assert.equal(cacheReady.models.length, 2);

  // Subsequent error sets status to error and records message, errorCode, and errorMeta
  nextBehavior = 'fail';
  await assert.rejects(() => client.listModels(), (err) => err.code === 'AGY_EXIT_ERROR');
  const cacheErr = client.getCachedModels();
  assert.equal(cacheErr.status, 'error');
  assert.match(cacheErr.error || '', /not authenticated/);
  assert.equal(cacheErr.errorCode, 'AGY_EXIT_ERROR');
  assert.equal(cacheErr.errorMeta.exitCode, 1);
  assert.equal(cacheErr.errorMeta.stderr, 'not authenticated');
  // Defensive copy of errorMeta
  cacheErr.errorMeta.exitCode = 999;
  assert.equal(client.getCachedModels().errorMeta.exitCode, 1);

  // Recovery clears errorCode and errorMeta
  nextBehavior = 'ok';
  await client.listModels();
  const cacheRecovered = client.getCachedModels();
  assert.equal(cacheRecovered.status, 'ready');
  assert.equal(cacheRecovered.error, null);
  assert.equal(cacheRecovered.errorCode, null);
  assert.equal(cacheRecovered.errorMeta, null);
});

test('sendMessage preserves conversation_id across model switches, isolates cwd, and clears on resetConversation', async () => {
  const userDataPath = '/virtual/pet-user-data';
  const expectedWorkspace = path.join(userDataPath, PET_CHAT_WORKSPACE_DIRNAME);
  const calls = [];
  const logs = [];
  const createdDirs = [];

  const responses = [
    {
      conversation_id: 'conv-abc-001',
      status: 'success',
      response: 'SECRET_RESPONSE_TURN_1',
      duration_seconds: 0.8,
      num_turns: 1,
    },
    {
      conversation_id: 'conv-abc-001',
      status: 'success',
      response: 'SECRET_RESPONSE_TURN_2',
      duration_seconds: 1.1,
      num_turns: 2,
    },
    {
      conversation_id: 'conv-xyz-002',
      status: 'success',
      response: 'SECRET_RESPONSE_TURN_3',
      duration_seconds: 0.6,
      num_turns: 1,
    },
  ];

  const mockSpawn = (bin, args, opts) => {
    const idx = calls.length;
    calls.push({ bin, args, opts });
    const child = createMockChild();
    queueMicrotask(() => {
      child.stdout.emit('data', JSON.stringify(responses[idx]));
      child.finish(0);
    });
    return child;
  };

  const client = createPetAgyClient({
    userDataPath,
    env: {},
    existsSync: (p) => p === DEFAULT_MAC_AGY_PATH,
    mkdirSync: (dir) => createdDirs.push(dir),
    spawn: mockSpawn,
    debugLog: (line) => logs.push(line),
  });

  // Turn 1: initial turn prepends default persona prompt, passes --json-schema and --model model-a
  const turn1 = await client.sendMessage('SECRET_PROMPT_1', { model: 'model-a' });
  assert.equal(turn1.conversationId, 'conv-abc-001');
  assert.equal(turn1.characterId, DEFAULT_CHARACTER_KEY);
  assert.equal(turn1.response, 'SECRET_RESPONSE_TURN_1');
  assert.equal(turn1.reply, 'SECRET_RESPONSE_TURN_1');
  assert.equal(turn1.emotion, 'neutral');
  assert.equal(turn1.intensity, null);
  assert.equal(turn1.structured, false);
  assert.equal(turn1.retriedWithoutSchema, false);
  assert.equal(client.getConversationId(), 'conv-abc-001');
  assert.equal(calls[0].bin, DEFAULT_MAC_AGY_PATH);
  assert.equal(calls[0].opts.cwd, expectedWorkspace);
  assert.deepEqual(calls[0].args, [
    '-p',
    buildInitialTurnPrompt({ characterId: DEFAULT_CHARACTER_KEY, userMessage: 'SECRET_PROMPT_1' }),
    '--output-format',
    'json',
    '--sandbox',
    '--disable-slash-commands',
    '--json-schema',
    EXPECTED_SCHEMA_JSON,
    '--model',
    'model-a',
  ]);
  assert.equal(calls[0].args.includes('--effort'), false);
  assert.equal(calls[0].args.includes('--conversation'), false);

  // Turn 2: switches to model-b, sends raw prompt, passes --json-schema, --model model-b AND --conversation conv-abc-001 (without --effort)
  const turn2 = await client.sendMessage('SECRET_PROMPT_2', { model: 'model-b' });
  assert.equal(turn2.conversationId, 'conv-abc-001');
  assert.equal(turn2.response, 'SECRET_RESPONSE_TURN_2');
  assert.equal(calls[1].opts.cwd, expectedWorkspace);
  assert.deepEqual(calls[1].args, [
    '-p',
    'SECRET_PROMPT_2',
    '--output-format',
    'json',
    '--sandbox',
    '--disable-slash-commands',
    '--json-schema',
    EXPECTED_SCHEMA_JSON,
    '--model',
    'model-b',
    '--conversation',
    'conv-abc-001',
  ]);
  assert.equal(calls[1].args.includes('--effort'), false);

  // Reset conversation -> Turn 3 without model MUST re-prepend persona prompt, pass --json-schema and --effort low, and NOT pass --conversation / --model
  client.resetConversation();
  assert.equal(client.getConversationId(), null);

  const turn3 = await client.sendMessage('SECRET_PROMPT_3');
  assert.equal(turn3.conversationId, 'conv-xyz-002');
  assert.equal(calls[2].opts.cwd, expectedWorkspace);
  assert.deepEqual(calls[2].args, [
    '-p',
    buildInitialTurnPrompt({ characterId: DEFAULT_CHARACTER_KEY, userMessage: 'SECRET_PROMPT_3' }),
    '--output-format',
    'json',
    '--sandbox',
    '--disable-slash-commands',
    '--json-schema',
    EXPECTED_SCHEMA_JSON,
    '--effort',
    'low',
  ]);
  assert.equal(calls[2].args.includes('--conversation'), false);
  assert.equal(calls[2].args.includes('--model'), false);
  assert.equal(createdDirs.every((d) => d === expectedWorkspace), true);

  // debugLog must record metadata without leaking prompt or response bodies
  const joinedLogs = logs.join('\n');
  assert.match(joinedLogs, /model=model-a/);
  assert.match(joinedLogs, /model=model-b/);
  assert.match(joinedLogs, /promptChars=/);
  assert.match(joinedLogs, /responseChars=/);
  assert.equal(joinedLogs.includes('SECRET_PROMPT_1'), false);
  assert.equal(joinedLogs.includes('SECRET_RESPONSE_TURN_1'), false);
});

test('sendMessage rejects concurrent calls with BUSY without spawning a second process', async () => {
  let spawnCount = 0;
  let activeChild = null;

  const client = createPetAgyClient({
    userDataPath: '/virtual/user-data',
    existsSync: () => false,
    mkdirSync: () => {},
    spawn: () => {
      spawnCount += 1;
      activeChild = createMockChild();
      return activeChild;
    },
  });

  const firstPromise = client.sendMessage('first message');
  assert.equal(client.isBusy(), true);
  assert.equal(spawnCount, 1);

  await assert.rejects(
    () => client.sendMessage('second concurrent message'),
    (err) => err.code === 'BUSY'
  );
  assert.equal(spawnCount, 1);

  activeChild.stdout.emit(
    'data',
    JSON.stringify({ conversation_id: 'c1', status: 'success', response: 'done' })
  );
  activeChild.finish(0);

  const firstRes = await firstPromise;
  assert.equal(firstRes.response, 'done');
  assert.equal(client.isBusy(), false);
});

test('sendMessage terminates child process on timeout (SIGTERM -> SIGKILL escalation)', async () => {
  let spawnedChild = null;

  const client = createPetAgyClient({
    userDataPath: '/virtual/user-data',
    existsSync: () => false,
    mkdirSync: () => {},
    killGraceMs: 25,
    spawn: () => {
      // Child ignores SIGTERM so we can verify SIGKILL escalation
      spawnedChild = createMockChild({ autoExitOnSigterm: false, autoExitOnSigkill: true });
      return spawnedChild;
    },
  });

  await assert.rejects(
    () => client.sendMessage('slow prompt', { timeoutMs: 30 }),
    (err) => err.code === 'TIMEOUT'
  );

  assert.equal(spawnedChild.signals[0], 'SIGTERM');

  // Wait for killGraceMs to elapse and verify SIGKILL was sent
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(spawnedChild.signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(client.isBusy(), false);
});

test('cancelCurrent and dispose terminate active child processes cleanly', async () => {
  const children = [];

  const client = createPetAgyClient({
    userDataPath: '/virtual/user-data',
    existsSync: () => false,
    mkdirSync: () => {},
    killGraceMs: 20,
    spawn: () => {
      const child = createMockChild({ autoExitOnSigterm: false, autoExitOnSigkill: true });
      children.push(child);
      return child;
    },
  });

  // cancelCurrent() when idle returns false
  assert.equal(client.cancelCurrent(), false);

  // Start a chat message and cancel it
  const cancelledPromise = client.sendMessage('cancel me');
  assert.equal(client.cancelCurrent(), true);
  await assert.rejects(() => cancelledPromise, (err) => err.code === 'CANCELLED');
  assert.equal(children[0].signals[0], 'SIGTERM');

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(children[0].signals, ['SIGTERM', 'SIGKILL']);

  // Start both listModels() and sendMessage(), then call dispose()
  const modelsPromise = client.listModels();
  const chatPromise = client.sendMessage('dispose me');

  client.dispose();

  await assert.rejects(() => modelsPromise, (err) => err.code === 'CANCELLED');
  await assert.rejects(() => chatPromise, (err) => err.code === 'CANCELLED');
  assert.equal(children[1].signals[0], 'SIGTERM');
  assert.equal(children[2].signals[0], 'SIGTERM');

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(children[1].signals, ['SIGTERM', 'SIGKILL']);
  assert.deepEqual(children[2].signals, ['SIGTERM', 'SIGKILL']);

  // After dispose(), further sendMessage / listModels calls are rejected
  await assert.rejects(
    () => client.sendMessage('after dispose'),
    (err) => err.code === 'CLIENT_DISPOSED'
  );
  await assert.rejects(
    () => client.listModels(),
    (err) => err.code === 'CLIENT_DISPOSED'
  );
});

test('sendMessage omits --effort when model is specified, defaults to --effort low when model is unset, and honors explicit effort', async () => {
  const calls = [];
  const client = createPetAgyClient({
    userDataPath: '/virtual/effort-test',
    existsSync: () => false,
    mkdirSync: () => {},
    spawn: (_bin, args) => {
      calls.push(args);
      const child = createMockChild();
      queueMicrotask(() => {
        child.stdout.emit(
          'data',
          JSON.stringify({ conversation_id: 'conv-effort', status: 'success', response: 'ok' })
        );
        child.finish(0);
      });
      return child;
    },
  });

  // 1. model unset (null / empty) -> --effort low is added alongside --json-schema
  await client.sendMessage('default model prompt', { model: null });
  assert.deepEqual(calls[0], [
    '-p',
    buildInitialTurnPrompt({ characterId: DEFAULT_CHARACTER_KEY, userMessage: 'default model prompt' }),
    '--output-format',
    'json',
    '--sandbox',
    '--disable-slash-commands',
    '--json-schema',
    EXPECTED_SCHEMA_JSON,
    '--effort',
    'low',
  ]);

  await client.sendMessage('blank model prompt', { model: '   ' });
  assert.equal(calls[1].includes('--model'), false);
  assert.equal(calls[1].includes('--effort'), true);
  assert.equal(calls[1][calls[1].indexOf('--effort') + 1], 'low');
  assert.equal(calls[1].includes('--json-schema'), true);

  // 2. model specified (e.g. gemini-4-hydrogen-medium) -> --effort is NOT added
  await client.sendMessage('hydrogen prompt', { model: 'gemini-4-hydrogen-medium' });
  assert.equal(calls[2].includes('--effort'), false);
  assert.equal(calls[2].includes('--model'), true);
  assert.equal(calls[2][calls[2].indexOf('--model') + 1], 'gemini-4-hydrogen-medium');
  assert.equal(calls[2].includes('--json-schema'), true);

  // 3. model specified with explicit effort -> explicit --effort is added
  await client.sendMessage('explicit effort prompt', {
    model: 'gemini-4-hydrogen-medium',
    effort: 'medium',
  });
  assert.equal(calls[3].includes('--effort'), true);
  assert.equal(calls[3][calls[3].indexOf('--effort') + 1], 'medium');
  assert.equal(calls[3][calls[3].indexOf('--model') + 1], 'gemini-4-hydrogen-medium');
  assert.equal(calls[3].includes('--json-schema'), true);
});

test('parseChatJsonOutput and parseStructuredReply handle structured_output, response JSON (raw & fenced), and plain-text fallback', () => {
  // 1. Real-device agy --output-format json --json-schema shape (structured_output wins)
  const fromStructured = parseChatJsonOutput(
    JSON.stringify({
      conversation_id: 'conv-structured-1',
      status: 'SUCCESS',
      response: '{"emotion":"shy","reply":"from-response"}\n',
      structured_output: {
        emotion: 'happy',
        reply: '  やったね！うまくいったよ！  ',
        intensity: 0.85,
      },
    })
  );
  assert.equal(fromStructured.conversationId, 'conv-structured-1');
  assert.equal(fromStructured.status, 'SUCCESS');
  assert.equal(fromStructured.reply, 'やったね！うまくいったよ！');
  assert.equal(fromStructured.response, 'やったね！うまくいったよ！');
  assert.equal(fromStructured.emotion, 'happy');
  assert.equal(fromStructured.intensity, 0.85);
  assert.equal(fromStructured.structured, true);

  // 2. structured_output with empty reply falls through to response JSON
  const fallthroughToResponse = parseChatJsonOutput(
    JSON.stringify({
      conversation_id: 'conv-structured-2',
      status: 'SUCCESS',
      structured_output: { emotion: 'happy', reply: '   ' },
      response: JSON.stringify({ emotion: '  SHY ', reply: 'ちょっと照れるにゃ…', intensity: 1.4 }),
    })
  );
  assert.equal(fallthroughToResponse.reply, 'ちょっと照れるにゃ…');
  assert.equal(fallthroughToResponse.response, 'ちょっと照れるにゃ…');
  assert.equal(fallthroughToResponse.emotion, 'shy');
  assert.equal(fallthroughToResponse.intensity, 1);
  assert.equal(fallthroughToResponse.structured, true);

  // 3. Markdown code-fenced JSON in response (no structured_output)
  const fromFencedJson = parseChatJsonOutput(
    JSON.stringify({
      conversation_id: 'conv-fenced-1',
      status: 'SUCCESS',
      response: '```json\n{"emotion":"Smug","reply":"ふふん、任せて！","intensity":-0.25}\n```',
    })
  );
  assert.equal(fromFencedJson.reply, 'ふふん、任せて！');
  assert.equal(fromFencedJson.emotion, 'smug');
  assert.equal(fromFencedJson.intensity, 0);
  assert.equal(fromFencedJson.structured, true);

  // 4. Plain-text response containing a fenced JSON example MUST stay plain text (no hijacking)
  const plainWithCodeSample = '例はこちらです:\n```json\n{"reply":"sample","emotion":"happy"}\n```';
  const fallbackWithCode = parseChatJsonOutput(
    JSON.stringify({
      conversation_id: 'conv-plain-code',
      status: 'SUCCESS',
      response: plainWithCodeSample,
    })
  );
  assert.equal(fallbackWithCode.reply, plainWithCodeSample);
  assert.equal(fallbackWithCode.response, plainWithCodeSample);
  assert.equal(fallbackWithCode.emotion, 'neutral');
  assert.equal(fallbackWithCode.intensity, null);
  assert.equal(fallbackWithCode.structured, false);

  // 5. Malformed JSON in response falls back to plain text safely
  const malformedResponse = parseChatJsonOutput(
    JSON.stringify({
      conversation_id: 'conv-plain-2',
      status: 'SUCCESS',
      response: '{"reply": "broken',
    })
  );
  assert.equal(malformedResponse.reply, '{"reply": "broken');
  assert.equal(malformedResponse.emotion, 'neutral');
  assert.equal(malformedResponse.intensity, null);
  assert.equal(malformedResponse.structured, false);

  // 6. Unknown emotion and invalid intensity normalize cleanly
  const normalized = parseStructuredReply({
    structured_output: {
      reply: 'ふむふむ',
      emotion: 'angry',
      intensity: '0.7',
    },
  });
  assert.deepEqual(normalized, {
    reply: 'ふむふむ',
    emotion: 'neutral',
    intensity: null,
    structured: true,
  });

  // 7. Payload containing only structured_output without status/response/conversation_id is accepted
  const structuredOnly = parseChatJsonOutput(
    JSON.stringify({
      structured_output: {
        reply: '了解です！',
        emotion: 'surprised',
        intensity: 0.4,
      },
    })
  );
  assert.equal(structuredOnly.reply, '了解です！');
  assert.equal(structuredOnly.emotion, 'surprised');
  assert.equal(structuredOnly.intensity, 0.4);
  assert.equal(structuredOnly.structured, true);

  // 8. normalizeIntensity boundary checks
  assert.equal(normalizeIntensity(0), 0);
  assert.equal(normalizeIntensity(0.5), 0.5);
  assert.equal(normalizeIntensity(1), 1);
  assert.equal(normalizeIntensity(-0.5), 0);
  assert.equal(normalizeIntensity(2.5), 1);
  assert.equal(normalizeIntensity(Number.NaN), null);
  assert.equal(normalizeIntensity(Number.POSITIVE_INFINITY), null);
  assert.equal(normalizeIntensity('0.5'), null);
  assert.equal(normalizeIntensity(null), null);
  assert.equal(normalizeIntensity(undefined), null);
});

test('sendMessage isolates conversation_id per arbitrary character and passes characterName only on initial turn', async () => {
  const calls = [];
  const replies = [
    {
      conversation_id: 'conv-alpha-1',
      status: 'SUCCESS',
      structured_output: { reply: 'アルファ1', emotion: 'happy' },
    },
    {
      conversation_id: 'conv-beta-1',
      status: 'SUCCESS',
      structured_output: { reply: 'ベータ1', emotion: 'neutral' },
    },
    {
      conversation_id: 'conv-alpha-1',
      status: 'SUCCESS',
      structured_output: { reply: 'アルファ2', emotion: 'shy', intensity: 0.6 },
    },
    {
      conversation_id: 'conv-beta-1',
      status: 'SUCCESS',
      structured_output: { reply: 'ベータ2', emotion: 'smug' },
    },
    {
      conversation_id: 'conv-alpha-2',
      status: 'SUCCESS',
      structured_output: { reply: 'アルファ新規', emotion: 'surprised' },
    },
  ];

  const client = createPetAgyClient({
    userDataPath: '/virtual/multi-char',
    existsSync: () => false,
    mkdirSync: () => {},
    spawn: (_bin, args) => {
      const idx = calls.length;
      calls.push(args);
      const child = createMockChild();
      queueMicrotask(() => {
        child.stdout.emit('data', JSON.stringify(replies[idx]));
        child.finish(0);
      });
      return child;
    },
  });

  // Turn 1 for alpha (ja) & Turn 1 for beta (en) (arbitrary custom character IDs + display names)
  const alpha1 = await client.sendMessage('おはよう', {
    characterId: 'alpha-pack',
    characterName: 'アルファちゃん',
    locale: 'ja',
  });
  const beta1 = await client.sendMessage('hello', {
    characterId: 'beta-pack',
    characterName: 'Beta Companion',
    locale: 'en',
  });

  assert.equal(alpha1.conversationId, 'conv-alpha-1');
  assert.equal(alpha1.characterId, 'alpha-pack');
  assert.equal(beta1.conversationId, 'conv-beta-1');
  assert.equal(beta1.characterId, 'beta-pack');
  assert.equal(client.getConversationId('alpha-pack'), 'conv-alpha-1');
  assert.equal(client.getConversationId('beta-pack'), 'conv-beta-1');
  assert.equal(client.getConversationId('gamma-pack'), null);
  assert.equal(calls[0].includes('--conversation'), false);
  assert.equal(calls[1].includes('--conversation'), false);
  assert.match(calls[0][1], /「アルファちゃん」/);
  assert.match(calls[1][1], /"Beta Companion"/);
  assert.match(calls[1][1], /\[User Message\]\nhello$/);

  // Turn 2 for each passes its own --conversation and raw user prompt (no characterName re-injection)
  const alpha2 = await client.sendMessage('続きだよ', {
    characterId: 'alpha-pack',
    characterName: 'アルファちゃん',
  });
  const beta2 = await client.sendMessage('質問があるよ', {
    characterId: 'beta-pack',
    characterName: 'ベータさん',
  });
  assert.equal(alpha2.emotion, 'shy');
  assert.equal(alpha2.intensity, 0.6);
  assert.equal(beta2.emotion, 'smug');
  assert.equal(calls[2][1], '続きだよ');
  assert.equal(calls[2][calls[2].indexOf('--conversation') + 1], 'conv-alpha-1');
  assert.equal(calls[3][1], '質問があるよ');
  assert.equal(calls[3][calls[3].indexOf('--conversation') + 1], 'conv-beta-1');

  // Reset only alpha-pack -> beta-pack stays intact
  client.resetConversation('alpha-pack');
  assert.equal(client.getConversationId('alpha-pack'), null);
  assert.equal(client.getConversationId('beta-pack'), 'conv-beta-1');

  // Blank string resetConversation is a safe no-op
  client.resetConversation('   ');
  assert.equal(client.getConversationId('beta-pack'), 'conv-beta-1');

  // Next alpha-pack turn behaves as initial turn again
  const alphaNew = await client.sendMessage('はじめまして', {
    characterId: 'alpha-pack',
    characterName: 'アルファちゃん',
  });
  assert.equal(alphaNew.conversationId, 'conv-alpha-2');
  assert.equal(calls[4].includes('--conversation'), false);
  assert.match(calls[4][1], /「アルファちゃん」/);

  // resetConversation() with no argument clears all characters
  client.resetConversation();
  assert.equal(client.getConversationId('alpha-pack'), null);
  assert.equal(client.getConversationId('beta-pack'), null);
});

test('sendMessage prepends persona, characterName, and customInstruction on initial turn, preserves privacy in logs, and retries after failure', async () => {
  const calls = [];
  const logs = [];

  const client = createPetAgyClient({
    userDataPath: '/virtual/persona-prompt',
    existsSync: () => false,
    mkdirSync: () => {},
    debugLog: (line) => logs.push(line),
    spawn: (_bin, args) => {
      const idx = calls.length;
      calls.push(args);
      const child = createMockChild();
      queueMicrotask(() => {
        if (idx === 0) {
          child.stderr.emit('data', 'temporary network glitch');
          child.finish(1);
          return;
        }
        if (idx === 1) {
          child.stdout.emit(
            'data',
            JSON.stringify({
              conversation_id: 'conv-gamma-1',
              status: 'SUCCESS',
              structured_output: {
                reply: 'SECRET_REPLY_BODY',
                emotion: 'happy',
                intensity: 0.7,
              },
            })
          );
          child.finish(0);
          return;
        }
        child.stdout.emit(
          'data',
          JSON.stringify({
            conversation_id: 'conv-gamma-1',
            status: 'SUCCESS',
            structured_output: {
              reply: '2ターン目の返答',
              emotion: 'troubled',
            },
          })
        );
        child.finish(0);
      });
      return child;
    },
  });

  const persona = {
    presetId: 'cool',
    customInstruction: 'SECRET_CUSTOM_INSTRUCTION_RULE',
  };
  const expectedInitialPrompt = buildInitialTurnPrompt({
    characterId: 'gamma-pack',
    characterName: 'SECRET_CHARACTER_NAME',
    presetId: 'cool',
    customInstruction: 'SECRET_CUSTOM_INSTRUCTION_RULE',
    userMessage: 'SECRET_USER_MESSAGE',
  });

  // 1st call fails -> conversation_id must NOT be saved
  await assert.rejects(
    () =>
      client.sendMessage('SECRET_USER_MESSAGE', {
        characterId: 'gamma-pack',
        characterName: 'SECRET_CHARACTER_NAME',
        persona,
      }),
    (err) => err.code === 'AGY_EXIT_ERROR'
  );
  assert.equal(client.getConversationId('gamma-pack'), null);
  assert.equal(calls[0][1], expectedInitialPrompt);

  // 2nd call is still treated as initial turn with persona prompt
  const okTurn1 = await client.sendMessage('SECRET_USER_MESSAGE', {
    characterId: 'gamma-pack',
    characterName: 'SECRET_CHARACTER_NAME',
    persona,
  });
  assert.equal(okTurn1.conversationId, 'conv-gamma-1');
  assert.equal(okTurn1.reply, 'SECRET_REPLY_BODY');
  assert.equal(okTurn1.emotion, 'happy');
  assert.equal(okTurn1.intensity, 0.7);
  assert.equal(okTurn1.structured, true);
  assert.equal(calls[1][1], expectedInitialPrompt);
  assert.equal(calls[1].includes('--conversation'), false);

  // 3rd call (turn 2) sends raw user prompt with --conversation and --json-schema
  const okTurn2 = await client.sendMessage('次の質問', {
    characterId: 'gamma-pack',
    characterName: 'SECRET_CHARACTER_NAME',
    persona,
  });
  assert.equal(okTurn2.emotion, 'troubled');
  assert.equal(calls[2][1], '次の質問');
  assert.equal(calls[2][calls[2].indexOf('--conversation') + 1], 'conv-gamma-1');
  assert.equal(calls[2].includes('--json-schema'), true);

  // Privacy check: logs must not leak prompt, customInstruction, reply, OR characterName
  const joinedLogs = logs.join('\n');
  assert.equal(joinedLogs.includes('SECRET_USER_MESSAGE'), false);
  assert.equal(joinedLogs.includes('SECRET_CUSTOM_INSTRUCTION_RULE'), false);
  assert.equal(joinedLogs.includes('SECRET_REPLY_BODY'), false);
  assert.equal(joinedLogs.includes('SECRET_CHARACTER_NAME'), false);
  assert.match(joinedLogs, /characterId=gamma-pack/);
  assert.match(joinedLogs, /emotion=happy/);
});

test('sendMessage retries once without --json-schema on schema-unsupported errors and does not retry other errors', async () => {
  // Unit check for error classifier
  assert.equal(
    isJsonSchemaUnsupportedError({
      code: 'AGY_EXIT_ERROR',
      message: "error: unknown option '--json-schema'",
    }),
    true
  );
  assert.equal(
    isJsonSchemaUnsupportedError({
      code: 'AGY_STATUS_ERROR',
      message: 'Structured output is not supported by this model',
    }),
    true
  );
  assert.equal(
    isJsonSchemaUnsupportedError({
      code: 'AGY_STATUS_ERROR',
      message: 'Quota exceeded',
    }),
    false
  );
  assert.equal(
    isJsonSchemaUnsupportedError({
      code: 'TIMEOUT',
      message: 'timed out while using --json-schema',
    }),
    false
  );

  // Case A: CLI unknown option '--json-schema' -> retries once without --json-schema and succeeds
  const callsA = [];
  const clientA = createPetAgyClient({
    userDataPath: '/virtual/retry-cli',
    existsSync: () => false,
    mkdirSync: () => {},
    spawn: (_bin, args) => {
      const idx = callsA.length;
      callsA.push(args);
      const child = createMockChild();
      queueMicrotask(() => {
        if (idx === 0) {
          child.stderr.emit('data', "error: unknown option '--json-schema'\n");
          child.finish(1);
        } else {
          child.stdout.emit(
            'data',
            JSON.stringify({
              conversation_id: 'conv-fallback-1',
              status: 'SUCCESS',
              response: '平文で返事できたよ！',
            })
          );
          child.finish(0);
        }
      });
      return child;
    },
  });

  const resA = await clientA.sendMessage('テスト', { model: 'legacy-model' });
  assert.equal(callsA.length, 2);
  assert.equal(callsA[0].includes('--json-schema'), true);
  assert.equal(callsA[1].includes('--json-schema'), false);
  assert.equal(callsA[1].includes('--model'), true);
  assert.equal(callsA[1].includes('--effort'), false);
  assert.equal(resA.reply, '平文で返事できたよ！');
  assert.equal(resA.response, '平文で返事できたよ！');
  assert.equal(resA.emotion, 'neutral');
  assert.equal(resA.intensity, null);
  assert.equal(resA.structured, false);
  assert.equal(resA.retriedWithoutSchema, true);
  assert.equal(resA.conversationId, 'conv-fallback-1');

  // Case B: AGY_STATUS_ERROR indicating model does not support structured output -> retries once
  const callsB = [];
  const clientB = createPetAgyClient({
    userDataPath: '/virtual/retry-status',
    existsSync: () => false,
    mkdirSync: () => {},
    spawn: (_bin, args) => {
      const idx = callsB.length;
      callsB.push(args);
      const child = createMockChild();
      queueMicrotask(() => {
        if (idx === 0) {
          child.stdout.emit(
            'data',
            JSON.stringify({
              status: 'ERROR',
              error: 'Model does not support response_schema / structured output',
            })
          );
          child.finish(0);
        } else {
          child.stdout.emit(
            'data',
            JSON.stringify({
              conversation_id: 'conv-fallback-2',
              status: 'SUCCESS',
              response: 'フォールバック応答',
            })
          );
          child.finish(0);
        }
      });
      return child;
    },
  });

  const resB = await clientB.sendMessage('こんにちは', { model: 'no-schema-model' });
  assert.equal(callsB.length, 2);
  assert.equal(callsB[0].includes('--json-schema'), true);
  assert.equal(callsB[1].includes('--json-schema'), false);
  assert.equal(resB.retriedWithoutSchema, true);
  assert.equal(resB.reply, 'フォールバック応答');

  // Case C: Retry itself fails -> stops after 2 spawns (no infinite retry)
  let spawnsC = 0;
  const clientC = createPetAgyClient({
    userDataPath: '/virtual/retry-fail',
    existsSync: () => false,
    mkdirSync: () => {},
    spawn: () => {
      spawnsC += 1;
      const child = createMockChild();
      queueMicrotask(() => {
        child.stderr.emit(
          'data',
          spawnsC === 1 ? "unknown flag: '--json-schema'" : 'server unavailable'
        );
        child.finish(1);
      });
      return child;
    },
  });
  await assert.rejects(
    () => clientC.sendMessage('fail twice'),
    (err) => err.code === 'AGY_EXIT_ERROR' && /server unavailable/.test(err.message)
  );
  assert.equal(spawnsC, 2);

  // Case D: Non-schema errors (Quota exceeded / INVALID_JSON) MUST NOT retry
  let spawnsD = 0;
  const clientD = createPetAgyClient({
    userDataPath: '/virtual/no-retry',
    existsSync: () => false,
    mkdirSync: () => {},
    spawn: () => {
      spawnsD += 1;
      const child = createMockChild();
      queueMicrotask(() => {
        if (spawnsD === 1) {
          child.stdout.emit('data', JSON.stringify({ status: 'error', error: 'Quota exceeded' }));
        } else {
          child.stdout.emit('data', '{not valid json');
        }
        child.finish(0);
      });
      return child;
    },
  });
  await assert.rejects(
    () => clientD.sendMessage('quota test'),
    (err) => err.code === 'AGY_STATUS_ERROR'
  );
  assert.equal(spawnsD, 1);

  await assert.rejects(
    () => clientD.sendMessage('invalid json test'),
    (err) => err.code === 'INVALID_JSON'
  );
  assert.equal(spawnsD, 2);
});

test('sendMessage respects cancelCurrent and shared timeout budget during schema-fallback retry', async () => {
  // 1. cancelCurrent during attempt 2 terminates retry cleanly with CANCELLED
  let spawnCount = 0;
  const children = [];
  const client = createPetAgyClient({
    userDataPath: '/virtual/retry-cancel',
    existsSync: () => false,
    mkdirSync: () => {},
    killGraceMs: 20,
    spawn: () => {
      spawnCount += 1;
      const child = createMockChild({ autoExitOnSigterm: true });
      children.push(child);
      if (spawnCount === 1) {
        queueMicrotask(() => {
          child.stderr.emit('data', "unknown option '--json-schema'");
          child.finish(1);
        });
      }
      return child;
    },
  });

  const promise = client.sendMessage('cancel on retry', { timeoutMs: 2_000 });
  // Wait for attempt 2 to spawn
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(spawnCount, 2);
  assert.equal(client.isBusy(), true);
  assert.equal(client.cancelCurrent(), true);

  await assert.rejects(() => promise, (err) => err.code === 'CANCELLED');
  assert.equal(children[1].signals[0], 'SIGTERM');
  assert.equal(client.isBusy(), false);

  // 2. Shared timeout budget exhausted after attempt 1 -> skips retry
  let budgetSpawns = 0;
  const budgetClient = createPetAgyClient({
    userDataPath: '/virtual/retry-budget',
    existsSync: () => false,
    mkdirSync: () => {},
    spawn: () => {
      budgetSpawns += 1;
      const child = createMockChild();
      setTimeout(() => {
        child.stderr.emit('data', "unknown option '--json-schema'");
        child.finish(1);
      }, 55);
      return child;
    },
  });

  await assert.rejects(
    () => budgetClient.sendMessage('tight budget', { timeoutMs: 65 }),
    (err) => err.code === 'AGY_EXIT_ERROR'
  );
  assert.equal(budgetSpawns, 1);
});

test('sendMessage injects appearance on initial turn only and never leaks appearance text into logs', async () => {
  const calls = [];
  const logs = [];
  let turn = 0;

  const client = createPetAgyClient({
    userDataPath: '/virtual/appearance-chat',
    existsSync: () => false,
    mkdirSync: () => {},
    debugLog: (msg) => logs.push(msg),
    spawn: (_bin, args) => {
      calls.push(args);
      const idx = ++turn;
      const child = createMockChild();
      queueMicrotask(() => {
        child.stdout.emit(
          'data',
          JSON.stringify({
            conversation_id: 'conv-appearance-1',
            status: 'SUCCESS',
            structured_output: { reply: `reply-${idx}`, emotion: 'happy' },
          })
        );
        child.finish(0);
      });
      return child;
    },
  });

  const secretAppearance = '- 髪型・髪色：秘密のピンクツインテール\n- 目：金色の瞳';
  await client.sendMessage('こんにちは', {
    characterId: 'char-app',
    characterName: 'ミミ',
    appearance: secretAppearance,
    persona: { presetId: 'friendly', customInstruction: '語尾はにゃん' },
  });
  await client.sendMessage('元気？', {
    characterId: 'char-app',
    characterName: 'ミミ',
    appearance: secretAppearance,
    persona: { presetId: 'friendly', customInstruction: '語尾はにゃん' },
  });

  const firstPrompt = calls[0][calls[0].indexOf('-p') + 1];
  const secondPrompt = calls[1][calls[1].indexOf('-p') + 1];
  assert.ok(firstPrompt.includes('【自分の容姿】'));
  assert.ok(firstPrompt.includes(secretAppearance));
  assert.equal(secondPrompt, '元気？');
  assert.equal(logs.join('\n').includes('秘密のピンクツインテール'), false);
});

test('parseAppearanceJsonOutput handles structured_output, response JSON, plain fallback, and empty errors', () => {
  const fromStructured = parseAppearanceJsonOutput(
    JSON.stringify({
      status: 'SUCCESS',
      structured_output: {
        appearance: '- 髪型・髪色：青髪ショート\n- 目：琥珀色',
      },
    })
  );
  assert.equal(fromStructured.appearance, '- 髪型・髪色：青髪ショート\n- 目：琥珀色');
  assert.equal(fromStructured.structured, true);

  const fromFenced = parseAppearanceJsonOutput(
    JSON.stringify({
      status: 'SUCCESS',
      response: '```json\n{"appearance":"- 髪型・髪色：黒髪ロング"}\n```',
    })
  );
  assert.equal(fromFenced.appearance, '- 髪型・髪色：黒髪ロング');
  assert.equal(fromFenced.structured, true);

  const fromPlain = parseAppearanceJsonOutput(
    JSON.stringify({
      status: 'SUCCESS',
      response: '- 髪型・髪色：金髪ウェーブ\n- 目：緑',
    })
  );
  assert.equal(fromPlain.appearance, '- 髪型・髪色：金髪ウェーブ\n- 目：緑');
  assert.equal(fromPlain.structured, false);

  assert.throws(
    () =>
      parseAppearanceJsonOutput(
        JSON.stringify({
          status: 'SUCCESS',
          response: '   ',
        })
      ),
    (err) => err.code === 'EMPTY_APPEARANCE'
  );
});

test('generateAppearanceFromImage stages temp image inside workspace, cleans up, stays stateless, and supports schema retry', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-agy-appearance-test-'));
  try {
    const sourceImage = path.join(tmpRoot, 'master.png');
    fs.writeFileSync(sourceImage, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const workspaceDir = path.join(tmpRoot, 'ws');
    const calls = [];
    let stagedFileExistedDuringSpawn = false;
    let attempt = 0;

    const client = createPetAgyClient({
      workspaceDir,
      initialConversationIds: { 'char-1': 'existing-conv-id' },
      spawn: (_bin, args, spawnOpts) => {
        attempt += 1;
        calls.push({ args, cwd: spawnOpts.cwd });
        const prompt = args[args.indexOf('-p') + 1];
        const match = prompt.match(/\.\/(\.tmp-appearance-[^/]+)\/(master\.png)/);
        assert.ok(match, 'Expected staged relative image path inside workspace');
        const stagedFullPath = path.join(workspaceDir, match[1], match[2]);
        stagedFileExistedDuringSpawn = fs.existsSync(stagedFullPath);

        const child = createMockChild();
        queueMicrotask(() => {
          if (attempt === 1) {
            child.stderr.emit('data', "unknown option '--json-schema'");
            child.finish(1);
          } else {
            child.stdout.emit(
              'data',
              JSON.stringify({
                conversation_id: 'ephemeral-conv-should-not-overwrite',
                status: 'SUCCESS',
                response: JSON.stringify({
                  appearance: '- 髪型・髪色：銀髪ロング\n- 目：オッドアイ（青・金）\n- 服装：白いコート',
                }),
              })
            );
            child.finish(0);
          }
        });
        return child;
      },
    });

    const result = await client.generateAppearanceFromImage(sourceImage, {
      characterId: 'char-1',
      characterName: 'ルナ',
      locale: 'ja',
    });

    assert.equal(stagedFileExistedDuringSpawn, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].args.includes('--conversation'), false);
    assert.equal(calls[0].args.includes('--sandbox'), true);
    assert.equal(calls[0].args.includes('--disable-slash-commands'), true);
    assert.equal(calls[0].args.includes('--json-schema'), true);
    assert.equal(calls[1].args.includes('--json-schema'), false);
    assert.equal(result.retriedWithoutSchema, true);
    assert.match(result.appearance, /オッドアイ/);
    // Must not overwrite existing chat conversation_id
    assert.equal(client.getConversationId('char-1'), 'existing-conv-id');
    // Temporary staging directory must be cleaned up
    assert.deepEqual(fs.readdirSync(workspaceDir), []);

    // Missing image path fails cleanly with IMAGE_NOT_FOUND
    await assert.rejects(
      () => client.generateAppearanceFromImage(path.join(tmpRoot, 'missing.png')),
      (err) => err.code === 'IMAGE_NOT_FOUND'
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
