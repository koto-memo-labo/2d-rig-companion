#!/usr/bin/env node
import { execFileSync as nodeExecFileSync, spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import {
  APP_BUNDLE_NAME,
  BUNDLE_ID,
  DISPLAY_NAME,
  EXECUTABLE_NAME,
} from './build-mac-pet-app.mjs';
import {
  MAC_PLIST_BUDDY_PATH,
  REPO_ROOT,
  findExecutableOnPath,
  resolveDoctorLang,
  resolveElectronBinaryForDoctor,
} from './doctor.mjs';

const __filename = fileURLToPath(import.meta.url);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DEFAULT_APPLICATIONS_DIR = '/Applications';
const LSREGISTER_PATH =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

export class UserCancelledError extends Error {
  constructor(message = 'Cancelled by user') {
    super(message);
    this.name = 'UserCancelledError';
  }
}

const HELP_TEXT = {
  en: [
    'Usage: npm run build:app [-- [options]]',
    '',
    'Interactive wizard to build the standalone macOS Desktop Companion',
    '(release/2DRigCompanion.app), preview it, and safely install it into',
    '/Applications/2DRigCompanion.app.',
    '',
    'Options:',
    '  --lang=en|ja         Force output language (default: auto-detected from locale)',
    '  --dry-run            Show planned steps and commands without modifying files or launching apps',
    '  -y, --yes            Non-interactive mode (defaults to build-only unless --preview/--install/--launch are passed)',
    '  --pack=<id>          Pre-select a character pack ID for icon suggestion',
    '  --icon=<path|default> Pre-select app icon PNG path or "default" (electron/app-icon.png)',
    '  --rebuild            Force running `npm run build` before packaging',
    '  --skip-build         Skip `npm run build` (requires existing dist/index.html)',
    '  --preview            Launch release/2DRigCompanion.app for preview after build',
    '  --no-preview         Skip preview launch',
    '  --install            Install into /Applications (or --install-dir) after build',
    '  --no-install         Skip installing into /Applications',
    '  --install-dir=<dir>  Target Applications directory (default: /Applications)',
    '  --launch             Launch installed app after installation',
    '  --no-launch          Do not launch installed app after installation',
    '  --no-color           Disable ANSI color styling',
    '  -h, --help           Show this help message',
  ].join('\n'),
  ja: [
    '使い方: npm run build:app [-- [オプション]]',
    '',
    'スタンドアロン macOS デスクトップコンパニオン（release/2DRigCompanion.app）の',
    'ビルドからプレビュー起動、/Applications/2DRigCompanion.app への安全な配置までを',
    '1 コマンドで完結させる対話式ウィザードです。',
    '',
    'オプション:',
    '  --lang=ja|en         表示言語を指定（既定: OS ロケールから自動判定）',
    '  --dry-run            実際のビルド・起動・コピーを行わず、実行予定の手順とコマンドのみ表示',
    '  -y, --yes            非対話モード（--preview / --install / --launch 未指定時はビルドのみ実行）',
    '  --pack=<id>          アイコン提案元にするキャラクターパック ID を事前指定',
    '  --icon=<path|default> アプリアイコン用 PNG パス、または "default"（electron/app-icon.png）を事前指定',
    '  --rebuild            パッケージング前に `npm run build` を必ず実行',
    '  --skip-build         `npm run build` をスキップ（既存の dist/index.html が必要）',
    '  --preview            ビルド後に release/2DRigCompanion.app をプレビュー起動',
    '  --no-preview         プレビュー起動をスキップ',
    '  --install            ビルド後に /Applications（または --install-dir）へ配置',
    '  --no-install         /Applications への配置をスキップ',
    '  --install-dir=<dir>  配置先ディレクトリを変更（既定: /Applications、例: ~/Applications）',
    '  --launch             配置後にアプリを起動',
    '  --no-launch          配置後にアプリを起動しない',
    '  --no-color           ANSI カラー出力を無効化',
    '  -h, --help           このヘルプを表示',
  ].join('\n'),
};

export function formatBuildAppHelp(lang = 'en') {
  return (HELP_TEXT[lang] || HELP_TEXT.en);
}

export function parseBuildAppArgs(argv = []) {
  const opts = {
    lang: null,
    invalidLang: null,
    dryRun: false,
    yes: false,
    pack: null,
    icon: null,
    rebuild: null,
    preview: null,
    install: null,
    installDir: null,
    launch: null,
    noColor: false,
    help: false,
    unknownArgs: [],
    missingValues: [],
  };

  const readValue = (flag, inlineValue, nextIndexRef) => {
    if (inlineValue !== null) {
      const trimmed = inlineValue.trim();
      if (!trimmed) {
        opts.missingValues.push(flag);
        return null;
      }
      return trimmed;
    }
    const next = argv[nextIndexRef.i + 1];
    if (typeof next !== 'string' || next.startsWith('-')) {
      opts.missingValues.push(flag);
      return null;
    }
    nextIndexRef.i += 1;
    const trimmed = next.trim();
    if (!trimmed) {
      opts.missingValues.push(flag);
      return null;
    }
    return trimmed;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;

    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '-y' || arg === '--yes') {
      opts.yes = true;
    } else if (arg === '--rebuild') {
      opts.rebuild = true;
    } else if (arg === '--skip-build') {
      opts.rebuild = false;
    } else if (arg === '--preview') {
      opts.preview = true;
    } else if (arg === '--no-preview') {
      opts.preview = false;
    } else if (arg === '--install') {
      opts.install = true;
    } else if (arg === '--no-install') {
      opts.install = false;
    } else if (arg === '--launch') {
      opts.launch = true;
    } else if (arg === '--no-launch') {
      opts.launch = false;
    } else if (arg === '--no-color') {
      opts.noColor = true;
    } else if (arg === '--lang' || arg.startsWith('--lang=')) {
      const ref = { i };
      const raw = readValue('--lang', arg.startsWith('--lang=') ? arg.slice('--lang='.length) : null, ref);
      i = ref.i;
      if (raw !== null) {
        const lower = raw.toLowerCase();
        if (lower === 'ja' || lower === 'en') {
          opts.lang = lower;
        } else {
          opts.invalidLang = raw;
        }
      }
    } else if (arg === '--pack' || arg.startsWith('--pack=')) {
      const ref = { i };
      const val = readValue('--pack', arg.startsWith('--pack=') ? arg.slice('--pack='.length) : null, ref);
      i = ref.i;
      if (val !== null) opts.pack = val;
    } else if (arg === '--icon' || arg.startsWith('--icon=')) {
      const ref = { i };
      const val = readValue('--icon', arg.startsWith('--icon=') ? arg.slice('--icon='.length) : null, ref);
      i = ref.i;
      if (val !== null) opts.icon = val;
    } else if (arg === '--install-dir' || arg.startsWith('--install-dir=')) {
      const ref = { i };
      const val = readValue(
        '--install-dir',
        arg.startsWith('--install-dir=') ? arg.slice('--install-dir='.length) : null,
        ref
      );
      i = ref.i;
      if (val !== null) opts.installDir = val;
    } else {
      opts.unknownArgs.push(arg);
    }
  }

  return opts;
}

export function normalizePromptFilePath(rawInput) {
  let s = String(rawInput ?? '').trim();
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    s = s.slice(1, -1).trim();
  } else {
    // Support macOS Terminal drag-and-drop escaped spaces (e.g. /path/My\ Icon.png)
    s = s.replace(/\\ /g, ' ');
  }
  return s;
}

export function expandUserPath(rawPath, { cwd = process.cwd(), homedir = os.homedir() } = {}) {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed) return '';
  if (trimmed === '~') return homedir;
  if (trimmed.startsWith('~/') || trimmed.startsWith(`~${path.sep}`)) {
    return path.join(homedir, trimmed.slice(2));
  }
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(cwd, trimmed);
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

export function toDisplayPath(targetPath, repoRoot) {
  if (!targetPath) return '';
  const rel = path.relative(repoRoot, targetPath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel;
  }
  return targetPath;
}

export function inspectPngFile(
  filePath,
  { existsSync = fs.existsSync, statSync = fs.statSync, readFileSync = fs.readFileSync } = {}
) {
  if (!filePath) {
    return { ok: false, reason: 'empty', exists: false, isFile: false, isPng: false, width: null, height: null, isSquare: null };
  }
  if (!existsSync(filePath)) {
    return { ok: false, reason: 'not-found', exists: false, isFile: false, isPng: false, width: null, height: null, isSquare: null };
  }
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    return { ok: false, reason: 'not-found', exists: false, isFile: false, isPng: false, width: null, height: null, isSquare: null };
  }
  if (!stat.isFile()) {
    return { ok: false, reason: 'not-file', exists: true, isFile: false, isPng: false, width: null, height: null, isSquare: null };
  }

  let buf;
  try {
    const raw = readFileSync(filePath);
    buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  } catch {
    return { ok: false, reason: 'unreadable', exists: true, isFile: true, isPng: false, width: null, height: null, isSquare: null };
  }

  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { ok: false, reason: 'not-png', exists: true, isFile: true, isPng: false, width: null, height: null, isSquare: null };
  }

  let width = null;
  let height = null;
  if (buf.length >= 24 && buf.subarray(12, 16).toString('ascii') === 'IHDR') {
    width = buf.readUInt32BE(16);
    height = buf.readUInt32BE(20);
  }
  const isSquare = width !== null && height !== null ? width === height : null;

  return {
    ok: true,
    reason: 'ok',
    exists: true,
    isFile: true,
    isPng: true,
    width,
    height,
    isSquare,
  };
}

export function discoverCharacterPacks({
  repoRoot = REPO_ROOT,
  existsSync = fs.existsSync,
  statSync = fs.statSync,
  readdirSync = fs.readdirSync,
  readFileSync = fs.readFileSync,
} = {}) {
  const charsDir = path.join(repoRoot, 'src', 'characters');
  if (!isDirectorySafe(charsDir, existsSync, statSync)) {
    return { packs: [], issues: [] };
  }

  let entries = [];
  try {
    entries = readdirSync(charsDir, { withFileTypes: true });
  } catch {
    return { packs: [], issues: [] };
  }

  const dirNames = entries
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const packs = [];
  const allIssues = [];

  for (const dirName of dirNames) {
    const packIssues = [];
    const packJsonPath = path.join(charsDir, dirName, 'pack.json');

    if (!isRegularFileSafe(packJsonPath, existsSync, statSync)) {
      const msg = `${dirName}: missing src/characters/${dirName}/pack.json`;
      packIssues.push(msg);
      allIssues.push(msg);
      packs.push({
        id: dirName,
        dirName,
        order: Number.MAX_SAFE_INTEGER,
        names: { ja: dirName, en: dirName },
        assetBaseRel: `characters/${dirName}`,
        rigFile: 'rig.json',
        distRigPath: path.join(repoRoot, 'dist', 'characters', dirName, 'rig.json'),
        avatarPath: null,
        avatarRelPath: null,
        issues: packIssues,
      });
      continue;
    }

    let pack = null;
    try {
      pack = JSON.parse(String(readFileSync(packJsonPath, 'utf8')));
    } catch {
      const msg = `${dirName}: invalid JSON in src/characters/${dirName}/pack.json`;
      packIssues.push(msg);
      allIssues.push(msg);
      packs.push({
        id: dirName,
        dirName,
        order: Number.MAX_SAFE_INTEGER,
        names: { ja: dirName, en: dirName },
        assetBaseRel: `characters/${dirName}`,
        rigFile: 'rig.json',
        distRigPath: path.join(repoRoot, 'dist', 'characters', dirName, 'rig.json'),
        avatarPath: null,
        avatarRelPath: null,
        issues: packIssues,
      });
      continue;
    }

    const id = typeof pack?.id === 'string' && pack.id.trim() ? pack.id.trim() : dirName;
    const order =
      typeof pack?.order === 'number' && Number.isFinite(pack.order)
        ? pack.order
        : Number.MAX_SAFE_INTEGER;

    if (pack?.schema !== 1) {
      packIssues.push(`${id}: pack.json must declare schema: 1`);
    }
    if (typeof pack?.license !== 'string' || pack.license.trim().length === 0) {
      packIssues.push(`${id}: pack.json missing non-empty license`);
    }

    const assetBaseRel = String(pack?.assetBase || `./characters/${id}`)
      .replace(/^\.\//, '')
      .replace(/\/+$/, '');
    const rigFile = typeof pack?.rig === 'string' && pack.rig.trim() ? pack.rig.trim() : 'rig.json';
    const rigPath = path.join(repoRoot, 'public', assetBaseRel, rigFile);
    const distRigPath = path.join(repoRoot, 'dist', assetBaseRel, rigFile);

    if (!isRegularFileSafe(rigPath, existsSync, statSync)) {
      packIssues.push(`${id}: missing public/${assetBaseRel}/${rigFile}`);
    } else {
      let rig = null;
      try {
        rig = JSON.parse(String(readFileSync(rigPath, 'utf8')));
      } catch {
        packIssues.push(`${id}: invalid JSON in public/${assetBaseRel}/${rigFile}`);
      }
      if (rig) {
        if (assetBaseRel.startsWith('characters/') && rig.schema !== 2) {
          packIssues.push(`${id}: rig.json must declare schema: 2`);
        }
        if (!Array.isArray(rig.parts)) {
          packIssues.push(`${id}: rig.json missing parts array`);
        } else {
          for (const part of rig.parts) {
            const src = typeof part?.src === 'string' ? part.src.trim() : '';
            if (!src) {
              packIssues.push(`${id}: rig.json contains part with empty src`);
              continue;
            }
            const partPath = path.join(repoRoot, 'public', src.replace(/^\.\//, ''));
            if (!isRegularFileSafe(partPath, existsSync, statSync)) {
              packIssues.push(`${id}: missing part PNG public/${src.replace(/^\.\//, '')}`);
            }
          }
        }
      }
    }

    // Resolve avatar candidate: prefer public/<assetBase>/avatar.png, then pack.avatar.candidates
    const candidateRelPaths = [];
    const addCandidate = (rel) => {
      const normalized = rel.replace(/^\/+/, '').replace(/^\.\//, '');
      if (normalized && !candidateRelPaths.includes(normalized)) {
        candidateRelPaths.push(normalized);
      }
    };
    addCandidate(`${assetBaseRel}/avatar.png`);
    if (Array.isArray(pack?.avatar?.candidates)) {
      for (const rawCand of pack.avatar.candidates) {
        if (typeof rawCand !== 'string' || !rawCand.trim()) continue;
        const c = rawCand.trim();
        if (c.startsWith('./') || c.startsWith('/')) {
          addCandidate(c);
        } else {
          addCandidate(`${assetBaseRel}/${c}`);
        }
      }
    }

    let avatarPath = null;
    let avatarRelPath = null;
    for (const rel of candidateRelPaths) {
      const full = path.join(repoRoot, 'public', rel);
      if (isRegularFileSafe(full, existsSync, statSync)) {
        avatarPath = full;
        avatarRelPath = path.join('public', rel);
        break;
      }
    }

    const nameJa =
      pack?.i18n?.ja?.name || pack?.i18n?.en?.name || pack?.i18n?.['zh-CN']?.name || id;
    const nameEn =
      pack?.i18n?.en?.name || pack?.i18n?.ja?.name || pack?.i18n?.['zh-CN']?.name || id;

    allIssues.push(...packIssues);
    packs.push({
      id,
      dirName,
      order,
      names: { ja: String(nameJa), en: String(nameEn) },
      assetBaseRel,
      rigFile,
      distRigPath,
      avatarPath,
      avatarRelPath,
      issues: packIssues,
    });
  }

  packs.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return { packs, issues: allIssues };
}

export function formatPackLabel(pack, lang = 'en') {
  const displayName = lang === 'ja' ? pack.names.ja : pack.names.en;
  if (displayName && displayName !== pack.id) {
    return `${displayName} (${pack.id})`;
  }
  return pack.id;
}

export function checkMacBuildPrerequisites({
  repoRoot = REPO_ROOT,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  existsSync = fs.existsSync,
  statSync = fs.statSync,
  readFileSync = fs.readFileSync,
} = {}) {
  const errors = [];
  const warnings = [];

  if (platform !== 'darwin') {
    errors.push({
      code: 'UNSUPPORTED_PLATFORM',
      ja: `現在の OS (${platform}) では macOS アプリ（${APP_BUNDLE_NAME}）をビルドできません。`,
      en: `Cannot build macOS app (${APP_BUNDLE_NAME}) on ${platform}.`,
      fixJa: 'Web スタジオやテストは Linux / Windows でも動作します: `npm run dev`, `npm run build`, `npm run test:pet`, `npm run doctor`',
      fixEn: 'Web Studio and tests still run on Linux / Windows: `npm run dev`, `npm run build`, `npm run test:pet`, `npm run doctor`',
    });
    return { ok: false, errors, warnings };
  }

  const electronRes = resolveElectronBinaryForDoctor({
    repoRoot,
    platform,
    env,
    existsSync,
    readFileSync,
  });
  if (!electronRes.ok) {
    if (electronRes.code === 'ELECTRON_INCOMPLETE_INSTALL') {
      errors.push({
        code: 'ELECTRON_INCOMPLETE',
        ja: `Electron.app が不完全です（不足: ${electronRes.missing.join(', ')}）。`,
        en: `Electron.app installation is incomplete (missing: ${electronRes.missing.join(', ')}).`,
        fixJa: 'rm -rf node_modules/electron/dist && node node_modules/electron/install.js',
        fixEn: 'rm -rf node_modules/electron/dist && node node_modules/electron/install.js',
      });
    } else {
      errors.push({
        code: 'ELECTRON_MISSING',
        ja: 'Electron.app が node_modules/electron/dist/ に見つかりません。',
        en: 'Electron.app was not found in node_modules/electron/dist/.',
        fixJa: 'npm install',
        fixEn: 'npm install',
      });
    }
  }

  const koffiBin = path.join(
    repoRoot,
    'node_modules',
    'koffi',
    'build',
    'koffi',
    `darwin_${arch}`,
    'koffi.node'
  );
  if (!isRegularFileSafe(koffiBin, existsSync, statSync)) {
    errors.push({
      code: 'KOFFI_MISSING',
      ja: `koffi ネイティブバイナリが見つかりません (${toDisplayPath(koffiBin, repoRoot)})。`,
      en: `koffi native binary not found (${toDisplayPath(koffiBin, repoRoot)}).`,
      fixJa: 'npm install',
      fixEn: 'npm install',
    });
  }

  const macFallbackDirs = ['/usr/bin', '/bin'];
  const requiredTools = {
    PlistBuddy: isRegularFileSafe(MAC_PLIST_BUDDY_PATH, existsSync, statSync)
      ? MAC_PLIST_BUDDY_PATH
      : null,
    sips: findExecutableOnPath('sips', { env, platform, existsSync, statSync, extraDirs: macFallbackDirs }),
    codesign: findExecutableOnPath('codesign', { env, platform, existsSync, statSync, extraDirs: macFallbackDirs }),
    cp: findExecutableOnPath('cp', { env, platform, existsSync, statSync, extraDirs: macFallbackDirs }),
    ditto: findExecutableOnPath('ditto', { env, platform, existsSync, statSync, extraDirs: macFallbackDirs }),
  };

  const missingTools = Object.entries(requiredTools)
    .filter(([, p]) => !p)
    .map(([name]) => name);
  if (missingTools.length > 0) {
    errors.push({
      code: 'MAC_TOOLS_MISSING',
      ja: `必須の macOS コマンドが見つかりません: ${missingTools.join(', ')}`,
      en: `Required macOS build tools are missing: ${missingTools.join(', ')}`,
      fixJa: 'xcode-select --install',
      fixEn: 'xcode-select --install',
    });
  }

  const defaultAppIcon = path.join(repoRoot, 'electron', 'app-icon.png');
  const trayIcon = path.join(repoRoot, 'electron', 'tray-icon.png');
  const missingIcons = [];
  if (!isRegularFileSafe(defaultAppIcon, existsSync, statSync)) missingIcons.push('electron/app-icon.png');
  if (!isRegularFileSafe(trayIcon, existsSync, statSync)) missingIcons.push('electron/tray-icon.png');
  if (missingIcons.length > 0) {
    errors.push({
      code: 'DEFAULT_ICONS_MISSING',
      ja: `デフォルトアイコンが見つかりません: ${missingIcons.join(', ')}`,
      en: `Default icon file(s) missing: ${missingIcons.join(', ')}`,
      fixJa: 'npm run generate:icons',
      fixEn: 'npm run generate:icons',
    });
  }

  return { ok: errors.length === 0, errors, warnings };
}

function findLatestMtimeMs(targetPath, { existsSync, statSync, readdirSync }) {
  if (!existsSync(targetPath)) return 0;
  let stat;
  try {
    stat = statSync(targetPath);
  } catch {
    return 0;
  }
  if (stat.isFile()) {
    return typeof stat.mtimeMs === 'number' ? stat.mtimeMs : 0;
  }
  if (!stat.isDirectory()) return 0;

  let maxMtime = 0;
  let entries = [];
  try {
    entries = readdirSync(targetPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') continue;
    const childMtime = findLatestMtimeMs(path.join(targetPath, entry.name), {
      existsSync,
      statSync,
      readdirSync,
    });
    if (childMtime > maxMtime) maxMtime = childMtime;
  }
  return maxMtime;
}

export function checkDistStatus({
  repoRoot = REPO_ROOT,
  packs = [],
  existsSync = fs.existsSync,
  statSync = fs.statSync,
  readdirSync = fs.readdirSync,
} = {}) {
  const distIndexPath = path.join(repoRoot, 'dist', 'index.html');
  if (!isRegularFileSafe(distIndexPath, existsSync, statSync)) {
    return { exists: false, needsBuild: true, reason: 'missing', stalePacks: [] };
  }

  const stalePacks = packs
    .filter((p) => !isRegularFileSafe(p.distRigPath, existsSync, statSync))
    .map((p) => p.id);

  if (stalePacks.length > 0) {
    return { exists: true, needsBuild: true, reason: 'stale-packs', stalePacks };
  }

  let distMtime = 0;
  try {
    distMtime = statSync(distIndexPath).mtimeMs || 0;
  } catch {
    distMtime = 0;
  }

  if (distMtime > 0) {
    const watchTargets = [
      path.join(repoRoot, 'package.json'),
      path.join(repoRoot, 'index.html'),
      path.join(repoRoot, 'src'),
      path.join(repoRoot, 'public', 'characters'),
    ];
    for (const target of watchTargets) {
      const latest = findLatestMtimeMs(target, { existsSync, statSync, readdirSync });
      if (latest > distMtime + 500) {
        return { exists: true, needsBuild: true, reason: 'outdated', stalePacks: [] };
      }
    }
  }

  return { exists: true, needsBuild: false, reason: 'fresh', stalePacks: [] };
}

export function detectRunningApp({ execFileSync = nodeExecFileSync } = {}) {
  try {
    const out = execFileSync('pgrep', ['-x', EXECUTABLE_NAME], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000,
    });
    return String(out || '')
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch (err) {
    // pgrep exits with status 1 when no matching process is found
    if (err && (err.status === 1 || err.code === 'ENOENT')) {
      return [];
    }
    return [];
  }
}

export async function stopRunningApp({
  execFileSync = nodeExecFileSync,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  detect = () => detectRunningApp({ execFileSync }),
} = {}) {
  let pids = detect();
  if (pids.length === 0) {
    return { stopped: true, hadRunning: false, remainingPids: [] };
  }

  // Ask the app gracefully via AppleScript first
  try {
    execFileSync('osascript', ['-e', `tell application id "${BUNDLE_ID}" to quit`], {
      stdio: 'pipe',
      timeout: 4000,
    });
  } catch {
    // Fallback to SIGTERM below
  }

  for (let attempt = 0; attempt < 10; attempt++) {
    pids = detect();
    if (pids.length === 0) {
      return { stopped: true, hadRunning: true, remainingPids: [] };
    }
    await sleep(250);
  }

  // Fallback: send SIGTERM via pkill
  try {
    execFileSync('pkill', ['-TERM', '-x', EXECUTABLE_NAME], {
      stdio: 'pipe',
      timeout: 3000,
    });
  } catch {
    // Ignore if already exited
  }

  for (let attempt = 0; attempt < 8; attempt++) {
    pids = detect();
    if (pids.length === 0) {
      return { stopped: true, hadRunning: true, remainingPids: [] };
    }
    await sleep(250);
  }

  return { stopped: false, hadRunning: true, remainingPids: pids };
}

export function installAppBundleSafely({
  sourceApp,
  targetDir = DEFAULT_APPLICATIONS_DIR,
  bundleName = APP_BUNDLE_NAME,
  fsOps = fs,
  execFileSync = nodeExecFileSync,
  pid = process.pid,
  now = () => Date.now(),
} = {}) {
  const resolvedTargetDir = path.resolve(targetDir);
  const targetApp = path.join(resolvedTargetDir, bundleName);

  if (!fsOps.existsSync(sourceApp)) {
    return {
      ok: false,
      code: 'SOURCE_MISSING',
      targetApp,
      error: new Error(`Source bundle not found: ${sourceApp}`),
    };
  }

  if (!fsOps.existsSync(resolvedTargetDir)) {
    try {
      fsOps.mkdirSync(resolvedTargetDir, { recursive: true });
    } catch (err) {
      if (err && (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS')) {
        return { ok: false, code: 'PERMISSION_DENIED', targetApp, error: err };
      }
      return { ok: false, code: 'INSTALL_FAILED', targetApp, error: err };
    }
  }

  try {
    fsOps.accessSync(resolvedTargetDir, fs.constants.W_OK);
  } catch (err) {
    return { ok: false, code: 'PERMISSION_DENIED', targetApp, error: err };
  }

  const existed = fsOps.existsSync(targetApp);
  if (existed) {
    try {
      fsOps.accessSync(targetApp, fs.constants.W_OK);
    } catch (err) {
      return { ok: false, code: 'PERMISSION_DENIED', targetApp, error: err };
    }
  }

  const stamp = `${pid}-${now()}`;
  const stagingPath = path.join(resolvedTargetDir, `.${bundleName}.staging-${stamp}`);
  const backupPath = path.join(resolvedTargetDir, `.${bundleName}.backup-${stamp}`);

  let movedToBackup = false;
  try {
    execFileSync('ditto', [sourceApp, stagingPath], { stdio: 'pipe' });

    if (existed) {
      fsOps.renameSync(targetApp, backupPath);
      movedToBackup = true;
    }

    fsOps.renameSync(stagingPath, targetApp);

    if (movedToBackup) {
      fsOps.rmSync(backupPath, { recursive: true, force: true });
      movedToBackup = false;
    }

    try {
      const ts = new Date();
      fsOps.utimesSync(targetApp, ts, ts);
    } catch {
      // Best-effort timestamp touch for Finder icon cache refresh
    }

    try {
      if (fsOps.existsSync(LSREGISTER_PATH)) {
        execFileSync(LSREGISTER_PATH, ['-f', targetApp], { stdio: 'pipe', timeout: 5000 });
      }
    } catch {
      // Best-effort LaunchServices registration
    }

    return { ok: true, code: 'OK', targetApp, replaced: existed };
  } catch (err) {
    // Clean up staging and restore previous app if backup was created
    try {
      if (fsOps.existsSync(stagingPath)) {
        fsOps.rmSync(stagingPath, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors
    }

    let restored = false;
    if (movedToBackup && fsOps.existsSync(backupPath) && !fsOps.existsSync(targetApp)) {
      try {
        fsOps.renameSync(backupPath, targetApp);
        restored = true;
      } catch {
        restored = false;
      }
    }

    const isPerm =
      err &&
      (err.code === 'EACCES' ||
        err.code === 'EPERM' ||
        err.code === 'EROFS' ||
        /permission denied|operation not permitted/i.test(String(err.stderr || err.message || '')));

    return {
      ok: false,
      code: isPerm ? 'PERMISSION_DENIED' : 'INSTALL_FAILED',
      targetApp,
      replaced: existed,
      restored,
      error: err,
    };
  }
}

function defaultRunCommand(cmd, args, { cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = nodeSpawn(cmd, args, {
      cwd,
      env,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ code: 0 });
      } else {
        const err = new Error(`Command failed (${code ?? 'signal'}): ${cmd} ${args.join(' ')}`);
        err.exitCode = code ?? 1;
        reject(err);
      }
    });
  });
}

function createTerminalIO({ input = process.stdin, output = process.stdout } = {}) {
  let rl = null;
  const ensureRl = () => {
    if (!rl) {
      rl = readline.createInterface({ input, output });
      rl.on('SIGINT', () => {
        rl.close();
      });
    }
    return rl;
  };

  return {
    isTTY: Boolean(input.isTTY && output.isTTY),
    print(line = '') {
      output.write(`${line}\n`);
    },
    error(line = '') {
      process.stderr.write(`${line}\n`);
    },
    async prompt(question) {
      const iface = ensureRl();
      try {
        return await iface.question(question);
      } catch (err) {
        if (
          err &&
          (err.name === 'AbortError' ||
            err.code === 'ERR_USE_AFTER_CLOSE' ||
            err.code === 'ABORT_ERR')
        ) {
          throw new UserCancelledError();
        }
        throw err;
      }
    },
    close() {
      if (rl) {
        rl.close();
        rl = null;
      }
    },
  };
}

function formatShellArg(arg) {
  if (/^[a-zA-Z0-9_./:@=-]+$/.test(arg)) return arg;
  return `"${String(arg).replace(/(["\\$`])/g, '\\$1')}"`;
}

function formatCommandPreview(cmd, args = [], envPrefix = {}) {
  const prefixParts = Object.entries(envPrefix)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${formatShellArg(v)}`);
  return [...prefixParts, formatShellArg(cmd), ...args.map(formatShellArg)].join(' ');
}

function createStyler(useColor) {
  const wrap = (code) => (text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    green: wrap('32'),
    yellow: wrap('33'),
    red: wrap('31'),
    cyan: wrap('36'),
  };
}

async function askYesNo(io, question, { defaultYes = true, lang = 'en' } = {}) {
  const hint = defaultYes ? '[Y/n]' : '[y/N]';
  while (true) {
    const raw = await io.prompt(`${question} ${hint}: `);
    const ans = String(raw ?? '').trim().toLowerCase();
    if (!ans) return defaultYes;
    if (ans === 'y' || ans === 'yes' || ans === 'はい') return true;
    if (ans === 'n' || ans === 'no' || ans === 'いいえ') return false;
    io.print(
      lang === 'ja'
        ? '  y または n を入力してください（Enter で既定値を選択）。'
        : '  Please enter y or n (or press Enter for the default).'
    );
  }
}

async function askChoice(io, promptText, maxChoice, { defaultChoice = 1, lang = 'en' } = {}) {
  while (true) {
    const raw = await io.prompt(`${promptText} [${defaultChoice}]: `);
    const ans = String(raw ?? '').trim();
    if (!ans) return defaultChoice;
    const num = Number(ans);
    if (Number.isInteger(num) && num >= 1 && num <= maxChoice) {
      return num;
    }
    io.print(
      lang === 'ja'
        ? `  1〜${maxChoice} の数字を入力してください。`
        : `  Please enter a number between 1 and ${maxChoice}.`
    );
  }
}

export async function runBuildAppWizard(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || REPO_ROOT);
  const cwd = path.resolve(options.cwd || repoRoot);
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const env = options.env || process.env;
  const homedir = options.homedir || os.homedir();
  const argv = options.argv || [];

  const execFileSync = options.execFileSync || nodeExecFileSync;
  const parsed = parseBuildAppArgs(argv);
  const lang = resolveDoctorLang({
    langArg: options.lang || parsed.lang || null,
    env,
    platform,
    execFileSync,
    getMacSystemLocale: options.getMacSystemLocale,
    getIntlLocale: options.getIntlLocale,
  });
  const ja = lang === 'ja';

  const fsOps = {
    existsSync: options.existsSync || fs.existsSync,
    statSync: options.statSync || fs.statSync,
    readdirSync: options.readdirSync || fs.readdirSync,
    readFileSync: options.readFileSync || fs.readFileSync,
    mkdirSync: options.mkdirSync || fs.mkdirSync,
    accessSync: options.accessSync || fs.accessSync,
    renameSync: options.renameSync || fs.renameSync,
    rmSync: options.rmSync || fs.rmSync,
    utimesSync: options.utimesSync || fs.utimesSync,
  };

  const runCommand = options.runCommand || defaultRunCommand;
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const detectRunning = options.detectRunningApp || (() => detectRunningApp({ execFileSync }));
  const stopRunning =
    options.stopRunningApp ||
    (() => stopRunningApp({ execFileSync, sleep, detect: detectRunning }));
  const installBundle =
    options.installAppBundleSafely ||
    ((args) => installAppBundleSafely({ ...args, fsOps, execFileSync }));

  const ownIO = !options.io;
  const io = options.io || createTerminalIO();
  const useColor =
    typeof options.color === 'boolean'
      ? options.color
      : !parsed.noColor &&
        Boolean(io.isTTY) &&
        !('NO_COLOR' in env) &&
        env.TERM !== 'dumb';
  const style = createStyler(useColor);

  const summary = {
    exitCode: 0,
    lang,
    dryRun: parsed.dryRun,
    yes: parsed.yes,
    cancelled: false,
    selectedPackId: null,
    iconSource: 'default',
    iconPath: path.join(repoRoot, 'electron', 'app-icon.png'),
    ranBuild: false,
    ranPackage: false,
    ranPreview: false,
    installedPath: null,
    launchedInstalled: false,
    plannedCommands: [],
  };

  const recordCommand = (cmd, args = [], envPrefix = {}) => {
    const formatted = formatCommandPreview(cmd, args, envPrefix);
    summary.plannedCommands.push(formatted);
    return formatted;
  };

  try {
    if (parsed.help) {
      io.print(formatBuildAppHelp(lang));
      return summary;
    }

    if (parsed.invalidLang) {
      io.error(
        ja
          ? `エラー: 未対応の言語指定 "--lang=${parsed.invalidLang}" です。--lang=ja または --lang=en を指定してください。`
          : `Error: Unsupported language "--lang=${parsed.invalidLang}". Use --lang=en or --lang=ja.`
      );
      summary.exitCode = 1;
      return summary;
    }

    if (parsed.missingValues.length > 0) {
      io.error(
        ja
          ? `エラー: 値が指定されていないオプションがあります: ${parsed.missingValues.join(', ')}`
          : `Error: Missing value for option(s): ${parsed.missingValues.join(', ')}`
      );
      summary.exitCode = 1;
      return summary;
    }

    if (parsed.unknownArgs.length > 0) {
      io.error(
        ja
          ? `エラー: 不明なオプションです: ${parsed.unknownArgs.join(', ')}（--help で一覧を確認できます）`
          : `Error: Unknown option(s): ${parsed.unknownArgs.join(', ')} (run with --help to see supported options)`
      );
      summary.exitCode = 1;
      return summary;
    }

    const title = ja
      ? `${DISPLAY_NAME} — macOS アプリ作成ウィザード`
      : `${DISPLAY_NAME} — macOS App Build Wizard`;
    io.print(style.bold(title));
    io.print('='.repeat(ja ? 46 : title.length));
    if (parsed.dryRun) {
      io.print(
        style.cyan(
          ja
            ? '[DRY-RUN] 実際のビルド・起動・ファイルコピーは行わず、実行予定の手順のみ表示します。'
            : '[DRY-RUN] Previewing planned steps and commands without mutating files or launching apps.'
        )
      );
    }

    // Preflight check (platform + Electron + koffi + macOS build tools + default icons)
    const preflight = checkMacBuildPrerequisites({
      repoRoot,
      platform,
      arch,
      env,
      existsSync: fsOps.existsSync,
      statSync: fsOps.statSync,
      readFileSync: fsOps.readFileSync,
    });

    if (!preflight.ok) {
      io.print('');
      for (const err of preflight.errors) {
        io.error(style.red(`${ja ? 'エラー' : 'Error'}: ${ja ? err.ja : err.en}`));
        const fix = ja ? err.fixJa : err.fixEn;
        if (fix) {
          io.error(`  ${ja ? '対処' : 'Fix'}: ${fix}`);
        }
      }
      if (platform === 'darwin') {
        io.error(
          ja
            ? '  ヒント: `npm run doctor` を実行すると環境の不足項目をまとめて確認できます。'
            : '  Tip: Run `npm run doctor` for a full diagnostic report.'
        );
      }
      summary.exitCode = 1;
      return summary;
    }

    io.print(
      style.green(
        ja
          ? `環境確認: OK (macOS ${arch} / Electron / koffi / ビルドツール準備完了)`
          : `Preflight: OK (macOS ${arch} / Electron / koffi / build tools ready)`
      )
    );

    // Step 1: Character pack detection & selection
    io.print('');
    io.print(style.bold(ja ? '[1/5] キャラクターパックの検出' : '[1/5] Character Pack Discovery'));
    const { packs, issues: packIssues } = discoverCharacterPacks({
      repoRoot,
      existsSync: fsOps.existsSync,
      statSync: fsOps.statSync,
      readdirSync: fsOps.readdirSync,
      readFileSync: fsOps.readFileSync,
    });

    let selectedPack = null;
    if (packs.length === 0) {
      if (parsed.pack) {
        io.error(
          style.red(
            ja
              ? `エラー: 指定されたパック "${parsed.pack}" は見つかりません（現在 0 件）。`
              : `Error: Specified pack "${parsed.pack}" was not found (0 packs installed).`
          )
        );
        summary.exitCode = 1;
        return summary;
      }

      io.print(
        ja
          ? '  キャラクターパックは 0 件です（公開リポジトリの初期状態）。'
          : '  0 character packs installed (clean repository default state).'
      );
      io.print(
        ja
          ? '  キャラ未配置のままでも、デフォルトアイコン＋案内画面付きでアプリをビルドできます。'
          : '  You can still build the app with the default icon and in-app setup guide.'
      );

      if (!parsed.yes) {
        const proceedEmpty = await askYesNo(
          io,
          ja
            ? '  このままデフォルトアイコンでビルドを続行しますか？'
            : '  Continue building with the default icon?',
          { defaultYes: false, lang }
        );
        if (!proceedEmpty) {
          io.print('');
          io.print(
            ja
              ? 'キャンセルしました。キャラクターを追加してから再度 `npm run build:app` を実行してください。'
              : 'Cancelled. Add a character pack and run `npm run build:app` again.'
          );
          io.print(
            ja
              ? '  - 作成ガイド: docs/character-pack-guide.ja.md'
              : '  - Authoring guide: docs/character-pack-guide.md'
          );
          io.print(
            ja
              ? '  - AI エージェントスキル: .agents/skills/create-character-pack/SKILL.md'
              : '  - AI coding agent skill: .agents/skills/create-character-pack/SKILL.md'
          );
          summary.cancelled = true;
          summary.exitCode = 0;
          return summary;
        }
      } else {
        io.print(
          ja
            ? '  (--yes 指定のため、0 キャラのままデフォルトアイコンで続行します)'
            : '  (--yes specified: continuing with 0 packs and the default icon)'
        );
      }
    } else {
      // Pre-build pack integrity check when 1+ packs exist
      if (packIssues.length > 0) {
        io.print(
          style.yellow(
            ja
              ? `  警告: キャラクターパックに ${packIssues.length} 件の整合性エラーが検出されました:`
              : `  Warning: Found ${packIssues.length} character pack integrity issue(s):`
          )
        );
        for (const issue of packIssues.slice(0, 5)) {
          io.print(`    - ${issue}`);
        }
        if (packIssues.length > 5) {
          io.print(
            ja
              ? `    ... 他 ${packIssues.length - 5} 件`
              : `    ... and ${packIssues.length - 5} more`
          );
        }
        io.print(
          ja
            ? '  詳細確認: `npm run check:packs` を実行して修正することをおすすめします。'
            : '  Run `npm run check:packs` for full verification and fix before packaging.'
        );

        if (parsed.yes) {
          io.error(
            style.red(
              ja
                ? '非対話モード (--yes) のため中断しました。`npm run check:packs` で問題を修正してください。'
                : 'Aborted in non-interactive mode (--yes). Fix the pack issues with `npm run check:packs` first.'
            )
          );
          summary.exitCode = 1;
          return summary;
        }

        const continueBroken = await askYesNo(
          io,
          ja
            ? '  整合性警告がありますが、このままビルドを続行しますか？'
            : '  Pack integrity warnings were found. Continue anyway?',
          { defaultYes: false, lang }
        );
        if (!continueBroken) {
          io.print(
            ja
              ? '中断しました。`npm run check:packs` で修正後に再実行してください。'
              : 'Aborted. Run `npm run check:packs` to inspect and fix the issues.'
          );
          summary.cancelled = true;
          summary.exitCode = 0;
          return summary;
        }
      }

      if (parsed.pack) {
        selectedPack = packs.find((p) => p.id === parsed.pack || p.dirName === parsed.pack) || null;
        if (!selectedPack) {
          io.error(
            style.red(
              ja
                ? `エラー: 指定されたパック "${parsed.pack}" は見つかりません（検出済み: ${packs.map((p) => p.id).join(', ')}）。`
                : `Error: Pack "${parsed.pack}" not found (available: ${packs.map((p) => p.id).join(', ')}).`
            )
          );
          summary.exitCode = 1;
          return summary;
        }
        io.print(
          ja
            ? `  指定パック: ${formatPackLabel(selectedPack, lang)}`
            : `  Selected pack: ${formatPackLabel(selectedPack, lang)}`
        );
      } else if (packs.length === 1) {
        selectedPack = packs[0];
        io.print(
          ja
            ? `  検出済み (1 件): ${formatPackLabel(selectedPack, lang)}`
            : `  Detected (1 pack): ${formatPackLabel(selectedPack, lang)}`
        );
        if (selectedPack.avatarRelPath) {
          io.print(
            ja
              ? `  アバター画像を検出: ${selectedPack.avatarRelPath}`
              : `  Avatar image found: ${selectedPack.avatarRelPath}`
          );
        }
      } else {
        io.print(
          ja
            ? `  検出済み (${packs.length} 件) — すべてアプリに同梱され、起動後にメニューから切替できます:`
            : `  Detected (${packs.length} packs) — all packs are bundled and switchable from the tray menu:`
        );
        if (parsed.yes) {
          selectedPack = packs[0];
          io.print(
            ja
              ? `  (--yes 指定のため先頭パックをアイコン候補に選択: ${formatPackLabel(selectedPack, lang)})`
              : `  (--yes specified: using first pack for icon suggestion: ${formatPackLabel(selectedPack, lang)})`
          );
        } else {
          packs.forEach((p, idx) => {
            const avatarTag = p.avatarRelPath
              ? ja
                ? ` [${p.avatarRelPath}]`
                : ` [${p.avatarRelPath}]`
              : ja
                ? ' [アバターなし]'
                : ' [no avatar]';
            io.print(`    ${idx + 1}) ${formatPackLabel(p, lang)}${avatarTag}`);
          });
          io.print(
            `    ${packs.length + 1}) ${
              ja
                ? 'キャラを選ばずデフォルトアイコンを使う'
                : 'Use default icon (no character icon)'
            }`
          );
          const pick = await askChoice(
            io,
            ja ? '  アイコンの基準にするキャラクターを選択' : '  Choose character for app icon',
            packs.length + 1,
            { defaultChoice: 1, lang }
          );
          selectedPack = pick <= packs.length ? packs[pick - 1] : null;
        }
      }
    }
    summary.selectedPackId = selectedPack ? selectedPack.id : null;

    // Step 2: App icon selection
    io.print('');
    io.print(style.bold(ja ? '[2/5] アプリアイコンの選択' : '[2/5] App Icon Selection'));

    const defaultIconPath = path.join(repoRoot, 'electron', 'app-icon.png');
    let chosenIconPath = defaultIconPath;
    let iconSource = 'default'; // 'default' | 'avatar' | 'custom'

    const validateAndWarnIcon = (candidatePath, { allowRetry = false } = {}) => {
      const info = inspectPngFile(candidatePath, {
        existsSync: fsOps.existsSync,
        statSync: fsOps.statSync,
        readFileSync: fsOps.readFileSync,
      });
      if (!info.ok) {
        let msg;
        if (info.reason === 'not-found') {
          msg = ja
            ? `ファイルが見つかりません: ${candidatePath}`
            : `File not found: ${candidatePath}`;
        } else if (info.reason === 'not-file') {
          msg = ja
            ? `通常のファイルではありません: ${candidatePath}`
            : `Path is not a file: ${candidatePath}`;
        } else if (info.reason === 'not-png') {
          msg = ja
            ? `有効な PNG 画像ファイルではありません: ${candidatePath}`
            : `Not a valid PNG image file: ${candidatePath}`;
        } else {
          msg = ja
            ? `アイコンファイルを読み込めません: ${candidatePath}`
            : `Unable to read icon file: ${candidatePath}`;
        }
        if (allowRetry) {
          io.print(style.yellow(`  ${msg}`));
          return { ok: false, info };
        }
        io.error(style.red(`${ja ? 'エラー' : 'Error'}: ${msg}`));
        return { ok: false, info };
      }

      if (info.isSquare === false) {
        io.print(
          style.yellow(
            ja
              ? `  警告: 選択されたアイコンは正方形ではありません (${info.width}×${info.height})。macOS アイコン変換時に縦横比が引き伸ばされるため、正方形（1024×1024 推奨）の PNG を推奨します。`
              : `  Warning: Selected icon is non-square (${info.width}x${info.height}). sips will stretch it to square during .icns conversion; a square PNG (1024x1024 recommended) is advised.`
          )
        );
      }
      return { ok: true, info };
    };

    if (parsed.icon) {
      if (parsed.icon.toLowerCase() === 'default') {
        chosenIconPath = defaultIconPath;
        iconSource = 'default';
        io.print(
          ja
            ? `  指定アイコン: デフォルトアイコン (${toDisplayPath(defaultIconPath, repoRoot)})`
            : `  Selected icon: Default icon (${toDisplayPath(defaultIconPath, repoRoot)})`
        );
      } else {
        const resolved = expandUserPath(parsed.icon, { cwd, homedir });
        const res = validateAndWarnIcon(resolved, { allowRetry: false });
        if (!res.ok) {
          summary.exitCode = 1;
          return summary;
        }
        chosenIconPath = resolved;
        iconSource = 'custom';
        io.print(
          ja
            ? `  指定アイコン: ${toDisplayPath(resolved, repoRoot)}`
            : `  Selected icon: ${toDisplayPath(resolved, repoRoot)}`
        );
      }
    } else if (parsed.yes) {
      if (selectedPack?.avatarPath) {
        const res = validateAndWarnIcon(selectedPack.avatarPath, { allowRetry: false });
        if (res.ok) {
          chosenIconPath = selectedPack.avatarPath;
          iconSource = 'avatar';
        }
      }
      io.print(
        ja
          ? `  使用アイコン: ${toDisplayPath(chosenIconPath, repoRoot)}`
          : `  Using icon: ${toDisplayPath(chosenIconPath, repoRoot)}`
      );
    } else {
      const hasAvatar = Boolean(selectedPack?.avatarPath);
      const optionsList = [];
      if (hasAvatar) {
        const charName = ja ? selectedPack.names.ja : selectedPack.names.en;
        optionsList.push({
          kind: 'avatar',
          path: selectedPack.avatarPath,
          label: ja
            ? `${charName} のアバター (${selectedPack.avatarRelPath}) [おすすめ]`
            : `${charName} avatar (${selectedPack.avatarRelPath}) [Recommended]`,
        });
      }
      optionsList.push({
        kind: 'default',
        path: defaultIconPath,
        label: ja
          ? `デフォルトアイコン (electron/app-icon.png)${hasAvatar ? '' : ' [おすすめ]'}`
          : `Default icon (electron/app-icon.png)${hasAvatar ? '' : ' [Recommended]'}`,
      });
      optionsList.push({
        kind: 'custom',
        path: null,
        label: ja ? '別の PNG ファイルパスを指定する' : 'Specify a custom PNG file path',
      });

      optionsList.forEach((item, idx) => {
        io.print(`  ${idx + 1}) ${item.label}`);
      });

      while (true) {
        const choiceIdx = await askChoice(
          io,
          ja ? '  選択してください' : '  Select an option',
          optionsList.length,
          { defaultChoice: 1, lang }
        );
        const picked = optionsList[choiceIdx - 1];
        if (picked.kind === 'custom') {
          const rawCustom = await io.prompt(
            ja
              ? '  PNG ファイルパスを入力（空欄で選択肢へ戻る）: '
              : '  Enter PNG file path (blank to go back): '
          );
          const trimmed = normalizePromptFilePath(rawCustom);
          if (!trimmed) continue;
          const resolved = expandUserPath(trimmed, { cwd, homedir });
          const res = validateAndWarnIcon(resolved, { allowRetry: true });
          if (!res.ok) continue;
          chosenIconPath = resolved;
          iconSource = 'custom';
          break;
        } else {
          const res = validateAndWarnIcon(picked.path, { allowRetry: true });
          if (!res.ok) continue;
          chosenIconPath = picked.path;
          iconSource = picked.kind;
          break;
        }
      }
    }

    summary.iconSource = iconSource;
    summary.iconPath = chosenIconPath;

    // Step 3: Production build (`npm run build`)
    io.print('');
    io.print(
      style.bold(
        ja ? '[3/5] フロントエンド本番ビルド (npm run build)' : '[3/5] Frontend Production Build (npm run build)'
      )
    );

    const distStatus = checkDistStatus({
      repoRoot,
      packs,
      existsSync: fsOps.existsSync,
      statSync: fsOps.statSync,
      readdirSync: fsOps.readdirSync,
    });

    let shouldRunBuild = false;
    if (parsed.rebuild === true) {
      shouldRunBuild = true;
    } else if (parsed.rebuild === false) {
      if (!distStatus.exists) {
        io.error(
          style.red(
            ja
              ? 'エラー: --skip-build が指定されましたが、dist/index.html が存在しません。先に `npm run build` を実行してください。'
              : 'Error: --skip-build was specified, but dist/index.html does not exist. Run `npm run build` first.'
          )
        );
        summary.exitCode = 1;
        return summary;
      }
      shouldRunBuild = false;
      io.print(
        ja
          ? '  --skip-build 指定のため既存の dist/ をそのまま使用します。'
          : '  --skip-build specified: reusing existing dist/.'
      );
    } else {
      if (!distStatus.exists) {
        io.print(
          ja
            ? '  dist/index.html が未生成です（.app ビルドに必要）。'
            : '  dist/index.html does not exist yet (required for .app packaging).'
        );
        if (parsed.yes) {
          shouldRunBuild = true;
        } else {
          shouldRunBuild = await askYesNo(
            io,
            ja ? '  `npm run build` を実行しますか？' : '  Run `npm run build` now?',
            { defaultYes: true, lang }
          );
          if (!shouldRunBuild) {
            io.print(
              ja
                ? 'dist/ が未生成のため処理を中断しました。`npm run build` 実行後に再試行してください。'
                : 'Aborted because dist/ has not been built yet. Run `npm run build` and try again.'
            );
            summary.cancelled = true;
            summary.exitCode = 0;
            return summary;
          }
        }
      } else if (distStatus.reason === 'stale-packs') {
        io.print(
          style.yellow(
            ja
              ? `  dist/ に未反映のキャラクターパックがあります: ${distStatus.stalePacks.join(', ')}`
              : `  dist/ is missing built assets for pack(s): ${distStatus.stalePacks.join(', ')}`
          )
        );
        shouldRunBuild = parsed.yes
          ? true
          : await askYesNo(
              io,
              ja ? '  `npm run build` を実行して最新の状態にしますか？' : '  Run `npm run build` to include all packs?',
              { defaultYes: true, lang }
            );
      } else if (distStatus.reason === 'outdated') {
        io.print(
          ja
            ? '  ソースまたはキャラクターパックに更新があります。'
            : '  Source or character pack files are newer than dist/.'
        );
        shouldRunBuild = parsed.yes
          ? true
          : await askYesNo(
              io,
              ja ? '  `npm run build` を再実行しますか？' : '  Re-run `npm run build`?',
              { defaultYes: true, lang }
            );
      } else {
        io.print(
          ja
            ? '  最新の dist/ が見つかりました。'
            : '  Up-to-date dist/ build found.'
        );
        shouldRunBuild = parsed.yes
          ? false
          : await askYesNo(
              io,
              ja ? '  念のため `npm run build` を再実行しますか？' : '  Re-run `npm run build` anyway?',
              { defaultYes: false, lang }
            );
      }
    }

    if (shouldRunBuild) {
      const npmCmd = 'npm';
      const npmArgs = ['run', 'build'];
      const previewStr = recordCommand(npmCmd, npmArgs);
      if (parsed.dryRun) {
        io.print(`  [DRY-RUN] ${previewStr}`);
      } else {
        io.print(ja ? `  ▶ ${previewStr} を実行中...` : `  ▶ Running ${previewStr}...`);
        await runCommand(npmCmd, npmArgs, { cwd: repoRoot, env });
        io.print(style.green(ja ? '  ✓ 本番ビルド完了' : '  ✓ Production build complete'));
      }
      summary.ranBuild = true;
    }

    // Step 4: Package macOS .app bundle (`scripts/build-mac-pet-app.mjs`)
    io.print('');
    io.print(
      style.bold(
        ja
          ? `[4/5] macOS アプリバンドルの生成 (release/${APP_BUNDLE_NAME})`
          : `[4/5] Packaging macOS App Bundle (release/${APP_BUNDLE_NAME})`
      )
    );
    const iconDisplay = toDisplayPath(chosenIconPath, repoRoot);
    io.print(ja ? `  アイコン: ${iconDisplay}` : `  Icon: ${iconDisplay}`);

    const childEnv = { ...env };
    const envPrefix = {};
    if (iconSource === 'default') {
      // Prevent inheriting a stale shell PET_APP_ICON when the user explicitly chose the default icon
      delete childEnv.PET_APP_ICON;
    } else {
      childEnv.PET_APP_ICON = chosenIconPath;
      envPrefix.PET_APP_ICON = iconDisplay;
    }

    const buildScriptPath = path.join(repoRoot, 'scripts', 'build-mac-pet-app.mjs');
    const pkgCmdPreview = recordCommand(
      'node',
      ['scripts/build-mac-pet-app.mjs'],
      envPrefix
    );
    if (parsed.dryRun) {
      io.print(`  [DRY-RUN] ${pkgCmdPreview}`);
    } else {
      io.print(
        ja
          ? `  ▶ ${pkgCmdPreview} を実行中...`
          : `  ▶ Running ${pkgCmdPreview}...`
      );
      await runCommand(process.execPath, [buildScriptPath], {
        cwd: repoRoot,
        env: childEnv,
      });
      io.print(
        style.green(
          ja
            ? `  ✓ release/${APP_BUNDLE_NAME} を作成しました`
            : `  ✓ Created release/${APP_BUNDLE_NAME}`
        )
      );
    }
    summary.ranPackage = true;

    const releaseAppPath = path.join(repoRoot, 'release', APP_BUNDLE_NAME);

    // Step 5: Preview launch & /Applications installation
    io.print('');
    io.print(
      style.bold(
        ja
          ? '[5/5] プレビュー起動と /Applications への配置'
          : '[5/5] Preview Launch & /Applications Installation'
      )
    );

    // Helper to handle running instance safely (single-instance lock & in-use bundle)
    const maybeStopRunningInstance = async (reasonJa, reasonEn) => {
      const runningPids = detectRunning();
      if (runningPids.length === 0) return true;

      io.print(
        style.yellow(
          ja
            ? `  起動中の ${EXECUTABLE_NAME} (PID: ${runningPids.join(', ')}) を検出しました。${reasonJa}`
            : `  Running ${EXECUTABLE_NAME} detected (PID: ${runningPids.join(', ')}). ${reasonEn}`
        )
      );

      const shouldStop = parsed.yes
        ? true
        : await askYesNo(
            io,
            ja
              ? `  起動中の ${EXECUTABLE_NAME} を終了しますか？`
              : `  Quit the running ${EXECUTABLE_NAME} now?`,
            { defaultYes: true, lang }
          );

      if (!shouldStop) return false;

      if (parsed.dryRun) {
        const stopPreview = recordCommand('osascript', [
          '-e',
          `tell application id "${BUNDLE_ID}" to quit`,
        ]);
        io.print(`  [DRY-RUN] ${stopPreview}`);
        return true;
      }

      const stopRes = await stopRunning();
      if (stopRes.stopped) {
        io.print(
          style.green(
            ja
              ? `  ✓ 起動中の ${EXECUTABLE_NAME} を終了しました`
              : `  ✓ Quit running ${EXECUTABLE_NAME}`
          )
        );
        return true;
      }

      io.print(
        style.yellow(
          ja
            ? `  警告: ${EXECUTABLE_NAME} を自動終了できませんでした（メニューバーから手動で「終了」してください）。`
            : `  Warning: Could not automatically quit ${EXECUTABLE_NAME} (please quit it from the menu bar).`
        )
      );
      return false;
    };

    // 5a. Preview launch
    const shouldPreview =
      parsed.preview !== null
        ? parsed.preview
        : parsed.yes
          ? false
          : await askYesNo(
              io,
              ja
                ? `  作成したアプリをプレビュー起動しますか？ (open release/${APP_BUNDLE_NAME})`
                : `  Launch preview now? (open release/${APP_BUNDLE_NAME})`,
              { defaultYes: true, lang }
            );

    if (shouldPreview) {
      await maybeStopRunningInstance(
        '単一インスタンス制御のため、既存プロセスを終了しないと新しいビルドが表示されません。',
        'Because of single-instance locking, the existing instance must quit for the new build to open.'
      );
      const openPreviewStr = recordCommand('open', [`release/${APP_BUNDLE_NAME}`]);
      if (parsed.dryRun) {
        io.print(`  [DRY-RUN] ${openPreviewStr}`);
      } else {
        await runCommand('open', [releaseAppPath], { cwd: repoRoot, env });
        io.print(
          style.green(
            ja
              ? `  ▶ release/${APP_BUNDLE_NAME} を起動しました（メニューバーと画面をご確認ください）。`
              : `  ▶ Launched release/${APP_BUNDLE_NAME} (check your menu bar and desktop).`
          )
        );
        if (!parsed.yes) {
          await io.prompt(
            ja
              ? '  確認が終わったら Enter キーを押して次へ進んでください...'
              : '  Press Enter when ready to continue...'
          );
        }
      }
      summary.ranPreview = true;
    }

    // 5b. Install to /Applications (or custom --install-dir)
    const targetDir = expandUserPath(
      parsed.installDir || options.applicationsDir || DEFAULT_APPLICATIONS_DIR,
      { cwd, homedir }
    );
    const targetAppPath = path.join(targetDir, APP_BUNDLE_NAME);

    const shouldInstall =
      parsed.install !== null
        ? parsed.install
        : parsed.yes
          ? false
          : await askYesNo(
              io,
              ja
                ? `  ${targetAppPath} へ配置しますか？`
                : `  Install to ${targetAppPath}?`,
              { defaultYes: true, lang }
            );

    if (shouldInstall) {
      const existingTarget = fsOps.existsSync(targetAppPath);
      let proceedInstall = true;

      if (existingTarget && !parsed.yes) {
        proceedInstall = await askYesNo(
          io,
          ja
            ? `  既存の ${targetAppPath} が見つかりました。安全に置き換えますか？`
            : `  Existing ${targetAppPath} found. Safely replace it?`,
          { defaultYes: true, lang }
        );
      }

      if (proceedInstall) {
        await maybeStopRunningInstance(
          '安全にアプリを置き換えるため、配置前に終了する必要があります。',
          'It should be closed before replacing the installed app bundle.'
        );

        const dittoPreview = recordCommand('ditto', [
          `release/${APP_BUNDLE_NAME}`,
          targetAppPath,
        ]);

        if (parsed.dryRun) {
          io.print(
            ja
              ? `  [DRY-RUN] ステージング経由で安全に配置: ${dittoPreview}`
              : `  [DRY-RUN] Staged safe install: ${dittoPreview}`
          );
          summary.installedPath = targetAppPath;
        } else {
          io.print(
            ja
              ? `  ▶ ditto で ${targetAppPath} へ安全に配置中...`
              : `  ▶ Safely installing to ${targetAppPath} with ditto...`
          );
          let installRes = installBundle({
            sourceApp: releaseAppPath,
            targetDir,
            bundleName: APP_BUNDLE_NAME,
          });

          // Permission fallback when /Applications is not writable
          if (!installRes.ok && installRes.code === 'PERMISSION_DENIED') {
            const userAppsDir = path.join(homedir, 'Applications');
            const userAppPath = path.join(userAppsDir, APP_BUNDLE_NAME);
            io.print(
              style.yellow(
                ja
                  ? `  書き込み権限が不足しているため ${targetAppPath} に直接配置できませんでした。`
                  : `  Insufficient write permissions to install directly into ${targetAppPath}.`
              )
            );

            const canTryUserApps =
              path.resolve(targetDir) !== path.resolve(userAppsDir) && !parsed.yes;
            if (canTryUserApps) {
              const useUserApps = await askYesNo(
                io,
                ja
                  ? `  代わりにユーザー用アプリケーションフォルダ (${userAppPath}) へ配置しますか？`
                  : `  Install into your user Applications folder (${userAppPath}) instead?`,
                { defaultYes: true, lang }
              );
              if (useUserApps) {
                installRes = installBundle({
                  sourceApp: releaseAppPath,
                  targetDir: userAppsDir,
                  bundleName: APP_BUNDLE_NAME,
                });
              }
            }

            if (!installRes.ok) {
              io.print(
                ja
                  ? '  手動で配置する場合は、以下のいずれかを実行してください:'
                  : '  To install manually, run either of the following:'
              );
              io.print(
                `    1) sudo rm -rf "${targetAppPath}" && sudo ditto "${releaseAppPath}" "${targetAppPath}"`
              );
              io.print(
                ja
                  ? `    2) Finder で表示して Applications へドラッグ: open -R "release/${APP_BUNDLE_NAME}"`
                  : `    2) Reveal in Finder and drag to Applications: open -R "release/${APP_BUNDLE_NAME}"`
              );
            }
          } else if (!installRes.ok) {
            io.error(
              style.red(
                ja
                  ? `エラー: 配置に失敗しました (${installRes.error?.message || installRes.code})。${installRes.restored ? '既存のアプリは復元されました。' : ''}`
                  : `Error: Installation failed (${installRes.error?.message || installRes.code}).${installRes.restored ? ' The previous app bundle was restored.' : ''}`
              )
            );
            summary.exitCode = 1;
            return summary;
          }

          if (installRes.ok) {
            summary.installedPath = installRes.targetApp;
            io.print(
              style.green(
                ja
                  ? `  ✓ ${installRes.targetApp} に配置しました`
                  : `  ✓ Installed to ${installRes.targetApp}`
              )
            );
          }
        }
      }
    }

    // 5c. Launch installed app
    if (summary.installedPath) {
      const shouldLaunch =
        parsed.launch !== null
          ? parsed.launch
          : parsed.yes
            ? false
            : await askYesNo(
                io,
                ja
                  ? `  配置した ${summary.installedPath} を今すぐ起動しますか？`
                  : `  Launch ${summary.installedPath} now?`,
                { defaultYes: true, lang }
              );

      if (shouldLaunch) {
        const launchPreview = recordCommand('open', [summary.installedPath]);
        if (parsed.dryRun) {
          io.print(`  [DRY-RUN] ${launchPreview}`);
        } else {
          await runCommand('open', [summary.installedPath], { cwd: repoRoot, env });
          io.print(
            style.green(
              ja
                ? `  ▶ ${summary.installedPath} を起動しました`
                : `  ▶ Launched ${summary.installedPath}`
            )
          );
        }
        summary.launchedInstalled = true;
      }
    }

    if (!shouldPreview && !shouldInstall) {
      io.print(
        parsed.yes
          ? ja
            ? '  (--yes 指定のためプレビュー起動・/Applications 配置はスキップしました。必要に応じて --preview / --install を指定してください)'
            : '  (--yes specified: skipping preview and /Applications install. Pass --preview or --install to include them.)'
          : ja
            ? '  プレビュー起動および配置をスキップしました。'
            : '  Skipped preview launch and installation.'
      );
    }

    // Final completion summary & macOS permissions guidance
    io.print('');
    io.print('='.repeat(ja ? 46 : title.length));
    const finalLocation = summary.installedPath || `release/${APP_BUNDLE_NAME}`;
    io.print(
      style.bold(
        style.green(
          parsed.dryRun
            ? ja
              ? `[DRY-RUN 完了] 実行予定の出力先: ${finalLocation}`
              : `[DRY-RUN Complete] Planned output: ${finalLocation}`
            : ja
              ? `完了！ ${finalLocation} からいつでも起動できます。`
              : `Done! You can launch the app anytime from ${finalLocation}.`
        )
      )
    );
    io.print(
      ja
        ? '設定保存先: ~/Library/Application Support/2d-rig-companion/'
        : 'User data folder: ~/Library/Application Support/2d-rig-companion/'
    );
    io.print('');
    io.print(
      style.bold(
        ja
          ? '初回起動・再ビルド時の macOS 権限設定（必要な機能のみ）:'
          : 'macOS Permissions (only for features you use):'
      )
    );
    io.print(
      ja
        ? `  「システム設定 > プライバシーとセキュリティ」で ${APP_BUNDLE_NAME} を許可してください。`
        : `  Allow ${APP_BUNDLE_NAME} in System Settings > Privacy & Security:`
    );
    io.print(
      ja
        ? '  - 打鍵連動・クリックスルー固定: 「アクセシビリティ」および「入力監視」'
        : '  - Global input nod & click-through lock: Accessibility and Input Monitoring'
    );
    io.print(
      ja
        ? '  - カメラ顔トラッキング / 音声口パク: 「カメラ」/「マイク」'
        : '  - Camera face tracking / mic lip-sync: Camera / Microphone'
    );
    io.print(
      style.dim(
        ja
          ? '  ※ ad-hoc 署名で再ビルドした後は、既存エントリの許可を一度オフ→オンにし直すと反映されます。'
          : '  Note: After an ad-hoc signed rebuild, toggling existing permission entries off and back on may be required.'
      )
    );

    return summary;
  } catch (err) {
    if (err instanceof UserCancelledError) {
      io.print('');
      io.print(ja ? 'キャンセルしました。' : 'Cancelled.');
      summary.cancelled = true;
      summary.exitCode = 130;
      return summary;
    }
    io.error(
      style.red(
        `${ja ? 'エラー' : 'Error'}: ${err instanceof Error ? err.message : String(err)}`
      )
    );
    summary.exitCode = typeof err?.exitCode === 'number' && err.exitCode > 0 ? err.exitCode : 1;
    return summary;
  } finally {
    if (ownIO) {
      io.close();
    }
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const result = await runBuildAppWizard({
    argv: process.argv.slice(2),
    cwd: process.cwd(),
  });
  process.exit(result.exitCode);
}
