'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_CHARACTER_KEY,
  DEFAULT_EMOTION,
  buildAppearanceGenerationPrompt,
  buildInitialTurnPrompt,
  getAppearanceGenerationJsonSchema,
  getResponseJsonSchema,
  normalizeAppearance,
  normalizeEmotion,
} = require('./petPersonas.cjs');

const DEFAULT_MAC_AGY_PATH = '/Applications/Gemini.app/Contents/Helpers/agy';
const FALLBACK_AGY_COMMAND = 'agy';
const PET_CHAT_WORKSPACE_DIRNAME = 'pet-chat-workspace';
const DEFAULT_CHAT_TIMEOUT_MS = 90_000;
const DEFAULT_APPEARANCE_TIMEOUT_MS = 90_000;
const DEFAULT_MODELS_TIMEOUT_MS = 30_000;
const SAFE_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const DEFAULT_KILL_GRACE_MS = 3_000;
const MIN_RETRY_REMAINING_TIMEOUT_MS = 500;
const ANSI_ESCAPE_RE = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;
const CODE_FENCE_JSON_RE = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i;
const JSON_SCHEMA_UNSUPPORTED_PATTERNS = [
  /(?:unknown|unrecognized|invalid|unexpected)\s+(?:option|flag|argument)[^\n]*--json-schema/i,
  /--json-schema[^\n]*(?:unknown|unrecognized|invalid|not supported|unsupported)/i,
  /(?:json[_ -]?schema|structured[_ -]?output|response[_ -]?schema)[^\n]*(?:not supported|unsupported|does not support|not allowed|not available|incompatible|rejected|invalid)/i,
  /(?:unsupported|not supported|does not support)[^\n]*(?:json[_ -]?schema|structured[_ -]?output|response[_ -]?schema)/i,
];

function createCodedError(message, code, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function safeExists(existsSyncFn, targetPath) {
  if (typeof targetPath !== 'string' || !targetPath) return false;
  try {
    return Boolean(existsSyncFn(targetPath));
  } catch {
    return false;
  }
}

/**
 * Resolve the agy CLI executable path in priority order:
 * 1. env.PET_AGY_PATH (when specified and exists)
 * 2. /Applications/Gemini.app/Contents/Helpers/agy (when exists)
 * 3. 'agy' (PATH fallback)
 */
function resolveAgyBinaryPath(options = {}) {
  const env = options.env || process.env;
  const existsSyncFn = options.existsSync || fs.existsSync;

  const envPath =
    env && typeof env.PET_AGY_PATH === 'string' ? env.PET_AGY_PATH.trim() : '';
  if (envPath && safeExists(existsSyncFn, envPath)) {
    return envPath;
  }

  if (safeExists(existsSyncFn, DEFAULT_MAC_AGY_PATH)) {
    return DEFAULT_MAC_AGY_PATH;
  }

  return FALLBACK_AGY_COMMAND;
}

/**
 * Parse `agy models` stdout lines (`<model-id>   <Display Name>`) into `{ id, label }[]`.
 */
function parseModelsOutput(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) {
    return [];
  }

  const cleaned = stdout.replace(ANSI_ESCAPE_RE, '');
  const lines = cleaned.split(/\r?\n/);
  const seen = new Set();
  const models = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const match = trimmed.match(/^(\S+)(?:\s+(.*))?$/);
    if (!match) continue;

    const id = match[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const rawLabel = typeof match[2] === 'string' ? match[2].trim() : '';
    const label = rawLabel.length > 0 ? rawLabel.replace(/\s+/g, ' ') : id;
    models.push({ id, label });
  }

  return models;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeCharacterKey(characterId) {
  if (typeof characterId === 'string') {
    const trimmed = characterId.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return DEFAULT_CHARACTER_KEY;
}

function normalizeIntensity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.min(1, Math.max(0, value));
}

function normalizeEmotionCaseInsensitive(value) {
  const candidate = typeof value === 'string' ? value.trim().toLowerCase() : value;
  return normalizeEmotion(candidate, DEFAULT_EMOTION);
}

function extractStructuredCandidate(obj) {
  if (!isPlainObject(obj)) return null;
  if (typeof obj.reply !== 'string') return null;
  const trimmedReply = obj.reply.trim();
  if (!trimmedReply) return null;

  return {
    reply: trimmedReply,
    emotion: normalizeEmotionCaseInsensitive(obj.emotion),
    intensity: normalizeIntensity(obj.intensity),
    structured: true,
  };
}

function tryParseJsonObjectFromText(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.replace(ANSI_ESCAPE_RE, '').trim();
  if (!trimmed) return null;

  try {
    const direct = JSON.parse(trimmed);
    if (isPlainObject(direct)) {
      return direct;
    }
  } catch {
    // Fall through to code-fence JSON check
  }

  const fenceMatch = trimmed.match(CODE_FENCE_JSON_RE);
  if (fenceMatch && typeof fenceMatch[1] === 'string') {
    const inner = fenceMatch[1].trim();
    if (inner) {
      try {
        const fenced = JSON.parse(inner);
        if (isPlainObject(fenced)) {
          return fenced;
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

/**
 * Extract structured `{ reply, emotion, intensity, structured }` from parsed `agy` JSON payload.
 * Priority:
 * 1. `parsedPayload.structured_output` (plain object with non-empty `reply` string)
 * 2. JSON object parsed from `parsedPayload.response` (raw JSON or single Markdown JSON code fence)
 * 3. Plain-text fallback (`reply = response`, `emotion = 'neutral'`, `intensity = null`, `structured = false`)
 */
function parseStructuredReply(parsedPayload) {
  if (!isPlainObject(parsedPayload)) {
    return {
      reply: '',
      emotion: DEFAULT_EMOTION,
      intensity: null,
      structured: false,
    };
  }

  const fromStructuredOutput = extractStructuredCandidate(parsedPayload.structured_output);
  if (fromStructuredOutput) {
    return fromStructuredOutput;
  }

  const parsedFromResponse = tryParseJsonObjectFromText(parsedPayload.response);
  const fromResponseJson = extractStructuredCandidate(parsedFromResponse);
  if (fromResponseJson) {
    return fromResponseJson;
  }

  return {
    reply: typeof parsedPayload.response === 'string' ? parsedPayload.response : '',
    emotion: DEFAULT_EMOTION,
    intensity: null,
    structured: false,
  };
}

/**
 * Determine whether an agy execution error specifically indicates `--json-schema`
 * or structured-output incompatibility (safe for a single schema-less fallback retry).
 */
function isJsonSchemaUnsupportedError(err) {
  if (!err || (err.code !== 'AGY_EXIT_ERROR' && err.code !== 'AGY_STATUS_ERROR')) {
    return false;
  }

  const parts = [];
  if (typeof err.message === 'string' && err.message.trim()) {
    parts.push(err.message);
  }
  if (typeof err.stderr === 'string' && err.stderr.trim()) {
    parts.push(err.stderr);
  }
  if (isPlainObject(err.payload)) {
    if (typeof err.payload.error === 'string' && err.payload.error.trim()) {
      parts.push(err.payload.error);
    }
    if (typeof err.payload.message === 'string' && err.payload.message.trim()) {
      parts.push(err.payload.message);
    }
    if (typeof err.payload.response === 'string' && err.payload.response.trim()) {
      parts.push(err.payload.response);
    }
  }

  if (parts.length === 0) return false;
  const combined = parts.join('\n').replace(ANSI_ESCAPE_RE, '');
  return JSON_SCHEMA_UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(combined));
}

/**
 * Safely parse JSON output returned by `agy -p ... --output-format json`.
 */
function parseChatJsonOutput(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) {
    throw createCodedError('Empty JSON output from agy', 'INVALID_JSON');
  }

  const trimmed = stdout.replace(ANSI_ESCAPE_RE, '').trim();
  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // Fallback for multi-line stdout where a trailing line contains the JSON object
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length > 1) {
      try {
        parsed = JSON.parse(lines[lines.length - 1]);
      } catch {
        parsed = null;
      }
    }
  }

  if (!isPlainObject(parsed)) {
    throw createCodedError('Invalid JSON payload from agy', 'INVALID_JSON');
  }

  const rawStatus = typeof parsed.status === 'string' ? parsed.status.trim() : '';
  const normalizedStatus = rawStatus.toLowerCase();
  const isSuccessStatus =
    normalizedStatus === '' ||
    normalizedStatus === 'success' ||
    normalizedStatus === 'ok' ||
    normalizedStatus === 'completed';

  if (!isSuccessStatus) {
    const detail =
      (typeof parsed.error === 'string' && parsed.error.trim()) ||
      (typeof parsed.message === 'string' && parsed.message.trim()) ||
      (typeof parsed.response === 'string' && parsed.response.trim()) ||
      `agy returned error status: ${rawStatus}`;
    throw createCodedError(detail, 'AGY_STATUS_ERROR', {
      status: rawStatus,
      payload: parsed,
    });
  }

  if (
    rawStatus === '' &&
    typeof parsed.response !== 'string' &&
    typeof parsed.conversation_id !== 'string' &&
    !isPlainObject(parsed.structured_output)
  ) {
    throw createCodedError('Missing required fields in agy JSON output', 'INVALID_JSON');
  }

  const conversationId =
    typeof parsed.conversation_id === 'string' && parsed.conversation_id.trim()
      ? parsed.conversation_id.trim()
      : null;
  const structuredReply = parseStructuredReply(parsed);

  return {
    conversationId,
    status: rawStatus || 'success',
    response: structuredReply.reply,
    reply: structuredReply.reply,
    emotion: structuredReply.emotion,
    intensity: structuredReply.intensity,
    structured: structuredReply.structured,
    rawResponse: typeof parsed.response === 'string' ? parsed.response : '',
    durationSeconds:
      typeof parsed.duration_seconds === 'number' && Number.isFinite(parsed.duration_seconds)
        ? parsed.duration_seconds
        : null,
    numTurns:
      typeof parsed.num_turns === 'number' && Number.isFinite(parsed.num_turns)
        ? parsed.num_turns
        : null,
    raw: parsed,
  };
}

/**
 * Safely parse JSON output returned by one-shot appearance generation via `agy`.
 */
function parseAppearanceJsonOutput(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) {
    throw createCodedError('Empty JSON output from agy', 'INVALID_JSON');
  }

  const trimmed = stdout.replace(ANSI_ESCAPE_RE, '').trim();
  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length > 1) {
      try {
        parsed = JSON.parse(lines[lines.length - 1]);
      } catch {
        parsed = null;
      }
    }
  }

  if (!isPlainObject(parsed)) {
    throw createCodedError('Invalid JSON payload from agy', 'INVALID_JSON');
  }

  const rawStatus = typeof parsed.status === 'string' ? parsed.status.trim() : '';
  const normalizedStatus = rawStatus.toLowerCase();
  const isSuccessStatus =
    normalizedStatus === '' ||
    normalizedStatus === 'success' ||
    normalizedStatus === 'ok' ||
    normalizedStatus === 'completed';

  if (!isSuccessStatus) {
    const detail =
      (typeof parsed.error === 'string' && parsed.error.trim()) ||
      (typeof parsed.message === 'string' && parsed.message.trim()) ||
      (typeof parsed.response === 'string' && parsed.response.trim()) ||
      `agy returned error status: ${rawStatus}`;
    throw createCodedError(detail, 'AGY_STATUS_ERROR', {
      status: rawStatus,
      payload: parsed,
    });
  }

  let candidate = '';
  let structured = false;
  if (
    isPlainObject(parsed.structured_output) &&
    typeof parsed.structured_output.appearance === 'string' &&
    parsed.structured_output.appearance.trim()
  ) {
    candidate = parsed.structured_output.appearance;
    structured = true;
  } else {
    const parsedFromResponse = tryParseJsonObjectFromText(parsed.response);
    if (
      isPlainObject(parsedFromResponse) &&
      typeof parsedFromResponse.appearance === 'string' &&
      parsedFromResponse.appearance.trim()
    ) {
      candidate = parsedFromResponse.appearance;
      structured = true;
    } else if (typeof parsed.response === 'string') {
      candidate = parsed.response;
    }
  }

  const appearance = normalizeAppearance(candidate);
  if (!appearance) {
    throw createCodedError('Empty appearance description from agy', 'EMPTY_APPEARANCE');
  }

  return {
    status: rawStatus || 'success',
    appearance,
    structured,
    durationSeconds:
      typeof parsed.duration_seconds === 'number' && Number.isFinite(parsed.duration_seconds)
        ? parsed.duration_seconds
        : null,
    raw: parsed,
  };
}

class PetAgyClient {
  /**
   * @param {{
   *   userDataPath?: string,
   *   workspaceDir?: string,
   *   env?: NodeJS.ProcessEnv,
   *   spawn?: typeof childProcess.spawn,
   *   existsSync?: typeof fs.existsSync,
   *   mkdirSync?: typeof fs.mkdirSync,
   *   defaultTimeoutMs?: number,
   *   modelsTimeoutMs?: number,
   *   killGraceMs?: number,
   *   initialConversationId?: string | null,
   *   initialConversationIds?: Map<string, string> | Record<string, string>,
   *   debugLog?: (msg: string) => void,
   * }} options
   */
  constructor(options = {}) {
    this._env = options.env || process.env;
    this._spawn = options.spawn || childProcess.spawn;
    this._existsSync = options.existsSync || fs.existsSync;
    this._mkdirSync = options.mkdirSync || fs.mkdirSync;
    this._copyFileSync = options.copyFileSync || fs.copyFileSync;
    this._rmSync = options.rmSync || fs.rmSync;
    this._defaultTimeoutMs =
      typeof options.defaultTimeoutMs === 'number' && options.defaultTimeoutMs > 0
        ? options.defaultTimeoutMs
        : DEFAULT_CHAT_TIMEOUT_MS;
    this._appearanceTimeoutMs =
      typeof options.appearanceTimeoutMs === 'number' && options.appearanceTimeoutMs > 0
        ? options.appearanceTimeoutMs
        : DEFAULT_APPEARANCE_TIMEOUT_MS;
    this._modelsTimeoutMs =
      typeof options.modelsTimeoutMs === 'number' && options.modelsTimeoutMs > 0
        ? options.modelsTimeoutMs
        : DEFAULT_MODELS_TIMEOUT_MS;
    this._killGraceMs =
      typeof options.killGraceMs === 'number' && options.killGraceMs >= 0
        ? options.killGraceMs
        : DEFAULT_KILL_GRACE_MS;
    this._debugLog = typeof options.debugLog === 'function' ? options.debugLog : null;

    if (typeof options.workspaceDir === 'string' && options.workspaceDir.trim()) {
      this.workspaceDir = path.resolve(options.workspaceDir);
    } else if (typeof options.userDataPath === 'string' && options.userDataPath.trim()) {
      this.workspaceDir = path.join(
        path.resolve(options.userDataPath),
        PET_CHAT_WORKSPACE_DIRNAME
      );
    } else {
      throw new Error('PetAgyClient requires userDataPath or workspaceDir');
    }

    this._conversationIds = new Map();
    if (typeof options.initialConversationId === 'string' && options.initialConversationId.trim()) {
      this._conversationIds.set(DEFAULT_CHARACTER_KEY, options.initialConversationId.trim());
    }
    if (options.initialConversationIds instanceof Map) {
      for (const [charId, convId] of options.initialConversationIds.entries()) {
        if (
          typeof charId === 'string' &&
          charId.trim() &&
          typeof convId === 'string' &&
          convId.trim()
        ) {
          this._conversationIds.set(charId.trim(), convId.trim());
        }
      }
    } else if (isPlainObject(options.initialConversationIds)) {
      for (const [charId, convId] of Object.entries(options.initialConversationIds)) {
        if (charId.trim() && typeof convId === 'string' && convId.trim()) {
          this._conversationIds.set(charId.trim(), convId.trim());
        }
      }
    }

    this._modelsCache = {
      status: 'idle',
      models: [],
      error: null,
      errorCode: null,
      errorMeta: null,
      updatedAt: null,
    };

    this._activeChatTask = null;
    this._activeAppearanceTask = null;
    this._activeModelsTask = null;
    this._activeModelsPromise = null;
    this._trackedTerminations = new Set();
    this._disposed = false;
  }

  _log(message) {
    if (!this._debugLog) return;
    try {
      this._debugLog(message);
    } catch {
      // Ignore logger errors
    }
  }

  resolveBinaryPath() {
    return resolveAgyBinaryPath({
      env: this._env,
      existsSync: this._existsSync,
    });
  }

  ensureWorkspaceDir() {
    this._mkdirSync(this.workspaceDir, { recursive: true });
    return this.workspaceDir;
  }

  getConversationId(characterId) {
    const key = normalizeCharacterKey(characterId);
    return this._conversationIds.get(key) || null;
  }

  resetConversation(characterId) {
    if (characterId === undefined || characterId === null) {
      const clearedCount = this._conversationIds.size;
      this._conversationIds.clear();
      this._log(`agy conversation reset scope=all clearedCount=${clearedCount}`);
      return;
    }
    if (typeof characterId !== 'string') {
      return;
    }
    const trimmed = characterId.trim();
    if (!trimmed) {
      return;
    }
    const hadConversation = this._conversationIds.delete(trimmed);
    this._log(
      `agy conversation reset scope=character characterId=${trimmed} hadConversation=${hadConversation}`
    );
  }

  isBusy() {
    return this._activeChatTask !== null;
  }

  getCachedModels() {
    return {
      status: this._modelsCache.status,
      models: this._modelsCache.models.map((item) => ({ id: item.id, label: item.label })),
      error: this._modelsCache.error,
      errorCode: this._modelsCache.errorCode,
      errorMeta: this._modelsCache.errorMeta ? { ...this._modelsCache.errorMeta } : null,
      updatedAt: this._modelsCache.updatedAt,
    };
  }

  _runProcess(args, { timeoutMs, taskKind, onTaskCreated }) {
    const binPath = this.resolveBinaryPath();
    const cwd = this.ensureWorkspaceDir();
    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
      let child;
      try {
        child = this._spawn(binPath, args, {
          cwd,
          env: this._env,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          shell: false,
        });
      } catch (err) {
        const spawnErr = createCodedError(
          `Failed to spawn agy (${binPath}): ${err instanceof Error ? err.message : String(err)}`,
          (err && err.code) || 'SPAWN_ERROR',
          { cause: err }
        );
        reject(spawnErr);
        return;
      }

      let stdout = '';
      let stderr = '';
      let settled = false;
      let exited = false;
      let termSent = false;
      let killTimer = null;
      let timeoutTimer = null;

      const clearKillTimer = () => {
        if (killTimer) {
          clearTimeout(killTimer);
          killTimer = null;
        }
      };

      const clearTimeoutTimer = () => {
        if (timeoutTimer) {
          clearTimeout(timeoutTimer);
          timeoutTimer = null;
        }
      };

      const markExited = () => {
        exited = true;
        clearKillTimer();
        this._trackedTerminations.delete(terminate);
      };

      const terminate = (forceImmediate = false) => {
        if (exited || child.exitCode !== null || child.signalCode !== null) {
          markExited();
          return;
        }
        this._trackedTerminations.add(terminate);
        if (forceImmediate) {
          clearKillTimer();
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore kill errors on already exited process
          }
          return;
        }
        if (!termSent) {
          termSent = true;
          try {
            child.kill('SIGTERM');
          } catch {
            // Ignore kill errors
          }
        }
        if (!killTimer && !exited) {
          killTimer = setTimeout(() => {
            killTimer = null;
            if (!exited && child.exitCode === null && child.signalCode === null) {
              try {
                child.kill('SIGKILL');
              } catch {
                // Ignore kill errors
              }
            }
          }, this._killGraceMs);
          if (typeof killTimer.unref === 'function') {
            killTimer.unref();
          }
        }
      };

      const finish = (err, result) => {
        if (settled) return;
        settled = true;
        clearTimeoutTimer();
        if (err) {
          reject(err);
        } else {
          resolve(result);
        }
      };

      const taskHandle = {
        kind: taskKind,
        binPath,
        cwd,
        startedAt,
        cancel: (reason = 'agy request cancelled') => {
          terminate(false);
          finish(createCodedError(reason, 'CANCELLED'));
        },
        terminate,
      };

      if (typeof onTaskCreated === 'function') {
        onTaskCreated(taskHandle);
      }

      if (child.stdout && typeof child.stdout.on === 'function') {
        child.stdout.on('data', (chunk) => {
          stdout += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        });
      }

      if (child.stderr && typeof child.stderr.on === 'function') {
        child.stderr.on('data', (chunk) => {
          stderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        });
      }

      if (typeof timeoutMs === 'number' && timeoutMs > 0) {
        timeoutTimer = setTimeout(() => {
          timeoutTimer = null;
          if (settled) return;
          terminate(false);
          finish(
            createCodedError(
              `agy ${taskKind} timed out after ${timeoutMs}ms`,
              'TIMEOUT',
              { timeoutMs }
            )
          );
        }, timeoutMs);
        if (typeof timeoutTimer.unref === 'function') {
          timeoutTimer.unref();
        }
      }

      child.once('error', (err) => {
        markExited();
        finish(
          createCodedError(
            `agy process error (${binPath}): ${err instanceof Error ? err.message : String(err)}`,
            (err && err.code) || 'SPAWN_ERROR',
            { cause: err }
          )
        );
      });

      child.once('exit', () => {
        markExited();
      });

      child.once('close', (code, signal) => {
        markExited();
        const elapsedMs = Date.now() - startedAt;
        finish(null, {
          binPath,
          cwd,
          code,
          signal,
          stdout,
          stderr,
          elapsedMs,
        });
      });
    });
  }

  /**
   * Fetch available models via `agy models` and update the in-memory cache.
   */
  async listModels(options = {}) {
    if (this._disposed) {
      throw createCodedError('PetAgyClient has been disposed', 'CLIENT_DISPOSED');
    }

    if (options.useCache && this._modelsCache.status === 'ready') {
      return this.getCachedModels().models;
    }

    if (this._activeModelsPromise) {
      return this._activeModelsPromise;
    }

    const timeoutMs =
      typeof options.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : this._modelsTimeoutMs;

    this._modelsCache.status = 'loading';
    this._modelsCache.error = null;
    this._modelsCache.errorCode = null;
    this._modelsCache.errorMeta = null;

    const runPromise = (async () => {
      const binPath = this.resolveBinaryPath();
      let currentModelsTask = null;
      try {
        const result = await this._runProcess(['models'], {
          timeoutMs,
          taskKind: 'models',
          onTaskCreated: (task) => {
            currentModelsTask = task;
            this._activeModelsTask = task;
          },
        });

        if (result.code !== 0) {
          const detail = result.stderr.trim() || `agy models exited with code ${result.code}`;
          throw createCodedError(detail, 'AGY_EXIT_ERROR', {
            exitCode: result.code,
            signal: result.signal,
            stderr: result.stderr,
          });
        }

        const models = parseModelsOutput(result.stdout);
        this._modelsCache = {
          status: 'ready',
          models,
          error: null,
          errorCode: null,
          errorMeta: null,
          updatedAt: Date.now(),
        };
        this._log(
          `agy models ok bin=${result.binPath} count=${models.length} elapsedMs=${result.elapsedMs}`
        );
        return models.map((item) => ({ id: item.id, label: item.label }));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const errorCode = err && typeof err.code === 'string' ? err.code : null;
        const meta = {};
        if (err && typeof err.exitCode === 'number' && Number.isFinite(err.exitCode)) {
          meta.exitCode = err.exitCode;
        }
        if (err && typeof err.signal === 'string' && err.signal) {
          meta.signal = err.signal;
        }
        if (err && typeof err.status === 'string' && err.status) {
          meta.status = err.status;
        }
        if (err && typeof err.stderr === 'string') {
          meta.stderr = err.stderr;
        }
        if (err && typeof err.timeoutMs === 'number' && Number.isFinite(err.timeoutMs)) {
          meta.timeoutMs = err.timeoutMs;
        }
        this._modelsCache = {
          status: 'error',
          models: this._modelsCache.models,
          error: message,
          errorCode,
          errorMeta: Object.keys(meta).length > 0 ? meta : null,
          updatedAt: this._modelsCache.updatedAt,
        };
        this._log(
          `agy models error bin=${binPath} code=${(err && err.code) || 'UNKNOWN'} error=${message}`
        );
        throw err;
      } finally {
        if (this._activeModelsTask === currentModelsTask) {
          this._activeModelsTask = null;
        }
        if (this._activeModelsPromise === runPromise) {
          this._activeModelsPromise = null;
        }
      }
    })();

    this._activeModelsPromise = runPromise;
    return runPromise;
  }

  /**
   * Send a chat prompt to `agy` non-interactively and maintain per-character conversation continuity.
   */
  async sendMessage(prompt, options = {}) {
    if (this._disposed) {
      throw createCodedError('PetAgyClient has been disposed', 'CLIENT_DISPOSED');
    }

    if (typeof prompt !== 'string' || !prompt.trim()) {
      throw createCodedError('Prompt must be a non-empty string', 'INVALID_PROMPT');
    }

    if (this._activeChatTask) {
      throw createCodedError('An agy message request is already in progress', 'BUSY');
    }

    const opts = isPlainObject(options) ? options : {};
    const characterId = normalizeCharacterKey(opts.characterId);
    const characterName = typeof opts.characterName === 'string' ? opts.characterName : '';
    const model = typeof opts.model === 'string' && opts.model.trim() ? opts.model.trim() : null;
    const explicitEffort =
      typeof opts.effort === 'string' && opts.effort.trim() ? opts.effort.trim() : null;
    const effectiveEffort = explicitEffort || (model ? null : 'low');
    const timeoutMs =
      typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0
        ? opts.timeoutMs
        : this._defaultTimeoutMs;
    const useJsonSchema = opts.useJsonSchema !== false;
    const personaObj = isPlainObject(opts.persona) ? opts.persona : null;
    const presetId =
      personaObj && typeof personaObj.presetId === 'string'
        ? personaObj.presetId
        : opts.presetId;
    const customInstruction =
      personaObj && typeof personaObj.customInstruction === 'string'
        ? personaObj.customInstruction
        : opts.customInstruction;
    const appearance =
      typeof opts.appearance === 'string'
        ? opts.appearance
        : personaObj && typeof personaObj.appearance === 'string'
          ? personaObj.appearance
          : '';

    const conversationId = this.getConversationId(characterId);
    const isInitialTurn = !conversationId;
    const effectivePrompt = isInitialTurn
      ? buildInitialTurnPrompt({
          characterId,
          characterName,
          presetId,
          appearance,
          customInstruction,
          locale: opts.locale,
          userMessage: prompt,
        })
      : prompt;
    const schemaJson = useJsonSchema ? JSON.stringify(getResponseJsonSchema()) : null;

    const buildChatArgs = (includeSchema) => {
      const args = [
        '-p',
        effectivePrompt,
        '--output-format',
        'json',
        '--sandbox',
        '--disable-slash-commands',
      ];
      if (includeSchema && schemaJson) {
        args.push('--json-schema', schemaJson);
      }
      if (effectiveEffort) {
        args.push('--effort', effectiveEffort);
      }
      if (model) {
        args.push('--model', model);
      }
      if (conversationId) {
        args.push('--conversation', conversationId);
      }
      return args;
    };

    const binPath = this.resolveBinaryPath();
    this._log(
      `agy chat start bin=${binPath} characterId=${characterId} model=${
        model || 'default'
      } isInitialTurn=${isInitialTurn} hasConversation=${Boolean(
        conversationId
      )} useJsonSchema=${useJsonSchema} promptChars=${prompt.length}`
    );

    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    const minRetryRemainingMs = Math.max(
      1,
      Math.min(MIN_RETRY_REMAINING_TIMEOUT_MS, Math.floor(timeoutMs * 0.25))
    );

    const chatSession = {
      kind: 'chat',
      cancelled: false,
      cancelReason: null,
      currentProcessTask: null,
      cancel(reason = 'agy request cancelled') {
        this.cancelled = true;
        this.cancelReason = reason;
        if (this.currentProcessTask) {
          this.currentProcessTask.cancel(reason);
        }
      },
    };
    this._activeChatTask = chatSession;

    const executeAttempt = async (includeSchema, attemptTimeoutMs) => {
      if (chatSession.cancelled || this._disposed) {
        throw createCodedError(
          chatSession.cancelReason ||
            (this._disposed ? 'agy client disposed' : 'agy request cancelled'),
          'CANCELLED'
        );
      }

      let attemptTask = null;
      try {
        const result = await this._runProcess(buildChatArgs(includeSchema), {
          timeoutMs: attemptTimeoutMs,
          taskKind: 'chat',
          onTaskCreated: (task) => {
            attemptTask = task;
            chatSession.currentProcessTask = task;
            if (chatSession.cancelled) {
              task.cancel(chatSession.cancelReason || 'agy request cancelled');
            }
          },
        });

        if (result.code !== 0) {
          // Attempt to parse JSON error payload if agy emitted structured status error before non-zero exit
          if (result.stdout && result.stdout.trim()) {
            try {
              parseChatJsonOutput(result.stdout);
            } catch (parsedErr) {
              if (parsedErr && parsedErr.code === 'AGY_STATUS_ERROR') {
                if (typeof parsedErr.stderr !== 'string') {
                  parsedErr.stderr = result.stderr;
                }
                throw parsedErr;
              }
            }
          }
          const detail =
            result.stderr.trim() ||
            `agy exited with code ${result.code}${
              result.signal ? ` (signal ${result.signal})` : ''
            }`;
          throw createCodedError(detail, 'AGY_EXIT_ERROR', {
            exitCode: result.code,
            signal: result.signal,
            stderr: result.stderr,
          });
        }

        const parsed = parseChatJsonOutput(result.stdout);
        return { result, parsed };
      } finally {
        if (chatSession.currentProcessTask === attemptTask) {
          chatSession.currentProcessTask = null;
        }
      }
    };

    try {
      let attemptOutcome;
      let retriedWithoutSchema = false;

      try {
        attemptOutcome = await executeAttempt(useJsonSchema, timeoutMs);
      } catch (firstErr) {
        const canRetryWithoutSchema =
          useJsonSchema &&
          !chatSession.cancelled &&
          !this._disposed &&
          isJsonSchemaUnsupportedError(firstErr);

        if (!canRetryWithoutSchema) {
          throw firstErr;
        }

        const remainingMs = deadline - Date.now();
        if (remainingMs < minRetryRemainingMs) {
          this._log(
            `agy chat schema-retry skipped characterId=${characterId} model=${
              model || 'default'
            } remainingMs=${remainingMs}`
          );
          throw firstErr;
        }

        retriedWithoutSchema = true;
        this._log(
          `agy chat schema-retry start characterId=${characterId} model=${
            model || 'default'
          } remainingMs=${remainingMs}`
        );
        attemptOutcome = await executeAttempt(false, remainingMs);
      }

      const { result, parsed } = attemptOutcome;
      if (parsed.conversationId) {
        this._conversationIds.set(characterId, parsed.conversationId);
      }
      const totalElapsedMs = Date.now() - startedAt;

      this._log(
        `agy chat ok bin=${result.binPath} characterId=${characterId} model=${
          model || 'default'
        } status=${parsed.status} structured=${parsed.structured} emotion=${
          parsed.emotion
        } intensity=${parsed.intensity ?? 'n/a'} retriedWithoutSchema=${
          retriedWithoutSchema
        } elapsedMs=${totalElapsedMs} durationSec=${
          parsed.durationSeconds ?? 'n/a'
        } turns=${parsed.numTurns ?? 'n/a'} responseChars=${parsed.reply.length}`
      );

      return {
        conversationId: this.getConversationId(characterId),
        characterId,
        status: parsed.status,
        reply: parsed.reply,
        response: parsed.reply,
        emotion: parsed.emotion,
        intensity: parsed.intensity,
        structured: parsed.structured,
        durationSeconds: parsed.durationSeconds,
        numTurns: parsed.numTurns,
        model,
        elapsedMs: totalElapsedMs,
        retriedWithoutSchema,
      };
    } catch (err) {
      const elapsedMs = Date.now() - startedAt;
      const message = err instanceof Error ? err.message : String(err);
      this._log(
        `agy chat error bin=${binPath} characterId=${characterId} model=${
          model || 'default'
        } code=${(err && err.code) || 'UNKNOWN'} elapsedMs=${elapsedMs} error=${message}`
      );
      throw err;
    } finally {
      if (this._activeChatTask === chatSession) {
        this._activeChatTask = null;
      }
    }
  }

  /**
   * Generate a concise appearance summary from a local character image (e.g. master.png)
   * using a stateless, one-shot sandboxed `agy` invocation (never pollutes chat conversation_id).
   */
  async generateAppearanceFromImage(imagePath, options = {}) {
    if (this._disposed) {
      throw createCodedError('PetAgyClient has been disposed', 'CLIENT_DISPOSED');
    }

    if (typeof imagePath !== 'string' || !imagePath.trim()) {
      throw createCodedError('Image path must be a non-empty string', 'IMAGE_NOT_FOUND');
    }

    const resolvedImagePath = path.resolve(imagePath.trim());
    if (!safeExists(this._existsSync, resolvedImagePath)) {
      throw createCodedError(`Image file not found: ${resolvedImagePath}`, 'IMAGE_NOT_FOUND');
    }

    if (this._activeAppearanceTask) {
      throw createCodedError('An appearance generation request is already in progress', 'BUSY');
    }

    const opts = isPlainObject(options) ? options : {};
    const characterId = normalizeCharacterKey(opts.characterId);
    const characterName = typeof opts.characterName === 'string' ? opts.characterName : '';
    const model = typeof opts.model === 'string' && opts.model.trim() ? opts.model.trim() : null;
    const explicitEffort =
      typeof opts.effort === 'string' && opts.effort.trim() ? opts.effort.trim() : null;
    const effectiveEffort = explicitEffort || (model ? null : 'low');
    const timeoutMs =
      typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0
        ? opts.timeoutMs
        : this._appearanceTimeoutMs;
    const useJsonSchema = opts.useJsonSchema !== false;

    const workspaceRoot = this.ensureWorkspaceDir();
    const rawExt = path.extname(resolvedImagePath).toLowerCase();
    const safeExt = SAFE_IMAGE_EXTENSIONS.has(rawExt) ? rawExt : '.png';
    const tmpSubdirName = `.tmp-appearance-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const tmpDir = path.join(workspaceRoot, tmpSubdirName);
    const tmpFileName = `master${safeExt}`;
    const tmpFilePath = path.join(tmpDir, tmpFileName);
    const imageRelativePath = `./${tmpSubdirName}/${tmpFileName}`;

    try {
      this._mkdirSync(tmpDir, { recursive: true });
      this._copyFileSync(resolvedImagePath, tmpFilePath);
    } catch (err) {
      try {
        this._rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
      throw createCodedError(
        `Failed to stage image for appearance generation: ${
          err instanceof Error ? err.message : String(err)
        }`,
        'IMAGE_STAGE_ERROR',
        { cause: err }
      );
    }

    const effectivePrompt = buildAppearanceGenerationPrompt({
      imageRelativePath,
      characterName,
      locale: opts.locale,
    });
    const schemaJson = useJsonSchema ? JSON.stringify(getAppearanceGenerationJsonSchema()) : null;

    const buildArgs = (includeSchema) => {
      const args = [
        '-p',
        effectivePrompt,
        '--output-format',
        'json',
        '--sandbox',
        '--disable-slash-commands',
      ];
      if (includeSchema && schemaJson) {
        args.push('--json-schema', schemaJson);
      }
      if (effectiveEffort) {
        args.push('--effort', effectiveEffort);
      }
      if (model) {
        args.push('--model', model);
      }
      return args;
    };

    const binPath = this.resolveBinaryPath();
    this._log(
      `agy appearance start bin=${binPath} characterId=${characterId} model=${
        model || 'default'
      } useJsonSchema=${useJsonSchema}`
    );

    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    const minRetryRemainingMs = Math.max(
      1,
      Math.min(MIN_RETRY_REMAINING_TIMEOUT_MS, Math.floor(timeoutMs * 0.25))
    );

    const appearanceSession = {
      kind: 'appearance',
      cancelled: false,
      cancelReason: null,
      currentProcessTask: null,
      cancel(reason = 'agy appearance request cancelled') {
        this.cancelled = true;
        this.cancelReason = reason;
        if (this.currentProcessTask) {
          this.currentProcessTask.cancel(reason);
        }
      },
    };
    this._activeAppearanceTask = appearanceSession;

    const executeAttempt = async (includeSchema, attemptTimeoutMs) => {
      if (appearanceSession.cancelled || this._disposed) {
        throw createCodedError(
          appearanceSession.cancelReason ||
            (this._disposed ? 'agy client disposed' : 'agy appearance request cancelled'),
          'CANCELLED'
        );
      }

      let attemptTask = null;
      try {
        const result = await this._runProcess(buildArgs(includeSchema), {
          timeoutMs: attemptTimeoutMs,
          taskKind: 'appearance',
          onTaskCreated: (task) => {
            attemptTask = task;
            appearanceSession.currentProcessTask = task;
            if (appearanceSession.cancelled) {
              task.cancel(appearanceSession.cancelReason || 'agy appearance request cancelled');
            }
          },
        });

        if (result.code !== 0) {
          if (result.stdout && result.stdout.trim()) {
            try {
              parseAppearanceJsonOutput(result.stdout);
            } catch (parsedErr) {
              if (parsedErr && parsedErr.code === 'AGY_STATUS_ERROR') {
                if (typeof parsedErr.stderr !== 'string') {
                  parsedErr.stderr = result.stderr;
                }
                throw parsedErr;
              }
            }
          }
          const detail =
            result.stderr.trim() ||
            `agy exited with code ${result.code}${
              result.signal ? ` (signal ${result.signal})` : ''
            }`;
          throw createCodedError(detail, 'AGY_EXIT_ERROR', {
            exitCode: result.code,
            signal: result.signal,
            stderr: result.stderr,
          });
        }

        const parsed = parseAppearanceJsonOutput(result.stdout);
        return { result, parsed };
      } finally {
        if (appearanceSession.currentProcessTask === attemptTask) {
          appearanceSession.currentProcessTask = null;
        }
      }
    };

    try {
      let attemptOutcome;
      let retriedWithoutSchema = false;

      try {
        attemptOutcome = await executeAttempt(useJsonSchema, timeoutMs);
      } catch (firstErr) {
        const canRetryWithoutSchema =
          useJsonSchema &&
          !appearanceSession.cancelled &&
          !this._disposed &&
          isJsonSchemaUnsupportedError(firstErr);

        if (!canRetryWithoutSchema) {
          throw firstErr;
        }

        const remainingMs = deadline - Date.now();
        if (remainingMs < minRetryRemainingMs) {
          throw firstErr;
        }

        retriedWithoutSchema = true;
        attemptOutcome = await executeAttempt(false, remainingMs);
      }

      const { result, parsed } = attemptOutcome;
      const totalElapsedMs = Date.now() - startedAt;
      this._log(
        `agy appearance ok bin=${result.binPath} characterId=${characterId} model=${
          model || 'default'
        } structured=${parsed.structured} retriedWithoutSchema=${retriedWithoutSchema} elapsedMs=${totalElapsedMs} appearanceChars=${Array.from(parsed.appearance).length}`
      );

      return {
        characterId,
        status: parsed.status,
        appearance: parsed.appearance,
        structured: parsed.structured,
        durationSeconds: parsed.durationSeconds,
        model,
        elapsedMs: totalElapsedMs,
        retriedWithoutSchema,
      };
    } catch (err) {
      const elapsedMs = Date.now() - startedAt;
      const message = err instanceof Error ? err.message : String(err);
      this._log(
        `agy appearance error bin=${binPath} characterId=${characterId} model=${
          model || 'default'
        } code=${(err && err.code) || 'UNKNOWN'} elapsedMs=${elapsedMs} error=${message}`
      );
      throw err;
    } finally {
      if (this._activeAppearanceTask === appearanceSession) {
        this._activeAppearanceTask = null;
      }
      try {
        this._rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore temp file cleanup failures
      }
    }
  }

  cancelCurrent() {
    if (!this._activeChatTask) return false;
    const task = this._activeChatTask;
    this._activeChatTask = null;
    this._log('agy chat cancel requested');
    task.cancel('agy request cancelled');
    return true;
  }

  dispose() {
    const wasDisposed = this._disposed;
    this._disposed = true;

    if (this._activeChatTask) {
      const chatTask = this._activeChatTask;
      this._activeChatTask = null;
      chatTask.cancel('agy client disposed');
    }

    if (this._activeAppearanceTask) {
      const appearanceTask = this._activeAppearanceTask;
      this._activeAppearanceTask = null;
      appearanceTask.cancel('agy client disposed');
    }

    if (this._activeModelsTask) {
      const modelsTask = this._activeModelsTask;
      this._activeModelsTask = null;
      modelsTask.cancel('agy client disposed');
    }

    for (const terminate of Array.from(this._trackedTerminations)) {
      terminate(false);
    }

    if (!wasDisposed) {
      this._log('agy client disposed');
    }
  }
}

function createPetAgyClient(options) {
  return new PetAgyClient(options);
}

module.exports = {
  DEFAULT_MAC_AGY_PATH,
  FALLBACK_AGY_COMMAND,
  PET_CHAT_WORKSPACE_DIRNAME,
  DEFAULT_CHAT_TIMEOUT_MS,
  DEFAULT_APPEARANCE_TIMEOUT_MS,
  DEFAULT_MODELS_TIMEOUT_MS,
  DEFAULT_KILL_GRACE_MS,
  resolveAgyBinaryPath,
  parseModelsOutput,
  normalizeIntensity,
  parseStructuredReply,
  isJsonSchemaUnsupportedError,
  parseChatJsonOutput,
  parseAppearanceJsonOutput,
  PetAgyClient,
  createPetAgyClient,
};
