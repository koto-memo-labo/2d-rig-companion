import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import {
  DEFAULT_QA_SHOTS,
  REPO_ROOT,
  assertDistReady,
  composeContactSheet,
  getLaunchProfiles,
  launchBrowserWithWebGLFallback,
  parseCliArgs,
  resolveBrowserExecutable,
  runQaCharacterPack,
  runWithTimeout,
  terminateChildProcess,
} from '../scripts/qa-character-pack.mjs';

const execFileAsync = promisify(execFile);

function makeSolidPng(width, height, rgba) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgba[0];
    png.data[i + 1] = rgba[1];
    png.data[i + 2] = rgba[2];
    png.data[i + 3] = rgba[3];
  }
  return png;
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code !== 'ESRCH';
  }
}

test('parseCliArgs parses pack options and defaults contactSheet to true', () => {
  const def = parseCliArgs([]);
  assert.equal(def.packId, null);
  assert.equal(def.contactSheet, true);
  assert.equal(def.strict, false);
  assert.equal(def.probeOnly, false);
  assert.equal(def.port, 0);

  const custom = parseCliArgs([
    '--pack',
    'sample-rig',
    '--out=/tmp/qa-out',
    '--timeout',
    '45000',
    '--port=4179',
    '--strict',
    '--no-contact-sheet',
    '--probe-only',
  ]);
  assert.equal(custom.packId, 'sample-rig');
  assert.equal(custom.outDir, '/tmp/qa-out');
  assert.equal(custom.timeoutMs, 45000);
  assert.equal(custom.port, 4179);
  assert.equal(custom.strict, true);
  assert.equal(custom.contactSheet, false);
  assert.equal(custom.probeOnly, true);

  const positional = parseCliArgs(['aurora-rig']);
  assert.equal(positional.packId, 'aurora-rig');
});

test('DEFAULT_QA_SHOTS covers neutral, wireframe, expressions, vowels, gaze, and extreme poses', () => {
  assert.equal(DEFAULT_QA_SHOTS.length, 16);
  const ids = new Set(DEFAULT_QA_SHOTS.map((s) => s.id));
  assert.ok(ids.has('01_neutral'));
  assert.ok(ids.has('02_wireframe'));
  assert.ok(ids.has('03_expr_happy'));
  assert.ok(ids.has('10_vowel_A'));
  assert.ok(ids.has('11_vowel_U_O'));
  assert.ok(ids.has('12_gaze_down_wink_R'));
  assert.ok(ids.has('13_extreme_yaw_L'));
  assert.ok(ids.has('14_extreme_yaw_R'));
  assert.ok(ids.has('15_extreme_pitch_up'));
  assert.ok(ids.has('16_pitch_down_arms'));
});

test('assertDistReady fails clearly with npm run build prompt when dist/ is missing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-dist-test-'));
  try {
    const missingDist = path.join(tmpDir, 'dist');
    assert.throws(
      () => assertDistReady(missingDist),
      (err) => err?.code === 'DIST_MISSING' && /npm run build/.test(err.message)
    );

    fs.mkdirSync(missingDist, { recursive: true });
    fs.writeFileSync(path.join(missingDist, 'index.html'), '<!doctype html>');
    assert.doesNotThrow(() => assertDistReady(missingDist));

    assert.throws(
      () => assertDistReady(missingDist, { packId: 'demo-rig', requirePackAssets: true }),
      (err) => err?.code === 'DIST_PACK_MISSING' && /npm run build/.test(err.message)
    );

    const rigDir = path.join(missingDist, 'characters', 'demo-rig');
    fs.mkdirSync(rigDir, { recursive: true });
    fs.writeFileSync(path.join(rigDir, 'rig.json'), '{"schema":2}');
    assert.doesNotThrow(() =>
      assertDistReady(missingDist, { packId: 'demo-rig', requirePackAssets: true })
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveBrowserExecutable treats nonexistent QA_BROWSER_PATH as skip without system fallback', () => {
  const res = resolveBrowserExecutable({
    env: { QA_BROWSER_PATH: '/nonexistent/chrome-binary' },
    platform: 'darwin',
    existsSync: () => false,
    statSync: () => ({ isFile: () => false }),
    playwrightExecutablePath: () => '/fake/pw/chrome',
  });
  assert.equal(res.ok, false);
  assert.equal(res.source, 'QA_BROWSER_PATH');
  assert.match(res.reason, /\/nonexistent\/chrome-binary/);

  const explicitOk = resolveBrowserExecutable({
    env: { QA_BROWSER_PATH: '/custom/chrome' },
    platform: 'linux',
    existsSync: (p) => p === '/custom/chrome',
    statSync: () => ({ isFile: () => true }),
    playwrightExecutablePath: () => null,
  });
  assert.equal(explicitOk.ok, true);
  assert.equal(explicitOk.executablePath, '/custom/chrome');
  assert.equal(explicitOk.source, 'QA_BROWSER_PATH');

  const noneFound = resolveBrowserExecutable({
    env: {},
    platform: 'linux',
    existsSync: () => false,
    statSync: () => ({ isFile: () => false }),
    playwrightExecutablePath: () => null,
  });
  assert.equal(noneFound.ok, false);
  assert.equal(noneFound.source, 'none');
});

test('launchBrowserWithWebGLFallback falls back from Layer 1 to SwiftShader Layer 2 and then Tier 3 skip', async () => {
  assert.equal(getLaunchProfiles('darwin')[0].name, 'angle-metal');
  assert.equal(getLaunchProfiles('darwin')[1].name, 'angle-swiftshader');
  assert.equal(getLaunchProfiles('linux')[0].name, 'default-headless');
  assert.equal(getLaunchProfiles('linux')[1].name, 'angle-swiftshader');

  const closedBrowsers = [];
  let launchCount = 0;
  const mockLauncher = async ({ args }) => {
    const id = ++launchCount;
    const closed = { id, args, closed: false };
    closedBrowsers.push(closed);
    return {
      newPage: async () => ({ close: async () => {} }),
      close: async () => {
        closed.closed = true;
      },
    };
  };

  // Layer 1 fails WebGL2 probe, Layer 2 (SwiftShader) succeeds
  let probeCall = 0;
  const resFallback = await launchBrowserWithWebGLFallback({
    executablePath: '/fake/chrome',
    platform: 'darwin',
    launcher: mockLauncher,
    probePage: async () => {
      probeCall++;
      if (probeCall === 1) return { ok: false, reason: 'no webgl2 on metal' };
      return { ok: true, stencilBits: 8, renderer: 'SwiftShader' };
    },
  });
  assert.equal(resFallback.ok, true);
  assert.equal(resFallback.profile, 'angle-swiftshader');
  assert.equal(resFallback.stencilBits, 8);
  assert.equal(closedBrowsers[0].closed, true);
  assert.equal(closedBrowsers[1].closed, false);

  // Both Layer 1 and Layer 2 fail -> Tier 3 skip with all browsers closed
  const resSkip = await launchBrowserWithWebGLFallback({
    executablePath: '/fake/chrome',
    platform: 'linux',
    launcher: mockLauncher,
    probePage: async () => ({ ok: false, reason: 'sandbox blocked GPU' }),
  });
  assert.equal(resSkip.ok, false);
  assert.equal(resSkip.browser, null);
  assert.equal(resSkip.attempts.length, 2);
  assert.equal(closedBrowsers[2].closed, true);
  assert.equal(closedBrowsers[3].closed, true);
});

test('terminateChildProcess and runWithTimeout cleanly reap child processes on timeout', async () => {
  // Spawn a child that ignores SIGTERM briefly to test both SIGTERM and SIGKILL escalation
  const child = spawn(
    process.execPath,
    ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'],
    {
      stdio: 'ignore',
      detached: process.platform !== 'win32',
    }
  );
  assert.ok(typeof child.pid === 'number' && child.pid > 0);
  assert.equal(isPidAlive(child.pid), true);

  let cleanupInvoked = false;
  await assert.rejects(
    () =>
      runWithTimeout(
        () => new Promise(() => {}),
        80,
        async () => {
          cleanupInvoked = true;
          await terminateChildProcess(child, { graceMs: 80, forceMs: 500 });
        }
      ),
    (err) => err?.code === 'QA_TIMEOUT'
  );

  assert.equal(cleanupInvoked, true);
  assert.equal(isPidAlive(child.pid), false);
});

test('composeContactSheet builds a valid labeled grid PNG using pngjs', () => {
  const tiles = [
    { label: '01 NEUTRAL', png: makeSolidPng(80, 100, [255, 64, 64, 255]) },
    { label: '02 WIREFRAME', png: makeSolidPng(80, 100, [64, 200, 64, 255]) },
    { label: '03 HAPPY', png: makeSolidPng(80, 100, [64, 128, 255, 255]) },
    { label: '04 SHY', png: makeSolidPng(80, 100, [240, 180, 40, 255]) },
    { label: '05 YAW +18', png: makeSolidPng(80, 100, [180, 64, 220, 255]) },
  ];

  const sheet = composeContactSheet(tiles, {
    columns: 4,
    tileWidth: 120,
    tileHeight: 120,
    headerHeight: 24,
    padding: 8,
  });

  // 4 cols * 120 + 5 * 8 = 520; 2 rows * (120 + 24) + 3 * 8 = 312
  assert.equal(sheet.width, 520);
  assert.equal(sheet.height, 312);

  // Round-trip encode/decode via pngjs
  const buf = PNG.sync.write(sheet);
  const decoded = PNG.sync.read(buf);
  assert.equal(decoded.width, 520);
  assert.equal(decoded.height, 312);

  // Verify tile 0 header is dark slate and tile 0 body center is red
  const headerIdx = ((8 + 2) * decoded.width + (8 + 2)) * 4;
  assert.equal(decoded.data[headerIdx], 30);
  assert.equal(decoded.data[headerIdx + 1], 41);
  assert.equal(decoded.data[headerIdx + 2], 59);

  const bodyCenterIdx = ((8 + 24 + 60) * decoded.width + (8 + 60)) * 4;
  assert.equal(decoded.data[bodyCenterIdx], 255);
  assert.equal(decoded.data[bodyCenterIdx + 1], 64);
  assert.equal(decoded.data[bodyCenterIdx + 2], 64);
});

test('runQaCharacterPack skips cleanly when QA_BROWSER_PATH is nonexistent or WebGL2 fails', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-skip-test-'));
  try {
    const distDir = path.join(tmpDir, 'dist');
    const outDir = path.join(tmpDir, 'out');
    fs.mkdirSync(path.join(distDir, 'characters', 'test-pack'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html>');
    fs.writeFileSync(
      path.join(distDir, 'characters', 'test-pack', 'rig.json'),
      JSON.stringify({ schema: 2 })
    );

    // 1. QA_BROWSER_PATH=/nonexistent -> immediate Tier 3 skip (exitCode 0, strict exitCode 2)
    const skipRes = await runQaCharacterPack(
      { distDir, outDir, packId: 'test-pack' },
      { env: { ...process.env, QA_BROWSER_PATH: '/nonexistent' } }
    );
    assert.equal(skipRes.exitCode, 0);
    assert.equal(skipRes.report.status, 'skipped');
    assert.ok(skipRes.reportPath && fs.existsSync(skipRes.reportPath));

    const strictSkipRes = await runQaCharacterPack(
      { distDir, outDir, packId: 'test-pack', strict: true },
      { env: { ...process.env, QA_BROWSER_PATH: '/nonexistent' } }
    );
    assert.equal(strictSkipRes.exitCode, 2);
    assert.equal(strictSkipRes.report.status, 'skipped');

    // 2. WebGL2 unavailable in headless browser -> Tier 3 skip without starting preview server
    let previewStarted = false;
    const glSkipRes = await runQaCharacterPack(
      { distDir, outDir, packId: 'test-pack' },
      {
        resolveBrowserExecutable: () => ({
          ok: true,
          executablePath: '/fake/chrome',
          source: 'test',
        }),
        launchBrowserWithWebGLFallback: async () => ({
          ok: false,
          browser: null,
          attempts: [{ profile: 'angle-metal', ok: false, reason: 'no webgl2' }],
          reason: 'no webgl2 in sandbox',
        }),
        startVitePreviewServer: async () => {
          previewStarted = true;
          throw new Error('should not be called');
        },
      }
    );
    assert.equal(previewStarted, false);
    assert.equal(glSkipRes.exitCode, 0);
    assert.equal(glSkipRes.report.status, 'skipped');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI exits cleanly on QA_BROWSER_PATH=/nonexistent and errors on missing dist/', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-cli-test-'));
  const scriptPath = path.join(REPO_ROOT, 'scripts', 'qa-character-pack.mjs');
  try {
    // Missing dist/ -> exit 1 with npm run build hint
    await assert.rejects(
      () =>
        execFileAsync(process.execPath, [
          scriptPath,
          '--dist',
          path.join(tmpDir, 'no-such-dist'),
          '--pack',
          'demo',
        ]),
      (err) => err.code === 1 && /npm run build/.test(String(err.stderr))
    );

    // Valid dist/ + QA_BROWSER_PATH=/nonexistent -> exit 0 SKIPPED + qa-report.json
    const distDir = path.join(tmpDir, 'dist');
    const outDir = path.join(tmpDir, 'out');
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html>');

    const { stdout } = await execFileAsync(
      process.execPath,
      [scriptPath, '--dist', distDir, '--out', outDir, '--pack', 'demo'],
      {
        env: { ...process.env, QA_BROWSER_PATH: '/nonexistent' },
      }
    );
    assert.match(stdout, /SKIPPED/);
    const reportJson = JSON.parse(fs.readFileSync(path.join(outDir, 'qa-report.json'), 'utf8'));
    assert.equal(reportJson.status, 'skipped');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
