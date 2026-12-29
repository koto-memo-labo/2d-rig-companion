#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const APP_BUNDLE_NAME = '2DRigCompanion.app';
export const EXECUTABLE_NAME = '2DRigCompanion';
export const DISPLAY_NAME = '2D Rig Companion';
export const BUNDLE_ID = 'com.koto-memo-labo.2d-rig-companion';
export const USER_DATA_APP_NAME = '2d-rig-companion';

const OUTPUT_DIR = path.join(PROJECT_ROOT, 'release');
const OUTPUT_APP = path.join(OUTPUT_DIR, APP_BUNDLE_NAME);
const SOURCE_ELECTRON_APP = path.join(
  PROJECT_ROOT,
  'node_modules',
  'electron',
  'dist',
  'Electron.app'
);
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const ELECTRON_DIR = path.join(PROJECT_ROOT, 'electron');
export const DEFAULT_APP_ICON_PNG = path.join(ELECTRON_DIR, 'app-icon.png');
const KOFFI_DIR = path.join(PROJECT_ROOT, 'node_modules', 'koffi');
const PLIST_BUDDY = '/usr/libexec/PlistBuddy';

const USAGE_DESCRIPTIONS = {
  en: {
    camera: '2D Rig Companion uses the camera for local face tracking.',
    microphone: '2D Rig Companion uses the microphone for audio lip-sync.',
  },
  ja: {
    camera: '2D Rig Companion はローカルでの顔トラッキングのためにカメラを使用します。',
    microphone: '2D Rig Companion は音声リップシンクのためにマイクを使用します。',
  },
};

function run(cmd, args, options = {}) {
  execFileSync(cmd, args, {
    stdio: 'pipe',
    ...options,
  });
}

function plistSet(plistPath, key, type, value) {
  try {
    run(PLIST_BUDDY, ['-c', `Delete :${key}`, plistPath]);
  } catch {
    // Key did not exist yet
  }
  run(PLIST_BUDDY, ['-c', `Add :${key} ${type} ${value}`, plistPath]);
}

function plistDelete(plistPath, key) {
  try {
    run(PLIST_BUDDY, ['-c', `Delete :${key}`, plistPath]);
  } catch {
    // Key did not exist
  }
}

export function resolveAppIconPath({
  env = process.env,
  projectRoot = PROJECT_ROOT,
  cwd = process.cwd(),
} = {}) {
  const rawOverride = typeof env?.PET_APP_ICON === 'string' ? env.PET_APP_ICON.trim() : '';
  if (rawOverride) {
    const resolved = path.isAbsolute(rawOverride)
      ? rawOverride
      : path.resolve(cwd, rawOverride);
    let stat;
    try {
      stat = fs.statSync(resolved);
    } catch {
      throw new Error(`PET_APP_ICON file not found: ${resolved} (from PET_APP_ICON="${rawOverride}")`);
    }
    if (!stat.isFile()) {
      throw new Error(`PET_APP_ICON path is not a file: ${resolved} (from PET_APP_ICON="${rawOverride}")`);
    }
    return resolved;
  }

  const defaultIcon = path.join(projectRoot, 'electron', 'app-icon.png');
  let stat;
  try {
    stat = fs.statSync(defaultIcon);
  } catch {
    throw new Error(
      `Default app icon PNG not found at ${defaultIcon}. Run "npm run generate:icons" first.`
    );
  }
  if (!stat.isFile()) {
    throw new Error(`Default app icon path is not a file: ${defaultIcon}`);
  }
  return defaultIcon;
}

/**
 * Copy optional assets-src/<packId>/master.png into the app bundle's
 * dist/characters/<packId>/master.png for each character pack present in appDistDir.
 * Missing master.png files are skipped silently so builds never fail.
 */
export function bundlePackMasterImages({
  projectRoot = PROJECT_ROOT,
  appDistDir,
} = {}) {
  const bundled = [];
  const skipped = [];
  if (!appDistDir) {
    return { bundled, skipped };
  }

  const distCharsDir = path.join(appDistDir, 'characters');
  if (!fs.existsSync(distCharsDir)) {
    return { bundled, skipped };
  }

  let entries = [];
  try {
    entries = fs.readdirSync(distCharsDir, { withFileTypes: true });
  } catch {
    return { bundled, skipped };
  }

  const packIds = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const packId of packIds) {
    if (!packId || path.basename(packId) !== packId || packId.includes('..')) {
      continue;
    }
    const srcMaster = path.join(projectRoot, 'assets-src', packId, 'master.png');
    let isFile = false;
    try {
      isFile = fs.existsSync(srcMaster) && fs.statSync(srcMaster).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      skipped.push(packId);
      continue;
    }
    const destMaster = path.join(distCharsDir, packId, 'master.png');
    fs.copyFileSync(srcMaster, destMaster);
    bundled.push({ packId, src: srcMaster, dest: destMaster });
  }

  return { bundled, skipped };
}

function ensureInputs(appIconPath) {
  if (process.platform !== 'darwin') {
    throw new Error('scripts/build-mac-pet-app.mjs must be run on macOS (darwin).');
  }

  const electronBin = path.join(SOURCE_ELECTRON_APP, 'Contents', 'MacOS', 'Electron');
  const electronFramework = path.join(
    SOURCE_ELECTRON_APP,
    'Contents',
    'Frameworks',
    'Electron Framework.framework'
  );
  if (!fs.existsSync(electronBin) || !fs.existsSync(electronFramework)) {
    throw new Error(
      `Intact Electron.app not found at ${SOURCE_ELECTRON_APP}. Run npm install first.`
    );
  }

  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error(`Built dist/index.html not found at ${DIST_DIR}. Run npm run build first.`);
  }

  if (!fs.existsSync(appIconPath) || !fs.statSync(appIconPath).isFile()) {
    throw new Error(`App icon PNG not found at ${appIconPath}`);
  }

  const archPrebuild = path.join(
    KOFFI_DIR,
    'build',
    'koffi',
    `darwin_${process.arch}`,
    'koffi.node'
  );
  if (!fs.existsSync(archPrebuild)) {
    throw new Error(`koffi native binary not found at ${archPrebuild}`);
  }
}

function packPngsToIcns(iconsetDir, outputIcns) {
  // Standard Apple ICNS PNG OSType table (macOS 10.7+ native PNG chunks)
  const chunkMap = [
    ['icp4', 'icon_16x16.png'],
    ['icp5', 'icon_32x32.png'],
    ['icp6', 'icon_32x32@2x.png'],
    ['ic07', 'icon_128x128.png'],
    ['ic11', 'icon_16x16@2x.png'],
    ['ic12', 'icon_32x32@2x.png'],
    ['ic08', 'icon_256x256.png'],
    ['ic13', 'icon_128x128@2x.png'],
    ['ic09', 'icon_512x512.png'],
    ['ic14', 'icon_256x256@2x.png'],
    ['ic10', 'icon_512x512@2x.png'],
  ];

  const chunks = [];
  let totalSize = 8; // 'icns' magic + uint32 total length
  for (const [osType, filename] of chunkMap) {
    const pngData = fs.readFileSync(path.join(iconsetDir, filename));
    const header = Buffer.alloc(8);
    header.write(osType, 0, 4, 'ascii');
    header.writeUInt32BE(8 + pngData.length, 4);
    chunks.push(header, pngData);
    totalSize += 8 + pngData.length;
  }

  const fileHeader = Buffer.alloc(8);
  fileHeader.write('icns', 0, 4, 'ascii');
  fileHeader.writeUInt32BE(totalSize, 4);

  fs.writeFileSync(outputIcns, Buffer.concat([fileHeader, ...chunks]));
}

function generateIcns(sourcePng, outputIcns) {
  const tmpDir = fs.mkdtempSync(path.join(OUTPUT_DIR, 'app-icon-tmp-'));
  const iconsetDir = path.join(tmpDir, 'AppIcon.iconset');
  fs.mkdirSync(iconsetDir, { recursive: true });

  const sizes = [
    ['icon_16x16.png', 16],
    ['icon_16x16@2x.png', 32],
    ['icon_32x32.png', 32],
    ['icon_32x32@2x.png', 64],
    ['icon_128x128.png', 128],
    ['icon_128x128@2x.png', 256],
    ['icon_256x256.png', 256],
    ['icon_256x256@2x.png', 512],
    ['icon_512x512.png', 512],
    ['icon_512x512@2x.png', 1024],
  ];

  try {
    for (const [filename, px] of sizes) {
      const outFile = path.join(iconsetDir, filename);
      run('sips', ['-s', 'format', 'png', '-z', String(px), String(px), sourcePng, '--out', outFile]);
    }
    try {
      run('iconutil', ['-c', 'icns', iconsetDir, '-o', outputIcns]);
    } catch {
      packPngsToIcns(iconsetDir, outputIcns);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function copyKoffiModule(targetNodeModulesDir) {
  const destKoffi = path.join(targetNodeModulesDir, 'koffi');
  fs.mkdirSync(destKoffi, { recursive: true });

  for (const file of ['package.json', 'index.js', 'indirect.js', 'LICENSE.txt']) {
    const src = path.join(KOFFI_DIR, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(destKoffi, file));
    }
  }

  for (const target of ['darwin_arm64', 'darwin_x64']) {
    const srcDir = path.join(KOFFI_DIR, 'build', 'koffi', target);
    const srcBin = path.join(srcDir, 'koffi.node');
    if (fs.existsSync(srcBin)) {
      const destDir = path.join(destKoffi, 'build', 'koffi', target);
      fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(srcBin, path.join(destDir, 'koffi.node'));
    }
  }
}

function renameHelperApps(frameworksDir) {
  const helperVariants = [
    { suffix: '', idSuffix: '.helper' },
    { suffix: ' (GPU)', idSuffix: '.helper.GPU' },
    { suffix: ' (Plugin)', idSuffix: '.helper.Plugin' },
    { suffix: ' (Renderer)', idSuffix: '.helper.Renderer' },
  ];

  for (const { suffix, idSuffix } of helperVariants) {
    const oldAppName = `Electron Helper${suffix}.app`;
    const newAppName = `${EXECUTABLE_NAME} Helper${suffix}.app`;
    const oldAppPath = path.join(frameworksDir, oldAppName);
    const newAppPath = path.join(frameworksDir, newAppName);

    if (!fs.existsSync(oldAppPath)) continue;
    fs.renameSync(oldAppPath, newAppPath);

    const oldExecName = `Electron Helper${suffix}`;
    const newExecName = `${EXECUTABLE_NAME} Helper${suffix}`;
    const oldExecPath = path.join(newAppPath, 'Contents', 'MacOS', oldExecName);
    const newExecPath = path.join(newAppPath, 'Contents', 'MacOS', newExecName);
    if (fs.existsSync(oldExecPath)) {
      fs.renameSync(oldExecPath, newExecPath);
    }

    const helperPlist = path.join(newAppPath, 'Contents', 'Info.plist');
    if (fs.existsSync(helperPlist)) {
      plistSet(helperPlist, 'CFBundleExecutable', 'string', newExecName);
      plistSet(helperPlist, 'CFBundleName', 'string', newExecName);
      plistSet(helperPlist, 'CFBundleDisplayName', 'string', `${DISPLAY_NAME} Helper${suffix}`);
      plistSet(helperPlist, 'CFBundleIdentifier', 'string', `${BUNDLE_ID}${idSuffix}`);
    }
  }
}

function writeLocalizedInfoPlistStrings(resourcesDir) {
  for (const [locale, lproj] of [
    ['en', 'en.lproj'],
    ['ja', 'ja.lproj'],
  ]) {
    const desc = USAGE_DESCRIPTIONS[locale];
    const stringsContent = [
      `CFBundleDisplayName = "${DISPLAY_NAME}";`,
      `CFBundleName = "${DISPLAY_NAME}";`,
      `NSCameraUsageDescription = "${desc.camera}";`,
      `NSMicrophoneUsageDescription = "${desc.microphone}";`,
      '',
    ].join('\n');
    const dir = path.join(resourcesDir, lproj);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'InfoPlist.strings'), stringsContent, 'utf8');
  }
}

function main() {
  const appIconPath = resolveAppIconPath();
  ensureInputs(appIconPath);

  const rootPkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
  const appVersion = typeof rootPkg.version === 'string' ? rootPkg.version : '1.0.0';

  console.log(
    `[build-mac-pet-app] Building ${APP_BUNDLE_NAME} (${DISPLAY_NAME} v${appVersion}) with icon ${path.relative(PROJECT_ROOT, appIconPath) || appIconPath}...`
  );
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.rmSync(OUTPUT_APP, { recursive: true, force: true });

  // Copy verified Electron.app preserving symlinks and permissions
  run('cp', ['-a', SOURCE_ELECTRON_APP, OUTPUT_APP]);

  const contentsDir = path.join(OUTPUT_APP, 'Contents');
  const macosDir = path.join(contentsDir, 'MacOS');
  const resourcesDir = path.join(contentsDir, 'Resources');
  const frameworksDir = path.join(contentsDir, 'Frameworks');
  const infoPlist = path.join(contentsDir, 'Info.plist');

  // Rename main executable & helper apps
  fs.renameSync(path.join(macosDir, 'Electron'), path.join(macosDir, EXECUTABLE_NAME));
  renameHelperApps(frameworksDir);

  // Replace icon with generated .icns from PET_APP_ICON or default electron/app-icon.png
  const defaultIcns = path.join(resourcesDir, 'electron.icns');
  if (fs.existsSync(defaultIcns)) {
    fs.unlinkSync(defaultIcns);
  }
  const appIcns = path.join(resourcesDir, 'AppIcon.icns');
  generateIcns(appIconPath, appIcns);

  // Remove default_app.asar and assemble non-asar Contents/Resources/app/
  const defaultAsar = path.join(resourcesDir, 'default_app.asar');
  if (fs.existsSync(defaultAsar)) {
    fs.unlinkSync(defaultAsar);
  }

  const appDir = path.join(resourcesDir, 'app');
  fs.mkdirSync(appDir, { recursive: true });

  const bundledPkg = {
    name: USER_DATA_APP_NAME,
    productName: DISPLAY_NAME,
    version: appVersion,
    private: true,
    main: 'electron/pet-main.cjs',
  };
  fs.writeFileSync(
    path.join(appDir, 'package.json'),
    `${JSON.stringify(bundledPkg, null, 2)}\n`,
    'utf8'
  );

  // Copy Electron main/preload/helpers/tray icon
  const destElectronDir = path.join(appDir, 'electron');
  fs.mkdirSync(destElectronDir, { recursive: true });
  for (const file of [
    'pet-chat-preload.cjs',
    'pet-main.cjs',
    'pet-preload.cjs',
    'pet-settings-preload.cjs',
    'petAgyClient.cjs',
    'petBounds.cjs',
    'petGlobalInput.cjs',
    'petI18n.cjs',
    'petPersonas.cjs',
    'petSettingsStore.cjs',
    'petStaticServer.cjs',
    'tray-icon.png',
  ]) {
    fs.copyFileSync(path.join(ELECTRON_DIR, file), path.join(destElectronDir, file));
  }

  // Copy built frontend dist/ (includes dist/tts/maid-k2-3481/NOTICE and LICENSE)
  const appDistDir = path.join(appDir, 'dist');
  run('cp', ['-R', DIST_DIR, appDistDir]);

  // Copy top-level LICENSE and THIRD_PARTY_NOTICES.md into the app bundle
  for (const noticeFile of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    const src = path.join(PROJECT_ROOT, noticeFile);
    if (fs.existsSync(src) && fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(appDir, noticeFile));
    }
  }

  // Bundle optional assets-src/<packId>/master.png into dist/characters/<packId>/master.png
  const { bundled: bundledMasters } = bundlePackMasterImages({
    projectRoot: PROJECT_ROOT,
    appDistDir,
  });
  if (bundledMasters.length > 0) {
    console.log(
      `[build-mac-pet-app] Bundled master.png for ${bundledMasters.length} character pack(s): ${bundledMasters
        .map((item) => item.packId)
        .join(', ')}`
    );
  }

  // Copy koffi native module (non-asar so dlopen works directly)
  copyKoffiModule(path.join(appDir, 'node_modules'));

  // Configure Info.plist
  plistSet(infoPlist, 'CFBundleDisplayName', 'string', DISPLAY_NAME);
  plistSet(infoPlist, 'CFBundleName', 'string', EXECUTABLE_NAME);
  plistSet(infoPlist, 'CFBundleExecutable', 'string', EXECUTABLE_NAME);
  plistSet(infoPlist, 'CFBundleIdentifier', 'string', BUNDLE_ID);
  plistSet(infoPlist, 'CFBundleIconFile', 'string', 'AppIcon.icns');
  plistSet(infoPlist, 'CFBundleShortVersionString', 'string', appVersion);
  plistSet(infoPlist, 'CFBundleVersion', 'string', appVersion);
  plistSet(infoPlist, 'LSUIElement', 'bool', 'true');
  plistSet(infoPlist, 'LSApplicationCategoryType', 'string', 'public.app-category.entertainment');
  plistSet(infoPlist, 'NSCameraUsageDescription', 'string', USAGE_DESCRIPTIONS.en.camera);
  plistSet(infoPlist, 'NSMicrophoneUsageDescription', 'string', USAGE_DESCRIPTIONS.en.microphone);
  plistDelete(infoPlist, 'ElectronAsarIntegrity');

  writeLocalizedInfoPlistStrings(resourcesDir);

  // Clear extended attributes (best-effort) and ad-hoc sign the bundle for Apple Silicon
  try {
    run('xattr', ['-cr', OUTPUT_APP]);
  } catch {
    // Ignore if xattr is restricted
  }

  const koffiNodes = ['darwin_arm64', 'darwin_x64']
    .map((target) => path.join(appDir, 'node_modules', 'koffi', 'build', 'koffi', target, 'koffi.node'))
    .filter((p) => fs.existsSync(p));
  for (const nodeBin of koffiNodes) {
    run('codesign', ['--force', '--sign', '-', nodeBin]);
  }
  run('codesign', ['--force', '--deep', '--sign', '-', OUTPUT_APP]);
  fs.utimesSync(OUTPUT_APP, new Date(), new Date());

  console.log(`[build-mac-pet-app] Done! Bundle created at: ${OUTPUT_APP}`);
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main();
}
