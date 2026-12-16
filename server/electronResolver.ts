import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export type ElectronResolveErrorCode =
  | 'ELECTRON_NOT_INSTALLED'
  | 'ELECTRON_INCOMPLETE_INSTALL';

export type ElectronResolveResult =
  | { ok: true; binaryPath: string }
  | { ok: false; code: ElectronResolveErrorCode; reason: string };

export interface ResolveElectronOptions {
  projectRoot?: string;
  platform?: NodeJS.Platform;
  overrideDistPath?: string;
  resolvePackageJson?: () => string | null;
}

export function getPlatformElectronRelativePath(platform: NodeJS.Platform): string | null {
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

export function validateElectronBinary(
  binaryPath: string,
  platform: NodeJS.Platform = process.platform
): ElectronResolveResult {
  if (!binaryPath || !existsSync(binaryPath)) {
    return {
      ok: false,
      code: 'ELECTRON_NOT_INSTALLED',
      reason: 'ELECTRON_NOT_INSTALLED: Electron binary is missing. Run "npm install" to enable Desktop Pet.',
    };
  }

  if (platform === 'darwin') {
    const normalized = path.normalize(binaryPath);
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
      const missing: string[] = [];
      if (!existsSync(infoPlist)) missing.push('Contents/Info.plist');
      if (!existsSync(frameworkBin)) {
        missing.push('Contents/Frameworks/Electron Framework.framework/Electron Framework');
      }
      if (missing.length > 0) {
        return {
          ok: false,
          code: 'ELECTRON_INCOMPLETE_INSTALL',
          reason:
            `ELECTRON_INCOMPLETE_INSTALL: Electron.app bundle is incomplete (missing ${missing.join(', ')}). ` +
            'Run "rm -rf node_modules/electron/dist && node node_modules/electron/install.js" (or reinstall node_modules/electron).',
        };
      }
    }
  }

  return { ok: true, binaryPath };
}

function defaultResolveElectronPackageJson(projectRoot?: string): string | null {
  const roots = [projectRoot, process.cwd()].filter((v): v is string => Boolean(v));
  for (const root of roots) {
    try {
      const req = createRequire(path.join(root, 'package.json'));
      return req.resolve('electron/package.json');
    } catch {
      // Try next root
    }
  }
  try {
    const req = createRequire(import.meta.url);
    return req.resolve('electron/package.json');
  } catch {
    return null;
  }
}

export function resolveElectronBinary(options: ResolveElectronOptions = {}): ElectronResolveResult {
  const platform = options.platform ?? process.platform;
  const relativePlatformPath = getPlatformElectronRelativePath(platform);
  const overrideDistPath = options.overrideDistPath ?? process.env.ELECTRON_OVERRIDE_DIST_PATH;

  const pkgDirs = new Set<string>();
  const resolvedPkgJson = (options.resolvePackageJson ?? (() => defaultResolveElectronPackageJson(options.projectRoot)))();
  if (resolvedPkgJson) {
    pkgDirs.add(path.dirname(resolvedPkgJson));
  }
  if (options.projectRoot) {
    const directPkgDir = path.join(options.projectRoot, 'node_modules', 'electron');
    if (existsSync(directPkgDir)) {
      pkgDirs.add(directPkgDir);
    }
  }

  const candidates: string[] = [];
  const addCandidate = (p: string | null | undefined) => {
    if (!p) return;
    if (!candidates.includes(p)) {
      candidates.push(p);
    }
  };

  for (const pkgDir of pkgDirs) {
    let pathTxtEntry = '';
    const pathFile = path.join(pkgDir, 'path.txt');
    if (existsSync(pathFile)) {
      try {
        pathTxtEntry = readFileSync(pathFile, 'utf8').trim();
      } catch {
        pathTxtEntry = '';
      }
    }

    if (overrideDistPath) {
      addCandidate(
        path.join(overrideDistPath, pathTxtEntry || relativePlatformPath || 'electron')
      );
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

  let incompleteResult: ElectronResolveResult | null = null;
  for (const candidate of candidates) {
    const check = validateElectronBinary(candidate, platform);
    if (check.ok) {
      return check;
    }
    if (check.code === 'ELECTRON_INCOMPLETE_INSTALL' && !incompleteResult) {
      incompleteResult = check;
    }
  }

  if (incompleteResult) {
    return incompleteResult;
  }

  return {
    ok: false,
    code: 'ELECTRON_NOT_INSTALLED',
    reason: 'ELECTRON_NOT_INSTALLED: Electron binary is missing. Run "npm install" to enable Desktop Pet.',
  };
}
