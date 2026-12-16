import fs from 'node:fs';
import path from 'node:path';

/**
 * Return OS-specific candidate executable paths for local Chrome/Chromium browsers.
 * Zero external dependencies so scripts like `doctor.mjs` can run before `npm install`.
 */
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

/**
 * Resolve a local Chrome/Chromium executable in priority order:
 * 1. Explicit `QA_BROWSER_PATH` env var (fails immediately if nonexistent)
 * 2. OS standard system browser paths
 * 3. Optional `playwrightExecutablePath()` callback (e.g. Playwright cache)
 */
export function resolveBrowserExecutable({
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
  statSync = fs.statSync,
  playwrightExecutablePath = () => null,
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

  const pwPath = typeof playwrightExecutablePath === 'function' ? playwrightExecutablePath() : null;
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
