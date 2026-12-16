import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  checkDistStatus,
  checkMacBuildPrerequisites,
  discoverCharacterPacks,
  installAppBundleSafely,
  inspectPngFile,
  normalizePromptFilePath,
  parseBuildAppArgs,
  runBuildAppWizard,
  stopRunningApp,
  UserCancelledError,
} from '../scripts/build-app.mjs';
import { MAC_PLIST_BUDDY_PATH } from '../scripts/doctor.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

/** Create a minimal valid 24-byte PNG header with IHDR width & height. */
function makePngBuffer(width = 1024, height = 1024) {
  const buf = Buffer.alloc(24);
  // PNG magic
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR chunk length (13) + type "IHDR"
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 4, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function createFakeMacRepo({
  withElectron = true,
  withKoffi = true,
  withIcons = true,
  withDist = true,
  arch = 'arm64',
  packs = [],
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-app-test-repo-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'test', version: '1.0.0' }));
  fs.mkdirSync(path.join(root, 'src', 'characters'), { recursive: true });
  fs.mkdirSync(path.join(root, 'public', 'characters'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts', 'build-mac-pet-app.mjs'), '// stub\n');

  if (withElectron) {
    const contentsDir = path.join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents');
    fs.mkdirSync(path.join(contentsDir, 'MacOS'), { recursive: true });
    fs.writeFileSync(path.join(contentsDir, 'MacOS', 'Electron'), '');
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

  if (withKoffi) {
    const koffiBin = path.join(root, 'node_modules', 'koffi', 'build', 'koffi', `darwin_${arch}`, 'koffi.node');
    fs.mkdirSync(path.dirname(koffiBin), { recursive: true });
    fs.writeFileSync(koffiBin, 'native');
  }

  if (withIcons) {
    const electronDir = path.join(root, 'electron');
    fs.mkdirSync(electronDir, { recursive: true });
    fs.writeFileSync(path.join(electronDir, 'app-icon.png'), makePngBuffer(1024, 1024));
    fs.writeFileSync(path.join(electronDir, 'tray-icon.png'), makePngBuffer(36, 36));
  }

  for (const pack of packs) {
    const packDir = path.join(root, 'src', 'characters', pack.id);
    fs.mkdirSync(packDir, { recursive: true });
    if (pack.writePackJson !== false) {
      fs.writeFileSync(
        path.join(packDir, 'pack.json'),
        JSON.stringify({
          schema: pack.schema ?? 1,
          id: pack.id,
          order: pack.order ?? 0,
          assetBase: `./characters/${pack.id}`,
          rig: 'rig.json',
          license: pack.license ?? 'Local Test License',
          avatar: { candidates: ['avatar.png'], badgeStyle: 'portrait' },
          i18n: {
            en: { name: pack.nameEn || pack.id },
            ja: { name: pack.nameJa || pack.nameEn || pack.id },
          },
        })
      );
    }

    const pubDir = path.join(root, 'public', 'characters', pack.id);
    fs.mkdirSync(path.join(pubDir, 'parts'), { recursive: true });

    const partSrc = `./characters/${pack.id}/parts/body.png`;
    if (pack.missingPart !== true) {
      fs.writeFileSync(path.join(pubDir, 'parts', 'body.png'), makePngBuffer(128, 128));
    }

    if (pack.writePublicRig !== false) {
      fs.writeFileSync(
        path.join(pubDir, 'rig.json'),
        JSON.stringify({
          schema: pack.rigSchema ?? 2,
          parts: [{ id: 'body', src: partSrc }],
        })
      );
    }

    if (pack.avatar) {
      const { width = 512, height = 512 } = typeof pack.avatar === 'object' ? pack.avatar : {};
      fs.writeFileSync(path.join(pubDir, 'avatar.png'), makePngBuffer(width, height));
    }

    if (pack.writeDistRig) {
      const distPackDir = path.join(root, 'dist', 'characters', pack.id);
      fs.mkdirSync(distPackDir, { recursive: true });
      fs.writeFileSync(path.join(distPackDir, 'rig.json'), JSON.stringify({ schema: 2, parts: [] }));
    }
  }

  if (withDist) {
    const distDir = path.join(root, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    const distIndex = path.join(distDir, 'index.html');
    fs.writeFileSync(distIndex, '<!doctype html>');
    // Ensure dist/index.html appears strictly newer than source files for "fresh" tests
    const future = new Date(Date.now() + 10_000);
    fs.utimesSync(distIndex, future, future);
  }

  return root;
}

function createFakeMacFs(realRoots, { tools = ['PlistBuddy', 'sips', 'codesign', 'cp', 'ditto'] } = {}) {
  const roots = Array.isArray(realRoots) ? realRoots : [realRoots];
  const virtualTools = new Set();
  if (tools.includes('PlistBuddy')) virtualTools.add(MAC_PLIST_BUDDY_PATH);
  for (const t of ['sips', 'codesign', 'cp', 'ditto']) {
    if (tools.includes(t)) virtualTools.add(path.join('/usr/bin', t));
  }

  const isInRealRoots = (p) => roots.some((r) => p === r || p.startsWith(`${r}${path.sep}`));

  return {
    existsSync: (p) => {
      if (virtualTools.has(p)) return true;
      if (isInRealRoots(p)) return fs.existsSync(p);
      return false;
    },
    statSync: (p) => {
      if (virtualTools.has(p)) {
        return { isFile: () => true, isDirectory: () => false, mtimeMs: 0 };
      }
      return fs.statSync(p);
    },
  };
}

function createScriptedIO(answers = []) {
  const queue = [...answers];
  const out = [];
  const err = [];
  const prompts = [];
  return {
    out,
    err,
    prompts,
    io: {
      isTTY: false,
      print(line = '') {
        out.push(String(line));
      },
      error(line = '') {
        err.push(String(line));
      },
      async prompt(question) {
        prompts.push(String(question));
        if (queue.length === 0) {
          throw new UserCancelledError('Unexpected EOF in test IO');
        }
        const next = queue.shift();
        if (next instanceof Error) throw next;
        return next;
      },
      close() {},
    },
  };
}

test('parseBuildAppArgs parses flags, values, and reports unknown/invalid options', () => {
  const parsed = parseBuildAppArgs([
    '--lang=ja',
    '--dry-run',
    '-y',
    '--pack',
    'my-char',
    '--icon=default',
    '--skip-build',
    '--preview',
    '--install',
    '--install-dir',
    '~/Applications',
    '--no-launch',
    '--no-color',
  ]);

  assert.equal(parsed.lang, 'ja');
  assert.equal(parsed.invalidLang, null);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.yes, true);
  assert.equal(parsed.pack, 'my-char');
  assert.equal(parsed.icon, 'default');
  assert.equal(parsed.rebuild, false);
  assert.equal(parsed.preview, true);
  assert.equal(parsed.install, true);
  assert.equal(parsed.installDir, '~/Applications');
  assert.equal(parsed.launch, false);
  assert.equal(parsed.noColor, true);
  assert.deepEqual(parsed.unknownArgs, []);
  assert.deepEqual(parsed.missingValues, []);

  const bad = parseBuildAppArgs(['--lang=fr', '--pack', '--bogus']);
  assert.equal(bad.invalidLang, 'fr');
  assert.deepEqual(bad.missingValues, ['--pack']);
  assert.deepEqual(bad.unknownArgs, ['--bogus']);
});

test('inspectPngFile and normalizePromptFilePath validate square/non-square PNGs and Terminal paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-app-png-'));
  try {
    const square = path.join(tmpDir, 'square.png');
    const wide = path.join(tmpDir, 'wide.png');
    const notPng = path.join(tmpDir, 'fake.txt');
    fs.writeFileSync(square, makePngBuffer(1024, 1024));
    fs.writeFileSync(wide, makePngBuffer(640, 320));
    fs.writeFileSync(notPng, 'hello world');

    const sqInfo = inspectPngFile(square);
    assert.equal(sqInfo.ok, true);
    assert.equal(sqInfo.width, 1024);
    assert.equal(sqInfo.height, 1024);
    assert.equal(sqInfo.isSquare, true);

    const wideInfo = inspectPngFile(wide);
    assert.equal(wideInfo.ok, true);
    assert.equal(wideInfo.width, 640);
    assert.equal(wideInfo.height, 320);
    assert.equal(wideInfo.isSquare, false);

    assert.equal(inspectPngFile(notPng).reason, 'not-png');
    assert.equal(inspectPngFile(path.join(tmpDir, 'missing.png')).reason, 'not-found');
    assert.equal(inspectPngFile(tmpDir).reason, 'not-file');

    assert.equal(normalizePromptFilePath(`'/tmp/My Icon.png'`), '/tmp/My Icon.png');
    assert.equal(normalizePromptFilePath(`"/tmp/My Icon.png"`), '/tmp/My Icon.png');
    assert.equal(normalizePromptFilePath(`/tmp/My\\ Icon.png`), '/tmp/My Icon.png');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('non-macOS platforms exit cleanly with localized guidance and never prompt', async () => {
  const repoRoot = createFakeMacRepo();
  try {
    for (const platform of ['linux', 'win32']) {
      const { io, err, prompts } = createScriptedIO();
      const res = await runBuildAppWizard({
        repoRoot,
        platform,
        argv: ['--lang=ja'],
        env: { PATH: '/usr/bin:/bin' },
        io,
      });
      assert.equal(res.exitCode, 1);
      assert.equal(prompts.length, 0);
      const stderrText = err.join('\n');
      assert.match(stderrText, new RegExp(platform));
      assert.match(stderrText, /npm run dev/);
    }

    // --help still succeeds on Linux
    const { io, out } = createScriptedIO();
    const helpRes = await runBuildAppWizard({
      repoRoot,
      platform: 'linux',
      argv: ['--help', '--lang=en'],
      io,
    });
    assert.equal(helpRes.exitCode, 0);
    assert.match(out.join('\n'), /Usage: npm run build:app/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('0-pack interactive cancellation shows character guide links and exits 0', async () => {
  const repoRoot = createFakeMacRepo({ packs: [] });
  try {
    const vfs = createFakeMacFs(repoRoot);
    const { io, out } = createScriptedIO(['']); // default [y/N] -> No
    const res = await runBuildAppWizard({
      repoRoot,
      platform: 'darwin',
      arch: 'arm64',
      env: { PATH: '/usr/bin:/bin', LANG: 'ja_JP.UTF-8' },
      existsSync: vfs.existsSync,
      statSync: vfs.statSync,
      io,
    });

    assert.equal(res.exitCode, 0);
    assert.equal(res.cancelled, true);
    assert.equal(res.ranPackage, false);
    const stdout = out.join('\n');
    assert.match(stdout, /docs\/character-pack-guide\.ja\.md/);
    assert.match(stdout, /\.agents\/skills\/create-character-pack\/SKILL\.md/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('0-pack --dry-run --yes defaults to build-only (no preview, no install) and executes zero commands', async () => {
  const repoRoot = createFakeMacRepo({ packs: [], withDist: false });
  try {
    const vfs = createFakeMacFs(repoRoot);
    const { io, out } = createScriptedIO();
    const executed = [];
    const res = await runBuildAppWizard({
      repoRoot,
      platform: 'darwin',
      arch: 'arm64',
      argv: ['--dry-run', '--yes', '--lang=ja'],
      env: { PATH: '/usr/bin:/bin', PET_APP_ICON: '/stale/shell/icon.png' },
      existsSync: vfs.existsSync,
      statSync: vfs.statSync,
      runCommand: async (cmd, args) => {
        executed.push([cmd, args]);
      },
      detectRunningApp: () => [],
      io,
    });

    assert.equal(res.exitCode, 0);
    assert.equal(res.dryRun, true);
    assert.equal(res.ranBuild, true);
    assert.equal(res.ranPackage, true);
    assert.equal(res.ranPreview, false);
    assert.equal(res.installedPath, null);
    assert.equal(res.launchedInstalled, false);
    assert.equal(executed.length, 0);
    assert.deepEqual(res.plannedCommands, [
      'npm run build',
      'node scripts/build-mac-pet-app.mjs',
    ]);
    const stdout = out.join('\n');
    assert.match(stdout, /DRY-RUN/);
    assert.match(stdout, /プライバシーとセキュリティ/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('1-pack interactive flow auto-suggests avatar, warns on non-square PNG, stops running app, previews, and installs', async () => {
  const repoRoot = createFakeMacRepo({
    withDist: true,
    packs: [
      {
        id: 'alpha-pet',
        nameJa: 'アルファちゃん',
        nameEn: 'Alpha Pet',
        avatar: { width: 640, height: 320 }, // non-square to test Option A warning
        writeDistRig: true,
      },
    ],
  });
  const appsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-app-apps-'));
  try {
    // Pre-create an existing installed app to exercise overwrite confirmation
    fs.mkdirSync(path.join(appsDir, '2DRigCompanion.app'), { recursive: true });
    fs.writeFileSync(path.join(appsDir, '2DRigCompanion.app', 'old-marker.txt'), 'old');

    const vfs = createFakeMacFs([repoRoot, appsDir]);
    const ran = [];
    let runningPids = [4242];
    let stopCount = 0;

    // Answers:
    // 1. Icon selection: [1] avatar
    // 2. Re-run npm run build? (dist is fresh, default N): 'n'
    // 3. Preview launch? [Y/n]: 'y'
    // 4. Stop running app before preview? [Y/n]: 'y'
    // 5. Press Enter after preview: ''
    // 6. Install to appsDir? [Y/n]: 'y'
    // 7. Existing app found, safely replace? [Y/n]: 'y'
    // 8. Stop running preview app before install? [Y/n]: 'y'
    // 9. Launch installed app? [Y/n]: 'y'
    const { io, out } = createScriptedIO(['1', 'n', 'y', 'y', '', 'y', 'y', 'y', 'y']);

    const res = await runBuildAppWizard({
      repoRoot,
      applicationsDir: appsDir,
      platform: 'darwin',
      arch: 'arm64',
      argv: ['--lang=ja'],
      env: { PATH: '/usr/bin:/bin' },
      existsSync: vfs.existsSync,
      statSync: vfs.statSync,
      detectRunningApp: () => runningPids,
      stopRunningApp: async () => {
        stopCount += 1;
        runningPids = [];
        return { stopped: true, hadRunning: true, remainingPids: [] };
      },
      runCommand: async (cmd, args, opts) => {
        ran.push({ cmd, args, env: opts?.env });
        if (args.some((a) => String(a).endsWith('build-mac-pet-app.mjs'))) {
          const outApp = path.join(repoRoot, 'release', '2DRigCompanion.app');
          fs.mkdirSync(outApp, { recursive: true });
          fs.writeFileSync(path.join(outApp, 'new-marker.txt'), 'new');
        }
        if (cmd === 'open' && args[0] === path.join(repoRoot, 'release', '2DRigCompanion.app')) {
          // Simulate preview app now running
          runningPids = [5353];
        }
      },
      execFileSync: (cmd, args) => {
        if (cmd === 'ditto') {
          fs.cpSync(args[0], args[1], { recursive: true });
          return '';
        }
        return '';
      },
      io,
    });

    assert.equal(res.exitCode, 0);
    assert.equal(res.selectedPackId, 'alpha-pet');
    assert.equal(res.iconSource, 'avatar');
    assert.equal(res.ranBuild, false);
    assert.equal(res.ranPackage, true);
    assert.equal(res.ranPreview, true);
    assert.equal(res.installedPath, path.join(appsDir, '2DRigCompanion.app'));
    assert.equal(res.launchedInstalled, true);
    assert.equal(stopCount, 2);

    // Verify PET_APP_ICON was passed directly as-is
    const pkgCall = ran.find((c) => c.args.some((a) => String(a).endsWith('build-mac-pet-app.mjs')));
    assert.ok(pkgCall);
    assert.equal(
      pkgCall.env.PET_APP_ICON,
      path.join(repoRoot, 'public', 'characters', 'alpha-pet', 'avatar.png')
    );

    // Verify non-square warning printed (Option A)
    assert.match(out.join('\n'), /640×320/);

    // Verify old stale file was NOT merged into replaced .app
    assert.equal(fs.existsSync(path.join(appsDir, '2DRigCompanion.app', 'old-marker.txt')), false);
    assert.equal(fs.existsSync(path.join(appsDir, '2DRigCompanion.app', 'new-marker.txt')), true);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(appsDir, { recursive: true, force: true });
  }
});

test('multi-pack selection orders by order/id, strips inherited PET_APP_ICON when default chosen, and handles custom PNG retry', async () => {
  const repoRoot = createFakeMacRepo({
    withDist: true,
    packs: [
      { id: 'zeta', order: 2, nameEn: 'Zeta', avatar: true, writeDistRig: true },
      { id: 'beta', order: 1, nameEn: 'Beta', avatar: false, writeDistRig: true },
    ],
  });
  const customPng = path.join(repoRoot, 'custom.png');
  fs.writeFileSync(customPng, makePngBuffer(512, 512));

  try {
    const discovered = discoverCharacterPacks({ repoRoot });
    assert.deepEqual(
      discovered.packs.map((p) => p.id),
      ['beta', 'zeta']
    );

    const vfs = createFakeMacFs(repoRoot);
    const pkgEnvs = [];

    // Case 1: Pick choice 3 ("Use default icon"), verify inherited PET_APP_ICON is removed
    {
      const { io } = createScriptedIO([
        '3', // pick default icon in step 1
        '1', // confirm default icon in step 2
        'n', // skip rebuild
        'n', // no preview
        'n', // no install
      ]);
      const res = await runBuildAppWizard({
        repoRoot,
        platform: 'darwin',
        arch: 'arm64',
        argv: ['--lang=en'],
        env: { PATH: '/usr/bin:/bin', PET_APP_ICON: '/should/be/removed.png' },
        existsSync: vfs.existsSync,
        statSync: vfs.statSync,
        runCommand: async (_cmd, args, opts) => {
          if (args.some((a) => String(a).endsWith('build-mac-pet-app.mjs'))) {
            pkgEnvs.push(opts?.env);
          }
        },
        io,
      });
      assert.equal(res.exitCode, 0);
      assert.equal(res.iconSource, 'default');
      assert.equal('PET_APP_ICON' in pkgEnvs[0], false);
    }

    // Case 2: Pick pack 1 (beta, no avatar) -> custom path option (2) -> invalid path retry -> valid custom.png
    {
      const { io, out } = createScriptedIO([
        '1', // pick beta (no avatar)
        '2', // choose custom PNG
        'nonexistent.png', // invalid -> retries option loop
        '2', // choose custom PNG again
        `"${customPng}"`, // valid quoted path
        'n', // skip rebuild
        'n', // no preview
        'n', // no install
      ]);
      const res = await runBuildAppWizard({
        repoRoot,
        platform: 'darwin',
        arch: 'arm64',
        argv: ['--lang=en'],
        env: { PATH: '/usr/bin:/bin' },
        existsSync: vfs.existsSync,
        statSync: vfs.statSync,
        runCommand: async (_cmd, args, opts) => {
          if (args.some((a) => String(a).endsWith('build-mac-pet-app.mjs'))) {
            pkgEnvs.push(opts?.env);
          }
        },
        io,
      });
      assert.equal(res.exitCode, 0);
      assert.equal(res.iconSource, 'custom');
      assert.equal(pkgEnvs[1].PET_APP_ICON, customPng);
      assert.match(out.join('\n'), /File not found/);
    }
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('pre-build pack integrity check warns on broken pack and respects [y/N] and --yes abort', async () => {
  const repoRoot = createFakeMacRepo({
    withDist: true,
    packs: [
      { id: 'broken-pack', missingPart: true, writeDistRig: true },
    ],
  });
  try {
    const vfs = createFakeMacFs(repoRoot);

    // Interactive default (No) aborts cleanly
    {
      const { io, out } = createScriptedIO(['']);
      const res = await runBuildAppWizard({
        repoRoot,
        platform: 'darwin',
        arch: 'arm64',
        argv: ['--lang=ja'],
        env: { PATH: '/usr/bin:/bin' },
        existsSync: vfs.existsSync,
        statSync: vfs.statSync,
        io,
      });
      assert.equal(res.exitCode, 0);
      assert.equal(res.cancelled, true);
      assert.match(out.join('\n'), /npm run check:packs/);
    }

    // --yes mode fails fast with exitCode 1
    {
      const { io, err } = createScriptedIO();
      const res = await runBuildAppWizard({
        repoRoot,
        platform: 'darwin',
        arch: 'arm64',
        argv: ['--yes', '--dry-run', '--lang=en'],
        env: { PATH: '/usr/bin:/bin' },
        existsSync: vfs.existsSync,
        statSync: vfs.statSync,
        io,
      });
      assert.equal(res.exitCode, 1);
      assert.match(err.join('\n'), /npm run check:packs/);
    }
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('checkDistStatus detects missing, stale-packs, outdated, and fresh dist/', () => {
  const repoRoot = createFakeMacRepo({
    withDist: true,
    packs: [{ id: 'p1', writeDistRig: false }],
  });
  try {
    const { packs } = discoverCharacterPacks({ repoRoot });
    const stale = checkDistStatus({ repoRoot, packs });
    assert.equal(stale.reason, 'stale-packs');
    assert.deepEqual(stale.stalePacks, ['p1']);

    // Write dist rig -> fresh
    const distPackDir = path.join(repoRoot, 'dist', 'characters', 'p1');
    fs.mkdirSync(distPackDir, { recursive: true });
    fs.writeFileSync(path.join(distPackDir, 'rig.json'), '{}');
    assert.equal(checkDistStatus({ repoRoot, packs }).reason, 'fresh');

    // Touch package.json into far future -> outdated
    const farFuture = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(repoRoot, 'package.json'), farFuture, farFuture);
    assert.equal(checkDistStatus({ repoRoot, packs }).reason, 'outdated');

    // Remove dist/index.html -> missing
    fs.unlinkSync(path.join(repoRoot, 'dist', 'index.html'));
    assert.equal(checkDistStatus({ repoRoot, packs }).reason, 'missing');
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('installAppBundleSafely rolls back existing app on swap failure and reports PERMISSION_DENIED cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-app-install-'));
  try {
    const sourceApp = path.join(tmpDir, 'release', '2DRigCompanion.app');
    const appsDir = path.join(tmpDir, 'Applications');
    const targetApp = path.join(appsDir, '2DRigCompanion.app');
    fs.mkdirSync(sourceApp, { recursive: true });
    fs.writeFileSync(path.join(sourceApp, 'version.txt'), 'v2');
    fs.mkdirSync(targetApp, { recursive: true });
    fs.writeFileSync(path.join(targetApp, 'version.txt'), 'v1');

    // Simulate failure when renaming staging -> targetApp (second rename call)
    let renameCalls = 0;
    const failingFs = {
      ...fs,
      renameSync(from, to) {
        renameCalls += 1;
        if (renameCalls === 2) {
          throw new Error('simulated rename failure');
        }
        return fs.renameSync(from, to);
      },
    };

    const failRes = installAppBundleSafely({
      sourceApp,
      targetDir: appsDir,
      fsOps: failingFs,
      execFileSync: (cmd, args) => {
        if (cmd === 'ditto') fs.cpSync(args[0], args[1], { recursive: true });
        return '';
      },
      pid: 999,
      now: () => 12345,
    });

    assert.equal(failRes.ok, false);
    assert.equal(failRes.code, 'INSTALL_FAILED');
    assert.equal(failRes.restored, true);
    // Original v1 app must still be intact, and no leftover temp dirs
    assert.equal(fs.readFileSync(path.join(targetApp, 'version.txt'), 'utf8'), 'v1');
    assert.deepEqual(fs.readdirSync(appsDir), ['2DRigCompanion.app']);

    // Simulate PERMISSION_DENIED on accessSync
    const permFs = {
      ...fs,
      accessSync() {
        const err = new Error('EACCES');
        err.code = 'EACCES';
        throw err;
      },
    };
    const permRes = installAppBundleSafely({
      sourceApp,
      targetDir: appsDir,
      fsOps: permFs,
      execFileSync: () => '',
    });
    assert.equal(permRes.ok, false);
    assert.equal(permRes.code, 'PERMISSION_DENIED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('permission-denied install offers ~/Applications fallback in interactive mode', async () => {
  const repoRoot = createFakeMacRepo({ withDist: true, packs: [] });
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'build-app-home-'));
  const lockedAppsDir = path.join(fakeHome, 'LockedApplications');
  fs.mkdirSync(lockedAppsDir, { recursive: true });

  try {
    const vfs = createFakeMacFs([repoRoot, fakeHome]);
    const installCalls = [];
    // Answers: 0-pack continue(y), icon default(1), skip rebuild(n), preview(n), install(y), fallback ~/Applications(y), launch(n)
    const { io, prompts } = createScriptedIO(['y', '1', 'n', 'n', 'y', 'y', 'n']);

    const res = await runBuildAppWizard({
      repoRoot,
      homedir: fakeHome,
      applicationsDir: lockedAppsDir,
      platform: 'darwin',
      arch: 'arm64',
      argv: ['--lang=ja'],
      env: { PATH: '/usr/bin:/bin' },
      existsSync: vfs.existsSync,
      statSync: vfs.statSync,
      detectRunningApp: () => [],
      runCommand: async () => {},
      installAppBundleSafely: (args) => {
        installCalls.push(args.targetDir);
        if (args.targetDir === lockedAppsDir) {
          return {
            ok: false,
            code: 'PERMISSION_DENIED',
            targetApp: path.join(lockedAppsDir, '2DRigCompanion.app'),
          };
        }
        return {
          ok: true,
          code: 'OK',
          targetApp: path.join(args.targetDir, '2DRigCompanion.app'),
        };
      },
      io,
    });

    assert.equal(res.exitCode, 0);
    assert.deepEqual(installCalls, [lockedAppsDir, path.join(fakeHome, 'Applications')]);
    assert.equal(res.installedPath, path.join(fakeHome, 'Applications', '2DRigCompanion.app'));
    assert.match(prompts.join('\n'), /ユーザー用アプリケーションフォルダ/);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('stopRunningApp uses osascript then pkill fallback when process remains', async () => {
  const calls = [];
  let checks = 0;
  const res = await stopRunningApp({
    execFileSync: (cmd, args) => {
      calls.push([cmd, args]);
      return '';
    },
    sleep: async () => {},
    detect: () => {
      checks += 1;
      // Still running during osascript polling (1 initial + 10 polls), exits after pkill
      return checks <= 11 ? [1234] : [];
    },
  });

  assert.equal(res.stopped, true);
  assert.equal(res.hadRunning, true);
  assert.equal(calls[0][0], 'osascript');
  assert.equal(calls[1][0], 'pkill');
});

test('checkMacBuildPrerequisites reports missing Electron/koffi/tools/icons clearly', () => {
  const repoRoot = createFakeMacRepo({
    withElectron: false,
    withKoffi: false,
    withIcons: false,
  });
  try {
    const vfs = createFakeMacFs(repoRoot, { tools: [] });
    const pre = checkMacBuildPrerequisites({
      repoRoot,
      platform: 'darwin',
      arch: 'arm64',
      env: { PATH: '' },
      existsSync: vfs.existsSync,
      statSync: vfs.statSync,
    });
    assert.equal(pre.ok, false);
    const codes = pre.errors.map((e) => e.code);
    assert.ok(codes.includes('ELECTRON_MISSING'));
    assert.ok(codes.includes('KOFFI_MISSING'));
    assert.ok(codes.includes('MAC_TOOLS_MISSING'));
    assert.ok(codes.includes('DEFAULT_ICONS_MISSING'));
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test('CLI subprocess supports --help in JA/EN and rejects invalid flags without hanging', async () => {
  const scriptPath = path.join(REPO_ROOT, 'scripts', 'build-app.mjs');

  const jaHelp = await execFileAsync(process.execPath, [scriptPath, '--help', '--lang=ja'], {
    cwd: REPO_ROOT,
    timeout: 5000,
  });
  assert.match(jaHelp.stdout, /使い方: npm run build:app/);
  assert.match(jaHelp.stdout, /--dry-run/);

  const enHelp = await execFileAsync(process.execPath, [scriptPath, '--help', '--lang=en'], {
    cwd: REPO_ROOT,
    timeout: 5000,
  });
  assert.match(enHelp.stdout, /Usage: npm run build:app/);

  await assert.rejects(
    () =>
      execFileAsync(process.execPath, [scriptPath, '--unknown-flag', '--lang=en'], {
        cwd: REPO_ROOT,
        timeout: 5000,
      }),
    (err) => err.code === 1 && /Unknown option/i.test(err.stderr)
  );
});

test('--yes honors explicit --preview --install --launch flags in --dry-run mode', async () => {
  const repoRoot = createFakeMacRepo({ packs: [], withDist: true });
  const appsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-app-dry-apps-'));
  try {
    const vfs = createFakeMacFs([repoRoot, appsDir]);
    const { io } = createScriptedIO();
    const res = await runBuildAppWizard({
      repoRoot,
      applicationsDir: appsDir,
      platform: 'darwin',
      arch: 'arm64',
      argv: ['--dry-run', '--yes', '--preview', '--install', '--launch', '--lang=en'],
      env: { PATH: '/usr/bin:/bin' },
      existsSync: vfs.existsSync,
      statSync: vfs.statSync,
      detectRunningApp: () => [],
      io,
    });

    assert.equal(res.exitCode, 0);
    assert.equal(res.ranBuild, false); // dist is fresh
    assert.equal(res.ranPackage, true);
    assert.equal(res.ranPreview, true);
    assert.equal(res.installedPath, path.join(appsDir, '2DRigCompanion.app'));
    assert.equal(res.launchedInstalled, true);
    assert.deepEqual(res.plannedCommands, [
      'node scripts/build-mac-pet-app.mjs',
      'open release/2DRigCompanion.app',
      `ditto release/2DRigCompanion.app ${path.join(appsDir, '2DRigCompanion.app')}`,
      `open ${path.join(appsDir, '2DRigCompanion.app')}`,
    ]);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(appsDir, { recursive: true, force: true });
  }
});

test('runBuildAppWizard inherits macOS locale fallback when LANG is unset or UTF-8 and honors overrides', async () => {
  const repoRoot = createFakeMacRepo({ packs: [], withDist: true });
  try {
    const vfs = createFakeMacFs(repoRoot);

    // 1. LANG=UTF-8 falls back to macOS ja-JP -> Japanese output
    {
      const { io, out } = createScriptedIO();
      const res = await runBuildAppWizard({
        repoRoot,
        platform: 'darwin',
        arch: 'arm64',
        argv: ['--dry-run', '--yes'],
        env: { PATH: '/usr/bin:/bin', LANG: 'UTF-8' },
        existsSync: vfs.existsSync,
        statSync: vfs.statSync,
        getMacSystemLocale: () => 'ja-JP',
        getIntlLocale: () => 'en-US',
        io,
      });
      assert.equal(res.exitCode, 0);
      assert.equal(res.lang, 'ja');
      assert.match(out.join('\n'), /macOS アプリ作成ウィザード/);
    }

    // 2. Explicit LANG=en_US.UTF-8 overrides macOS ja-JP fallback -> English output
    {
      const { io, out } = createScriptedIO();
      const res = await runBuildAppWizard({
        repoRoot,
        platform: 'darwin',
        arch: 'arm64',
        argv: ['--dry-run', '--yes'],
        env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
        existsSync: vfs.existsSync,
        statSync: vfs.statSync,
        getMacSystemLocale: () => 'ja-JP',
        getIntlLocale: () => 'ja-JP',
        io,
      });
      assert.equal(res.exitCode, 0);
      assert.equal(res.lang, 'en');
      assert.match(out.join('\n'), /macOS App Build Wizard/);
    }

    // 3. Explicit --lang=en / --lang=ja takes highest priority
    {
      const { io } = createScriptedIO();
      const enRes = await runBuildAppWizard({
        repoRoot,
        platform: 'darwin',
        arch: 'arm64',
        argv: ['--dry-run', '--yes', '--lang=en'],
        env: { PATH: '/usr/bin:/bin', LANG: 'ja_JP.UTF-8' },
        existsSync: vfs.existsSync,
        statSync: vfs.statSync,
        getMacSystemLocale: () => 'ja-JP',
        io,
      });
      assert.equal(enRes.lang, 'en');

      const jaRes = await runBuildAppWizard({
        repoRoot,
        platform: 'darwin',
        arch: 'arm64',
        argv: ['--dry-run', '--yes', '--lang=ja'],
        env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
        existsSync: vfs.existsSync,
        statSync: vfs.statSync,
        getMacSystemLocale: () => 'en-US',
        io,
      });
      assert.equal(jaRes.lang, 'ja');
    }
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});
