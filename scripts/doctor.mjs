#!/usr/bin/env node
import { execFileSync as nodeExecFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveBrowserExecutable } from './browserResolver.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

export const MIN_NODE_MAJOR = 22;
export const RECOMMENDED_NODE_MINOR = 18;
export const CORE_PACKAGES = [
  'vite',
  'typescript',
  'react',
  'react-dom',
  'playwright-core',
  'pngjs',
  'ws',
];
export const DEFAULT_MAC_AGY_PATH = '/Applications/Gemini.app/Contents/Helpers/agy';
export const MAC_PLIST_BUDDY_PATH = '/usr/libexec/PlistBuddy';

const COPY = {
  en: {
    title: '2D Rig Companion — Environment Doctor',
    envLabel: 'Environment',
    repoLabel: 'Repository ',
    checksHeading: 'Checks:',
    summaryLabel: 'Summary',
    exitCodeLabel: 'exit code',
    fixPrefix: 'Fix',
    nextPrefix: 'Next',
    notePrefix: 'Note',
    actionRequiredHeading: 'Action Required (FAIL):',
    nextStepsHeading: 'Recommended Next Steps:',
    helpText: [
      'Usage: npm run doctor [-- [options]]',
      '',
      'Diagnose local prerequisites for 2D Rig Companion (Node.js, dependencies,',
      'Electron, production build, character packs, MediaPipe assets, Chrome/Chromium',
      'for CLI QA, optional agy CLI, and macOS packaging/input prerequisites).',
      '',
      'Options:',
      '  --lang=en|ja   Force output language (default: auto-detected from LC_ALL/LC_MESSAGES/LANG)',
      '  --json         Output machine-readable JSON (keys, id, and status are always English)',
      '  --strict       Exit with code 1 if any WARN is reported (default: fail only on FAIL)',
      '  --no-color     Disable ANSI color styling',
      '  -h, --help     Show this help message',
    ].join('\n'),
    labels: {
      node: 'Node.js',
      npm: 'npm',
      dependencies: 'Dependencies',
      electron: 'Electron',
      dist: 'Production Build',
      'character-packs': 'Character Packs',
      mediapipe: 'MediaPipe Assets',
      'tts-models': 'TTS Models (chibi-tts)',
      'qa-browser': 'QA Browser (Chrome)',
      'agy-cli': 'Antigravity CLI',
      'macos-build-tools': 'macOS Build Tools',
      'macos-koffi': 'macOS Global Input',
      'macos-permissions': 'macOS Permissions',
    },
  },
  ja: {
    title: '2D Rig Companion — 環境診断 (Doctor)',
    envLabel: '実行環境  ',
    repoLabel: 'リポジトリ',
    checksHeading: 'チェック結果:',
    summaryLabel: 'サマリー',
    exitCodeLabel: '終了コード',
    fixPrefix: '対処',
    nextPrefix: '次の一手',
    notePrefix: '補足',
    actionRequiredHeading: '要対応 (FAIL):',
    nextStepsHeading: 'おすすめの次のステップ:',
    helpText: [
      '使い方: npm run doctor [-- [オプション]]',
      '',
      '2D Rig Companion のローカル動作環境（Node.js、依存パッケージ、Electron、',
      'dist/ ビルド、キャラクターパック、MediaPipe 資産、CLI QA 用 Chrome/Chromium、',
      '任意 agy CLI、macOS ビルド／入力連動要件）を一括診断します。',
      '',
      'オプション:',
      '  --lang=ja|en   出力言語を指定（既定: LC_ALL / LC_MESSAGES / LANG から自動判定）',
      '  --json         機械可読な JSON を出力（キー・id・status は常に英語固定）',
      '  --strict       WARN が 1 件以上ある場合も終了コード 1 で終了（既定: FAIL のみ 1）',
      '  --no-color     ANSI カラー出力を無効化',
      '  -h, --help     このヘルプを表示',
    ].join('\n'),
    labels: {
      node: 'Node.js',
      npm: 'npm',
      dependencies: '依存パッケージ',
      electron: 'Electron バイナリ',
      dist: 'ビルド成果物 (dist/)',
      'character-packs': 'キャラクターパック',
      mediapipe: 'MediaPipe 資産',
      'tts-models': 'TTS モデル資産',
      'qa-browser': 'QA ブラウザ (Chrome)',
      'agy-cli': 'Antigravity CLI (agy)',
      'macos-build-tools': 'macOS ビルドツール',
      'macos-koffi': 'macOS 打鍵連動 (koffi)',
      'macos-permissions': 'macOS 各種権限',
    },
  },
};

export function parseDoctorArgs(argv = []) {
  const opts = {
    json: false,
    strict: false,
    lang: null,
    noColor: false,
    help: false,
    invalidLang: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '--no-color') {
      opts.noColor = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--lang') {
      const next = (argv[++i] ?? '').trim().toLowerCase();
      if (next === 'ja' || next === 'en') {
        opts.lang = next;
      } else if (next) {
        opts.invalidLang = next;
      }
    } else if (arg.startsWith('--lang=')) {
      const val = arg.slice('--lang='.length).trim().toLowerCase();
      if (val === 'ja' || val === 'en') {
        opts.lang = val;
      } else if (val) {
        opts.invalidLang = val;
      }
    }
  }

  return opts;
}

const NON_LANGUAGE_LOCALE_RE = /^(?:c|posix|utf-?8|us-?ascii|ascii|iso[-_]?\d+.*)$/i;

export function parseLocaleLanguageTag(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Strip encoding/modifier suffixes (e.g. ".UTF-8", "@euro")
  const base = trimmed.split(/[.@]/)[0].trim();
  if (!base || NON_LANGUAGE_LOCALE_RE.test(base)) return null;

  const primary = base.split(/[-_]/)[0].toLowerCase();
  if (!/^[a-z]{2,3}$/.test(primary) || primary === 'utf') return null;
  return primary;
}

export function parseMacAppleLanguagesOutput(raw) {
  if (typeof raw !== 'string') return null;
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const cleaned = line
      .trim()
      .replace(/^[(),\s]+|[(),\s]+$/g, '')
      .replace(/^["']|["']$/g, '')
      .trim();
    if (!cleaned) continue;
    if (parseLocaleLanguageTag(cleaned)) {
      return cleaned;
    }
  }
  return null;
}

export function detectMacSystemLocale({ execFileSync = nodeExecFileSync } = {}) {
  try {
    const out = execFileSync('defaults', ['read', '-g', 'AppleLanguages'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 1000,
    });
    const first = parseMacAppleLanguagesOutput(String(out || ''));
    if (first) return first;
  } catch {
    // Ignore errors/timeouts and try AppleLocale below
  }

  try {
    const out = execFileSync('defaults', ['read', '-g', 'AppleLocale'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 1000,
    });
    const trimmed = String(out || '').trim();
    if (parseLocaleLanguageTag(trimmed)) {
      return trimmed;
    }
  } catch {
    // Ignore errors/timeouts
  }

  return null;
}

export function detectIntlLocale() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || null;
  } catch {
    return null;
  }
}

export function resolveDoctorLang({
  langArg = null,
  env = process.env,
  platform = process.platform,
  execFileSync = nodeExecFileSync,
  getMacSystemLocale,
  getIntlLocale,
} = {}) {
  if (langArg === 'ja' || langArg === 'en') {
    return langArg;
  }

  const localeCandidates = [env?.LC_ALL, env?.LC_MESSAGES, env?.LANG];
  for (const candidate of localeCandidates) {
    const tag = parseLocaleLanguageTag(candidate);
    if (tag) {
      return tag === 'ja' ? 'ja' : 'en';
    }
  }

  if (platform === 'darwin') {
    const macLocale =
      typeof getMacSystemLocale === 'function'
        ? getMacSystemLocale()
        : detectMacSystemLocale({ execFileSync });
    const macTag = parseLocaleLanguageTag(macLocale);
    if (macTag) {
      return macTag === 'ja' ? 'ja' : 'en';
    }
  }

  const intlLocale = typeof getIntlLocale === 'function' ? getIntlLocale() : detectIntlLocale();
  const intlTag = parseLocaleLanguageTag(intlLocale);
  if (intlTag === 'ja') {
    return 'ja';
  }

  return 'en';
}

export function parseNodeVersion(versionString) {
  const cleaned = String(versionString || '').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return {
    raw: `v${cleaned}`,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function isRegularFileSafe(targetPath, existsSync, statSync) {
  if (typeof targetPath !== 'string' || !targetPath) return false;
  try {
    return Boolean(existsSync(targetPath) && statSync(targetPath).isFile());
  } catch {
    return false;
  }
}

function isDirectorySafe(targetPath, existsSync, statSync) {
  if (typeof targetPath !== 'string' || !targetPath) return false;
  try {
    return Boolean(existsSync(targetPath) && statSync(targetPath).isDirectory());
  } catch {
    return false;
  }
}

export function findExecutableOnPath(
  commandName,
  {
    env = process.env,
    platform = process.platform,
    existsSync = fs.existsSync,
    statSync = fs.statSync,
    extraDirs = [],
  } = {}
) {
  if (!commandName) return null;
  const pathKey = platform === 'win32' ? Object.keys(env || {}).find((k) => k.toLowerCase() === 'path') || 'PATH' : 'PATH';
  const rawPath = (env && env[pathKey]) || '';
  const delimiter = platform === 'win32' ? ';' : ':';
  const dirs = [
    ...rawPath
      .split(delimiter)
      .map((d) => d.trim().replace(/^"|"$/g, ''))
      .filter(Boolean),
    ...extraDirs,
  ];

  const extensions =
    platform === 'win32'
      ? (env?.PATHEXT || '.EXE;.CMD;.BAT;.COM')
          .split(';')
          .map((e) => e.trim())
          .filter(Boolean)
      : [''];

  const seenDirs = new Set();
  for (const dir of dirs) {
    if (seenDirs.has(dir)) continue;
    seenDirs.add(dir);

    for (const ext of extensions) {
      const fileName =
        platform === 'win32' && commandName.toLowerCase().endsWith(ext.toLowerCase())
          ? commandName
          : `${commandName}${ext}`;
      const candidate = path.join(dir, fileName);
      if (isRegularFileSafe(candidate, existsSync, statSync)) {
        return candidate;
      }
    }
  }
  return null;
}

function getPlatformElectronRelativePath(platform) {
  switch (platform) {
    case 'darwin':
      return path.join('Electron.app', 'Contents', 'MacOS', 'Electron');
    case 'win32':
      return 'electron.exe';
    case 'linux':
    case 'freebsd':
    case 'openbsd':
      return 'electron';
    default:
      return null;
  }
}

/**
 * Pure-JS Electron binary validator aligned with `server/electronResolver.ts`.
 * Works on any Node.js version without requiring TypeScript stripping or `node_modules`.
 */
export function resolveElectronBinaryForDoctor({
  repoRoot = REPO_ROOT,
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
  readFileSync = fs.readFileSync,
} = {}) {
  const relativePlatformPath = getPlatformElectronRelativePath(platform);
  const overrideDistPath =
    typeof env?.ELECTRON_OVERRIDE_DIST_PATH === 'string' && env.ELECTRON_OVERRIDE_DIST_PATH.trim()
      ? env.ELECTRON_OVERRIDE_DIST_PATH.trim()
      : '';

  const pkgDir = path.join(repoRoot, 'node_modules', 'electron');
  const candidates = [];
  const addCandidate = (p) => {
    if (p && !candidates.includes(p)) candidates.push(p);
  };

  if (existsSync(pkgDir)) {
    let pathTxtEntry = '';
    const pathFile = path.join(pkgDir, 'path.txt');
    if (existsSync(pathFile)) {
      try {
        pathTxtEntry = String(readFileSync(pathFile, 'utf8')).trim();
      } catch {
        pathTxtEntry = '';
      }
    }
    if (overrideDistPath) {
      addCandidate(path.join(overrideDistPath, pathTxtEntry || relativePlatformPath || 'electron'));
    }
    if (pathTxtEntry) {
      addCandidate(path.join(pkgDir, 'dist', pathTxtEntry));
    }
    if (relativePlatformPath) {
      addCandidate(path.join(pkgDir, 'dist', relativePlatformPath));
    }
  }

  if (overrideDistPath && relativePlatformPath) {
    addCandidate(path.join(overrideDistPath, relativePlatformPath));
  }

  let incompleteResult = null;
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;

    if (platform === 'darwin') {
      const normalized = path.normalize(candidate);
      const macOsSegment = `${path.sep}Contents${path.sep}MacOS${path.sep}`;
      const idx = normalized.lastIndexOf(macOsSegment);
      if (idx !== -1) {
        const contentsDir = path.join(normalized.slice(0, idx), 'Contents');
        const infoPlist = path.join(contentsDir, 'Info.plist');
        const frameworkBin = path.join(
          contentsDir,
          'Frameworks',
          'Electron Framework.framework',
          'Electron Framework'
        );
        const missing = [];
        if (!existsSync(infoPlist)) missing.push('Contents/Info.plist');
        if (!existsSync(frameworkBin)) {
          missing.push('Contents/Frameworks/Electron Framework.framework/Electron Framework');
        }
        if (missing.length > 0) {
          if (!incompleteResult) {
            incompleteResult = {
              ok: false,
              code: 'ELECTRON_INCOMPLETE_INSTALL',
              binaryPath: candidate,
              missing,
            };
          }
          continue;
        }
      }
    }

    return { ok: true, code: 'OK', binaryPath: candidate };
  }

  if (incompleteResult) {
    return incompleteResult;
  }

  return { ok: false, code: 'ELECTRON_NOT_INSTALLED', binaryPath: null, missing: [] };
}

/**
 * Resolve `agy` CLI path aligned with `electron/petAgyClient.cjs`:
 * 1. `PET_AGY_PATH` env var
 * 2. `/Applications/Gemini.app/Contents/Helpers/agy`
 * 3. `agy` on `PATH`
 */
export function resolveAgyBinaryForDoctor({
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
  statSync = fs.statSync,
} = {}) {
  const envPath = typeof env?.PET_AGY_PATH === 'string' ? env.PET_AGY_PATH.trim() : '';
  if (envPath) {
    if (isRegularFileSafe(envPath, existsSync, statSync)) {
      return { ok: true, source: 'PET_AGY_PATH', binaryPath: envPath, invalidEnvPath: null };
    }
    return { ok: false, source: 'PET_AGY_PATH', binaryPath: null, invalidEnvPath: envPath };
  }

  if (isRegularFileSafe(DEFAULT_MAC_AGY_PATH, existsSync, statSync)) {
    return {
      ok: true,
      source: 'default-mac-path',
      binaryPath: DEFAULT_MAC_AGY_PATH,
      invalidEnvPath: null,
    };
  }

  const onPath = findExecutableOnPath('agy', { env, platform, existsSync, statSync });
  if (onPath) {
    return { ok: true, source: 'PATH', binaryPath: onPath, invalidEnvPath: null };
  }

  return { ok: false, source: 'none', binaryPath: null, invalidEnvPath: null };
}

function scanCharacterPacks({ repoRoot, existsSync, readdirSync, readFileSync }) {
  const charsDir = path.join(repoRoot, 'src', 'characters');
  if (!existsSync(charsDir)) {
    return { packIds: [], validPacks: [], issues: [], expectedDistRigs: [] };
  }

  let entries = [];
  try {
    entries = readdirSync(charsDir, { withFileTypes: true });
  } catch {
    return { packIds: [], validPacks: [], issues: [], expectedDistRigs: [] };
  }

  const packIds = entries
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const validPacks = [];
  const issues = [];
  const expectedDistRigs = [];

  for (const id of packIds) {
    const packJsonPath = path.join(charsDir, id, 'pack.json');
    if (!existsSync(packJsonPath)) {
      issues.push(`${id}: missing src/characters/${id}/pack.json`);
      continue;
    }

    let pack;
    try {
      pack = JSON.parse(String(readFileSync(packJsonPath, 'utf8')));
    } catch {
      issues.push(`${id}: invalid JSON in src/characters/${id}/pack.json`);
      continue;
    }

    if (pack?.schema !== 1) {
      issues.push(`${id}: pack.json must declare schema: 1`);
    }
    if (typeof pack?.license !== 'string' || pack.license.trim().length === 0) {
      issues.push(`${id}: pack.json missing non-empty license`);
    }

    const assetBaseRel = String(pack?.assetBase || `./characters/${id}`)
      .replace(/^\.\//, '')
      .replace(/\/+$/, '');
    const rigFile = typeof pack?.rig === 'string' && pack.rig.length > 0 ? pack.rig : 'rig.json';
    const rigPath = path.join(repoRoot, 'public', assetBaseRel, rigFile);
    expectedDistRigs.push({
      id,
      distRigPath: path.join(repoRoot, 'dist', assetBaseRel, rigFile),
    });

    if (!existsSync(rigPath)) {
      issues.push(`${id}: missing public/${assetBaseRel}/${rigFile}`);
      continue;
    }

    let rig;
    try {
      rig = JSON.parse(String(readFileSync(rigPath, 'utf8')));
    } catch {
      issues.push(`${id}: invalid JSON in public/${assetBaseRel}/${rigFile}`);
      continue;
    }

    if (assetBaseRel.startsWith('characters/') && rig?.schema !== 2) {
      issues.push(`${id}: rig.json must declare schema: 2`);
    }
    if (!Array.isArray(rig?.parts)) {
      issues.push(`${id}: rig.json missing parts array`);
    }

    if (!issues.some((msg) => msg.startsWith(`${id}:`))) {
      validPacks.push(id);
    }
  }

  return { packIds, validPacks, issues, expectedDistRigs };
}

async function resolveDefaultPlaywrightExecutablePath(repoRoot, existsSync) {
  const pwPkg = path.join(repoRoot, 'node_modules', 'playwright-core', 'package.json');
  if (!existsSync(pwPkg)) {
    return null;
  }
  try {
    const mod = await import('playwright-core');
    return typeof mod?.chromium?.executablePath === 'function'
      ? mod.chromium.executablePath()
      : null;
  } catch {
    return null;
  }
}

function toDisplayPath(targetPath, repoRoot) {
  if (!targetPath) return '';
  const rel = path.relative(repoRoot, targetPath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel;
  }
  return targetPath;
}

export async function runDoctor(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || REPO_ROOT);
  const cwd = path.resolve(options.cwd || repoRoot);
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const env = options.env || process.env;
  const nodeVersionStr = options.nodeVersion || process.versions.node;
  const strict = Boolean(options.strict);
  const existsSync = options.existsSync || fs.existsSync;
  const statSync = options.statSync || fs.statSync;
  const readdirSync = options.readdirSync || fs.readdirSync;
  const readFileSync = options.readFileSync || fs.readFileSync;
  const execFileSync = options.execFileSync || nodeExecFileSync;
  const now = options.now || (() => new Date().toISOString());

  const lang = resolveDoctorLang({
    langArg: options.lang || null,
    env,
    platform,
    execFileSync,
    getMacSystemLocale: options.getMacSystemLocale,
    getIntlLocale: options.getIntlLocale,
  });
  const copy = COPY[lang];

  const checks = [];
  const pushCheck = (id, status, message, { fix = null, note = null, details = {} } = {}) => {
    checks.push({
      id,
      status,
      label: copy.labels[id] || id,
      message,
      fix,
      note,
      details,
    });
  };

  // 1. Node.js version
  const parsedNode = parseNodeVersion(nodeVersionStr);
  if (!parsedNode) {
    pushCheck(
      'node',
      'FAIL',
      lang === 'ja'
        ? `Node.js バージョンを解析できません (${String(nodeVersionStr)})`
        : `Unable to parse Node.js version (${String(nodeVersionStr)})`,
      {
        fix:
          lang === 'ja'
            ? 'Node.js 22 以上（推奨 22.18+）を導入し、`npm run doctor` を再実行してください'
            : 'Install Node.js 22+ (22.18+ recommended), then re-run `npm run doctor`',
        details: { version: String(nodeVersionStr), minMajor: MIN_NODE_MAJOR },
      }
    );
  } else if (parsedNode.major < MIN_NODE_MAJOR) {
    pushCheck(
      'node',
      'FAIL',
      lang === 'ja'
        ? `${parsedNode.raw} は必須要件（v${MIN_NODE_MAJOR}.0.0 以上）未満です`
        : `${parsedNode.raw} is below the required v${MIN_NODE_MAJOR}.0.0`,
      {
        fix:
          lang === 'ja'
            ? `Node.js ${MIN_NODE_MAJOR}.18 以上へ更新してから \`npm run doctor\` を再実行してください`
            : `Upgrade Node.js to v${MIN_NODE_MAJOR}.${RECOMMENDED_NODE_MINOR}+ (https://nodejs.org/ or nvm/fnm/volta), then re-run \`npm run doctor\``,
        details: {
          version: parsedNode.raw,
          major: parsedNode.major,
          minor: parsedNode.minor,
          minMajor: MIN_NODE_MAJOR,
          recommended: `>=${MIN_NODE_MAJOR}.${RECOMMENDED_NODE_MINOR}.0`,
        },
      }
    );
  } else if (parsedNode.major === MIN_NODE_MAJOR && parsedNode.minor < RECOMMENDED_NODE_MINOR) {
    pushCheck(
      'node',
      'WARN',
      lang === 'ja'
        ? `${parsedNode.raw}（必須 >=22.0.0 は満たしますが、test:pet の TS 実行には v22.18+ 推奨）`
        : `${parsedNode.raw} (meets >=22.0.0, but v22.18+ is recommended for unflagged TS imports in npm run test:pet)`,
      {
        fix:
          lang === 'ja'
            ? 'Node.js 22.18+ へ更新することを推奨します'
            : 'Upgrade to Node.js 22.18+ for full `npm run test:pet` compatibility',
        details: {
          version: parsedNode.raw,
          major: parsedNode.major,
          minor: parsedNode.minor,
          minMajor: MIN_NODE_MAJOR,
          recommended: `>=${MIN_NODE_MAJOR}.${RECOMMENDED_NODE_MINOR}.0`,
        },
      }
    );
  } else {
    pushCheck(
      'node',
      'OK',
      lang === 'ja'
        ? `${parsedNode.raw}（要件 >=22.0.0 / 推奨 >=22.18.0）`
        : `${parsedNode.raw} (requires >=22.0.0, recommended >=22.18.0)`,
      {
        details: {
          version: parsedNode.raw,
          major: parsedNode.major,
          minor: parsedNode.minor,
        },
      }
    );
  }

  // 2. npm CLI
  let detectedNpmVersion = null;
  if (typeof options.npmVersion === 'string') {
    detectedNpmVersion = options.npmVersion.trim() || null;
  } else {
    const npmBin = platform === 'win32' ? 'npm.cmd' : 'npm';
    try {
      const out = execFileSync(npmBin, ['-v'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 5000,
      });
      const trimmed = String(out || '').trim();
      if (trimmed) detectedNpmVersion = trimmed;
    } catch {
      detectedNpmVersion = null;
    }
  }

  if (detectedNpmVersion) {
    pushCheck('npm', 'OK', `v${detectedNpmVersion.replace(/^v/i, '')}`, {
      details: { version: detectedNpmVersion.replace(/^v/i, '') },
    });
  } else {
    pushCheck(
      'npm',
      'FAIL',
      lang === 'ja' ? 'npm コマンドが見つからないか実行できません' : 'npm CLI not found or failed to execute',
      {
        fix:
          lang === 'ja'
            ? 'Node.js（npm 同梱）を再インストールし、PATH を確認してください'
            : 'Reinstall Node.js (with npm) and verify npm is on your PATH',
        details: { version: null },
      }
    );
  }

  // 3. Core dependencies (node_modules)
  const nodeModulesDir = path.join(repoRoot, 'node_modules');
  const hasNodeModules = isDirectorySafe(nodeModulesDir, existsSync, statSync);
  const missingPackages = hasNodeModules
    ? CORE_PACKAGES.filter(
        (pkg) => !existsSync(path.join(nodeModulesDir, pkg, 'package.json'))
      )
    : [...CORE_PACKAGES];

  if (!hasNodeModules) {
    pushCheck(
      'dependencies',
      'FAIL',
      lang === 'ja' ? 'node_modules/ が見つかりません' : 'node_modules/ not found',
      {
        fix: 'npm install',
        details: { hasNodeModules: false, missingPackages },
      }
    );
  } else if (missingPackages.length > 0) {
    pushCheck(
      'dependencies',
      'FAIL',
      lang === 'ja'
        ? `必須パッケージが不足しています: ${missingPackages.join(', ')}`
        : `Missing required packages in node_modules: ${missingPackages.join(', ')}`,
      {
        fix: 'npm install',
        details: { hasNodeModules: true, missingPackages },
      }
    );
  } else {
    pushCheck(
      'dependencies',
      'OK',
      lang === 'ja'
        ? `node_modules 導入済み（${CORE_PACKAGES.join(', ')}）`
        : `node_modules installed (${CORE_PACKAGES.join(', ')})`,
      {
        details: { hasNodeModules: true, missingPackages: [] },
      }
    );
  }

  // 4. Electron binary (always WARN when missing/incomplete per optionalDependencies policy)
  const electronRes = resolveElectronBinaryForDoctor({
    repoRoot,
    platform,
    env,
    existsSync,
    readFileSync,
  });
  if (electronRes.ok) {
    const shownPath = toDisplayPath(electronRes.binaryPath, repoRoot);
    pushCheck(
      'electron',
      'OK',
      lang === 'ja' ? `利用可能 (${shownPath})` : `Ready (${shownPath})`,
      {
        details: { code: 'OK', binaryPath: electronRes.binaryPath },
      }
    );
  } else if (electronRes.code === 'ELECTRON_INCOMPLETE_INSTALL') {
    pushCheck(
      'electron',
      'WARN',
      lang === 'ja'
        ? `Electron.app が不完全です（不足: ${electronRes.missing.join(', ')}）`
        : `ELECTRON_INCOMPLETE_INSTALL (missing: ${electronRes.missing.join(', ')})`,
      {
        fix: 'rm -rf node_modules/electron/dist && node node_modules/electron/install.js',
        details: {
          code: electronRes.code,
          binaryPath: electronRes.binaryPath,
          missing: electronRes.missing,
        },
      }
    );
  } else {
    pushCheck(
      'electron',
      'WARN',
      lang === 'ja'
        ? 'Electron バイナリ未導入（Web Studio は動作しますがデスクトップペットは利用不可）'
        : 'ELECTRON_NOT_INSTALLED (Web Studio still works, but Desktop Companion is unavailable)',
      {
        fix: 'npm install',
        details: { code: electronRes.code, binaryPath: null },
      }
    );
  }

  // Pre-scan character packs so `dist` check can verify built pack sync too
  const packScan = scanCharacterPacks({ repoRoot, existsSync, readdirSync, readFileSync });

  // 5. Production build (dist/)
  const distIndexPath = path.join(repoRoot, 'dist', 'index.html');
  const hasDistIndex = existsSync(distIndexPath);
  if (!hasDistIndex) {
    pushCheck(
      'dist',
      'WARN',
      lang === 'ja'
        ? 'dist/index.html が未生成です（npm run qa:pack や build:pet:mac の実行に必要）'
        : 'dist/index.html not found (required for npm run qa:pack and npm run build:pet:mac)',
      {
        fix: 'npm run build',
        details: { hasDistIndex: false, stalePacks: [] },
      }
    );
  } else {
    const stalePacks = packScan.expectedDistRigs
      .filter((entry) => !existsSync(entry.distRigPath))
      .map((entry) => entry.id);

    if (stalePacks.length > 0) {
      pushCheck(
        'dist',
        'WARN',
        lang === 'ja'
          ? `dist/ は存在しますが、配置済みパックが未反映です: ${stalePacks.join(', ')}`
          : `dist/ exists, but built assets are missing for packs: ${stalePacks.join(', ')}`,
        {
          fix: 'npm run build',
          details: { hasDistIndex: true, stalePacks },
        }
      );
    } else {
      pushCheck(
        'dist',
        'OK',
        lang === 'ja'
          ? 'dist/index.html 生成済み（qa:pack / preview / .app ビルド準備完了）'
          : 'dist/index.html ready (ready for qa:pack, preview, and packaging)',
        {
          details: { hasDistIndex: true, stalePacks: [] },
        }
      );
    }
  }

  // 6. Character packs (0 packs is INFO — expected clean repository state)
  if (packScan.packIds.length === 0) {
    pushCheck(
      'character-packs',
      'INFO',
      lang === 'ja'
        ? '0 件（公開リポジトリの初期状態として正常です）'
        : '0 packs installed (expected for a clean repository)',
      {
        note:
          lang === 'ja'
            ? '手元のキャラを配置するには docs/character-pack-guide.ja.md または .agents/skills/create-character-pack/SKILL.md を参照してください'
            : 'Place a local pack via docs/character-pack-guide.md or .agents/skills/create-character-pack/SKILL.md',
        details: { count: 0, packIds: [], issues: [] },
      }
    );
  } else if (packScan.issues.length > 0) {
    pushCheck(
      'character-packs',
      'WARN',
      lang === 'ja'
        ? `${packScan.packIds.length} 件検出しましたが整合性に問題があります（${packScan.issues[0]}）`
        : `${packScan.packIds.length} pack(s) found with integrity issues (${packScan.issues[0]})`,
      {
        fix: 'npm run check:packs',
        details: {
          count: packScan.packIds.length,
          packIds: packScan.packIds,
          issues: packScan.issues,
        },
      }
    );
  } else {
    pushCheck(
      'character-packs',
      'OK',
      lang === 'ja'
        ? `${packScan.packIds.length} 件検出済み (${packScan.packIds.join(', ')})`
        : `${packScan.packIds.length} pack(s) installed (${packScan.packIds.join(', ')})`,
      {
        details: { count: packScan.packIds.length, packIds: packScan.packIds, issues: [] },
      }
    );
  }

  // 7. Bundled MediaPipe offline assets
  const mpModelPath = path.join(repoRoot, 'public', 'mediapipe', 'face_landmarker.task');
  const mpWasmDir = path.join(repoRoot, 'public', 'mediapipe', 'wasm');
  const hasMpModel = isRegularFileSafe(mpModelPath, existsSync, statSync);
  let wasmFiles = [];
  if (isDirectorySafe(mpWasmDir, existsSync, statSync)) {
    try {
      wasmFiles = readdirSync(mpWasmDir).filter((name) => name.endsWith('.wasm'));
    } catch {
      wasmFiles = [];
    }
  }
  if (hasMpModel && wasmFiles.length > 0) {
    pushCheck(
      'mediapipe',
      'OK',
      lang === 'ja'
        ? `同梱オフラインモデル＆WASM 検出済み (public/mediapipe/, WASM ${wasmFiles.length} 件)`
        : `Bundled offline model & WASM present (public/mediapipe/, ${wasmFiles.length} WASM files)`,
      {
        details: { hasModel: true, wasmCount: wasmFiles.length },
      }
    );
  } else {
    const missingMp = [];
    if (!hasMpModel) missingMp.push('public/mediapipe/face_landmarker.task');
    if (wasmFiles.length === 0) missingMp.push('public/mediapipe/wasm/*.wasm');
    pushCheck(
      'mediapipe',
      'WARN',
      lang === 'ja'
        ? `ローカル顔トラッキング用資産が不足しています: ${missingMp.join(', ')}`
        : `Missing bundled face-tracking assets: ${missingMp.join(', ')}`,
      {
        fix:
          lang === 'ja'
            ? '`git status` を確認し、`public/mediapipe/` を復元または再取得してください'
            : 'Check `git status` and restore `public/mediapipe/` from the repository',
        details: { hasModel: hasMpModel, wasmCount: wasmFiles.length, missing: missingMp },
      }
    );
  }

  // 7.5. Bundled chibi-tts offline Japanese TTS models & dictionary
  const ttsRequiredFiles = [
    path.join('public', 'tts', 'chibi-tts', 'chibi-runtime', 'chibi-tts-int4.gguf'),
    path.join('public', 'tts', 'chibi-yomi', 'chibi-runtime', 'chibi-yomi-int4.gguf'),
    path.join('public', 'tts', 'chibi-yomi', 'words.tsv'),
    path.join('public', 'tts', 'maid-k2-3481', 'chibi-tts-int8.gguf'),
    path.join('public', 'tts', 'maid-k2-3481', 'NOTICE'),
  ];
  const missingTts = ttsRequiredFiles.filter(
    (rel) => !isRegularFileSafe(path.join(repoRoot, rel), existsSync, statSync)
  );
  if (missingTts.length === 0) {
    pushCheck(
      'tts-models',
      'OK',
      lang === 'ja'
        ? `同梱オフライン TTS モデル＆辞書 検出済み (public/tts/, ${ttsRequiredFiles.length} 件)`
        : `Bundled offline TTS models & dictionary present (public/tts/, ${ttsRequiredFiles.length} files)`,
      {
        details: { presentCount: ttsRequiredFiles.length, missing: [] },
      }
    );
  } else {
    pushCheck(
      'tts-models',
      'WARN',
      lang === 'ja'
        ? `ローカル日本語読み上げ用モデルが不足しています: ${missingTts.join(', ')}`
        : `Missing bundled local TTS model assets: ${missingTts.join(', ')}`,
      {
        fix:
          lang === 'ja'
            ? '`git status` を確認し、`public/tts/` のモデル・辞書ファイルを復元または再配置してください'
            : 'Check `git status` and restore or download `public/tts/` model and dictionary files',
        details: {
          presentCount: ttsRequiredFiles.length - missingTts.length,
          missing: missingTts,
        },
      }
    );
  }

  // 8. Local Chrome / Chromium for CLI visual QA (reusing scripts/browserResolver.mjs)
  const pwExecutablePathFn =
    typeof options.playwrightExecutablePath === 'function'
      ? options.playwrightExecutablePath
      : await (async () => {
          const cached = await resolveDefaultPlaywrightExecutablePath(repoRoot, existsSync);
          return () => cached;
        })();

  const browserRes = resolveBrowserExecutable({
    env,
    platform,
    existsSync,
    statSync,
    playwrightExecutablePath: pwExecutablePathFn,
  });

  if (browserRes.ok) {
    pushCheck(
      'qa-browser',
      'OK',
      lang === 'ja'
        ? `${browserRes.source} から検出 (${browserRes.executablePath})`
        : `Found via ${browserRes.source} (${browserRes.executablePath})`,
      {
        details: {
          source: browserRes.source,
          executablePath: browserRes.executablePath,
        },
      }
    );
  } else if (browserRes.source === 'QA_BROWSER_PATH') {
    pushCheck(
      'qa-browser',
      'WARN',
      lang === 'ja'
        ? `QA_BROWSER_PATH に指定されたファイルが見つかりません: ${env.QA_BROWSER_PATH}`
        : `QA_BROWSER_PATH points to a missing file: ${env.QA_BROWSER_PATH}`,
      {
        fix:
          lang === 'ja'
            ? 'QA_BROWSER_PATH を正しい Chrome/Chromium パスへ修正するか、環境変数を解除してください'
            : 'Point QA_BROWSER_PATH to a valid Chrome/Chromium executable, or unset QA_BROWSER_PATH',
        details: { source: browserRes.source, executablePath: null, reason: browserRes.reason },
      }
    );
  } else {
    pushCheck(
      'qa-browser',
      'WARN',
      lang === 'ja'
        ? 'ローカル Chrome / Chromium 未検出（npm run qa:pack はスキップされ Web Studio 手動 QA にフォールバック）'
        : 'No local Chrome/Chromium found (npm run qa:pack will skip and fall back to manual Web Studio QA)',
      {
        fix:
          lang === 'ja'
            ? 'Google Chrome / Chromium を導入するか、QA_BROWSER_PATH=/path/to/chrome を設定してください'
            : 'Install Chrome/Chromium or set QA_BROWSER_PATH=/path/to/chrome',
        details: { source: browserRes.source, executablePath: null, reason: browserRes.reason },
      }
    );
  }

  // 9. Optional Antigravity CLI (`agy`) for AI Chat
  const agyRes = resolveAgyBinaryForDoctor({ env, platform, existsSync, statSync });
  if (agyRes.ok) {
    pushCheck(
      'agy-cli',
      'OK',
      lang === 'ja'
        ? `${agyRes.source} から検出 (${agyRes.binaryPath})`
        : `Found via ${agyRes.source} (${agyRes.binaryPath})`,
      {
        details: { source: agyRes.source, binaryPath: agyRes.binaryPath },
      }
    );
  } else if (agyRes.invalidEnvPath) {
    pushCheck(
      'agy-cli',
      'WARN',
      lang === 'ja'
        ? `PET_AGY_PATH に指定されたファイルが見つかりません: ${agyRes.invalidEnvPath}`
        : `PET_AGY_PATH points to a missing file: ${agyRes.invalidEnvPath}`,
      {
        fix:
          lang === 'ja'
            ? 'PET_AGY_PATH を正しい agy パスへ修正するか、AI 会話を使わない場合は解除してください'
            : 'Fix PET_AGY_PATH or unset it if you do not use Desktop Companion AI chat',
        details: { source: agyRes.source, binaryPath: null, invalidEnvPath: agyRes.invalidEnvPath },
      }
    );
  } else {
    pushCheck(
      'agy-cli',
      'INFO',
      lang === 'ja'
        ? '未検出（任意 — デスクトップコンパニオンの AI 会話機能を使う場合のみ必要）'
        : 'Not found (optional — only needed for Desktop Companion AI chat)',
      {
        details: { source: 'none', binaryPath: null },
      }
    );
  }

  // 10. macOS Build Tools (darwin only)
  if (platform !== 'darwin') {
    pushCheck(
      'macos-build-tools',
      'INFO',
      lang === 'ja'
        ? `${platform} 環境のためスキップ（macOS .app ビルド専用項目）`
        : `Skipped on ${platform} (macOS .app packaging only)`,
      {
        details: { skipped: true, platform },
      }
    );
  } else {
    const macFallbackDirs = ['/usr/bin', '/bin'];
    const requiredTools = {
      PlistBuddy: isRegularFileSafe(MAC_PLIST_BUDDY_PATH, existsSync, statSync)
        ? MAC_PLIST_BUDDY_PATH
        : null,
      sips: findExecutableOnPath('sips', {
        env,
        platform,
        existsSync,
        statSync,
        extraDirs: macFallbackDirs,
      }),
      codesign: findExecutableOnPath('codesign', {
        env,
        platform,
        existsSync,
        statSync,
        extraDirs: macFallbackDirs,
      }),
      cp: findExecutableOnPath('cp', {
        env,
        platform,
        existsSync,
        statSync,
        extraDirs: macFallbackDirs,
      }),
    };
    const optionalTools = {
      iconutil: findExecutableOnPath('iconutil', {
        env,
        platform,
        existsSync,
        statSync,
        extraDirs: macFallbackDirs,
      }),
      xattr: findExecutableOnPath('xattr', {
        env,
        platform,
        existsSync,
        statSync,
        extraDirs: macFallbackDirs,
      }),
    };

    const missingRequiredTools = Object.entries(requiredTools)
      .filter(([, p]) => !p)
      .map(([name]) => name);

    const rawAppIconOverride =
      typeof env?.PET_APP_ICON === 'string' ? env.PET_APP_ICON.trim() : '';
    const appIconPath = rawAppIconOverride
      ? path.isAbsolute(rawAppIconOverride)
        ? rawAppIconOverride
        : path.resolve(cwd, rawAppIconOverride)
      : path.join(repoRoot, 'electron', 'app-icon.png');
    const hasAppIcon = isRegularFileSafe(appIconPath, existsSync, statSync);
    const trayIconPath = path.join(repoRoot, 'electron', 'tray-icon.png');
    const hasTrayIcon = isRegularFileSafe(trayIconPath, existsSync, statSync);

    const problems = [];
    const fixes = [];
    if (missingRequiredTools.length > 0) {
      problems.push(
        lang === 'ja'
          ? `必須コマンド不足: ${missingRequiredTools.join(', ')}`
          : `missing required tools: ${missingRequiredTools.join(', ')}`
      );
      fixes.push('xcode-select --install');
    }
    if (!hasAppIcon) {
      if (rawAppIconOverride) {
        problems.push(
          lang === 'ja'
            ? `PET_APP_ICON 不在 (${appIconPath})`
            : `PET_APP_ICON file not found (${appIconPath})`
        );
        fixes.push(
          lang === 'ja'
            ? 'PET_APP_ICON のパスを修正するか解除してください'
            : 'Fix or unset PET_APP_ICON'
        );
      } else {
        problems.push('electron/app-icon.png');
        fixes.push('npm run generate:icons');
      }
    }
    if (!hasTrayIcon) {
      problems.push('electron/tray-icon.png');
      if (!fixes.includes('npm run generate:icons')) {
        fixes.push('npm run generate:icons');
      }
    }

    if (problems.length > 0) {
      pushCheck(
        'macos-build-tools',
        'WARN',
        lang === 'ja'
          ? `macOS .app ビルド要件に不足があります（${problems.join(' / ')}）`
          : `macOS .app build prerequisites incomplete (${problems.join('; ')})`,
        {
          fix: fixes.join(' ; '),
          details: {
            skipped: false,
            requiredTools,
            optionalTools,
            missingRequiredTools,
            hasAppIcon,
            hasTrayIcon,
            appIconPath,
          },
        }
      );
    } else {
      const iconutilSuffix = optionalTools.iconutil
        ? ''
        : lang === 'ja'
          ? '（※ iconutil なし・純JS ICNS 生成フォールバックを使用）'
          : ' (iconutil absent; pure-JS ICNS fallback will be used)';
      pushCheck(
        'macos-build-tools',
        'OK',
        lang === 'ja'
          ? `PlistBuddy, sips, codesign, cp およびアイコン画像が揃っています${iconutilSuffix}`
          : `PlistBuddy, sips, codesign, cp, and app/tray icons ready${iconutilSuffix}`,
        {
          details: {
            skipped: false,
            requiredTools,
            optionalTools,
            missingRequiredTools: [],
            hasAppIcon: true,
            hasTrayIcon: true,
            appIconPath,
          },
        }
      );
    }
  }

  // 11. macOS Global Input native binary (`koffi`)
  if (platform !== 'darwin') {
    pushCheck(
      'macos-koffi',
      'INFO',
      lang === 'ja'
        ? `${platform} 環境のためスキップ（macOS CoreGraphics 連携専用項目）`
        : `Skipped on ${platform} (macOS CoreGraphics integration only)`,
      {
        details: { skipped: true, platform, arch },
      }
    );
  } else {
    const koffiNodePath = path.join(
      repoRoot,
      'node_modules',
      'koffi',
      'build',
      'koffi',
      `darwin_${arch}`,
      'koffi.node'
    );
    if (isRegularFileSafe(koffiNodePath, existsSync, statSync)) {
      pushCheck(
        'macos-koffi',
        'OK',
        lang === 'ja'
          ? `koffi ネイティブバイナリ検出済み (darwin_${arch}/koffi.node)`
          : `koffi native binary present (darwin_${arch}/koffi.node)`,
        {
          details: { skipped: false, arch, binaryPath: koffiNodePath },
        }
      );
    } else {
      pushCheck(
        'macos-koffi',
        'WARN',
        lang === 'ja'
          ? `koffi ネイティブバイナリ未検出 (darwin_${arch}/koffi.node — build:pet:mac および打鍵連動に必要)`
          : `koffi native binary missing (darwin_${arch}/koffi.node — required for build:pet:mac and global input nod)`,
        {
          fix: 'npm install',
          details: { skipped: false, arch, binaryPath: null, expectedPath: koffiNodePath },
        }
      );
    }
  }

  // 12. macOS Privacy & Security permissions guidance (always INFO)
  if (platform !== 'darwin') {
    pushCheck(
      'macos-permissions',
      'INFO',
      lang === 'ja'
        ? `${platform} 環境のためスキップ（macOS プライバシー権限案内）`
        : `Skipped on ${platform} (macOS Privacy & Security guidance)`,
      {
        details: { skipped: true, platform },
      }
    );
  } else {
    pushCheck(
      'macos-permissions',
      'INFO',
      lang === 'ja'
        ? 'アクセシビリティ／入力監視／カメラ／マイク権限はアプリバンドル単位で管理されます（CLI からは直接判定不可）'
        : 'Accessibility / Input Monitoring / Camera / Mic are granted per app bundle (cannot be verified from terminal)',
      {
        note:
          lang === 'ja'
            ? '「システム設定 > プライバシーとセキュリティ」で 2DRigCompanion.app（開発時は Electron）を許可してください。ad-hoc 署名で再ビルドした後は再許可が必要になる場合があります。'
            : 'Grant permissions to 2DRigCompanion.app (or Electron in dev) in System Settings > Privacy & Security. Ad-hoc signed rebuilds may require re-granting if permissions stop taking effect.',
        details: { skipped: false, platform },
      }
    );
  }

  // Summary & Exit Code
  const summary = { ok: 0, warn: 0, fail: 0, info: 0, total: checks.length };
  for (const check of checks) {
    if (check.status === 'OK') summary.ok++;
    else if (check.status === 'WARN') summary.warn++;
    else if (check.status === 'FAIL') summary.fail++;
    else if (check.status === 'INFO') summary.info++;
  }

  const exitCode = summary.fail > 0 || (strict && summary.warn > 0) ? 1 : 0;

  // Dynamic recommended next steps
  const nextSteps = [];
  const checkMap = new Map(checks.map((c) => [c.id, c]));
  if (summary.fail > 0) {
    for (const c of checks.filter((item) => item.status === 'FAIL')) {
      nextSteps.push(c.fix ? `${c.label}: ${c.fix}` : `${c.label}: ${c.message}`);
    }
  } else {
    if (checkMap.get('dist')?.status === 'WARN') {
      nextSteps.push(
        lang === 'ja'
          ? '`npm run build` を実行して `dist/` を生成する（プレビュー・CLI QA・macOS アプリビルドの前提）'
          : 'Run `npm run build` to generate `dist/` (required for preview, CLI visual QA, and macOS app builds).'
      );
    }
    if (checkMap.get('electron')?.status === 'WARN') {
      nextSteps.push(
        lang === 'ja'
          ? `デスクトップコンパニオンを使う場合は \`${checkMap.get('electron').fix}\` で Electron を修復・導入する`
          : `Run \`${checkMap.get('electron').fix}\` to enable the Electron Desktop Companion.`
      );
    }
    nextSteps.push(
      lang === 'ja'
        ? '`npm run dev` で Web スタジオを起動する（キャラクター 0 件のままでも起動できます）'
        : 'Run `npm run dev` to launch Web Studio (works cleanly even with 0 character packs).'
    );
    if (checkMap.get('character-packs')?.status === 'INFO') {
      nextSteps.push(
        lang === 'ja'
          ? 'オリジナルキャラを追加するには `docs/character-pack-guide.ja.md` または `.agents/skills/create-character-pack/SKILL.md` を参照する'
          : 'To add a custom character, follow `docs/character-pack-guide.md` or `.agents/skills/create-character-pack/SKILL.md`.'
      );
    }
    nextSteps.push(
      lang === 'ja'
        ? '困ったときはこの出力（または `npm run doctor -- --json`）をそのままチャット AI に貼り付けて相談できます'
        : 'Share this output (or `npm run doctor -- --json`) when asking an AI assistant for troubleshooting help.'
    );
  }

  return {
    schemaVersion: 1,
    lang,
    exitCode,
    strict,
    environment: {
      platform,
      arch,
      nodeVersion: parsedNode ? parsedNode.raw : String(nodeVersionStr),
      npmVersion: detectedNpmVersion ? detectedNpmVersion.replace(/^v/i, '') : null,
      repoRoot,
      timestamp: now(),
    },
    summary,
    checks,
    nextSteps,
  };
}

function getDisplayWidth(str) {
  let width = 0;
  for (const ch of String(str)) {
    const code = ch.codePointAt(0) ?? 0;
    // Wide CJK / fullwidth ranges
    const isWide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6);
    width += isWide ? 2 : 1;
  }
  return width;
}

function padDisplayEnd(str, targetWidth) {
  const w = getDisplayWidth(str);
  return w >= targetWidth ? str : str + ' '.repeat(targetWidth - w);
}

export function formatDoctorHelp(lang = 'en') {
  return (COPY[lang] || COPY.en).helpText;
}

export function formatDoctorReport(report, { color = false } = {}) {
  const copy = COPY[report.lang] || COPY.en;
  const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);

  const badge = (status) => {
    const padded = `[${status}]`.padEnd(6, ' ');
    if (!color) return padded;
    if (status === 'OK') return paint('32', padded);
    if (status === 'WARN') return paint('33', padded);
    if (status === 'FAIL') return paint('31', padded);
    return paint('36', padded);
  };

  const npmText = report.environment.npmVersion ? `v${report.environment.npmVersion}` : 'not found';
  const labelColumnWidth = Math.max(
    20,
    ...report.checks.map((c) => getDisplayWidth(c.label) + 2)
  );

  const lines = [
    paint('1', copy.title),
    '='.repeat(Math.max(37, getDisplayWidth(copy.title))),
    `${copy.envLabel}: ${report.environment.platform} ${report.environment.arch} | Node ${report.environment.nodeVersion} | npm ${npmText}`,
    `${copy.repoLabel}: ${report.environment.repoRoot}`,
    '',
    copy.checksHeading,
  ];

  for (const c of report.checks) {
    lines.push(`  ${badge(c.status)} ${padDisplayEnd(c.label, labelColumnWidth)}${c.message}`);
    if (c.fix) {
      lines.push(`         ${copy.fixPrefix}: ${c.fix}`);
    }
    if (c.note) {
      const prefix = c.status === 'INFO' && c.id === 'character-packs' ? copy.nextPrefix : copy.notePrefix;
      lines.push(`         ${prefix}: ${c.note}`);
    }
  }

  lines.push('');
  lines.push(
    `${copy.summaryLabel}: ${report.summary.ok} OK, ${report.summary.warn} WARN, ${report.summary.fail} FAIL, ${report.summary.info} INFO  (${copy.exitCodeLabel}: ${report.exitCode})`
  );

  if (report.nextSteps.length > 0) {
    lines.push('');
    lines.push(report.summary.fail > 0 ? copy.actionRequiredHeading : copy.nextStepsHeading);
    report.nextSteps.forEach((step, idx) => {
      lines.push(`  ${idx + 1}. ${step}`);
    });
  }

  return `${lines.join('\n')}\n`;
}

async function main() {
  const opts = parseDoctorArgs(process.argv.slice(2));
  const lang = resolveDoctorLang({ langArg: opts.lang, env: process.env });

  if (opts.help) {
    process.stdout.write(`${formatDoctorHelp(lang)}\n`);
    process.exit(0);
  }

  if (opts.invalidLang) {
    const msg =
      lang === 'ja'
        ? `エラー: 未対応の言語指定 "--lang=${opts.invalidLang}" です。--lang=ja または --lang=en を指定してください。`
        : `Error: Unsupported language "--lang=${opts.invalidLang}". Use --lang=en or --lang=ja.`;
    process.stderr.write(`${msg}\n`);
    process.exit(1);
  }

  const report = await runDoctor({
    lang,
    strict: opts.strict,
    cwd: process.cwd(),
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const useColor =
      !opts.noColor &&
      Boolean(process.stdout.isTTY) &&
      !('NO_COLOR' in process.env) &&
      process.env.TERM !== 'dumb';
    process.stdout.write(formatDoctorReport(report, { color: useColor }));
  }

  process.exit(report.exitCode);
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  await main();
}
