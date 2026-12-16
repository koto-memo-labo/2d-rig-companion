import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

const QA_PHYSICS_STATIC = {
  enabled: false,
  autoBlink: false,
  breathEnabled: false,
  ledPulse: false,
};

const QA_PHYSICS_DYNAMIC = {
  enabled: true,
  autoBlink: false,
  breathEnabled: false,
  ledPulse: false,
};

export const DEFAULT_QA_SHOTS = [
  {
    id: '01_neutral',
    label: '01 NEUTRAL A-POSE',
    framing: 'full',
    pose: {
      reset: true,
      expressionId: 'default',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '02_wireframe',
    label: '02 WIREFRAME',
    framing: 'full',
    pose: {
      reset: true,
      expressionId: 'default',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: true },
    },
  },
  {
    id: '03_expr_happy',
    label: '03 EXPR HAPPY',
    framing: 'face',
    pose: {
      reset: true,
      expressionId: 'happy',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '04_expr_focused',
    label: '04 EXPR FOCUSED',
    framing: 'face',
    pose: {
      reset: true,
      expressionId: 'focused',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '05_expr_amused',
    label: '05 EXPR AMUSED',
    framing: 'face',
    pose: {
      reset: true,
      expressionId: 'amused',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '06_expr_sleepy',
    label: '06 EXPR SLEEPY',
    framing: 'face',
    pose: {
      reset: true,
      expressionId: 'sleepy',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '07_expr_shy',
    label: '07 EXPR SHY/POUT',
    framing: 'face',
    pose: {
      reset: true,
      expressionId: 'shy',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '08_expr_surprised',
    label: '08 EXPR SURPRISED',
    framing: 'face',
    pose: {
      reset: true,
      expressionId: 'surprised',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '09_expr_smug',
    label: '09 EXPR SMUG',
    framing: 'face',
    pose: {
      reset: true,
      expressionId: 'smug',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '10_vowel_A',
    label: '10 VOWEL A',
    framing: 'face',
    pose: {
      reset: true,
      vowelId: 'A',
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '11_vowel_U_O',
    label: '11 VOWEL U/O POUT',
    framing: 'face',
    pose: {
      reset: true,
      vowelId: 'O',
      params: { ParamMouthPucker: 0.65 },
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '12_gaze_down_wink_R',
    label: '12 GAZE-DN WINK-R',
    framing: 'face',
    pose: {
      reset: true,
      params: {
        ParamEyeROpen: 0,
        ParamEyeLOpen: 1,
        ParamEyeBallX: 0.5,
        ParamEyeBallY: -1,
      },
      physics: QA_PHYSICS_STATIC,
      resetPhysics: true,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '13_extreme_yaw_L',
    label: '13 YAW +18 DEG',
    framing: 'upper',
    pose: {
      reset: true,
      params: { ParamAngleX: 18, ParamBodyAngleX: 8 },
      physics: QA_PHYSICS_DYNAMIC,
      resetPhysics: true,
      settleSteps: 24,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '14_extreme_yaw_R',
    label: '14 YAW -18 DEG',
    framing: 'upper',
    pose: {
      reset: true,
      params: { ParamAngleX: -18, ParamBodyAngleX: -8 },
      physics: QA_PHYSICS_DYNAMIC,
      resetPhysics: true,
      settleSteps: 24,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '15_extreme_pitch_up',
    label: '15 PITCH+12 BODY+10',
    framing: 'full',
    pose: {
      reset: true,
      params: { ParamAngleY: 12, ParamBodyAngleZ: 10 },
      physics: QA_PHYSICS_DYNAMIC,
      resetPhysics: true,
      settleSteps: 24,
      renderOptions: { showMeshWireframe: false },
    },
  },
  {
    id: '16_pitch_down_arms',
    label: '16 PITCH-12 ARMS',
    framing: 'full',
    pose: {
      reset: true,
      params: {
        ParamAngleY: -12,
        ParamBodyAngleZ: -10,
        ParamArmL: 0.9,
        ParamArmR: -0.9,
      },
      physics: QA_PHYSICS_DYNAMIC,
      resetPhysics: true,
      settleSteps: 24,
      renderOptions: { showMeshWireframe: false },
    },
  },
];

// Compact 5x7 uppercase ASCII bitmap font for contact sheet tile headers (no native deps)
const FONT_5X7 = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
};

export function parseCliArgs(argv) {
  const opts = {
    packId: null,
    outDir: null,
    distDir: path.join(REPO_ROOT, 'dist'),
    timeoutMs: 90_000,
    port: 0,
    strict: false,
    contactSheet: true,
    probeOnly: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--pack' || arg === '-p') {
      opts.packId = argv[++i] ?? null;
    } else if (arg.startsWith('--pack=')) {
      opts.packId = arg.slice('--pack='.length) || null;
    } else if (arg === '--out' || arg === '-o') {
      opts.outDir = argv[++i] ?? null;
    } else if (arg.startsWith('--out=')) {
      opts.outDir = arg.slice('--out='.length) || null;
    } else if (arg === '--dist') {
      opts.distDir = path.resolve(argv[++i] ?? opts.distDir);
    } else if (arg.startsWith('--dist=')) {
      opts.distDir = path.resolve(arg.slice('--dist='.length));
    } else if (arg === '--timeout') {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) opts.timeoutMs = parsed;
    } else if (arg.startsWith('--timeout=')) {
      const parsed = Number(arg.slice('--timeout='.length));
      if (Number.isFinite(parsed) && parsed > 0) opts.timeoutMs = parsed;
    } else if (arg === '--port') {
      const parsed = Number(argv[++i]);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) opts.port = parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) opts.port = parsed;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '--no-contact-sheet') {
      opts.contactSheet = false;
    } else if (arg === '--probe-only') {
      opts.probeOnly = true;
    } else if (!arg.startsWith('-') && !opts.packId) {
      opts.packId = arg;
    }
  }
  return opts;
}

export function listInstalledPackIds(repoRoot = REPO_ROOT) {
  const charsDir = path.join(repoRoot, 'src', 'characters');
  if (!fs.existsSync(charsDir)) return [];
  return fs
    .readdirSync(charsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(charsDir, d.name, 'pack.json')))
    .map((d) => d.name)
    .sort();
}

export function assertDistReady(distDir, { packId = null, requirePackAssets = false } = {}) {
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    const err = new Error(
      `Production build not found at "${distDir}" (missing index.html). Run "npm run build" first; automatic fallback to vite dev is disabled.`
    );
    err.code = 'DIST_MISSING';
    throw err;
  }
  if (requirePackAssets && packId) {
    const rigPath = path.join(distDir, 'characters', packId, 'rig.json');
    if (!fs.existsSync(rigPath)) {
      const err = new Error(
        `Built assets for character pack "${packId}" were not found at "${rigPath}". Run "npm run build" after creating or updating the pack.`
      );
      err.code = 'DIST_PACK_MISSING';
      throw err;
    }
  }
}

export function getCandidateBrowserPaths(platform = process.platform, env = process.env) {
  if (platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || '';
    const programFiles = env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    return [
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ].filter(Boolean);
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/usr/bin/microsoft-edge',
    '/usr/bin/brave-browser',
  ];
}

export function resolveBrowserExecutable({
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
  statSync = fs.statSync,
  playwrightExecutablePath = () => {
    try {
      return chromium.executablePath();
    } catch {
      return null;
    }
  },
} = {}) {
  const isRegularFile = (p) => {
    try {
      return Boolean(p) && existsSync(p) && statSync(p).isFile();
    } catch {
      return false;
    }
  };

  if (typeof env.QA_BROWSER_PATH === 'string' && env.QA_BROWSER_PATH.trim().length > 0) {
    const explicit = env.QA_BROWSER_PATH.trim();
    if (isRegularFile(explicit)) {
      return { ok: true, executablePath: explicit, source: 'QA_BROWSER_PATH' };
    }
    return {
      ok: false,
      executablePath: null,
      source: 'QA_BROWSER_PATH',
      reason: `QA_BROWSER_PATH does not point to an existing executable file: ${explicit}`,
    };
  }

  for (const candidate of getCandidateBrowserPaths(platform, env)) {
    if (isRegularFile(candidate)) {
      return { ok: true, executablePath: candidate, source: 'system' };
    }
  }

  const pwPath = playwrightExecutablePath();
  if (pwPath && isRegularFile(pwPath)) {
    return { ok: true, executablePath: pwPath, source: 'playwright-cache' };
  }

  return {
    ok: false,
    executablePath: null,
    source: 'none',
    reason:
      'No local Chrome/Chromium executable found. Install Chrome/Chromium or set QA_BROWSER_PATH=/path/to/chrome.',
  };
}

export function getLaunchProfiles(platform = process.platform) {
  const common = ['--disable-dev-shm-usage'];
  if (platform === 'darwin') {
    return [
      {
        name: 'angle-metal',
        args: ['--use-gl=angle', '--use-angle=metal', ...common],
      },
      {
        name: 'angle-swiftshader',
        args: [
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          ...common,
        ],
      },
    ];
  }
  return [
    {
      name: 'default-headless',
      args: [...common],
    },
    {
      name: 'angle-swiftshader',
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        ...common,
      ],
    },
  ];
}

export async function runWithTimeout(taskFn, timeoutMs, onTimeout) {
  let timer = null;
  let timedOut = false;

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      const err = new Error(`QA operation timed out after ${timeoutMs}ms.`);
      err.code = 'QA_TIMEOUT';
      Promise.resolve()
        .then(() => (onTimeout ? onTimeout(err) : undefined))
        .catch(() => {})
        .finally(() => reject(err));
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve().then(() => taskFn()), timeoutPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (timedOut) {
      // Nothing extra; onTimeout already invoked before reject.
    }
  }
}

export async function terminateChildProcess(child, { graceMs = 1500, forceMs = 1000 } = {}) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return { alreadyExited: true, killedBy: null };
  }

  const sendSignal = (sig) => {
    if (typeof child.pid === 'number' && child.pid > 0 && process.platform !== 'win32') {
      try {
        process.kill(-child.pid, sig);
        return;
      } catch {
        // Fallback to direct child kill when child is not a process group leader
      }
    }
    try {
      child.kill(sig);
    } catch {
      // Ignore ESRCH if process already exited
    }
  };

  return await new Promise((resolve) => {
    let settled = false;
    let graceTimer = null;
    let forceTimer = null;
    let killedBy = 'SIGTERM';

    const finish = () => {
      if (settled) return;
      settled = true;
      if (graceTimer !== null) clearTimeout(graceTimer);
      if (forceTimer !== null) clearTimeout(forceTimer);
      child.removeListener('exit', finish);
      resolve({ alreadyExited: false, killedBy });
    };

    child.once('exit', finish);
    sendSignal('SIGTERM');

    graceTimer = setTimeout(() => {
      if (settled) return;
      killedBy = 'SIGKILL';
      sendSignal('SIGKILL');
      forceTimer = setTimeout(finish, forceMs);
    }, graceMs);
  });
}

async function allocateFreePort(host = '127.0.0.1') {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, host, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

async function waitForHttpReady(url, child, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let childExited = false;
  let exitInfo = '';
  const onExit = (code, signal) => {
    childExited = true;
    exitInfo = `code=${code} signal=${signal}`;
  };
  child.once('exit', onExit);

  try {
    while (Date.now() < deadline) {
      if (childExited) {
        throw new Error(`vite preview exited prematurely before ready (${exitInfo})`);
      }
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (res.ok) return;
      } catch {
        // Retry until server binds
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`Timed out waiting for vite preview at ${url}`);
  } finally {
    child.removeListener('exit', onExit);
  }
}

export async function startVitePreviewServer({
  repoRoot = REPO_ROOT,
  port = 0,
  startupTimeoutMs = 15_000,
  onChildSpawned = null,
} = {}) {
  const host = '127.0.0.1';
  const resolvedPort = port > 0 ? port : await allocateFreePort(host);
  const viteBin = path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) {
    throw new Error(`Vite CLI not found at "${viteBin}". Run "npm install" first.`);
  }

  const child = spawn(
    process.execPath,
    [
      viteBin,
      'preview',
      '--config',
      'config/vite.config.ts',
      '--host',
      host,
      '--port',
      String(resolvedPort),
      '--strictPort',
    ],
    {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    }
  );
  if (typeof onChildSpawned === 'function') {
    onChildSpawned(child);
  }

  let logs = '';
  const appendLog = (chunk) => {
    logs = (logs + chunk.toString('utf8')).slice(-4000);
  };
  child.stdout?.on('data', appendLog);
  child.stderr?.on('data', appendLog);

  const origin = `http://${host}:${resolvedPort}`;
  try {
    await waitForHttpReady(origin, child, startupTimeoutMs);
  } catch (err) {
    await terminateChildProcess(child);
    const detail = logs.trim() ? `\nvite preview output:\n${logs.trim()}` : '';
    throw new Error(`${err instanceof Error ? err.message : String(err)}${detail}`);
  }

  return {
    origin,
    port: resolvedPort,
    child,
    close: () => terminateChildProcess(child),
  };
}

export async function probeWebGL2StencilOnPage(page) {
  return await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      stencil: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      return { ok: false, reason: 'webgl2 context unavailable' };
    }
    const attrs = gl.getContextAttributes();
    const stencilBits = Number(gl.getParameter(gl.STENCIL_BITS) ?? 0);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '')
      : String(gl.getParameter(gl.RENDERER) ?? '');

    if (!attrs?.stencil || stencilBits <= 0) {
      return {
        ok: false,
        reason: `stencil buffer unavailable (stencil=${String(attrs?.stencil)}, bits=${stencilBits})`,
        stencilBits,
        renderer: renderer || null,
      };
    }

    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vs || !fs) {
      return { ok: false, reason: 'failed to allocate WebGL2 shaders' };
    }
    gl.shaderSource(
      vs,
      '#version 300 es\nin vec2 a_pos;\nvoid main(){gl_Position=vec4(a_pos,0.0,1.0);}'
    );
    gl.compileShader(vs);
    gl.shaderSource(
      fs,
      '#version 300 es\nprecision mediump float;\nuniform vec4 u_color;\nout vec4 o;\nvoid main(){o=u_color;}'
    );
    gl.compileShader(fs);
    const prog = gl.createProgram();
    if (!prog) return { ok: false, reason: 'failed to allocate WebGL2 program' };
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      return { ok: false, reason: 'WebGL2 shader program link failed' };
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uColor = gl.getUniformLocation(prog, 'u_color');

    gl.viewport(0, 0, 32, 32);
    gl.clearColor(0, 0, 0, 0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    gl.enable(gl.STENCIL_TEST);
    gl.stencilMask(0xff);
    gl.stencilFunc(gl.ALWAYS, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.colorMask(false, false, false, false);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, -1, -1, 1, 0, 1]), gl.STATIC_DRAW);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.colorMask(true, true, true, true);
    gl.stencilFunc(gl.EQUAL, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.uniform4f(uColor, 1, 0, 0, 1);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const inside = new Uint8Array(4);
    const outside = new Uint8Array(4);
    gl.readPixels(8, 16, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, inside);
    gl.readPixels(24, 16, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, outside);

    const stencilWorked =
      inside[0] === 255 && inside[3] === 255 && outside[0] === 0 && outside[3] === 0;
    return {
      ok: stencilWorked,
      reason: stencilWorked ? null : 'stencil clipping readback mismatch',
      stencilBits,
      renderer: renderer || null,
    };
  });
}

export async function launchBrowserWithWebGLFallback({
  executablePath,
  platform = process.platform,
  launchTimeoutMs = 15_000,
  launcher = (opts) => chromium.launch(opts),
  probePage = probeWebGL2StencilOnPage,
  onBrowserLaunched = null,
} = {}) {
  const profiles = getLaunchProfiles(platform);
  const attempts = [];

  for (const profile of profiles) {
    let browser = null;
    try {
      browser = await launcher({
        executablePath,
        headless: true,
        args: profile.args,
        timeout: launchTimeoutMs,
      });
      if (typeof onBrowserLaunched === 'function') {
        onBrowserLaunched(browser);
      }
      const probe = await browser.newPage({ viewport: { width: 320, height: 240 } });
      try {
        const result = await probePage(probe);
        if (result?.ok) {
          return {
            ok: true,
            browser,
            profile: profile.name,
            args: profile.args,
            webglRenderer: result.renderer ?? null,
            stencilBits: result.stencilBits ?? 0,
            attempts: [...attempts, { profile: profile.name, ok: true, ...result }],
          };
        }
        attempts.push({
          profile: profile.name,
          ok: false,
          reason: result?.reason || 'WebGL2 + stencil probe failed',
        });
      } finally {
        await probe.close().catch(() => {});
      }
      await browser.close().catch(() => {});
      browser = null;
    } catch (err) {
      if (browser) {
        await browser.close().catch(() => {});
      }
      attempts.push({
        profile: profile.name,
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    ok: false,
    browser: null,
    profile: null,
    args: [],
    webglRenderer: null,
    stencilBits: 0,
    attempts,
    reason:
      'Headless Chrome could not initialize WebGL2 with stencil buffer (e.g., restricted GPU sandbox). ' +
      attempts.map((a) => `${a.profile}: ${a.reason}`).join(' | '),
  };
}

function drawBitmapText(png, text, startX, startY, { scale = 2, color = [248, 250, 252, 255] } = {}) {
  const upper = String(text).toUpperCase();
  let cursorX = startX;
  for (let idx = 0; idx < upper.length; idx++) {
    const ch = upper[idx];
    const glyph = FONT_5X7[ch] || FONT_5X7[' '];
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits & (1 << (4 - col))) === 0) continue;
        for (let sy = 0; sy < scale; sy++) {
          const py = startY + row * scale + sy;
          if (py < 0 || py >= png.height) continue;
          for (let sx = 0; sx < scale; sx++) {
            const px = cursorX + col * scale + sx;
            if (px < 0 || px >= png.width) continue;
            const i = (py * png.width + px) * 4;
            png.data[i] = color[0];
            png.data[i + 1] = color[1];
            png.data[i + 2] = color[2];
            png.data[i + 3] = color[3];
          }
        }
      }
    }
    cursorX += 6 * scale;
  }
}

function fillRect(png, x0, y0, w, h, rgba) {
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  const xEnd = Math.min(png.width, Math.floor(x0 + w));
  const yEnd = Math.min(png.height, Math.floor(y0 + h));
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const i = (y * png.width + x) * 4;
      png.data[i] = rgba[0];
      png.data[i + 1] = rgba[1];
      png.data[i + 2] = rgba[2];
      png.data[i + 3] = rgba[3];
    }
  }
}

function blitResizedOver(dst, src, dx0, dy0, dw, dh) {
  const scaleX = src.width / dw;
  const scaleY = src.height / dh;
  for (let y = 0; y < dh; y++) {
    const ty = dy0 + y;
    if (ty < 0 || ty >= dst.height) continue;
    const sy0 = Math.floor(y * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(src.height, Math.ceil((y + 1) * scaleY)));
    for (let x = 0; x < dw; x++) {
      const tx = dx0 + x;
      if (tx < 0 || tx >= dst.width) continue;
      const sx0 = Math.floor(x * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(src.width, Math.ceil((x + 1) * scaleX)));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const si = (sy * src.width + sx) * 4;
          const sa = src.data[si + 3] / 255;
          rSum += src.data[si] * sa;
          gSum += src.data[si + 1] * sa;
          bSum += src.data[si + 2] * sa;
          aSum += sa;
          count++;
        }
      }
      if (count === 0 || aSum <= 0.0001) continue;
      const alpha = aSum / count;
      const sr = rSum / aSum;
      const sg = gSum / aSum;
      const sb = bSum / aSum;

      const di = (ty * dst.width + tx) * 4;
      const inv = 1 - alpha;
      dst.data[di] = Math.min(255, Math.round(sr * alpha + dst.data[di] * inv));
      dst.data[di + 1] = Math.min(255, Math.round(sg * alpha + dst.data[di + 1] * inv));
      dst.data[di + 2] = Math.min(255, Math.round(sb * alpha + dst.data[di + 2] * inv));
      dst.data[di + 3] = 255;
    }
  }
}

export function composeContactSheet(
  tiles,
  {
    columns = 4,
    tileWidth = 360,
    tileHeight = 360,
    headerHeight = 28,
    padding = 12,
  } = {}
) {
  if (!Array.isArray(tiles) || tiles.length === 0) {
    throw new Error('composeContactSheet requires at least one tile.');
  }
  const cols = Math.max(1, Math.min(columns, tiles.length));
  const rows = Math.ceil(tiles.length / cols);
  const cellW = tileWidth;
  const cellH = headerHeight + tileHeight;
  const width = padding + cols * (cellW + padding);
  const height = padding + rows * (cellH + padding);

  const sheet = new PNG({ width, height });
  fillRect(sheet, 0, 0, width, height, [226, 232, 240, 255]); // Slate-200 sheet canvas

  for (let idx = 0; idx < tiles.length; idx++) {
    const tile = tiles[idx];
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x0 = padding + col * (cellW + padding);
    const y0 = padding + row * (cellH + padding);

    // Header bar
    fillRect(sheet, x0, y0, cellW, headerHeight, [30, 41, 59, 255]);
    drawBitmapText(sheet, tile.label || `SHOT ${idx + 1}`, x0 + 8, y0 + 7, {
      scale: 2,
      color: [248, 250, 252, 255],
    });

    // Studio light-grid backdrop inside tile body
    const bodyY0 = y0 + headerHeight;
    fillRect(sheet, x0, bodyY0, tileWidth, tileHeight, [244, 246, 250, 255]);
    for (let gy = 24; gy < tileHeight; gy += 24) {
      fillRect(sheet, x0, bodyY0 + gy, tileWidth, 1, [229, 234, 242, 255]);
    }
    for (let gx = 24; gx < tileWidth; gx += 24) {
      fillRect(sheet, x0 + gx, bodyY0, 1, tileHeight, [229, 234, 242, 255]);
    }

    // Contain-fit source PNG onto tile body
    const src = tile.png;
    if (src && src.width > 0 && src.height > 0) {
      const scale = Math.min(tileWidth / src.width, tileHeight / src.height);
      const dw = Math.max(1, Math.round(src.width * scale));
      const dh = Math.max(1, Math.round(src.height * scale));
      const ox = x0 + Math.floor((tileWidth - dw) / 2);
      const oy = bodyY0 + Math.floor((tileHeight - dh) / 2);
      blitResizedOver(sheet, src, ox, oy, dw, dh);
    }

    // Subtle 1px tile border
    const border = [148, 163, 184, 255];
    fillRect(sheet, x0, y0, cellW, 1, border);
    fillRect(sheet, x0, y0 + cellH - 1, cellW, 1, border);
    fillRect(sheet, x0, y0, 1, cellH, border);
    fillRect(sheet, x0 + cellW - 1, y0, 1, cellH, border);
  }

  return sheet;
}

function countNonTransparentPixels(png, alphaThreshold = 16) {
  let count = 0;
  for (let i = 3; i < png.data.length; i += 4) {
    if (png.data[i] >= alphaThreshold) count++;
  }
  return count;
}

function computeShotRenderView(framing, status, viewportWidth, viewportHeight) {
  const cw = status?.canvasWidth || 1024;
  const ch = status?.canvasHeight || 1400;
  const modelAspect = cw / ch;
  const viewAspect = viewportWidth / viewportHeight;
  const scaleY = viewAspect > modelAspect ? 1.0 : viewAspect / modelAspect;

  if (framing === 'face' && status?.anchors) {
    const eyeY = (status.anchors.eyeLCenter[1] + status.anchors.eyeRCenter[1]) * 0.5;
    const mouthY = status.anchors.mouthCenter[1];
    const faceCenterY = (eyeY * 0.55 + mouthY * 0.45);
    const zoom = 1.95;
    const normY = -((faceCenterY / ch) * 2 - 1);
    const panY = Math.max(-0.85, Math.min(0.85, -normY * scaleY * zoom));
    return { zoom, panX: 0, panY };
  }
  if (framing === 'upper' && status?.anchors) {
    const neckY = status.anchors.neckPivot[1];
    const zoom = 1.25;
    const normY = -((neckY / ch) * 2 - 1);
    const panY = Math.max(-0.85, Math.min(0.85, -normY * scaleY * zoom));
    return { zoom, panX: 0, panY };
  }
  return { zoom: 0.92, panX: 0, panY: -0.02 };
}

function writeReportSafe(outDir, report) {
  if (!outDir) return null;
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const reportPath = path.join(outDir, 'qa-report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    return reportPath;
  } catch {
    return null;
  }
}

export async function runQaCharacterPack(rawOpts = {}, deps = {}) {
  const startedAt = Date.now();
  const repoRoot = deps.repoRoot ?? REPO_ROOT;
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const distDir = rawOpts.distDir ?? path.join(repoRoot, 'dist');
  const timeoutMs = rawOpts.timeoutMs ?? 90_000;
  const strict = Boolean(rawOpts.strict);
  const contactSheetEnabled = rawOpts.contactSheet !== false;
  const probeOnly = Boolean(rawOpts.probeOnly);
  const port = rawOpts.port ?? 0;

  // 1. Always enforce dist/ presence first (no automatic fallback to vite dev)
  assertDistReady(distDir, { packId: null, requirePackAssets: false });

  // Resolve target pack ID (unless --probe-only)
  const installedPacks = listInstalledPackIds(repoRoot);
  let packId = rawOpts.packId ?? null;
  if (!probeOnly && !packId && installedPacks.length === 1) {
    packId = installedPacks[0];
  }

  const outDir = rawOpts.outDir
    ? path.resolve(rawOpts.outDir)
    : packId
      ? path.join(repoRoot, 'assets-src', packId, 'qa')
      : null;

  // 2. Check local browser availability before starting preview server
  const browserResolution = (deps.resolveBrowserExecutable ?? resolveBrowserExecutable)({
    env,
    platform,
  });

  if (!browserResolution.ok) {
    const report = {
      status: 'skipped',
      packId,
      probeOnly,
      timestamp: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      reason: browserResolution.reason,
      fallback: 'Run live Web Studio manual QA (npm run preview or npm run dev), or set QA_BROWSER_PATH.',
      driver: {
        browserPath: null,
        source: browserResolution.source,
        launchMode: null,
        webglRenderer: null,
        stencilBits: 0,
      },
      outputs: { outDir, contactSheet: null, shots: [] },
    };
    const reportPath = writeReportSafe(outDir, report);
    return {
      exitCode: strict ? 2 : 0,
      report,
      reportPath,
    };
  }

  // 3. Validate pack selection & dist bundle when capturing a character pack
  if (!probeOnly) {
    if (!packId) {
      const msg =
        installedPacks.length === 0
          ? 'No character packs installed under src/characters/. Pass --probe-only to verify WebGL2 without a pack, or create a character pack first.'
          : `Multiple character packs installed (${installedPacks.join(', ')}). Specify --pack <pack-id>.`;
      const err = new Error(msg);
      err.code = installedPacks.length === 0 ? 'NO_PACKS_INSTALLED' : 'PACK_AMBIGUOUS';
      throw err;
    }
    assertDistReady(distDir, { packId, requirePackAssets: true });
  }

  let previewServer = null;
  let spawnedPreviewChild = null;
  let browser = null;

  const cleanupAll = async () => {
    const b = browser;
    browser = null;
    if (b) {
      await b.close().catch(() => {});
    }
    const srv = previewServer;
    previewServer = null;
    const rawChild = spawnedPreviewChild;
    spawnedPreviewChild = null;
    if (srv) {
      await srv.close().catch(() => {});
    } else if (rawChild) {
      await terminateChildProcess(rawChild).catch(() => {});
    }
  };

  if (typeof deps.registerCleanup === 'function') {
    deps.registerCleanup(cleanupAll);
  }

  try {
    return await runWithTimeout(
      async () => {
        // 4. Launch Headless Chrome with Layer 1 -> Layer 2 WebGL2+stencil probe
        const launchResult = await (
          deps.launchBrowserWithWebGLFallback ?? launchBrowserWithWebGLFallback
        )({
          executablePath: browserResolution.executablePath,
          platform,
          launchTimeoutMs: Math.min(20_000, timeoutMs),
          onBrowserLaunched: (b) => {
            browser = b;
          },
        });

        if (!launchResult.ok || !launchResult.browser) {
          browser = null;
          const report = {
            status: 'skipped',
            packId,
            probeOnly,
            timestamp: new Date().toISOString(),
            durationMs: Date.now() - startedAt,
            reason: launchResult.reason,
            fallback:
              'Headless WebGL2+stencil is unavailable in this environment (e.g. GPU sandbox). Run live Web Studio QA outside the sandbox or inspect interactively via npm run preview.',
            driver: {
              browserPath: browserResolution.executablePath,
              source: browserResolution.source,
              launchMode: null,
              webglRenderer: null,
              stencilBits: 0,
              attempts: launchResult.attempts,
            },
            outputs: { outDir, contactSheet: null, shots: [] },
          };
          const reportPath = writeReportSafe(outDir, report);
          return {
            exitCode: strict ? 2 : 0,
            report,
            reportPath,
          };
        }

        browser = launchResult.browser;

        // 5. Start vite preview serving dist/
        previewServer = await (deps.startVitePreviewServer ?? startVitePreviewServer)({
          repoRoot,
          port,
          startupTimeoutMs: Math.min(15_000, timeoutMs),
          onChildSpawned: (child) => {
            spawnedPreviewChild = child;
          },
        });

        const viewport = { width: 1080, height: 1080 };
        const context = await browser.newContext({
          viewport,
          deviceScaleFactor: 1,
        });
        const page = await context.newPage();

        await page.route('**/favicon.ico', (route) =>
          route.fulfill({ status: 204, body: '' })
        );

        const consoleErrors = [];
        const pageErrors = [];
        const failedRequests = [];
        let tearingDown = false;

        page.on('console', (msg) => {
          if (msg.type() === 'error') {
            const locUrl = msg.location()?.url || '';
            if (locUrl.endsWith('/favicon.ico')) return;
            const detail = locUrl ? `${msg.text()} (${locUrl})` : msg.text();
            consoleErrors.push(detail);
          }
        });
        page.on('pageerror', (err) => {
          pageErrors.push(err instanceof Error ? err.message : String(err));
        });
        page.on('response', (res) => {
          if (res.status() >= 400 && !res.url().endsWith('/favicon.ico')) {
            failedRequests.push(`${res.status()} ${res.url()}`);
          }
        });
        page.on('requestfailed', (req) => {
          if (tearingDown) return;
          const url = req.url();
          if (url.includes('/api/vts-iphone/') || url.endsWith('/favicon.ico')) return;
          failedRequests.push(`FAILED ${url} (${req.failure()?.errorText || 'unknown'})`);
        });

        const targetUrl = packId
          ? `${previewServer.origin}/?char=${encodeURIComponent(packId)}&mode=manual`
          : `${previewServer.origin}/?mode=manual`;

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        await page.waitForFunction(() => Boolean(window.__studioQa), { timeout: 15_000 });

        if (probeOnly) {
          await page.waitForTimeout(300);
          const status = await page.evaluate(() => window.__studioQa.getStatus());
          tearingDown = true;
          await context.close().catch(() => {});

          const webglOk = Boolean(status?.webgl?.supported && status?.webgl?.stencil);
          const passed =
            webglOk &&
            consoleErrors.length === 0 &&
            pageErrors.length === 0 &&
            failedRequests.length === 0;

          const report = {
            status: passed ? 'passed' : 'failed',
            packId,
            probeOnly: true,
            timestamp: new Date().toISOString(),
            durationMs: Date.now() - startedAt,
            driver: {
              browserPath: browserResolution.executablePath,
              source: browserResolution.source,
              launchMode: launchResult.profile,
              webglRenderer: status?.webgl?.renderer || launchResult.webglRenderer,
              stencilBits: status?.webgl?.stencilBits ?? launchResult.stencilBits,
            },
            studioStatus: status,
            checks: {
              webglOk,
              consoleErrors,
              pageErrors,
              failedRequests,
            },
            outputs: { outDir, contactSheet: null, shots: [] },
          };
          const reportPath = writeReportSafe(outDir, report);
          return { exitCode: passed ? 0 : 1, report, reportPath };
        }

        // Wait for character rig to finish loading in WebGL2 renderer
        await page.waitForFunction(
          (expectedPackId) => {
            const st = window.__studioQa?.getStatus();
            if (!st) return false;
            if (st.loadError) return true;
            return st.ready && st.shownCharacterId === expectedPackId;
          },
          packId,
          { timeout: 20_000 }
        );

        const studioStatus = await page.evaluate(() => window.__studioQa.getStatus());
        if (studioStatus.loadError || !studioStatus.ready) {
          throw new Error(
            `Character pack "${packId}" failed to load in Web Studio: ${studioStatus.loadError || 'not ready'}`
          );
        }

        if (outDir) {
          fs.mkdirSync(outDir, { recursive: true });
        }

        const shotsSummary = [];
        const contactTiles = [];
        const blankShots = [];

        for (const shot of DEFAULT_QA_SHOTS) {
          const view = computeShotRenderView(
            shot.framing,
            studioStatus,
            viewport.width,
            viewport.height
          );
          const dataUrl = await page.evaluate(
            ({ pose, renderView }) => {
              window.__studioQa.setPose({
                ...pose,
                inspectorOpen: false,
                renderOptions: {
                  ...(pose.renderOptions || {}),
                  zoom: renderView.zoom,
                  panX: renderView.panX,
                  panY: renderView.panY,
                },
              });
              return window.__studioQa.captureCanvasDataUrl();
            },
            { pose: shot.pose, renderView: view }
          );

          if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) {
            blankShots.push(shot.id);
            continue;
          }

          const rawBuf = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
          const png = PNG.sync.read(rawBuf);
          const nonTransparentPixels = countNonTransparentPixels(png);
          if (nonTransparentPixels === 0) {
            blankShots.push(shot.id);
          }

          const fileName = `${shot.id}.png`;
          const filePath = outDir ? path.join(outDir, fileName) : null;
          if (filePath) {
            fs.writeFileSync(filePath, rawBuf);
          }

          shotsSummary.push({
            id: shot.id,
            label: shot.label,
            file: filePath,
            width: png.width,
            height: png.height,
            nonTransparentPixels,
          });

          if (contactSheetEnabled) {
            contactTiles.push({ label: shot.label, png });
          }
        }

        let contactSheetPath = null;
        if (contactSheetEnabled && contactTiles.length > 0 && outDir) {
          const sheetPng = composeContactSheet(contactTiles, { columns: 4 });
          contactSheetPath = path.join(outDir, 'contact_sheet.png');
          fs.writeFileSync(contactSheetPath, PNG.sync.write(sheetPng));
        }

        tearingDown = true;
        await context.close().catch(() => {});

        const webglOk = Boolean(studioStatus?.webgl?.supported && studioStatus?.webgl?.stencil);
        const passed =
          webglOk &&
          consoleErrors.length === 0 &&
          pageErrors.length === 0 &&
          failedRequests.length === 0 &&
          blankShots.length === 0;

        const report = {
          status: passed ? 'passed' : 'failed',
          packId,
          probeOnly: false,
          timestamp: new Date().toISOString(),
          durationMs: Date.now() - startedAt,
          driver: {
            browserPath: browserResolution.executablePath,
            source: browserResolution.source,
            launchMode: launchResult.profile,
            webglRenderer: studioStatus?.webgl?.renderer || launchResult.webglRenderer,
            stencilBits: studioStatus?.webgl?.stencilBits ?? launchResult.stencilBits,
          },
          rig: {
            partCount: studioStatus.partCount,
            canvasWidth: studioStatus.canvasWidth,
            canvasHeight: studioStatus.canvasHeight,
            capabilities: studioStatus.capabilities,
          },
          checks: {
            webglOk,
            consoleErrors,
            pageErrors,
            failedRequests,
            blankShots,
          },
          outputs: {
            outDir,
            contactSheet: contactSheetPath,
            shots: shotsSummary,
          },
        };

        const reportPath = writeReportSafe(outDir, report);
        return { exitCode: passed ? 0 : 1, report, reportPath };
      },
      timeoutMs,
      async () => {
        await cleanupAll();
      }
    );
  } finally {
    await cleanupAll();
  }
}

function printUsage() {
  console.log(`Usage: npm run qa:pack -- [options]

Options:
  --pack, -p <id>       Character pack ID to capture (auto-selected if exactly 1 pack is installed)
  --out, -o <dir>       Output directory (default: assets-src/<pack-id>/qa)
  --dist <dir>          Built dist directory (default: ./dist; requires npm run build)
  --timeout <ms>        Overall timeout in milliseconds (default: 90000)
  --port <num>          Preview port on 127.0.0.1 (default: 0 = ephemeral)
  --no-contact-sheet    Skip contact_sheet.png generation
  --probe-only          Verify vite preview + Headless Chrome WebGL2 + stencil without a pack
  --strict              Exit with code 2 when Tier 3 fallback skips browser capture
  --help, -h            Show this help message

Environment:
  QA_BROWSER_PATH       Explicit path to local Chrome / Chromium executable
`);
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  let shuttingDown = false;
  let activeCleanup = null;
  const onSignal = (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`[qa:pack] Received ${sig}, cleaning up child processes...`);
    Promise.resolve(activeCleanup ? activeCleanup() : undefined)
      .catch(() => {})
      .finally(() => process.exit(130));
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    const { exitCode, report, reportPath } = await runQaCharacterPack(opts, {
      registerCleanup: (fn) => {
        activeCleanup = fn;
      },
    });
    if (report.status === 'skipped') {
      console.log(`[qa:pack] SKIPPED: ${report.reason}`);
      console.log(`[qa:pack] Fallback: ${report.fallback}`);
    } else if (report.status === 'passed') {
      console.log(
        `[qa:pack] PASS (${report.probeOnly ? 'probe-only' : report.packId}) via ${report.driver.launchMode} ` +
          `[${report.driver.webglRenderer || 'WebGL2'}, stencil=${report.driver.stencilBits}bit] in ${report.durationMs}ms`
      );
      if (report.outputs.contactSheet) {
        console.log(`[qa:pack] Contact sheet: ${report.outputs.contactSheet}`);
      }
      if (report.outputs.shots.length > 0) {
        console.log(`[qa:pack] Captured ${report.outputs.shots.length} shots in ${report.outputs.outDir}`);
      }
    } else {
      console.error(`[qa:pack] FAIL (${report.probeOnly ? 'probe-only' : report.packId})`);
      if (report.checks?.consoleErrors?.length) {
        console.error(`  Console errors: ${report.checks.consoleErrors.join('; ')}`);
      }
      if (report.checks?.pageErrors?.length) {
        console.error(`  Page errors: ${report.checks.pageErrors.join('; ')}`);
      }
      if (report.checks?.failedRequests?.length) {
        console.error(`  Failed requests: ${report.checks.failedRequests.join('; ')}`);
      }
      if (report.checks?.blankShots?.length) {
        console.error(`  Blank shots: ${report.checks.blankShots.join(', ')}`);
      }
    }
    if (reportPath) {
      console.log(`[qa:pack] Report: ${reportPath}`);
    }
    process.exit(exitCode);
  } catch (err) {
    console.error(`[qa:pack] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  await main();
}
