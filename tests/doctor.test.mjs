import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  CORE_PACKAGES,
  MAC_PLIST_BUDDY_PATH,
  REPO_ROOT,
  detectMacSystemLocale,
  formatDoctorReport,
  parseDoctorArgs,
  parseLocaleLanguageTag,
  parseMacAppleLanguagesOutput,
  resolveAgyBinaryForDoctor,
  resolveDoctorLang,
  resolveElectronBinaryForDoctor,
  runDoctor,
} from '../scripts/doctor.mjs';

const execFileAsync = promisify(execFile);

const EXPECTED_CHECK_IDS = [
  'node',
  'npm',
  'dependencies',
  'electron',
  'dist',
  'character-packs',
  'mediapipe',
  'tts-models',
  'qa-browser',
  'agy-cli',
  'macos-build-tools',
  'macos-koffi',
  'macos-permissions',
];

function createTempRepo({
  withNodeModules = true,
  withElectron = true,
  electronIncomplete = false,
  platform = 'darwin',
  arch = 'arm64',
  withDist = true,
  withMediapipe = true,
  withTtsModels = true,
  withIcons = true,
  withKoffi = true,
  packs = [],
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-test-repo-'));

  if (withNodeModules) {
    for (const pkg of CORE_PACKAGES) {
      const pkgDir = path.join(root, 'node_modules', pkg);
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: pkg }));
    }
  }

  if (withElectron) {
    const pkgDir = path.join(root, 'node_modules', 'electron');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: 'electron' }));
    if (platform === 'darwin') {
      const contentsDir = path.join(pkgDir, 'dist', 'Electron.app', 'Contents');
      const binPath = path.join(contentsDir, 'MacOS', 'Electron');
      fs.mkdirSync(path.dirname(binPath), { recursive: true });
      fs.writeFileSync(binPath, '');
      if (!electronIncomplete) {
        fs.writeFileSync(path.join(contentsDir, 'Info.plist'), '<plist/>');
        const fw = path.join(
          contentsDir,
          'Frameworks',
          'Electron Framework.framework',
          'Electron Framework'
        );
        fs.mkdirSync(path.dirname(fw), { recursive: true });
        fs.writeFileSync(fw, '');
      }
    } else if (platform === 'win32') {
      const binPath = path.join(pkgDir, 'dist', 'electron.exe');
      fs.mkdirSync(path.dirname(binPath), { recursive: true });
      fs.writeFileSync(binPath, '');
    } else {
      const binPath = path.join(pkgDir, 'dist', 'electron');
      fs.mkdirSync(path.dirname(binPath), { recursive: true });
      fs.writeFileSync(binPath, '');
    }
  }

  if (withDist) {
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'index.html'), '<!doctype html>');
  }

  if (withMediapipe) {
    const wasmDir = path.join(root, 'public', 'mediapipe', 'wasm');
    fs.mkdirSync(wasmDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'mediapipe', 'face_landmarker.task'), 'model');
    fs.writeFileSync(path.join(wasmDir, 'vision_wasm_internal.wasm'), 'wasm');
  }

  if (withTtsModels) {
    const ttsDir = path.join(root, 'public', 'tts', 'chibi-tts', 'chibi-runtime');
    const yomiDir = path.join(root, 'public', 'tts', 'chibi-yomi', 'chibi-runtime');
    const maidDir = path.join(root, 'public', 'tts', 'maid-k2-3481');
    fs.mkdirSync(ttsDir, { recursive: true });
    fs.mkdirSync(yomiDir, { recursive: true });
    fs.mkdirSync(maidDir, { recursive: true });
    fs.writeFileSync(path.join(ttsDir, 'chibi-tts-int4.gguf'), 'gguf');
    fs.writeFileSync(path.join(yomiDir, 'chibi-yomi-int4.gguf'), 'gguf');
    fs.writeFileSync(path.join(root, 'public', 'tts', 'chibi-yomi', 'words.tsv'), 'test\tテスト\n');
    fs.writeFileSync(path.join(maidDir, 'chibi-tts-int8.gguf'), 'gguf');
    fs.writeFileSync(path.join(maidDir, 'NOTICE'), 'Apache-2.0 NOTICE\n');
  }

  if (withIcons) {
    const electronDir = path.join(root, 'electron');
    fs.mkdirSync(electronDir, { recursive: true });
    fs.writeFileSync(path.join(electronDir, 'app-icon.png'), 'png');
    fs.writeFileSync(path.join(electronDir, 'tray-icon.png'), 'png');
  }

  if (withKoffi) {
    const koffiBin = path.join(
      root,
      'node_modules',
      'koffi',
      'build',
      'koffi',
      `darwin_${arch}`,
      'koffi.node'
    );
    fs.mkdirSync(path.dirname(koffiBin), { recursive: true });
    fs.writeFileSync(koffiBin, 'native');
  }

  for (const pack of packs) {
    const packDir = path.join(root, 'src', 'characters', pack.id);
    fs.mkdirSync(packDir, { recursive: true });
    if (pack.writePackJson !== false) {
      fs.writeFileSync(
        path.join(packDir, 'pack.json'),
        JSON.stringify({
          schema: 1,
          id: pack.id,
          assetBase: `./characters/${pack.id}`,
          rig: 'rig.json',
          license: pack.license ?? 'Local Test License',
        })
      );
    }
    if (pack.writePublicRig !== false) {
      const pubDir = path.join(root, 'public', 'characters', pack.id);
      fs.mkdirSync(pubDir, { recursive: true });
      fs.writeFileSync(
        path.join(pubDir, 'rig.json'),
        JSON.stringify({ schema: 2, parts: [] })
      );
    }
    if (pack.writeDistRig) {
      const distDir = path.join(root, 'dist', 'characters', pack.id);
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(
        path.join(distDir, 'rig.json'),
        JSON.stringify({ schema: 2, parts: [] })
      );
    }
  }

  return root;
}

function createFakeMacToolsFs(realRoot, { includeTools = ['PlistBuddy', 'sips', 'codesign', 'cp', 'iconutil', 'xattr'], chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', agyPath = null } = {}) {
  const virtualFiles = new Set();
  if (includeTools.includes('PlistBuddy')) virtualFiles.add(MAC_PLIST_BUDDY_PATH);
  for (const tool of ['sips', 'codesign', 'cp', 'iconutil', 'xattr']) {
    if (includeTools.includes(tool)) {
      virtualFiles.add(path.join('/usr/bin', tool));
    }
  }
  if (chromePath) virtualFiles.add(chromePath);
  if (agyPath) virtualFiles.add(agyPath);

  const existsSync = (p) => {
    if (virtualFiles.has(p)) return true;
    if (p.startsWith(realRoot)) return fs.existsSync(p);
    return false;
  };
  const statSync = (p) => {
    if (virtualFiles.has(p)) {
      return { isFile: () => true, isDirectory: () => false };
    }
    return fs.statSync(p);
  };
  return { existsSync, statSync };
}

test('parseDoctorArgs parses flags and resolveDoctorLang respects LC_ALL / LC_MESSAGES / LANG', () => {
  const def = parseDoctorArgs([]);
  assert.deepEqual(def, {
    json: false,
    strict: false,
    lang: null,
    noColor: false,
    help: false,
    invalidLang: null,
  });

  const parsed = parseDoctorArgs(['--json', '--strict', '--lang=ja', '--no-color']);
  assert.equal(parsed.json, true);
  assert.equal(parsed.strict, true);
  assert.equal(parsed.lang, 'ja');
  assert.equal(parsed.noColor, true);

  const spaceLang = parseDoctorArgs(['--lang', 'EN', '-h']);
  assert.equal(spaceLang.lang, 'en');
  assert.equal(spaceLang.help, true);

  const badLang = parseDoctorArgs(['--lang=fr']);
  assert.equal(badLang.lang, null);
  assert.equal(badLang.invalidLang, 'fr');

  const neutralFallback = {
    platform: 'linux',
    getMacSystemLocale: () => null,
    getIntlLocale: () => 'en-US',
  };

  assert.equal(resolveDoctorLang({ langArg: 'en', env: { LC_ALL: 'ja_JP.UTF-8' }, ...neutralFallback }), 'en');
  assert.equal(resolveDoctorLang({ env: { LC_ALL: 'ja_JP.UTF-8', LANG: 'en_US.UTF-8' }, ...neutralFallback }), 'ja');
  assert.equal(resolveDoctorLang({ env: { LC_MESSAGES: 'ja-JP', LANG: 'C' }, ...neutralFallback }), 'ja');
  assert.equal(resolveDoctorLang({ env: { LANG: 'ja_JP.UTF-8' }, ...neutralFallback }), 'ja');
  assert.equal(resolveDoctorLang({ env: { LANG: 'en_US.UTF-8' }, ...neutralFallback }), 'en');
  assert.equal(resolveDoctorLang({ env: {}, ...neutralFallback }), 'en');
});

test('resolveDoctorLang ignores non-language env tokens and falls back to macOS system locale then Intl', () => {
  // parseLocaleLanguageTag ignores empty / POSIX / encoding-only tokens
  assert.equal(parseLocaleLanguageTag(''), null);
  assert.equal(parseLocaleLanguageTag('C'), null);
  assert.equal(parseLocaleLanguageTag('C.UTF-8'), null);
  assert.equal(parseLocaleLanguageTag('POSIX'), null);
  assert.equal(parseLocaleLanguageTag('UTF-8'), null);
  assert.equal(parseLocaleLanguageTag('ja_JP.UTF-8'), 'ja');
  assert.equal(parseLocaleLanguageTag('en_US.UTF-8'), 'en');
  assert.equal(parseLocaleLanguageTag('fr-FR'), 'fr');

  // parseMacAppleLanguagesOutput extracts first valid entry from `defaults read -g AppleLanguages`
  assert.equal(
    parseMacAppleLanguagesOutput('(\n    "ja-JP",\n    "en-US"\n)\n'),
    'ja-JP'
  );
  assert.equal(
    parseMacAppleLanguagesOutput('(\n    en-US,\n    ja-JP\n)\n'),
    'en-US'
  );

  // LANG=UTF-8 / LC_ALL=C / POSIX / unset fall back to macOS system locale (mocked ja-JP -> ja)
  for (const env of [{}, { LANG: 'UTF-8' }, { LC_ALL: 'C', LANG: 'POSIX' }, { LC_ALL: 'C.UTF-8' }]) {
    assert.equal(
      resolveDoctorLang({
        env,
        platform: 'darwin',
        getMacSystemLocale: () => 'ja-JP',
        getIntlLocale: () => 'en-US',
      }),
      'ja'
    );
  }

  // Real `defaults` parsing via mocked execFileSync (AppleLanguages, and AppleLocale fallback)
  assert.equal(
    detectMacSystemLocale({
      execFileSync: (_cmd, args) =>
        args.includes('AppleLanguages') ? '(\n    "ja-JP",\n    "en-JP"\n)\n' : '',
    }),
    'ja-JP'
  );
  assert.equal(
    detectMacSystemLocale({
      execFileSync: (_cmd, args) => {
        if (args.includes('AppleLanguages')) throw new Error('Domain not found');
        return 'ja_JP\n';
      },
    }),
    'ja_JP'
  );

  // Explicit LANG=en_US.UTF-8 takes priority over macOS ja-JP fallback
  let macLookupCalled = false;
  assert.equal(
    resolveDoctorLang({
      env: { LANG: 'en_US.UTF-8' },
      platform: 'darwin',
      getMacSystemLocale: () => {
        macLookupCalled = true;
        return 'ja-JP';
      },
      getIntlLocale: () => 'ja-JP',
    }),
    'en'
  );
  assert.equal(macLookupCalled, false);

  // LC_ALL=C skips C and respects LANG=en_US.UTF-8 without falling back to macOS ja-JP
  assert.equal(
    resolveDoctorLang({
      env: { LC_ALL: 'C', LANG: 'en_US.UTF-8' },
      platform: 'darwin',
      getMacSystemLocale: () => 'ja-JP',
      getIntlLocale: () => 'ja-JP',
    }),
    'en'
  );

  // Explicit --lang=en / --lang=ja always wins over env and macOS system locale
  assert.equal(
    resolveDoctorLang({
      langArg: 'en',
      env: { LANG: 'ja_JP.UTF-8' },
      platform: 'darwin',
      getMacSystemLocale: () => 'ja-JP',
      getIntlLocale: () => 'ja-JP',
    }),
    'en'
  );
  assert.equal(
    resolveDoctorLang({
      langArg: 'ja',
      env: { LANG: 'en_US.UTF-8' },
      platform: 'darwin',
      getMacSystemLocale: () => 'en-US',
      getIntlLocale: () => 'en-US',
    }),
    'ja'
  );

  // When macOS defaults lookup fails or on non-darwin, falls back to Intl locale
  assert.equal(
    resolveDoctorLang({
      env: { LANG: 'UTF-8' },
      platform: 'darwin',
      execFileSync: () => {
        throw new Error('defaults unavailable');
      },
      getIntlLocale: () => 'ja-JP',
    }),
    'ja'
  );
  assert.equal(
    resolveDoctorLang({
      env: {},
      platform: 'linux',
      getMacSystemLocale: () => 'ja-JP',
      getIntlLocale: () => 'ja-JP',
    }),
    'ja'
  );
  assert.equal(
    resolveDoctorLang({
      env: { LANG: 'UTF-8' },
      platform: 'darwin',
      getMacSystemLocale: () => 'en-US',
      getIntlLocale: () => 'ja-JP',
    }),
    'en'
  );
});

test('runDoctor reports healthy 0-pack macOS setup with exitCode 0 and all 13 checks', async () => {
  const repoRoot = createTempRepo({ platform: 'darwin', arch: 'arm64' });
  try {
    const vfs = createFakeMacToolsFs(repoRoot);
    const report = await runDoctor({
      repoRoot,
      cwd: repoRoot,
      platform: 'darwin',
      arch: 'arm64',
      nodeVersion: '22.21.1',
      npmVersion: '10.9.4',
      env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
      existsSync: vfs.existsSync,
      statSync: vfs.statSync,
      playwrightExecutablePath: () => null,
      strict: true,
    });

    assert.equal(report.schemaVersion, 1);
    assert.equal(report.lang, 'en');
    assert.equal(report.exitCode, 0);
    assert.deepEqual(
      report.checks.map((c) => c.id),
      EXPECTED_CHECK_IDS
    );
    assert.equal(report.summary.fail, 0);
    assert.equal(report.summary.warn, 0);
    assert.equal(report.summary.info, 3); // character-packs (0), agy-cli (optional), macos-permissions (INFO)
    assert.equal(report.summary.ok, 10);

    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    assert.equal(byId['character-packs'].status, 'INFO');
    assert.equal(byId['character-packs'].details.count, 0);
    assert.equal(byId['agy-cli'].status, 'INFO');
    assert.equal(byId['macos-koffi'].status, 'OK');
    assert.equal(byId['macos-permissions'].status, 'INFO');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('runDoctor flags fatal Node < 22, missing npm, and missing node_modules with exitCode 1', async () => {
  const repoRoot = createTempRepo({
    withNodeModules: false,
    withElectron: false,
    withDist: false,
    withKoffi: false,
    platform: 'linux',
  });
  try {
    const report = await runDoctor({
      repoRoot,
      cwd: repoRoot,
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '20.18.0',
      env: { PATH: '' },
      execFileSync: () => {
        throw new Error('ENOENT');
      },
      playwrightExecutablePath: () => null,
    });

    assert.equal(report.exitCode, 1);
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    assert.equal(byId.node.status, 'FAIL');
    assert.equal(byId.npm.status, 'FAIL');
    assert.equal(byId.dependencies.status, 'FAIL');
    assert.equal(byId.electron.status, 'WARN');
    assert.equal(byId.dist.status, 'WARN');
    assert.equal(byId['macos-build-tools'].status, 'INFO');
    assert.equal(byId['macos-build-tools'].details.skipped, true);
    assert.equal(byId['macos-koffi'].status, 'INFO');
    assert.equal(byId['macos-koffi'].details.skipped, true);
    assert.equal(byId['macos-permissions'].status, 'INFO');
    assert.equal(byId['macos-permissions'].details.skipped, true);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('runDoctor treats Node 22.12, incomplete Electron, missing koffi, and missing Chrome as WARN (exit 0 normal, 1 strict)', async () => {
  const repoRoot = createTempRepo({
    platform: 'darwin',
    arch: 'arm64',
    electronIncomplete: true,
    withKoffi: false,
    withDist: false,
    withMediapipe: false,
    withTtsModels: false,
  });
  try {
    const vfs = createFakeMacToolsFs(repoRoot, {
      includeTools: ['PlistBuddy', 'sips', 'codesign', 'cp'],
      chromePath: null,
    });

    const baseOpts = {
      repoRoot,
      cwd: repoRoot,
      platform: 'darwin',
      arch: 'arm64',
      nodeVersion: '22.12.0',
      npmVersion: '10.9.0',
      env: { PATH: '/usr/bin:/bin', QA_BROWSER_PATH: '/nonexistent/chrome', PET_AGY_PATH: '/nonexistent/agy' },
      existsSync: vfs.existsSync,
      statSync: vfs.statSync,
      playwrightExecutablePath: () => null,
    };

    const normal = await runDoctor({ ...baseOpts, strict: false });
    assert.equal(normal.exitCode, 0);
    assert.equal(normal.summary.fail, 0);

    const byId = Object.fromEntries(normal.checks.map((c) => [c.id, c]));
    assert.equal(byId.node.status, 'WARN');
    assert.equal(byId.electron.status, 'WARN');
    assert.equal(byId.electron.details.code, 'ELECTRON_INCOMPLETE_INSTALL');
    assert.match(byId.electron.fix, /install\.js/);
    assert.equal(byId.dist.status, 'WARN');
    assert.equal(byId.mediapipe.status, 'WARN');
    assert.equal(byId['tts-models'].status, 'WARN');
    assert.equal(byId['qa-browser'].status, 'WARN');
    assert.equal(byId['agy-cli'].status, 'WARN');
    assert.equal(byId['macos-koffi'].status, 'WARN');
    assert.equal(byId['macos-build-tools'].status, 'OK'); // iconutil absent uses JS fallback

    const strict = await runDoctor({ ...baseOpts, strict: true });
    assert.equal(strict.exitCode, 1);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('runDoctor detects installed character packs, stale dist/, and broken packs', async () => {
  const repoRoot = createTempRepo({
    platform: 'linux',
    withDist: true,
    packs: [
      { id: 'alpha-rig', writeDistRig: false },
      { id: 'broken-rig', writePublicRig: false },
    ],
  });
  try {
    const report = await runDoctor({
      repoRoot,
      cwd: repoRoot,
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '22.21.1',
      npmVersion: '10.9.4',
      env: { PATH: '' },
      playwrightExecutablePath: () => null,
    });
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    assert.equal(byId.dist.status, 'WARN');
    assert.deepEqual(byId.dist.details.stalePacks, ['alpha-rig', 'broken-rig']);
    assert.equal(byId['character-packs'].status, 'WARN');
    assert.equal(byId['character-packs'].details.count, 2);
    assert.equal(byId['character-packs'].fix, 'npm run check:packs');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('resolveAgyBinaryForDoctor and resolveElectronBinaryForDoctor handle env overrides cleanly', () => {
  const agyEnvOk = resolveAgyBinaryForDoctor({
    env: { PET_AGY_PATH: '/custom/agy' },
    platform: 'linux',
    existsSync: (p) => p === '/custom/agy',
    statSync: () => ({ isFile: () => true }),
  });
  assert.equal(agyEnvOk.ok, true);
  assert.equal(agyEnvOk.source, 'PET_AGY_PATH');

  const agyPathOk = resolveAgyBinaryForDoctor({
    env: { PATH: '/opt/bin:/usr/local/bin' },
    platform: 'linux',
    existsSync: (p) => p === '/opt/bin/agy',
    statSync: () => ({ isFile: () => true }),
  });
  assert.equal(agyPathOk.ok, true);
  assert.equal(agyPathOk.source, 'PATH');
  assert.equal(agyPathOk.binaryPath, '/opt/bin/agy');

  const electronLinux = resolveElectronBinaryForDoctor({
    repoRoot: '/fake/repo',
    platform: 'linux',
    env: { ELECTRON_OVERRIDE_DIST_PATH: '/opt/electron-dist' },
    existsSync: (p) => p === '/opt/electron-dist/electron',
    readFileSync: () => '',
  });
  assert.equal(electronLinux.ok, true);
  assert.equal(electronLinux.binaryPath, '/opt/electron-dist/electron');
});

test('formatDoctorReport renders aligned Japanese and English text with stable English JSON keys', async () => {
  const repoRoot = createTempRepo({ platform: 'linux', withDist: false });
  try {
    const jaReport = await runDoctor({
      repoRoot,
      cwd: repoRoot,
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '22.21.1',
      npmVersion: '10.9.4',
      lang: 'ja',
      env: { PATH: '' },
      playwrightExecutablePath: () => null,
    });

    assert.equal(jaReport.lang, 'ja');
    assert.deepEqual(
      jaReport.checks.map((c) => c.id),
      EXPECTED_CHECK_IDS
    );
    for (const check of jaReport.checks) {
      assert.ok(['OK', 'WARN', 'FAIL', 'INFO'].includes(check.status));
    }

    const formattedJa = formatDoctorReport(jaReport, { color: false });
    assert.match(formattedJa, /環境診断 \(Doctor\)/);
    assert.match(formattedJa, /チェック結果:/);
    assert.match(formattedJa, /おすすめの次のステップ:/);
    assert.match(formattedJa, /\[INFO\]/);
    assert.match(formattedJa, /\[WARN\]/);

    const enReport = await runDoctor({
      repoRoot,
      cwd: repoRoot,
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '22.21.1',
      npmVersion: '10.9.4',
      lang: 'en',
      env: { PATH: '' },
      playwrightExecutablePath: () => null,
    });
    const formattedEn = formatDoctorReport(enReport, { color: false });
    assert.match(formattedEn, /Environment Doctor/);
    assert.match(formattedEn, /Recommended Next Steps:/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('runDoctor tts-models check reports OK when all assets exist and WARN when maid-k2-3481 assets are missing', async () => {
  const repoRoot = createTempRepo({
    platform: 'linux',
    withDist: true,
    withTtsModels: true,
  });
  try {
    const okReport = await runDoctor({
      repoRoot,
      cwd: repoRoot,
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '22.21.1',
      npmVersion: '10.9.4',
      lang: 'en',
      env: { PATH: '' },
      playwrightExecutablePath: () => null,
    });
    const okTts = okReport.checks.find((c) => c.id === 'tts-models');
    assert.equal(okTts?.status, 'OK');
    assert.equal(okTts?.details.presentCount, 5);
    assert.deepEqual(okTts?.details.missing, []);

    // Remove maid-k2-3481 model and NOTICE -> WARN listing both missing files
    fs.unlinkSync(path.join(repoRoot, 'public', 'tts', 'maid-k2-3481', 'chibi-tts-int8.gguf'));
    fs.unlinkSync(path.join(repoRoot, 'public', 'tts', 'maid-k2-3481', 'NOTICE'));

    const warnReport = await runDoctor({
      repoRoot,
      cwd: repoRoot,
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '22.21.1',
      npmVersion: '10.9.4',
      lang: 'en',
      env: { PATH: '' },
      playwrightExecutablePath: () => null,
    });
    const warnTts = warnReport.checks.find((c) => c.id === 'tts-models');
    assert.equal(warnTts?.status, 'WARN');
    assert.equal(warnTts?.details.presentCount, 3);
    assert.deepEqual(warnTts?.details.missing, [
      path.join('public', 'tts', 'maid-k2-3481', 'chibi-tts-int8.gguf'),
      path.join('public', 'tts', 'maid-k2-3481', 'NOTICE'),
    ]);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('CLI execution supports --json, --lang=ja/en, locale auto-detection, --help, and invalid --lang', async () => {
  const scriptPath = path.join(REPO_ROOT, 'scripts', 'doctor.mjs');

  const { stdout: enJsonOut } = await execFileAsync(
    process.execPath,
    [scriptPath, '--json', '--lang=en'],
    { cwd: REPO_ROOT }
  );
  const enJson = JSON.parse(enJsonOut);
  assert.equal(enJson.schemaVersion, 1);
  assert.equal(enJson.lang, 'en');
  assert.equal(enJson.exitCode, 0);
  assert.deepEqual(
    enJson.checks.map((c) => c.id),
    EXPECTED_CHECK_IDS
  );

  const { stdout: jaJsonOut } = await execFileAsync(
    process.execPath,
    [scriptPath, '--json', '--lang=ja'],
    { cwd: REPO_ROOT }
  );
  const jaJson = JSON.parse(jaJsonOut);
  assert.equal(jaJson.lang, 'ja');
  assert.deepEqual(
    jaJson.checks.map((c) => c.id),
    EXPECTED_CHECK_IDS
  );
  assert.equal(jaJson.checks.find((c) => c.id === 'character-packs')?.status, 'INFO');

  const { stdout: jaAutoOut } = await execFileAsync(
    process.execPath,
    [scriptPath, '--no-color'],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, LC_ALL: 'ja_JP.UTF-8' },
    }
  );
  assert.match(jaAutoOut, /環境診断 \(Doctor\)/);
  assert.match(jaAutoOut, /サマリー:/);

  const { stdout: helpOut } = await execFileAsync(
    process.execPath,
    [scriptPath, '--help', '--lang=en'],
    { cwd: REPO_ROOT }
  );
  assert.match(helpOut, /Usage: npm run doctor/);

  await assert.rejects(
    () => execFileAsync(process.execPath, [scriptPath, '--lang=invalid'], { cwd: REPO_ROOT }),
    (err) => err.code === 1 && /Unsupported language|未対応の言語/.test(String(err.stderr))
  );
});
