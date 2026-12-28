'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  session,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_CHAT_OVERLAY_WIDTH,
  DEFAULT_CHAT_OVERLAY_HEIGHT,
  computeChatOverlayBounds,
  getDefaultBounds,
  scaleBoundsFromBottomCenter,
  scaleBoundsFromTopLeft,
  validateBoundsOnDisplays,
} = require('./petBounds.cjs');
const { startStaticServer } = require('./petStaticServer.cjs');
const { GlobalInputActivityTracker } = require('./petGlobalInput.cjs');
const {
  DEFAULT_SLEEP_ENABLED,
  DEFAULT_SLEEP_DROWSY_START_SECONDS,
  DEFAULT_TTS_ENABLED,
  DEFAULT_TTS_SPEED,
  DEFAULT_TTS_VOLUME,
  DEFAULT_TTS_VOICE,
  isValidTtsVoice,
  normalizeTtsVoice,
  normalizeTtsSpeed,
  normalizeTtsVolume,
  createPetSettingsStore,
} = require('./petSettingsStore.cjs');
const { createPetAgyClient } = require('./petAgyClient.cjs');
const {
  DEFAULT_PET_LANGUAGE,
  formatAgyErrorMessage,
  isValidPetLanguage,
  normalizePetLanguage,
  resolvePetLanguage,
  tMain,
} = require('./petI18n.cjs');
const {
  DEFAULT_CHARACTER_KEY,
  DEFAULT_EMOTION,
  MAX_APPEARANCE_LENGTH,
  MAX_CUSTOM_INSTRUCTION_LENGTH,
  createDefaultPersonas,
  getDefaultPresetId,
  getEmotionLabels,
  getPersonaPresets,
  normalizeAppearance,
  normalizeCharacterId,
  normalizeEmotion,
} = require('./petPersonas.cjs');

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

// Optional native FFI via koffi
// - Win32: non-intrusive Ctrl/mouse polling + Win11 DWM frameless titlebar suppression
// - macOS: CoreGraphics modifier/mouse button polling + privacy-safe idle-time global input activity
const VK_LBUTTON = 0x01;
const VK_CONTROL = 0x11;
const CG_EVENT_SOURCE_COMBINED_SESSION = 0;
const CG_MOUSE_BUTTON_LEFT = 0;
const CG_EVENT_LEFT_MOUSE_DOWN = 1;
const CG_EVENT_RIGHT_MOUSE_DOWN = 3;
const CG_EVENT_KEY_DOWN = 10;
const CG_FLAG_CONTROL = 0x00040000n;
const CG_FLAG_ALTERNATE = 0x00080000n;

let win32Api = null;
let macApi = null;
let macApiError = null;
if (isWin) {
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const dwmapi = koffi.load('dwmapi.dll');
    win32Api = {
      GetAsyncKeyState: user32.func('short __stdcall GetAsyncKeyState(int vKey)'),
      GetWindowLongW: user32.func('int __stdcall GetWindowLongW(void* hWnd, int nIndex)'),
      SetWindowLongW: user32.func(
        'int __stdcall SetWindowLongW(void* hWnd, int nIndex, int dwNewLong)'
      ),
      SetWindowPos: user32.func(
        'int __stdcall SetWindowPos(void* hWnd, void* hWndInsertAfter, int X, int Y, int cx, int cy, uint32 uFlags)'
      ),
      DwmSetWindowAttribute: dwmapi.func(
        'long __stdcall DwmSetWindowAttribute(void* hWnd, uint32 dwAttribute, const uint32* pvAttribute, uint32 cbAttribute)'
      ),
    };
  } catch {
    win32Api = null;
  }
} else if (isMac) {
  try {
    const koffi = require('koffi');
    const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
    macApi = {
      CGEventSourceFlagsState: cg.func('uint64 CGEventSourceFlagsState(int32 stateID)'),
      CGEventSourceButtonState: cg.func(
        'bool CGEventSourceButtonState(int32 stateID, uint32 button)'
      ),
      CGEventSourceCounterForEventType: cg.func(
        'uint32 CGEventSourceCounterForEventType(int32 stateID, uint32 eventType)'
      ),
      CGEventSourceSecondsSinceLastEventType: cg.func(
        'double CGEventSourceSecondsSinceLastEventType(int32 stateID, uint32 eventType)'
      ),
    };
  } catch (err) {
    macApi = null;
    macApiError = err instanceof Error ? err.message : String(err);
  }
}

function isKeyDown(vk) {
  if (!win32Api) return false;
  try {
    return (win32Api.GetAsyncKeyState(vk) & 0x8000) !== 0;
  } catch {
    return false;
  }
}

function hasNativeMousePolling() {
  return Boolean(win32Api || macApi);
}

function isLeftMouseButtonDown() {
  if (win32Api) {
    return isKeyDown(VK_LBUTTON);
  }
  if (macApi) {
    try {
      return Boolean(
        macApi.CGEventSourceButtonState(CG_EVENT_SOURCE_COMBINED_SESSION, CG_MOUSE_BUTTON_LEFT)
      );
    } catch {
      return false;
    }
  }
  return false;
}

function isUnlockModifierDown() {
  if (win32Api) {
    return isKeyDown(VK_CONTROL);
  }
  if (macApi) {
    try {
      const flags = BigInt(macApi.CGEventSourceFlagsState(CG_EVENT_SOURCE_COMBINED_SESSION));
      return (flags & (CG_FLAG_ALTERNATE | CG_FLAG_CONTROL)) !== 0n;
    } catch {
      return false;
    }
  }
  return false;
}

function sampleMacGlobalInput() {
  if (!macApi) return null;
  try {
    const hasCounter = typeof macApi.CGEventSourceCounterForEventType === 'function';
    const hasSeconds = typeof macApi.CGEventSourceSecondsSinceLastEventType === 'function';
    if (!hasCounter && !hasSeconds) return null;
    return {
      keyDownCount: hasCounter
        ? macApi.CGEventSourceCounterForEventType(
            CG_EVENT_SOURCE_COMBINED_SESSION,
            CG_EVENT_KEY_DOWN
          )
        : null,
      leftMouseDownCount: hasCounter
        ? macApi.CGEventSourceCounterForEventType(
            CG_EVENT_SOURCE_COMBINED_SESSION,
            CG_EVENT_LEFT_MOUSE_DOWN
          )
        : null,
      rightMouseDownCount: hasCounter
        ? macApi.CGEventSourceCounterForEventType(
            CG_EVENT_SOURCE_COMBINED_SESSION,
            CG_EVENT_RIGHT_MOUSE_DOWN
          )
        : null,
      keyDown: hasSeconds
        ? macApi.CGEventSourceSecondsSinceLastEventType(
            CG_EVENT_SOURCE_COMBINED_SESSION,
            CG_EVENT_KEY_DOWN
          )
        : null,
      leftMouseDown: hasSeconds
        ? macApi.CGEventSourceSecondsSinceLastEventType(
            CG_EVENT_SOURCE_COMBINED_SESSION,
            CG_EVENT_LEFT_MOUSE_DOWN
          )
        : null,
      rightMouseDown: hasSeconds
        ? macApi.CGEventSourceSecondsSinceLastEventType(
            CG_EVENT_SOURCE_COMBINED_SESSION,
            CG_EVENT_RIGHT_MOUSE_DOWN
          )
        : null,
    };
  } catch (err) {
    debugLog(
      `sampleMacGlobalInput failed: ${err instanceof Error ? err.message : String(err)}`
    );
    return null;
  }
}

/**
 * Strip Windows 11 DWM non-client caption bar / border / rounded-corner artifacts
 * on transparent frameless Electron windows (forces WS_POPUP + DWMNCRP_DISABLED).
 */
function applyWin32FramelessFix(targetWin, forceDwm = false) {
  if (!win32Api || !targetWin || targetWin.isDestroyed()) return;
  try {
    const hwndBuf = targetWin.getNativeWindowHandle();
    const hwnd =
      hwndBuf.length === 8 ? hwndBuf.readBigUInt64LE(0) : BigInt(hwndBuf.readUInt32LE(0));

    const GWL_STYLE = -16;
    const GWL_EXSTYLE = -20;
    const WS_POPUP = 0x80000000;
    const REMOVE_STYLE = 0x00cf0000; // WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX
    const WS_EX_TOOLWINDOW = 0x00000080;
    const WS_EX_APPWINDOW = 0x00040000;
    const WS_EX_NOACTIVATE = 0x08000000;

    const curStyle = win32Api.GetWindowLongW(hwnd, GWL_STYLE) >>> 0;
    const desiredStyle = ((curStyle & ~REMOVE_STYLE) | WS_POPUP) >>> 0;
    let styleChanged = false;
    if (curStyle !== desiredStyle) {
      win32Api.SetWindowLongW(hwnd, GWL_STYLE, desiredStyle | 0);
      styleChanged = true;
    }

    const curEx = win32Api.GetWindowLongW(hwnd, GWL_EXSTYLE) >>> 0;
    const desiredEx = ((curEx & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) >>> 0;
    if (curEx !== desiredEx) {
      win32Api.SetWindowLongW(hwnd, GWL_EXSTYLE, desiredEx | 0);
      styleChanged = true;
    }

    if (forceDwm || styleChanged) {
      win32Api.DwmSetWindowAttribute(hwnd, 2, [1], 4); // DWMWA_NCRENDERING_POLICY = DWMNCRP_DISABLED
      win32Api.DwmSetWindowAttribute(hwnd, 33, [1], 4); // DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_DONOTROUND
      win32Api.DwmSetWindowAttribute(hwnd, 34, [0xfffffffe], 4); // DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE
      win32Api.SetWindowPos(
        hwnd,
        0n,
        0,
        0,
        0,
        0,
        0x0020 | 0x0002 | 0x0001 | 0x0004 | 0x0010 // SWP_FRAMECHANGED | NOMOVE | NOSIZE | NOZORDER | NOACTIVATE
      );
    }
  } catch {
    // Ignore Win32 interop failures on unsupported platforms
  }
}

function getArgValue(prefix, fallback = '') {
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

const EXPLICIT_URL = getArgValue('--url=', '');
const EXPLICIT_ORIGIN = getArgValue('--origin=', '');
const EXPLICIT_DIST_DIR = getArgValue('--dist=', '');
const INITIAL_CHARACTER = getArgValue('--character=', '');
const INITIAL_LANG = getArgValue('--lang=', 'ja');
const HAS_PARENT_IPC = typeof process.send === 'function';
const IS_STANDALONE = !EXPLICIT_URL || process.argv.includes('--standalone');
const STANDALONE_USER_DATA_DIR_NAME = '2d-rig-companion';

// Pin standalone userData directory explicitly before requestSingleInstanceLock() / whenReady()
// so productName ("2D Rig Companion") never shifts the userData path.
if (IS_STANDALONE && typeof app.setPath === 'function' && typeof app.getPath === 'function') {
  app.setPath('userData', path.join(app.getPath('appData'), STANDALONE_USER_DATA_DIR_NAME));
}
// Allow non-interactive Web Audio playback for local TTS inside the pet window
if (app && app.commandLine && typeof app.commandLine.appendSwitch === 'function') {
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
}
const PET_DEBUG = process.env.PET_DEBUG === '1';
const PET_DEBUG_LOG = process.env.PET_DEBUG_LOG || '';

function debugLog(message) {
  if (!PET_DEBUG && !PET_DEBUG_LOG) return;
  const line = `[pet-main ${new Date().toISOString()}] ${message}\n`;
  if (PET_DEBUG) {
    process.stderr.write(line);
  }
  if (PET_DEBUG_LOG) {
    try {
      fs.appendFileSync(PET_DEBUG_LOG, line, 'utf8');
    } catch {
      // Ignore debug log file write failures
    }
  }
}

function buildDevDefaultUrl(characterId, lang) {
  const url = new URL('http://127.0.0.1:5173/');
  url.searchParams.set('mode', 'pet');
  const normalizedChar = normalizeCharacterId(characterId);
  if (normalizedChar) {
    url.searchParams.set('character', normalizedChar);
  }
  url.searchParams.set('lang', lang || 'ja');
  return url.toString();
}

let targetUrl = EXPLICIT_URL || buildDevDefaultUrl(INITIAL_CHARACTER, INITIAL_LANG);
let allowedOrigin = (() => {
  if (EXPLICIT_ORIGIN) return EXPLICIT_ORIGIN;
  if (EXPLICIT_URL) {
    try {
      return new URL(EXPLICIT_URL).origin;
    } catch {
      // fall through
    }
  }
  return 'http://127.0.0.1:5173';
})();

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

let win = null;
let chatWin = null;
let settingsWin = null;
let chatWinPendingFocus = false;
let lastNotifiedChatFocused = false;
let tray = null;
let staticServer = null;
let petSettingsStore = null;
let petSettings = null;
let petAgyClient = null;
let cursorTimer = null;
let gestureTimer = null;
let saveBoundsTimer = null;
let isQuitting = false;
let currentPassthrough = true;
let lastCtrlUnlockArmed = false;

const CHAT_OVERLAY_SIZE = {
  width: DEFAULT_CHAT_OVERLAY_WIDTH,
  height: DEFAULT_CHAT_OVERLAY_HEIGHT,
};
const CHAT_TOGGLE_SHORTCUT = 'CommandOrControl+Shift+Space';

const chatMessagesByCharacter = new Map();
let chatMessageSeq = 0;
let chatBusy = false;
let chatBusyCharacterId = null;
let activeChatRequestId = 0;
let petTtsSpeaking = false;

let dragState = null;
let resizeState = null;
let lastKnownBounds = null;
const globalInputTracker = new GlobalInputActivityTracker();
let lastInputDebugHeartbeatMs = 0;

const trayState = {
  visible: true,
  clickThroughLocked: false,
  nodOnInput: true,
  characterId: INITIAL_CHARACTER,
  characters: [],
  webcamActive: false,
  audioActive: false,
};

function getBoundsFilePath() {
  return path.join(app.getPath('userData'), 'pet-bounds.json');
}

function getAllDisplayRects() {
  return screen.getAllDisplays().map((d) => d.bounds);
}

function recordCurrentBounds(overrideBounds) {
  const b =
    overrideBounds ||
    (win && !win.isDestroyed() ? win.getBounds() : null);
  if (
    b &&
    Number.isFinite(b.x) &&
    Number.isFinite(b.y) &&
    Number.isFinite(b.width) &&
    Number.isFinite(b.height)
  ) {
    lastKnownBounds = {
      x: Math.round(b.x),
      y: Math.round(b.y),
      width: Math.round(b.width),
      height: Math.round(b.height),
    };
  }
}

function loadValidatedBounds() {
  const primaryArea = screen.getPrimaryDisplay().workArea;
  try {
    const raw = fs.readFileSync(getBoundsFilePath(), 'utf8');
    const parsed = JSON.parse(raw);
    return validateBoundsOnDisplays(parsed, getAllDisplayRects(), primaryArea);
  } catch {
    return getDefaultBounds(primaryArea);
  }
}

function flushSaveBoundsNow() {
  if (saveBoundsTimer) {
    clearTimeout(saveBoundsTimer);
    saveBoundsTimer = null;
  }
  if (win && !win.isDestroyed()) {
    recordCurrentBounds();
  }
  if (!lastKnownBounds) return;
  try {
    const filePath = getBoundsFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(lastKnownBounds, null, 2), 'utf8');
  } catch {
    // Ignore disk write failures on restricted paths
  }
}

function scheduleSaveBounds() {
  if (win && !win.isDestroyed()) {
    recordCurrentBounds();
  }
  if (!lastKnownBounds) return;
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = null;
    flushSaveBoundsNow();
  }, 150);
}

function applyWindowShape(targetWin, boundsOverride) {
  if (!isWin || !targetWin || targetWin.isDestroyed()) return;
  try {
    const b = boundsOverride || targetWin.getBounds();
    // Setting an explicit rectangular SetWindowRgn disables Win11 DWM inactive caption bar artifacts
    targetWin.setShape([{ x: 0, y: 0, width: b.width, height: b.height }]);
  } catch {
    // Ignore on platforms where setShape is unavailable
  }
}

// Keep macOS windows at or below NSFloatingWindowLevel so macOS IME candidate
// popups render above both windows, while keeping chatWin 1 level above win.
const MAC_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL = -1;
const MAC_CHAT_ALWAYS_ON_TOP_RELATIVE_LEVEL = 0;

function applyAlwaysOnTop(targetWin, relativeLevel) {
  if (!targetWin || targetWin.isDestroyed()) return;
  if (isMac) {
    try {
      targetWin.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    } catch {
      // Ignore on unsupported macOS versions
    }
    const resolvedRelativeLevel =
      typeof relativeLevel === 'number'
        ? relativeLevel
        : targetWin === win
          ? MAC_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL
          : MAC_CHAT_ALWAYS_ON_TOP_RELATIVE_LEVEL;
    targetWin.setAlwaysOnTop(true, 'floating', resolvedRelativeLevel);
  } else {
    targetWin.setAlwaysOnTop(true, 'screen-saver');
  }
}

function applyWindowBounds(targetWin, bounds) {
  if (!targetWin || targetWin.isDestroyed()) return;
  if (isMac) {
    const prevResizable = targetWin.isResizable();
    if (!prevResizable) targetWin.setResizable(true);
    targetWin.setBounds(bounds, false);
    if (!prevResizable) targetWin.setResizable(false);
  } else {
    targetWin.setBounds(bounds, false);
  }
}

function sendMainAction(action) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send('pet:main-action', action);
}

function stopPetTts() {
  if (petTtsSpeaking) {
    petTtsSpeaking = false;
    broadcastChatState();
  }
  sendMainAction({ type: 'tts-stop' });
}

function stopGestureLoop(shouldSave = false) {
  if (gestureTimer) {
    clearInterval(gestureTimer);
    gestureTimer = null;
  }
  const hadGesture = Boolean(dragState || resizeState);
  dragState = null;
  resizeState = null;
  if (shouldSave && hadGesture) {
    flushSaveBoundsNow();
  }
}

function stepDragNow() {
  if (!win || win.isDestroyed() || !dragState) return;
  if (hasNativeMousePolling() && !isLeftMouseButtonDown()) {
    stopGestureLoop(true);
    sendMainAction({ type: 'drag-ended' });
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  if (cursor.x === dragState.lastCursorX && cursor.y === dragState.lastCursorY) return;
  dragState.lastCursorX = cursor.x;
  dragState.lastCursorY = cursor.y;
  const dx = cursor.x - dragState.startCursorX;
  const dy = cursor.y - dragState.startCursorY;
  const nextBounds = {
    x: Math.round(dragState.startWinX + dx),
    y: Math.round(dragState.startWinY + dy),
    width: dragState.startWidth,
    height: dragState.startHeight,
  };
  win.setBounds(nextBounds, false);
  recordCurrentBounds(nextBounds);
  syncChatWindowPositionIfVisible(nextBounds);
}

function stepResizeNow() {
  if (!win || win.isDestroyed() || !resizeState) return;
  if (hasNativeMousePolling() && !isLeftMouseButtonDown()) {
    stopGestureLoop(true);
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  if (cursor.x === resizeState.lastCursorX && cursor.y === resizeState.lastCursorY) return;
  resizeState.lastCursorX = cursor.x;
  resizeState.lastCursorY = cursor.y;
  const dx = cursor.x - resizeState.startCursorX;
  const dy = cursor.y - resizeState.startCursorY;
  const deltaWidth = Math.abs(dx) >= Math.abs(dy) ? dx : dy * (340 / 460);
  const next = scaleBoundsFromTopLeft(
    resizeState.startBounds,
    resizeState.startBounds.width + deltaWidth
  );
  applyWindowBounds(win, next);
  applyWindowShape(win, next);
  recordCurrentBounds(next);
  syncChatWindowPositionIfVisible(next);
}

function applyPassthrough(passthrough) {
  if (!win || win.isDestroyed()) return;
  if (trayState.clickThroughLocked && !lastCtrlUnlockArmed) {
    if (!currentPassthrough) {
      currentPassthrough = true;
      win.setIgnoreMouseEvents(true);
    }
    return;
  }
  const next = Boolean(passthrough);
  if (next === currentPassthrough) return;
  currentPassthrough = next;
  if (next) {
    if (trayState.clickThroughLocked) {
      win.setIgnoreMouseEvents(true);
    } else {
      win.setIgnoreMouseEvents(true, { forward: true });
    }
  } else {
    win.setIgnoreMouseEvents(false);
  }
}

function setClickThroughLocked(locked) {
  const next = Boolean(locked);
  trayState.clickThroughLocked = next;
  if (next) {
    stopGestureLoop(false);
    lastCtrlUnlockArmed = false;
  }
  if (win && !win.isDestroyed()) {
    currentPassthrough = true;
    if (next) {
      win.setIgnoreMouseEvents(true);
    } else {
      win.setIgnoreMouseEvents(true, { forward: true });
    }
  }
  rebuildTrayMenu();
  sendMainAction({ type: 'lock-changed', locked: next });
}

function isSleepEnabled() {
  return getSleepSettingsSnapshot(petSettings).enabled;
}

function shouldPollGlobalInput() {
  return Boolean(trayState.nodOnInput || isSleepEnabled());
}

function setNodOnInput(enabled) {
  const wasPolling = shouldPollGlobalInput();
  const next = Boolean(enabled);
  trayState.nodOnInput = next;
  const nowPolling = shouldPollGlobalInput();
  if (wasPolling !== nowPolling) {
    globalInputTracker.reset();
  }
  rebuildTrayMenu();
  sendMainAction({ type: 'nod-on-input-changed', enabled: next });
}

function setWindowVisible(visible) {
  if (!win || win.isDestroyed()) return;
  const next = Boolean(visible);
  trayState.visible = next;
  if (next) {
    applyWin32FramelessFix(win, true);
    applyWindowShape(win);
    win.showInactive();
    applyAlwaysOnTop(win, MAC_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL);
    applyWin32FramelessFix(win, false);
    startCursorPolling();
  } else {
    stopGestureLoop(false);
    lastCtrlUnlockArmed = false;
    stopPetTts();
    hideChatWindow();
    win.hide();
    stopCursorPolling();
  }
  rebuildTrayMenu();
  sendMainAction({ type: 'visibility-changed', visible: next });
}

function resetWindowBounds() {
  if (!win || win.isDestroyed()) return;
  stopGestureLoop(false);
  const def = getDefaultBounds(screen.getPrimaryDisplay().workArea);
  applyWindowBounds(win, def);
  applyWindowShape(win, def);
  recordCurrentBounds(def);
  syncChatWindowPositionIfVisible(def);
  flushSaveBoundsNow();
}

function startCursorPolling() {
  if (cursorTimer) return;
  globalInputTracker.reset();
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible() || win.webContents.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const bounds = win.getBounds();
    const display = screen.getDisplayNearestPoint(cursor);
    const radius = Math.max(display.bounds.width * 0.42, 480);

    const centerX = bounds.x + bounds.width * 0.5;
    const centerY = bounds.y + bounds.height * 0.42;
    const nx = Math.max(-1, Math.min(1, (cursor.x - centerX) / radius));
    const ny = Math.max(-1, Math.min(1, -(cursor.y - centerY) / (radius * 0.78)));

    const localX = cursor.x - bounds.x;
    const localY = cursor.y - bounds.y;
    const insideBounds =
      localX >= 0 && localY >= 0 && localX < bounds.width && localY < bounds.height;

    // Only poll unlock modifier when cursor is inside the pet window bounds (zero interference elsewhere)
    const ctrlPressed = insideBounds && isUnlockModifierDown();
    const ctrlUnlockArmed = trayState.clickThroughLocked && ctrlPressed;
    if (lastCtrlUnlockArmed && !ctrlUnlockArmed && trayState.clickThroughLocked) {
      // Ctrl released or cursor left while locked -> immediately restore pure click-through
      currentPassthrough = true;
      win.setIgnoreMouseEvents(true);
    }
    lastCtrlUnlockArmed = ctrlUnlockArmed;

    win.webContents.send('pet:cursor-tick', {
      normalized: { x: nx, y: ny },
      local: { x: localX, y: localY, insideBounds },
      screen: { x: cursor.x, y: cursor.y },
      ctrlPressed,
    });

    if (shouldPollGlobalInput()) {
      const samples = sampleMacGlobalInput();
      if (samples) {
        const nowMs = performance.now();
        const isFirstSample = globalInputTracker.lastPollMs === null;
        const inputActivity = globalInputTracker.poll(nowMs, samples);
        const hasFocusedAppWindow = BrowserWindow.getFocusedWindow() !== null;
        if (
          (PET_DEBUG || PET_DEBUG_LOG) &&
          (isFirstSample || nowMs - lastInputDebugHeartbeatMs >= 5000)
        ) {
          lastInputDebugHeartbeatMs = nowMs;
          debugLog(
            `global-input-sample keyCnt=${samples.keyDownCount} lClickCnt=${samples.leftMouseDownCount} rClickCnt=${samples.rightMouseDownCount} passthrough=${currentPassthrough} appFocused=${hasFocusedAppWindow} nodOnInput=${trayState.nodOnInput} sleepEnabled=${isSleepEnabled()}`
          );
        }
        if (!dragState && !resizeState && !hasFocusedAppWindow) {
          if (inputActivity.key) {
            debugLog(
              `global-input send kind=key keyCnt=${samples.keyDownCount} passthrough=${currentPassthrough}`
            );
            win.webContents.send('pet:global-input', { kind: 'key', ts: Date.now() });
          } else if (inputActivity.click && currentPassthrough) {
            debugLog(
              `global-input send kind=click lClickCnt=${samples.leftMouseDownCount} rClickCnt=${samples.rightMouseDownCount}`
            );
            win.webContents.send('pet:global-input', { kind: 'click', ts: Date.now() });
          }
        }
      }
    }
  }, 33);
}

function stopCursorPolling() {
  if (!cursorTimer) return;
  clearInterval(cursorTimer);
  cursorTimer = null;
  globalInputTracker.reset();
}

function resolveDistDir() {
  const candidates = [
    EXPLICIT_DIST_DIR ? path.resolve(EXPLICIT_DIST_DIR) : '',
    path.resolve(__dirname, '..', 'dist'),
    process.resourcesPath ? path.join(process.resourcesPath, 'app', 'dist') : '',
    process.resourcesPath ? path.join(process.resourcesPath, 'dist') : '',
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0] || path.resolve(__dirname, '..', 'dist');
}

function withResolvedLang(baseUrlString, lang = getResolvedLanguage()) {
  const url = new URL(baseUrlString);
  url.searchParams.set('lang', lang);
  return url.toString();
}

function buildStandaloneUrl(origin, characterId, lang) {
  const url = new URL('/', origin);
  url.searchParams.set('mode', 'pet');
  const normalizedChar = normalizeCharacterId(characterId);
  if (normalizedChar) {
    url.searchParams.set('character', normalizedChar);
  }
  url.searchParams.set('lang', lang || getResolvedLanguage());
  url.searchParams.set('standalone', '1');
  return url.toString();
}

function buildChatUrl(baseUrlString) {
  const url = new URL(baseUrlString);
  url.searchParams.set('mode', 'chat');
  url.searchParams.set('lang', getResolvedLanguage());
  return url.toString();
}

function buildSettingsUrl(baseUrlString) {
  const url = new URL(baseUrlString);
  url.searchParams.set('mode', 'settings');
  url.searchParams.set('lang', getResolvedLanguage());
  return url.toString();
}

function getSystemLocale() {
  if (app && typeof app.getLocale === 'function') {
    try {
      return app.getLocale() || '';
    } catch {
      return '';
    }
  }
  return '';
}

function getLanguageSetting() {
  if (petSettings && isValidPetLanguage(petSettings.language)) {
    return petSettings.language;
  }
  if (petSettingsStore) {
    return normalizePetLanguage(petSettingsStore.getLanguage());
  }
  return DEFAULT_PET_LANGUAGE;
}

function getResolvedLanguage() {
  return resolvePetLanguage(getLanguageSetting(), getSystemLocale());
}

function setupMacApplicationMenu() {
  if (!isMac) return;
  const locale = getResolvedLanguage();
  const appName = app.name || '2D Rig Companion';
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: appName,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          {
            label: tMain(locale, 'menuSettings'),
            accelerator: 'Command+,',
            click: () => openSettingsWindow(),
          },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      {
        label: tMain(locale, 'menuEdit'),
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
    ])
  );
}

function isChatWindowVisible() {
  return Boolean(chatWin && !chatWin.isDestroyed() && chatWin.isVisible());
}

function isChatWindowFocused() {
  return Boolean(
    chatWin &&
      !chatWin.isDestroyed() &&
      chatWin.isVisible() &&
      typeof chatWin.isFocused === 'function' &&
      chatWin.isFocused()
  );
}

function notifyPetChatFocusChanged(focused, { force = false } = {}) {
  const next = Boolean(focused);
  if (!force && next === lastNotifiedChatFocused) return;
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
    lastNotifiedChatFocused = next;
    return;
  }
  lastNotifiedChatFocused = next;
  sendMainAction({ type: 'chat-focus-changed', focused: next });
}

function isFromPetWindow(event) {
  return Boolean(win && !win.isDestroyed() && event && event.sender === win.webContents);
}

function isFromChatWindow(event) {
  return Boolean(chatWin && !chatWin.isDestroyed() && event && event.sender === chatWin.webContents);
}

function isFromSettingsWindow(event) {
  return Boolean(
    settingsWin && !settingsWin.isDestroyed() && event && event.sender === settingsWin.webContents
  );
}

function getEffectivePetBounds() {
  if (win && !win.isDestroyed()) {
    return win.getBounds();
  }
  if (lastKnownBounds) {
    return lastKnownBounds;
  }
  return getDefaultBounds(screen.getPrimaryDisplay().workArea);
}

function computeCurrentChatOverlayBounds(petBoundsOverride) {
  const petBounds = petBoundsOverride || getEffectivePetBounds();
  const display = screen.getDisplayMatching(petBounds) || screen.getPrimaryDisplay();
  const workArea = display ? display.workArea : { x: 0, y: 0, width: 1280, height: 720 };
  return computeChatOverlayBounds(petBounds, CHAT_OVERLAY_SIZE, workArea);
}

function updateChatWindowPosition(petBoundsOverride) {
  if (!chatWin || chatWin.isDestroyed()) return;
  const nextBounds = computeCurrentChatOverlayBounds(petBoundsOverride);
  applyWindowBounds(chatWin, nextBounds);
}

function syncChatWindowPositionIfVisible(petBoundsOverride) {
  if (!isChatWindowVisible()) return;
  updateChatWindowPosition(petBoundsOverride);
}

function getActiveCharacterId() {
  const fromTray = normalizeCharacterId(trayState.characterId);
  if (fromTray) {
    return fromTray;
  }
  if (Array.isArray(trayState.characters) && trayState.characters.length > 0) {
    for (const ch of trayState.characters) {
      const fromList = normalizeCharacterId(ch && ch.id);
      if (fromList) {
        return fromList;
      }
    }
  }
  const fromInitial = normalizeCharacterId(INITIAL_CHARACTER);
  if (fromInitial) {
    return fromInitial;
  }
  return '';
}

function normalizeCharacterIdKey(characterId) {
  const explicit = normalizeCharacterId(characterId);
  if (explicit) {
    return explicit;
  }
  return getActiveCharacterId() || DEFAULT_CHARACTER_KEY;
}

function getCharacterChatMessages(characterId) {
  const key = normalizeCharacterIdKey(characterId);
  const list = chatMessagesByCharacter.get(key);
  return Array.isArray(list) ? list : [];
}

function appendCharacterChatMessage(characterId, message) {
  const key = normalizeCharacterIdKey(characterId);
  let list = chatMessagesByCharacter.get(key);
  if (!list) {
    list = [];
    chatMessagesByCharacter.set(key, list);
  }
  list.push(message);
}

function clearCharacterChatMessages(characterId) {
  const key = normalizeCharacterIdKey(characterId);
  chatMessagesByCharacter.delete(key);
}

function resolveCharacterOptionName(ch, locale = getResolvedLanguage()) {
  if (!ch || typeof ch !== 'object') {
    return null;
  }
  if (ch.names && typeof ch.names === 'object') {
    const localized = ch.names[locale];
    if (typeof localized === 'string' && localized.trim()) {
      return localized.trim();
    }
  }
  if (typeof ch.name === 'string' && ch.name.trim()) {
    return ch.name.trim();
  }
  return null;
}

function findKnownCharacterDisplayName(characterId, locale = getResolvedLanguage()) {
  const key = normalizeCharacterId(characterId);
  if (!key || !Array.isArray(trayState.characters)) {
    return null;
  }
  const matched = trayState.characters.find((ch) => ch && normalizeCharacterId(ch.id) === key);
  return resolveCharacterOptionName(matched, locale);
}

function getCharacterDisplayName(characterId, locale = getResolvedLanguage()) {
  const key = normalizeCharacterId(characterId) || getActiveCharacterId();
  const known = findKnownCharacterDisplayName(key, locale);
  if (known) {
    return known;
  }
  if (key) {
    return key;
  }
  return tMain(locale, 'defaultCharacterName');
}

function findCharacterDefaultAppearance(characterId) {
  const key = normalizeCharacterId(characterId);
  if (!key || !Array.isArray(trayState.characters)) {
    return '';
  }
  const matched = trayState.characters.find((ch) => ch && normalizeCharacterId(ch.id) === key);
  if (!matched || typeof matched.appearance !== 'string') {
    return '';
  }
  return normalizeAppearance(matched.appearance);
}

function resolveEffectiveCharacterAppearance(characterId) {
  const key = normalizeCharacterId(characterId);
  if (!key) {
    return '';
  }
  const persona = petSettingsStore ? petSettingsStore.getPersona(key) : null;
  if (persona && typeof persona.appearance === 'string') {
    return normalizeAppearance(persona.appearance);
  }
  return findCharacterDefaultAppearance(key);
}

function isRegularFileSync(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false;
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function findMasterImagePathForCharacter(characterId) {
  const key = normalizeCharacterId(characterId);
  if (!key) return null;
  if (
    key.includes('/') ||
    key.includes('\\') ||
    key.includes('..') ||
    path.basename(key) !== key
  ) {
    return null;
  }

  // Priority 1: Development workspace assets-src/<packId>/master.png
  const devRoots = [path.resolve(__dirname, '..'), process.cwd()];
  const seenDevRoots = new Set();
  for (const root of devRoots) {
    if (!root || seenDevRoots.has(root)) continue;
    seenDevRoots.add(root);
    const candidate = path.join(root, 'assets-src', key, 'master.png');
    if (isRegularFileSync(candidate)) {
      return candidate;
    }
  }

  // Priority 2: Packaged .app / dist bundled dist/characters/<packId>/master.png
  const distDirs = [
    resolveDistDir(),
    EXPLICIT_DIST_DIR ? path.resolve(EXPLICIT_DIST_DIR) : '',
    path.resolve(__dirname, '..', 'dist'),
    process.resourcesPath ? path.join(process.resourcesPath, 'app', 'dist') : '',
    process.resourcesPath ? path.join(process.resourcesPath, 'dist') : '',
    path.join(process.cwd(), 'dist'),
  ];
  const seenDistDirs = new Set();
  for (const dir of distDirs) {
    if (!dir) continue;
    const resolvedDir = path.resolve(dir);
    if (seenDistDirs.has(resolvedDir)) continue;
    seenDistDirs.add(resolvedDir);
    const candidate = path.join(resolvedDir, 'characters', key, 'master.png');
    if (isRegularFileSync(candidate)) {
      return candidate;
    }
  }

  // Priority 3: Caller falls back to file picker dialog
  return null;
}

function sendPetChatActivity(payload) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send('pet:chat-activity', payload);
}

function getChatStateSnapshot() {
  const characterId = getActiveCharacterId();
  const hasCharacter = Boolean(characterId);
  const currentSettings = petSettingsStore ? petSettingsStore.loadSettings() : null;
  const language = currentSettings
    ? normalizePetLanguage(currentSettings.language)
    : getLanguageSetting();
  const resolvedLanguage = resolvePetLanguage(language, getSystemLocale());
  const selectedModel = currentSettings ? currentSettings.selectedModel : null;
  let selectedModelLabel = selectedModel;
  if (selectedModel && petAgyClient) {
    const cached = petAgyClient.getCachedModels();
    const matched = cached.models.find((m) => m.id === selectedModel);
    if (matched && matched.label) {
      selectedModelLabel = matched.label;
    }
  }
  const activeBusyCharacterId = chatBusy ? chatBusyCharacterId : null;
  return {
    language,
    resolvedLanguage,
    messages: hasCharacter ? getCharacterChatMessages(characterId).map((msg) => ({ ...msg })) : [],
    isBusy: chatBusy,
    isTtsSpeaking: Boolean(petTtsSpeaking),
    busyCharacterId: activeBusyCharacterId,
    busyCharacterName: activeBusyCharacterId
      ? getCharacterDisplayName(activeBusyCharacterId, resolvedLanguage)
      : null,
    selectedModel,
    selectedModelLabel,
    hasConversation:
      hasCharacter && Boolean(petAgyClient && petAgyClient.getConversationId(characterId)),
    hasCharacter,
    characterId,
    characterName: getCharacterDisplayName(characterId, resolvedLanguage),
    showEmotionBadge: Boolean(
      currentSettings && currentSettings.chatUi && currentSettings.chatUi.showEmotionBadge
    ),
    emotionLabels: getEmotionLabels(resolvedLanguage),
  };
}

function broadcastChatState() {
  if (chatWin && !chatWin.isDestroyed() && !chatWin.webContents.isDestroyed()) {
    chatWin.webContents.send('pet-chat:state', getChatStateSnapshot());
  }
  rebuildTrayMenu();
}

function getSleepSettingsSnapshot(currentSettings) {
  if (currentSettings && currentSettings.sleep) {
    return {
      enabled: Boolean(currentSettings.sleep.enabled),
      drowsyStartSeconds: currentSettings.sleep.drowsyStartSeconds,
    };
  }
  return {
    enabled: DEFAULT_SLEEP_ENABLED,
    drowsyStartSeconds: DEFAULT_SLEEP_DROWSY_START_SECONDS,
  };
}

function getTtsSettingsSnapshot(currentSettings) {
  if (currentSettings && currentSettings.tts) {
    return {
      enabled: Boolean(currentSettings.tts.enabled),
      speed: normalizeTtsSpeed(currentSettings.tts.speed),
      volume: normalizeTtsVolume(currentSettings.tts.volume),
    };
  }
  return {
    enabled: DEFAULT_TTS_ENABLED,
    speed: DEFAULT_TTS_SPEED,
    volume: DEFAULT_TTS_VOLUME,
  };
}

function getPersonaVoicesSnapshot(currentSettings) {
  const out = {};
  if (
    currentSettings &&
    currentSettings.personas &&
    typeof currentSettings.personas === 'object'
  ) {
    for (const charId of Object.keys(currentSettings.personas)) {
      const entry = currentSettings.personas[charId];
      out[charId] = normalizeTtsVoice(entry && entry.voice);
    }
  }
  return out;
}

function formatCachedModelsError(cached, locale) {
  if (!cached) return null;
  if (cached.status !== 'error' && !cached.error && !cached.errorCode) {
    return null;
  }
  return formatAgyErrorMessage(
    {
      code: cached.errorCode || undefined,
      message: cached.error || '',
      ...(cached.errorMeta && typeof cached.errorMeta === 'object' ? cached.errorMeta : {}),
    },
    locale
  );
}

function getSettingsStateSnapshot() {
  const currentSettings = petSettingsStore ? petSettingsStore.loadSettings() : null;
  const language = currentSettings
    ? normalizePetLanguage(currentSettings.language)
    : getLanguageSetting();
  const resolvedLanguage = resolvePetLanguage(language, getSystemLocale());
  const selectedModel = currentSettings ? currentSettings.selectedModel : null;
  const sleep = getSleepSettingsSnapshot(currentSettings);
  const tts = getTtsSettingsSnapshot(currentSettings);
  const cached = petAgyClient
    ? petAgyClient.getCachedModels()
    : { status: 'idle', models: [], error: null, errorCode: null, errorMeta: null };
  const availableCharacters = Array.isArray(trayState.characters)
    ? trayState.characters
        .map((ch) => {
          const id = normalizeCharacterId(ch && ch.id);
          if (!id) return null;
          const defaultAppearance =
            typeof ch.appearance === 'string' ? normalizeAppearance(ch.appearance) : '';
          return {
            id,
            name:
              resolveCharacterOptionName(ch, resolvedLanguage) ||
              getCharacterDisplayName(id, resolvedLanguage),
            ...(defaultAppearance ? { defaultAppearance } : {}),
          };
        })
        .filter(Boolean)
    : [];
  return {
    language,
    resolvedLanguage,
    selectedModel,
    sleep,
    tts,
    modelsStatus: cached.status,
    models: cached.models,
    modelsError: formatCachedModelsError(cached, resolvedLanguage),
    agyBinaryPath: petAgyClient ? petAgyClient.resolveBinaryPath() : 'agy',
    activeCharacterId: getActiveCharacterId(),
    availableCharacters,
    chatUi: {
      showEmotionBadge: Boolean(
        currentSettings && currentSettings.chatUi && currentSettings.chatUi.showEmotionBadge
      ),
    },
    personas:
      currentSettings && currentSettings.personas
        ? currentSettings.personas
        : createDefaultPersonas(),
    personaPresets: getPersonaPresets(resolvedLanguage),
    defaultPresetId: getDefaultPresetId(),
    maxCustomInstructionLength: MAX_CUSTOM_INSTRUCTION_LENGTH,
    maxAppearanceLength: MAX_APPEARANCE_LENGTH,
  };
}

function broadcastSettingsState() {
  if (settingsWin && !settingsWin.isDestroyed() && !settingsWin.webContents.isDestroyed()) {
    settingsWin.webContents.send('pet-settings:state', getSettingsStateSnapshot());
  }
}

function formatChatErrorMessage(err, locale = getResolvedLanguage()) {
  return formatAgyErrorMessage(err, locale);
}

function createChatWindow() {
  if (chatWin && !chatWin.isDestroyed()) return chatWin;

  const initialBounds = computeCurrentChatOverlayBounds();
  chatWin = new BrowserWindow({
    show: false,
    x: initialBounds.x,
    y: initialBounds.y,
    width: CHAT_OVERLAY_SIZE.width,
    height: CHAT_OVERLAY_SIZE.height,
    title: '',
    transparent: true,
    frame: false,
    ...(isWin
      ? {
          thickFrame: false,
          backgroundMaterial: 'none',
          autoHideMenuBar: true,
        }
      : {}),
    roundedCorners: false,
    focusable: true,
    alwaysOnTop: true,
    hasShadow: false,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'pet-chat-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  applyWindowBounds(chatWin, initialBounds);
  applyAlwaysOnTop(chatWin, MAC_CHAT_ALWAYS_ON_TOP_RELATIVE_LEVEL);

  chatWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  chatWin.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedLocalOrigin(url)) {
      event.preventDefault();
    }
  });
  chatWin.webContents.on('did-finish-load', () => {
    debugLog(`chat did-finish-load url=${chatWin ? chatWin.webContents.getURL() : ''}`);
    broadcastChatState();
    if (chatWinPendingFocus && chatWin && !chatWin.isDestroyed() && chatWin.isVisible()) {
      chatWinPendingFocus = false;
      chatWin.webContents.send('pet-chat:focus-input');
    }
  });
  chatWin.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    process.stderr.write(
      `[pet-main] chat did-fail-load ${errorCode} ${errorDescription} (${validatedURL})\n`
    );
  });
  chatWin.webContents.on('render-process-gone', (_event, details) => {
    process.stderr.write(`[pet-main] chat render-process-gone: ${details.reason}\n`);
  });

  chatWin.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hideChatWindow();
    }
  });
  chatWin.on('focus', () => {
    if (isChatWindowVisible()) {
      notifyPetChatFocusChanged(true);
    }
  });
  chatWin.on('blur', () => {
    notifyPetChatFocusChanged(false);
  });
  chatWin.on('show', () => {
    rebuildTrayMenu();
  });
  chatWin.on('hide', () => {
    notifyPetChatFocusChanged(false);
    rebuildTrayMenu();
  });
  chatWin.on('closed', () => {
    chatWin = null;
    chatWinPendingFocus = false;
    notifyPetChatFocusChanged(false);
    rebuildTrayMenu();
  });

  void chatWin.loadURL(buildChatUrl(targetUrl));
  return chatWin;
}

function openChatWindow() {
  if (!trayState.visible) {
    setWindowVisible(true);
  }
  const target = createChatWindow();
  if (!target || target.isDestroyed()) return;

  updateChatWindowPosition();
  applyAlwaysOnTop(target, MAC_CHAT_ALWAYS_ON_TOP_RELATIVE_LEVEL);
  if (isMac) {
    try {
      app.focus({ steal: true });
    } catch {
      // Ignore focus errors
    }
  }
  target.show();
  target.focus();
  applyAlwaysOnTop(target, MAC_CHAT_ALWAYS_ON_TOP_RELATIVE_LEVEL);
  notifyPetChatFocusChanged(true);

  if (!target.webContents.isDestroyed()) {
    if (target.webContents.isLoading()) {
      chatWinPendingFocus = true;
    } else {
      chatWinPendingFocus = false;
      target.webContents.send('pet-chat:state', getChatStateSnapshot());
      target.webContents.send('pet-chat:focus-input');
    }
  }
  rebuildTrayMenu();
}

function hideChatWindow() {
  chatWinPendingFocus = false;
  if (chatWin && !chatWin.isDestroyed() && chatWin.isVisible()) {
    chatWin.hide();
  }
  notifyPetChatFocusChanged(false);
  rebuildTrayMenu();
}

function toggleChatWindow() {
  if (isChatWindowVisible()) {
    hideChatWindow();
  } else {
    openChatWindow();
  }
}

function destroyChatWindow() {
  chatWinPendingFocus = false;
  if (chatWin && !chatWin.isDestroyed()) {
    chatWin.destroy();
  }
  chatWin = null;
  notifyPetChatFocusChanged(false);
}

function focusAppIfMac() {
  if (!isMac) return;
  try {
    app.focus({ steal: true });
  } catch {
    // Ignore focus errors
  }
}

function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) {
      settingsWin.restore();
    }
    focusAppIfMac();
    settingsWin.show();
    settingsWin.focus();
    broadcastSettingsState();
    return settingsWin;
  }

  settingsWin = new BrowserWindow({
    width: 680,
    height: 540,
    minWidth: 540,
    minHeight: 420,
    frame: true,
    transparent: false,
    focusable: true,
    resizable: true,
    alwaysOnTop: false,
    title: tMain(getResolvedLanguage(), 'settingsWindowTitle'),
    show: false,
    ...(isWin ? { autoHideMenuBar: true } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'pet-settings-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  settingsWin.once('ready-to-show', () => {
    if (!settingsWin || settingsWin.isDestroyed()) return;
    focusAppIfMac();
    settingsWin.show();
    settingsWin.focus();
    debugLog('settings ready-to-show');
  });

  settingsWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWin.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedLocalOrigin(url)) {
      event.preventDefault();
    }
  });
  settingsWin.webContents.on('did-finish-load', () => {
    debugLog(
      `settings did-finish-load url=${settingsWin ? settingsWin.webContents.getURL() : ''}`
    );
    broadcastSettingsState();
  });
  settingsWin.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    process.stderr.write(
      `[pet-main] settings did-fail-load ${errorCode} ${errorDescription} (${validatedURL})\n`
    );
  });
  settingsWin.webContents.on('render-process-gone', (_event, details) => {
    process.stderr.write(`[pet-main] settings render-process-gone: ${details.reason}\n`);
  });

  settingsWin.on('closed', () => {
    settingsWin = null;
  });

  void settingsWin.loadURL(buildSettingsUrl(targetUrl));
  return settingsWin;
}

function destroySettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.destroy();
  }
  settingsWin = null;
}

function resetChatConversation(targetCharacterId) {
  const characterId = normalizeCharacterId(targetCharacterId) || getActiveCharacterId();
  if (!characterId) {
    broadcastChatState();
    return;
  }
  const isTargetRequestInFlight = chatBusy && chatBusyCharacterId === characterId;
  if (isTargetRequestInFlight) {
    activeChatRequestId += 1;
    if (petAgyClient) {
      petAgyClient.cancelCurrent();
    }
    chatBusy = false;
    chatBusyCharacterId = null;
  }
  if (petAgyClient) {
    petAgyClient.resetConversation(characterId);
  }
  clearCharacterChatMessages(characterId);
  broadcastChatState();
  if (isTargetRequestInFlight || characterId === getActiveCharacterId()) {
    stopPetTts();
    sendPetChatActivity({ phase: 'idle', characterId });
  }
}

function registerGlobalShortcuts() {
  try {
    const registered = globalShortcut.register(CHAT_TOGGLE_SHORTCUT, () => {
      debugLog(`globalShortcut triggered accelerator=${CHAT_TOGGLE_SHORTCUT}`);
      toggleChatWindow();
    });
    if (!registered) {
      debugLog(`globalShortcut registration failed accelerator=${CHAT_TOGGLE_SHORTCUT}`);
    } else {
      debugLog(`globalShortcut registered accelerator=${CHAT_TOGGLE_SHORTCUT}`);
    }
  } catch (err) {
    debugLog(
      `globalShortcut registration error accelerator=${CHAT_TOGGLE_SHORTCUT}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

function unregisterGlobalShortcuts() {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // Ignore shortcut cleanup failures
  }
}

function closeStaticServer() {
  if (!staticServer) return;
  const serverToClose = staticServer;
  staticServer = null;
  void serverToClose.close();
}

function disposeAgyClient() {
  if (!petAgyClient) return;
  try {
    petAgyClient.dispose();
  } catch (err) {
    debugLog(
      `petAgyClient.dispose failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function initializePetBackend() {
  const userDataPath = app.getPath('userData');
  petSettingsStore = createPetSettingsStore({ userDataPath });
  petSettings = petSettingsStore.loadSettings();
  petAgyClient = createPetAgyClient({
    userDataPath,
    debugLog,
  });
  debugLog(
    `pet backend initialized settingsFile=${petSettingsStore.filePath} selectedModel=${
      petSettings.selectedModel || 'default'
    } agyBin=${petAgyClient.resolveBinaryPath()} chatWorkspace=${petAgyClient.workspaceDir}`
  );
}

function prefetchAgyModels() {
  if (!petAgyClient) return;
  const prefetchPromise = petAgyClient.listModels();
  broadcastSettingsState();
  void prefetchPromise
    .then((models) => {
      debugLog(`agy models prefetched count=${models.length}`);
      broadcastSettingsState();
      if (chatWin && !chatWin.isDestroyed() && !chatWin.webContents.isDestroyed()) {
        chatWin.webContents.send('pet-chat:state', getChatStateSnapshot());
      }
    })
    .catch((err) => {
      debugLog(
        `agy models prefetch failed: ${err instanceof Error ? err.message : String(err)}`
      );
      broadcastSettingsState();
    });
}

function gracefulQuit() {
  if (isQuitting) return;
  isQuitting = true;
  unregisterGlobalShortcuts();
  stopGestureLoop(false);
  stopCursorPolling();
  disposeAgyClient();
  flushSaveBoundsNow();
  stopPetTts();
  sendMainAction({ type: 'before-quit' });
  setTimeout(() => {
    closeStaticServer();
    destroySettingsWindow();
    destroyChatWindow();
    if (tray) {
      tray.destroy();
      tray = null;
    }
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
    app.quit();
  }, 80);
}

function buildPetContextMenu() {
  const locale = getResolvedLanguage();
  const hasMultipleCharacters =
    Array.isArray(trayState.characters) && trayState.characters.length > 1;
  const characterItems = hasMultipleCharacters
    ? trayState.characters.map((ch) => ({
        label: resolveCharacterOptionName(ch, locale) || ch.id,
        type: 'radio',
        checked: ch.id === trayState.characterId,
        click: () => {
          trayState.characterId = ch.id;
          syncTrayToolTip();
          rebuildTrayMenu();
          stopPetTts();
          sendMainAction({ type: 'select-character', characterId: ch.id });
          broadcastChatState();
          broadcastSettingsState();
        },
      }))
    : [];

  const chatOpen = isChatWindowVisible();
  const activeCharacterId = getActiveCharacterId();
  const activeMessages = activeCharacterId ? getCharacterChatMessages(activeCharacterId) : [];
  const isActiveCharBusy = Boolean(
    activeCharacterId && chatBusy && chatBusyCharacterId === activeCharacterId
  );
  const canResetChat =
    Boolean(activeCharacterId) &&
    (activeMessages.length > 0 ||
      isActiveCharBusy ||
      Boolean(petAgyClient && petAgyClient.getConversationId(activeCharacterId)));

  return Menu.buildFromTemplate([
    {
      label: chatOpen ? tMain(locale, 'menuCloseChat') : tMain(locale, 'menuTalk'),
      click: () => toggleChatWindow(),
    },
    {
      label: tMain(locale, 'menuResetChat'),
      enabled: canResetChat,
      click: () => resetChatConversation(),
    },
    { type: 'separator' },
    {
      label: trayState.visible ? tMain(locale, 'menuHidePet') : tMain(locale, 'menuShowPet'),
      click: () => setWindowVisible(!trayState.visible),
    },
    { type: 'separator' },
    {
      label: tMain(locale, 'menuWebcamTracking'),
      type: 'checkbox',
      checked: Boolean(trayState.webcamActive),
      click: () => sendMainAction({ type: 'toggle-webcam' }),
    },
    {
      label: tMain(locale, 'menuCalibrate'),
      enabled: Boolean(trayState.webcamActive),
      click: () => sendMainAction({ type: 'calibrate' }),
    },
    {
      label: tMain(locale, 'menuMicLipSync'),
      type: 'checkbox',
      checked: Boolean(trayState.audioActive),
      click: () => sendMainAction({ type: 'toggle-audio' }),
    },
    { type: 'separator' },
    ...(hasMultipleCharacters
      ? [
          {
            label: tMain(locale, 'menuSwitchCharacter'),
            submenu: characterItems,
          },
        ]
      : []),
    {
      label: tMain(locale, 'menuNodOnInput'),
      type: 'checkbox',
      checked: Boolean(trayState.nodOnInput),
      click: () => setNodOnInput(!trayState.nodOnInput),
    },
    {
      label: isMac
        ? tMain(locale, 'menuClickThroughMac')
        : tMain(locale, 'menuClickThroughOther'),
      type: 'checkbox',
      checked: Boolean(trayState.clickThroughLocked),
      click: () => setClickThroughLocked(!trayState.clickThroughLocked),
    },
    {
      label: tMain(locale, 'menuResetBounds'),
      click: () => resetWindowBounds(),
    },
    { type: 'separator' },
    {
      label: tMain(locale, 'menuSettings'),
      click: () => openSettingsWindow(),
    },
    { type: 'separator' },
    {
      label: IS_STANDALONE ? tMain(locale, 'menuQuit') : tMain(locale, 'menuQuitToStudio'),
      click: () => gracefulQuit(),
    },
  ]);
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildPetContextMenu());
}

function syncTrayToolTip() {
  if (!tray) return;
  const locale = getResolvedLanguage();
  const activeId = getActiveCharacterId();
  const displayName = findKnownCharacterDisplayName(activeId, locale);
  tray.setToolTip(displayName || tMain(locale, 'defaultCharacterName'));
}

function setupTray() {
  const iconPath = path.join(__dirname, 'tray-icon.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) {
    icon = nativeImage.createEmpty();
  } else if (isMac) {
    icon = icon.resize({ width: 18, height: 18 });
    if (typeof icon.setTemplateImage === 'function') {
      icon.setTemplateImage(true);
    }
  }
  tray = new Tray(icon);
  syncTrayToolTip();
  if (!isMac) {
    tray.on('click', () => {
      setWindowVisible(!trayState.visible);
    });
  }
  rebuildTrayMenu();
}

function isAllowedLocalOrigin(urlString) {
  if (!urlString) return false;
  try {
    const parsed = new URL(urlString);
    const allowed = new URL(allowedOrigin);
    if (parsed.origin === allowed.origin) return true;
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1'
    );
  } catch {
    return false;
  }
}

function setupMediaPermissions() {
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    if (
      (permission === 'media' || permission === 'mediaKeySystem') &&
      isAllowedLocalOrigin(requestingOrigin)
    ) {
      return true;
    }
    return false;
  });

  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    const url = wc ? wc.getURL() : '';
    if (
      (permission === 'media' || permission === 'audioCapture' || permission === 'videoCapture') &&
      isAllowedLocalOrigin(url)
    ) {
      callback(true);
      return;
    }
    callback(false);
  });
}

function setupIpc() {
  ipcMain.on('pet:set-passthrough', (_event, passthrough) => {
    applyPassthrough(passthrough);
  });

  ipcMain.on('pet:drag-start', () => {
    if (!win || win.isDestroyed() || trayState.clickThroughLocked) return;
    stopGestureLoop(false);
    const cursor = screen.getCursorScreenPoint();
    const bounds = win.getBounds();
    dragState = {
      startCursorX: cursor.x,
      startCursorY: cursor.y,
      lastCursorX: cursor.x,
      lastCursorY: cursor.y,
      startWinX: bounds.x,
      startWinY: bounds.y,
      startWidth: bounds.width,
      startHeight: bounds.height,
    };
    gestureTimer = setInterval(stepDragNow, 8);
  });

  ipcMain.on('pet:drag-move', () => {
    stepDragNow();
  });

  ipcMain.on('pet:drag-end', () => {
    stopGestureLoop(true);
  });

  ipcMain.on('pet:wheel-zoom', (_event, deltaY) => {
    if (!win || win.isDestroyed() || trayState.clickThroughLocked) return;
    const factor = deltaY < 0 ? 1.08 : 1 / 1.08;
    const next = scaleBoundsFromBottomCenter(win.getBounds(), factor);
    applyWindowBounds(win, next);
    applyWindowShape(win, next);
    recordCurrentBounds(next);
    syncChatWindowPositionIfVisible(next);
    scheduleSaveBounds();
  });

  ipcMain.on('pet:resize-start', () => {
    if (!win || win.isDestroyed() || trayState.clickThroughLocked) return;
    stopGestureLoop(false);
    const cursor = screen.getCursorScreenPoint();
    const bounds = win.getBounds();
    resizeState = {
      startCursorX: cursor.x,
      startCursorY: cursor.y,
      lastCursorX: cursor.x,
      lastCursorY: cursor.y,
      startBounds: bounds,
    };
    gestureTimer = setInterval(stepResizeNow, 8);
  });

  ipcMain.on('pet:resize-move', () => {
    stepResizeNow();
  });

  ipcMain.on('pet:resize-end', () => {
    stopGestureLoop(true);
  });

  ipcMain.on('pet:reset-bounds', () => {
    resetWindowBounds();
  });

  ipcMain.on('pet:set-visible', (_event, visible) => {
    setWindowVisible(visible);
  });

  ipcMain.on('pet:set-locked', (_event, locked) => {
    setClickThroughLocked(locked);
  });

  ipcMain.on('pet:show-context-menu', () => {
    if (!win || win.isDestroyed()) return;
    stopGestureLoop(false);
    const menu = buildPetContextMenu();
    menu.popup({ window: win });
  });

  ipcMain.on('pet:close', () => {
    gracefulQuit();
  });

  ipcMain.on('pet:sync-tray', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return;
    // visible and clickThroughLocked are owned strictly by main process
    const serializeCharacters = (list) =>
      JSON.stringify(
        Array.isArray(list)
          ? list.map((ch) => ({
              id: ch?.id || '',
              name: ch?.name || '',
              names:
                ch?.names && typeof ch.names === 'object'
                  ? { ja: ch.names.ja || '', en: ch.names.en || '' }
                  : null,
              appearance: typeof ch?.appearance === 'string' ? ch.appearance : '',
            }))
          : []
      );
    const prevCharacterId = trayState.characterId;
    const prevCharactersKey = serializeCharacters(trayState.characters);
    if (typeof payload.characterId === 'string') trayState.characterId = payload.characterId;
    if (Array.isArray(payload.characters)) trayState.characters = payload.characters;
    if (typeof payload.webcamActive === 'boolean') trayState.webcamActive = payload.webcamActive;
    if (typeof payload.audioActive === 'boolean') trayState.audioActive = payload.audioActive;
    const nextCharactersKey = serializeCharacters(trayState.characters);
    syncTrayToolTip();
    rebuildTrayMenu();
    if (trayState.characterId !== prevCharacterId || nextCharactersKey !== prevCharactersKey) {
      if (trayState.characterId !== prevCharacterId) {
        stopPetTts();
      }
      broadcastChatState();
      broadcastSettingsState();
    }
  });

  ipcMain.on('pet:tts-speaking', (event, speaking) => {
    if (!isFromPetWindow(event)) return;
    const next = Boolean(speaking);
    if (next !== petTtsSpeaking) {
      petTtsSpeaking = next;
      broadcastChatState();
    }
  });

  ipcMain.on('pet:open-chat', (event) => {
    if (!isFromPetWindow(event)) return;
    openChatWindow();
  });

  ipcMain.handle('pet:get-settings', (event) => {
    if (!isFromPetWindow(event)) return null;
    const currentSettings = petSettingsStore ? petSettingsStore.loadSettings() : null;
    const language = currentSettings
      ? normalizePetLanguage(currentSettings.language)
      : getLanguageSetting();
    const resolvedLanguage = resolvePetLanguage(language, getSystemLocale());
    return {
      language,
      resolvedLanguage,
      sleep: getSleepSettingsSnapshot(currentSettings),
      tts: getTtsSettingsSnapshot(currentSettings),
      personaVoices: getPersonaVoicesSnapshot(currentSettings),
    };
  });

  ipcMain.handle('pet-chat:get-state', (event) => {
    if (!isFromChatWindow(event)) return null;
    return getChatStateSnapshot();
  });

  ipcMain.handle('pet-chat:send', async (event, rawText) => {
    if (!isFromChatWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    const text = typeof rawText === 'string' ? rawText.trim() : '';
    if (!text) {
      return { ok: false, error: 'Empty message' };
    }
    if (!petAgyClient) {
      return { ok: false, error: 'Chat backend is not initialized' };
    }
    const locale = getResolvedLanguage();
    if (chatBusy || petAgyClient.isBusy()) {
      return { ok: false, code: 'BUSY', error: formatAgyErrorMessage({ code: 'BUSY' }, locale) };
    }

    const characterId = getActiveCharacterId();
    if (!characterId) {
      return { ok: false, error: tMain(locale, 'chatNoCharacterError') };
    }

    const requestId = ++activeChatRequestId;
    const conversationKey = characterId;
    const characterName = findKnownCharacterDisplayName(characterId, locale);
    const model = petSettingsStore ? petSettingsStore.getSelectedModel() : null;
    const persona = petSettingsStore ? petSettingsStore.getPersona(characterId) : null;
    const appearance = resolveEffectiveCharacterAppearance(characterId);

    appendCharacterChatMessage(conversationKey, {
      id: `msg-${++chatMessageSeq}`,
      role: 'user',
      text,
      timestamp: Date.now(),
      characterId: conversationKey,
    });
    chatBusy = true;
    chatBusyCharacterId = conversationKey;
    broadcastChatState();
    sendPetChatActivity({ phase: 'thinking', characterId: conversationKey });

    try {
      const result = await petAgyClient.sendMessage(text, {
        model,
        characterId: conversationKey,
        characterName,
        persona,
        appearance,
        locale,
      });
      if (requestId !== activeChatRequestId) {
        return { ok: false, cancelled: true };
      }
      const rawReply =
        typeof result.reply === 'string'
          ? result.reply
          : typeof result.response === 'string'
            ? result.response
            : '';
      const responseText = rawReply.trim()
        ? rawReply
        : tMain(getResolvedLanguage(), 'chatEmptyResponse');
      const emotion = normalizeEmotion(result.emotion, DEFAULT_EMOTION);
      const intensity =
        typeof result.intensity === 'number' && Number.isFinite(result.intensity)
          ? Math.min(1, Math.max(0, result.intensity))
          : null;
      const resolvedCharacterId =
        typeof result.characterId === 'string' && result.characterId.trim()
          ? result.characterId.trim()
          : conversationKey;

      appendCharacterChatMessage(resolvedCharacterId, {
        id: `msg-${++chatMessageSeq}`,
        role: 'assistant',
        text: responseText,
        timestamp: Date.now(),
        characterId: resolvedCharacterId,
        emotion,
        intensity,
        ...(typeof result.durationSeconds === 'number'
          ? { durationSeconds: result.durationSeconds }
          : {}),
      });
      chatBusy = false;
      chatBusyCharacterId = null;
      broadcastChatState();
      const latestPersona = petSettingsStore
        ? petSettingsStore.getPersona(resolvedCharacterId)
        : persona;
      sendPetChatActivity({
        phase: 'speaking',
        text: rawReply,
        emotion,
        intensity,
        characterId: resolvedCharacterId,
        voice: normalizeTtsVoice(latestPersona && latestPersona.voice),
      });
      return {
        ok: true,
        reply: responseText,
        response: responseText,
        emotion,
        intensity,
        characterId: resolvedCharacterId,
      };
    } catch (err) {
      if (requestId !== activeChatRequestId) {
        return { ok: false, cancelled: true };
      }
      const isCancelled = Boolean(
        err && (err.code === 'CANCELLED' || err.code === 'CLIENT_DISPOSED')
      );
      let errorText;
      if (!isCancelled) {
        errorText = formatChatErrorMessage(err, getResolvedLanguage());
        appendCharacterChatMessage(conversationKey, {
          id: `msg-${++chatMessageSeq}`,
          role: 'error',
          text: errorText,
          timestamp: Date.now(),
          characterId: conversationKey,
        });
      }
      chatBusy = false;
      chatBusyCharacterId = null;
      broadcastChatState();
      sendPetChatActivity({ phase: 'idle', characterId: conversationKey });
      return {
        ok: false,
        cancelled: isCancelled,
        ...(err && typeof err.code === 'string' ? { code: err.code } : {}),
        ...(errorText ? { error: errorText } : {}),
      };
    }
  });

  ipcMain.handle('pet-chat:cancel', (event) => {
    if (!isFromChatWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    const cancelledCharacterId = chatBusyCharacterId || getActiveCharacterId();
    const wasBusy = chatBusy;
    const wasTtsSpeaking = petTtsSpeaking;
    activeChatRequestId += 1;
    const cancelled = Boolean(petAgyClient && petAgyClient.cancelCurrent());
    if (cancelled || wasBusy) {
      chatBusy = false;
      chatBusyCharacterId = null;
      petTtsSpeaking = false;
      broadcastChatState();
      sendMainAction({ type: 'tts-stop' });
      sendPetChatActivity({ phase: 'idle', characterId: cancelledCharacterId });
    } else {
      stopPetTts();
      if (wasTtsSpeaking) {
        sendPetChatActivity({ phase: 'idle', characterId: cancelledCharacterId });
      }
    }
    return { ok: true, cancelled: cancelled || wasTtsSpeaking };
  });

  ipcMain.handle('pet-chat:reset', (event, targetCharacterId) => {
    if (!isFromChatWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    resetChatConversation(typeof targetCharacterId === 'string' ? targetCharacterId : undefined);
    return { ok: true };
  });

  ipcMain.on('pet-chat:close', (event) => {
    if (!isFromChatWindow(event)) return;
    hideChatWindow();
  });

  ipcMain.on('pet-chat:typing', (event) => {
    if (!isFromChatWindow(event)) return;
    if (!trayState.nodOnInput) return;
    if (dragState || resizeState || chatBusy) return;
    if (!win || win.isDestroyed() || !win.isVisible() || win.webContents.isDestroyed()) return;
    debugLog('chat-input send kind=key');
    win.webContents.send('pet:global-input', { kind: 'key', ts: Date.now() });
  });

  ipcMain.handle('pet-settings:get-state', (event) => {
    if (!isFromSettingsWindow(event)) return null;
    return getSettingsStateSnapshot();
  });

  ipcMain.handle('pet-settings:set-language', (event, language) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    if (!isValidPetLanguage(language)) {
      return { ok: false, error: 'Invalid language' };
    }
    if (!petSettingsStore) {
      return { ok: false, error: 'Settings store is not initialized' };
    }
    try {
      petSettings = petSettingsStore.setLanguage(language);
      const nextLanguage = normalizePetLanguage(petSettings.language);
      const nextResolvedLanguage = resolvePetLanguage(nextLanguage, getSystemLocale());
      debugLog(
        `pet settings language updated language=${nextLanguage} resolvedLanguage=${nextResolvedLanguage}`
      );
      setupMacApplicationMenu();
      syncTrayToolTip();
      rebuildTrayMenu();
      if (settingsWin && !settingsWin.isDestroyed() && typeof settingsWin.setTitle === 'function') {
        settingsWin.setTitle(tMain(nextResolvedLanguage, 'settingsWindowTitle'));
      }
      broadcastSettingsState();
      broadcastChatState();
      sendMainAction({
        type: 'language-changed',
        language: nextLanguage,
        resolvedLanguage: nextResolvedLanguage,
      });
      return { ok: true, state: getSettingsStateSnapshot() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      debugLog(`pet settings set-language failed: ${message}`);
      return { ok: false, error: tMain(getResolvedLanguage(), 'errorSettingsSaveFailed') };
    }
  });

  ipcMain.handle('pet-settings:set-model', (event, modelId) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    if (modelId !== null && typeof modelId !== 'string') {
      return { ok: false, error: 'Invalid modelId' };
    }
    if (!petSettingsStore) {
      return { ok: false, error: 'Settings store is not initialized' };
    }
    try {
      petSettings = petSettingsStore.setSelectedModel(modelId);
      debugLog(
        `pet settings model updated selectedModel=${
          petSettings.selectedModel || 'default'
        } hasConversation=${Boolean(
          petAgyClient && petAgyClient.getConversationId(getActiveCharacterId())
        )}`
      );
      broadcastSettingsState();
      broadcastChatState();
      return { ok: true, state: getSettingsStateSnapshot() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      debugLog(`pet settings set-model failed: ${message}`);
      return { ok: false, error: tMain(getResolvedLanguage(), 'errorSettingsSaveFailed') };
    }
  });

  ipcMain.handle('pet-settings:set-persona', (event, characterId, patch) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    const normalizedCharacterId = normalizeCharacterId(characterId);
    if (!normalizedCharacterId) {
      return { ok: false, error: 'Invalid characterId' };
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, error: 'Invalid persona patch' };
    }
    if (!petSettingsStore) {
      return { ok: false, error: 'Settings store is not initialized' };
    }
    const safePatch = {};
    if (typeof patch.presetId === 'string') {
      safePatch.presetId = patch.presetId;
    }
    if (typeof patch.customInstruction === 'string') {
      safePatch.customInstruction = patch.customInstruction;
    }
    if (typeof patch.appearance === 'string' || patch.appearance === null) {
      safePatch.appearance = patch.appearance;
    }
    if (typeof patch.voice === 'string') {
      if (!isValidTtsVoice(patch.voice)) {
        return { ok: false, error: 'Invalid voice' };
      }
      safePatch.voice = patch.voice;
    }
    if (Object.keys(safePatch).length === 0) {
      return { ok: false, error: 'Empty persona patch' };
    }
    try {
      const prevPersona = petSettingsStore.getPersona(normalizedCharacterId);
      const prevEffectiveAppearance = resolveEffectiveCharacterAppearance(normalizedCharacterId);
      petSettings = petSettingsStore.setPersona(normalizedCharacterId, safePatch);
      const nextPersona = petSettings.personas[normalizedCharacterId];
      const nextEffectiveAppearance = resolveEffectiveCharacterAppearance(normalizedCharacterId);
      const changed =
        !prevPersona ||
        prevPersona.presetId !== nextPersona.presetId ||
        prevPersona.customInstruction !== nextPersona.customInstruction ||
        prevEffectiveAppearance !== nextEffectiveAppearance;
      const voiceChanged =
        !prevPersona ||
        normalizeTtsVoice(prevPersona.voice) !== normalizeTtsVoice(nextPersona.voice);
      if (changed) {
        resetChatConversation(normalizedCharacterId);
      }
      if (voiceChanged || Object.prototype.hasOwnProperty.call(safePatch, 'voice')) {
        sendMainAction({
          type: 'tts-voice-changed',
          characterId: normalizedCharacterId,
          voice: normalizeTtsVoice(nextPersona.voice),
        });
      }
      debugLog(
        `pet settings persona updated characterId=${normalizedCharacterId} presetId=${nextPersona.presetId} voice=${normalizeTtsVoice(nextPersona.voice)} customChars=${Array.from(nextPersona.customInstruction).length} appearanceChars=${Array.from(nextEffectiveAppearance).length} reset=${changed}`
      );
      broadcastSettingsState();
      return {
        ok: true,
        state: getSettingsStateSnapshot(),
        conversationReset: changed,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      debugLog(`pet settings set-persona failed: ${message}`);
      return { ok: false, error: tMain(getResolvedLanguage(), 'errorSettingsSaveFailed') };
    }
  });

  ipcMain.handle('pet-settings:generate-appearance', async (event, characterId) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    const normalizedCharacterId = normalizeCharacterId(characterId);
    if (!normalizedCharacterId) {
      return { ok: false, error: 'Invalid characterId' };
    }
    if (!petAgyClient) {
      return { ok: false, error: 'Chat backend is not initialized' };
    }

    const locale = getResolvedLanguage();
    let targetImagePath = findMasterImagePathForCharacter(normalizedCharacterId);
    let sourceKind = 'master';

    if (!targetImagePath) {
      if (!dialog || typeof dialog.showOpenDialog !== 'function') {
        return {
          ok: false,
          code: 'IMAGE_NOT_FOUND',
          error: tMain(locale, 'errorAppearanceImageNotFound'),
        };
      }
      try {
        const picked = await dialog.showOpenDialog(
          settingsWin && !settingsWin.isDestroyed() ? settingsWin : undefined,
          {
            title: tMain(locale, 'appearanceSelectImageTitle'),
            properties: ['openFile'],
            filters: [
              {
                name: tMain(locale, 'appearanceImageFilterName'),
                extensions: ['png', 'jpg', 'jpeg', 'webp'],
              },
            ],
          }
        );
        if (!picked || picked.canceled || !Array.isArray(picked.filePaths) || !picked.filePaths[0]) {
          return { ok: false, cancelled: true };
        }
        targetImagePath = picked.filePaths[0];
        sourceKind = 'picked';
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        debugLog(`pet settings generate-appearance dialog failed: ${message}`);
        return { ok: false, error: tMain(locale, 'errorGeneric') };
      }
    }

    const characterName = findKnownCharacterDisplayName(normalizedCharacterId, locale);
    const model = petSettingsStore ? petSettingsStore.getSelectedModel() : null;

    try {
      const result = await petAgyClient.generateAppearanceFromImage(targetImagePath, {
        characterId: normalizedCharacterId,
        characterName,
        model,
        locale,
      });
      return {
        ok: true,
        appearance: result.appearance,
        sourcePath: targetImagePath,
        sourceKind,
      };
    } catch (err) {
      const isCancelled = Boolean(
        err && (err.code === 'CANCELLED' || err.code === 'CLIENT_DISPOSED')
      );
      return {
        ok: false,
        cancelled: isCancelled,
        ...(err && typeof err.code === 'string' ? { code: err.code } : {}),
        error: isCancelled ? undefined : formatAgyErrorMessage(err, getResolvedLanguage()),
      };
    }
  });

  ipcMain.handle('pet-settings:set-show-emotion-badge', (event, enabled) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    if (typeof enabled !== 'boolean') {
      return { ok: false, error: 'Invalid showEmotionBadge value' };
    }
    if (!petSettingsStore) {
      return { ok: false, error: 'Settings store is not initialized' };
    }
    try {
      petSettings = petSettingsStore.setShowEmotionBadge(enabled);
      debugLog(
        `pet settings showEmotionBadge updated value=${Boolean(
          petSettings.chatUi && petSettings.chatUi.showEmotionBadge
        )}`
      );
      broadcastSettingsState();
      broadcastChatState();
      return { ok: true, state: getSettingsStateSnapshot() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      debugLog(`pet settings set-show-emotion-badge failed: ${message}`);
      return { ok: false, error: tMain(getResolvedLanguage(), 'errorSettingsSaveFailed') };
    }
  });

  ipcMain.handle('pet-settings:set-sleep', (event, patch) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, error: 'Invalid sleep patch' };
    }
    if (!petSettingsStore) {
      return { ok: false, error: 'Settings store is not initialized' };
    }
    const safePatch = {};
    if (typeof patch.enabled === 'boolean') {
      safePatch.enabled = patch.enabled;
    }
    if (
      typeof patch.drowsyStartSeconds === 'number' &&
      Number.isFinite(patch.drowsyStartSeconds)
    ) {
      safePatch.drowsyStartSeconds = patch.drowsyStartSeconds;
    }
    if (Object.keys(safePatch).length === 0) {
      return { ok: false, error: 'Empty sleep patch' };
    }
    try {
      const prevSleepEnabled = isSleepEnabled();
      petSettings = petSettingsStore.setSleep(safePatch);
      const nextSleep = getSleepSettingsSnapshot(petSettings);
      if ((!prevSleepEnabled && nextSleep.enabled) || !shouldPollGlobalInput()) {
        globalInputTracker.reset();
      }
      debugLog(
        `pet settings sleep updated enabled=${nextSleep.enabled} drowsyStartSeconds=${nextSleep.drowsyStartSeconds}`
      );
      broadcastSettingsState();
      sendMainAction({ type: 'sleep-settings-changed', sleep: nextSleep });
      return { ok: true, state: getSettingsStateSnapshot() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      debugLog(`pet settings set-sleep failed: ${message}`);
      return { ok: false, error: tMain(getResolvedLanguage(), 'errorSettingsSaveFailed') };
    }
  });

  ipcMain.handle('pet-settings:set-tts', (event, patch) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, error: 'Invalid tts patch' };
    }
    if (!petSettingsStore) {
      return { ok: false, error: 'Settings store is not initialized' };
    }
    const safePatch = {};
    if (typeof patch.enabled === 'boolean') {
      safePatch.enabled = patch.enabled;
    }
    if (typeof patch.speed === 'number' && Number.isFinite(patch.speed)) {
      safePatch.speed = normalizeTtsSpeed(patch.speed);
    }
    if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
      safePatch.volume = normalizeTtsVolume(patch.volume);
    }
    if (Object.keys(safePatch).length === 0) {
      return { ok: false, error: 'Empty tts patch' };
    }
    try {
      petSettings = petSettingsStore.setTts(safePatch);
      const nextTts = getTtsSettingsSnapshot(petSettings);
      debugLog(
        `pet settings tts updated enabled=${nextTts.enabled} speed=${nextTts.speed} volume=${nextTts.volume}`
      );
      if (!nextTts.enabled && petTtsSpeaking) {
        petTtsSpeaking = false;
        broadcastChatState();
      }
      broadcastSettingsState();
      sendMainAction({ type: 'tts-settings-changed', tts: nextTts });
      return { ok: true, state: getSettingsStateSnapshot() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      debugLog(`pet settings set-tts failed: ${message}`);
      return { ok: false, error: tMain(getResolvedLanguage(), 'errorSettingsSaveFailed') };
    }
  });

  ipcMain.handle('pet-settings:preview-tts', (event, options) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
      return { ok: false, error: 'Pet window is not available' };
    }
    const currentSettings = petSettingsStore ? petSettingsStore.loadSettings() : null;
    const currentTts = getTtsSettingsSnapshot(currentSettings);
    const opts = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
    const voice = normalizeTtsVoice(opts.voice || DEFAULT_TTS_VOICE);
    const speed =
      typeof opts.speed === 'number' && Number.isFinite(opts.speed)
        ? normalizeTtsSpeed(opts.speed)
        : currentTts.speed;
    const volume =
      typeof opts.volume === 'number' && Number.isFinite(opts.volume)
        ? normalizeTtsVolume(opts.volume)
        : currentTts.volume;
    const text =
      typeof opts.text === 'string' && opts.text.trim()
        ? opts.text.trim()
        : tMain('ja', 'ttsPreviewSample');
    sendMainAction({
      type: 'tts-preview',
      voice,
      speed,
      volume,
      text,
    });
    return { ok: true };
  });

  ipcMain.handle('pet-settings:refresh-models', async (event) => {
    if (!isFromSettingsWindow(event)) {
      return { ok: false, error: 'Unauthorized sender' };
    }
    if (!petAgyClient) {
      return { ok: false, error: 'Chat backend is not initialized' };
    }
    const listPromise = petAgyClient.listModels();
    broadcastSettingsState();
    try {
      await listPromise;
      broadcastSettingsState();
      broadcastChatState();
      return { ok: true, state: getSettingsStateSnapshot() };
    } catch (err) {
      const errorText = formatAgyErrorMessage(err, getResolvedLanguage());
      broadcastSettingsState();
      return {
        ok: false,
        error: errorText,
        state: getSettingsStateSnapshot(),
      };
    }
  });
}

function setupParentIpcBridge() {
  if (!HAS_PARENT_IPC) return;

  process.on('message', (msg) => {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'show') {
      setWindowVisible(true);
    } else if (msg.type === 'quit') {
      gracefulQuit();
    } else if (msg.type === 'command') {
      if (msg.action === 'toggle-visible') {
        setWindowVisible(!trayState.visible);
      } else if (msg.action === 'toggle-lock') {
        setClickThroughLocked(!trayState.clickThroughLocked);
      } else if (msg.action === 'reset-bounds') {
        resetWindowBounds();
      } else if (msg.action === 'show') {
        setWindowVisible(true);
      } else if (msg.action === 'quit') {
        gracefulQuit();
      }
    }
  });

  // Fires only when parent Vite dev server exits/disconnects (safe on Windows GUI Electron)
  process.on('disconnect', () => {
    gracefulQuit();
  });

  try {
    process.send({ type: 'pet-ready' });
  } catch {
    // Ignore if IPC channel is unavailable
  }
}

function createPetWindow() {
  const initialBounds = loadValidatedBounds();
  recordCurrentBounds(initialBounds);
  if (!isMac) {
    Menu.setApplicationMenu(null);
  }

  win = new BrowserWindow({
    show: false,
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    title: '',
    transparent: true,
    frame: false,
    ...(isWin
      ? {
          thickFrame: false,
          backgroundMaterial: 'none',
          autoHideMenuBar: true,
        }
      : {}),
    roundedCorners: false,
    focusable: false,
    alwaysOnTop: true,
    hasShadow: false,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'pet-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  applyWin32FramelessFix(win, true);
  applyWindowBounds(win, initialBounds);
  applyWindowShape(win, initialBounds);
  applyAlwaysOnTop(win, MAC_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL);
  win.setIgnoreMouseEvents(true, { forward: true });
  currentPassthrough = true;

  win.once('ready-to-show', () => {
    if (!win || win.isDestroyed()) return;
    applyWin32FramelessFix(win, true);
    applyWindowBounds(win, initialBounds);
    applyWindowShape(win, initialBounds);
    win.showInactive();
    applyAlwaysOnTop(win, MAC_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL);
    applyWin32FramelessFix(win, false);
    startCursorPolling();
    debugLog('ready-to-show');
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedLocalOrigin(url)) {
      event.preventDefault();
    }
  });
  win.webContents.on('did-finish-load', () => {
    debugLog(`did-finish-load url=${win ? win.webContents.getURL() : ''}`);
    if (isChatWindowFocused()) {
      notifyPetChatFocusChanged(true, { force: true });
    } else {
      notifyPetChatFocusChanged(false);
    }
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    process.stderr.write(`[pet-main] did-fail-load ${errorCode} ${errorDescription} (${validatedURL})\n`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    process.stderr.write(`[pet-main] render-process-gone: ${details.reason}\n`);
  });

  win.on('moved', scheduleSaveBounds);
  win.on('resized', scheduleSaveBounds);
  win.on('closed', () => {
    stopGestureLoop(false);
    stopCursorPolling();
    lastNotifiedChatFocused = false;
    win = null;
  });

  void win.loadURL(targetUrl);
}

app.on('second-instance', () => {
  if (win && !win.isDestroyed()) {
    setWindowVisible(true);
  }
});

app.whenReady().then(async () => {
  if (isMac && app.dock) {
    app.dock.hide();
  }

  initializePetBackend();
  const initialResolvedLang = getResolvedLanguage();

  if (IS_STANDALONE) {
    try {
      const distDir = resolveDistDir();
      staticServer = await startStaticServer(distDir);
      allowedOrigin = staticServer.origin;
      targetUrl = buildStandaloneUrl(staticServer.origin, INITIAL_CHARACTER, initialResolvedLang);
    } catch (err) {
      process.stderr.write(
        `[pet-main] Failed to start standalone static server: ${err instanceof Error ? err.message : String(err)}\n`
      );
      app.exit(1);
      return;
    }
  } else {
    targetUrl = withResolvedLang(
      EXPLICIT_URL || buildDevDefaultUrl(INITIAL_CHARACTER, initialResolvedLang),
      initialResolvedLang
    );
  }

  debugLog(
    `boot pid=${process.pid} ppid=${process.ppid} standalone=${IS_STANDALONE} hasParentIpc=${HAS_PARENT_IPC} origin=${allowedOrigin} targetUrl=${targetUrl} lang=${getLanguageSetting()} resolvedLang=${initialResolvedLang} userData=${app.getPath('userData')} boundsFile=${getBoundsFilePath()} koffiMac=${Boolean(macApi)} counterApi=${Boolean(macApi && macApi.CGEventSourceCounterForEventType)}${macApiError ? ` macApiError=${macApiError}` : ''}`
  );

  setupMediaPermissions();
  setupMacApplicationMenu();
  setupIpc();
  setupTray();
  createPetWindow();
  createChatWindow();
  registerGlobalShortcuts();
  setupParentIpcBridge();
  prefetchAgyModels();
});

app.on('before-quit', () => {
  isQuitting = true;
  unregisterGlobalShortcuts();
  stopGestureLoop(false);
  stopCursorPolling();
  disposeAgyClient();
  flushSaveBoundsNow();
  destroySettingsWindow();
  destroyChatWindow();
  closeStaticServer();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on('will-quit', () => {
  unregisterGlobalShortcuts();
  flushSaveBoundsNow();
});

process.on('SIGTERM', () => {
  flushSaveBoundsNow();
  gracefulQuit();
});

process.on('SIGINT', () => {
  flushSaveBoundsNow();
  gracefulQuit();
});

app.on('window-all-closed', () => {
  if (tray) {
    tray.destroy();
    tray = null;
  }
  app.quit();
});
