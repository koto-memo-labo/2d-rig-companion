'use strict';

const DEFAULT_PET_LANGUAGE = 'auto';
const SUPPORTED_PET_LANGUAGES = Object.freeze(['auto', 'ja', 'en']);
const RESOLVED_PET_LANGUAGES = Object.freeze(['ja', 'en']);
const SUPPORTED_PET_LANGUAGE_SET = new Set(SUPPORTED_PET_LANGUAGES);
const MAX_ERROR_MESSAGE_LENGTH = 260;

const JAPANESE_LOCALE_RE = /^ja(?:$|[-_])/i;
const SYNTHETIC_AGY_EXIT_RE = /^agy(?:\s+models)?\s+exited with code\b/i;
const SYNTHETIC_AGY_STATUS_RE = /^agy returned error status:/i;

const MAIN_MESSAGES = Object.freeze({
  ja: Object.freeze({
    defaultCharacterName: 'デスクトップペット',
    settingsWindowTitle: '2D Rig Companion 設定',
    menuSettings: '設定...',
    menuEdit: '編集',
    menuTalk: '話しかける',
    menuCloseChat: '会話を閉じる',
    menuResetChat: '会話をリセット',
    menuShowPet: 'ペットを表示',
    menuHidePet: 'ペットを隠す',
    menuWebcamTracking: 'カメラ顔トラッキング',
    menuCalibrate: '視線・正面を補正',
    menuMicLipSync: 'マイクリップシンク',
    menuSwitchCharacter: 'キャラ切替',
    menuNodOnInput: '入力に連動して頷く',
    menuClickThroughMac: 'クリックスルー固定 (Option / Ctrl + 左クリック)',
    menuClickThroughOther: 'クリックスルー固定 (Ctrl + 左クリック)',
    menuResetBounds: '位置とサイズをリセット',
    menuQuit: '終了',
    menuQuitToStudio: 'スタジオに戻して終了',
    chatNoCharacterError: 'キャラクターパックが配置されていないため送信できません。',
    chatEmptyResponse: '(空の応答でした)',
    errorAgyNotFound: 'Antigravity CLI (agy) が見つかりませんでした。',
    errorTimeout: '応答がタイムアウトしました。もう一度お試しください。',
    errorBusy: '別の応答を処理中です。完了または停止後にもう一度お試しください。',
    errorInvalidJson: 'Antigravity CLI (agy) から不正な応答を受け取りました。',
    errorSpawn: 'Antigravity CLI (agy) の起動に失敗しました。',
    errorAgyExit: 'Antigravity CLI (agy) がエラーで終了しました。',
    errorAgyExitWithCode: 'Antigravity CLI (agy) がエラーで終了しました (コード: {code})。',
    errorAgyStatus: 'Antigravity CLI (agy) がエラー応答を返しました。',
    errorAgyStatusWithStatus:
      'Antigravity CLI (agy) がエラー応答を返しました (ステータス: {status})。',
    errorGeneric: 'エラーが発生しました。',
    errorSettingsSaveFailed: '設定の保存に失敗しました。',
    appearanceSelectImageTitle: '容姿の自動生成に使う画像（master.png など）を選択',
    appearanceImageFilterName: '画像ファイル',
    errorAppearanceEmpty: '画像から容姿テキストを生成できませんでした。もう一度お試しください。',
    errorAppearanceImageNotFound: '選択された画像ファイルが見つかりませんでした。',
    ttsPreviewSample: 'こんにちは！音声のテストです。',
  }),
  en: Object.freeze({
    defaultCharacterName: 'Desktop Pet',
    settingsWindowTitle: '2D Rig Companion Settings',
    menuSettings: 'Settings...',
    menuEdit: 'Edit',
    menuTalk: 'Talk',
    menuCloseChat: 'Close Chat',
    menuResetChat: 'Reset Conversation',
    menuShowPet: 'Show Pet',
    menuHidePet: 'Hide Pet',
    menuWebcamTracking: 'Camera Face Tracking',
    menuCalibrate: 'Calibrate Gaze & Center',
    menuMicLipSync: 'Mic Lip-Sync',
    menuSwitchCharacter: 'Switch Character',
    menuNodOnInput: 'Nod on Input',
    menuClickThroughMac: 'Lock Click-Through (Option / Ctrl + Left Click)',
    menuClickThroughOther: 'Lock Click-Through (Ctrl + Left Click)',
    menuResetBounds: 'Reset Position & Size',
    menuQuit: 'Quit',
    menuQuitToStudio: 'Return to Studio & Quit',
    chatNoCharacterError: 'Cannot send message because no character pack is installed.',
    chatEmptyResponse: '(Empty response)',
    errorAgyNotFound: 'Antigravity CLI (agy) was not found.',
    errorTimeout: 'The request timed out. Please try again.',
    errorBusy: 'Another response is in progress. Please wait or stop it before trying again.',
    errorInvalidJson: 'Received an invalid response from Antigravity CLI (agy).',
    errorSpawn: 'Failed to launch Antigravity CLI (agy).',
    errorAgyExit: 'Antigravity CLI (agy) exited with an error.',
    errorAgyExitWithCode: 'Antigravity CLI (agy) exited with an error (code: {code}).',
    errorAgyStatus: 'Antigravity CLI (agy) returned an error status.',
    errorAgyStatusWithStatus:
      'Antigravity CLI (agy) returned an error status (status: {status}).',
    errorGeneric: 'An error occurred.',
    errorSettingsSaveFailed: 'Failed to save settings.',
    appearanceSelectImageTitle: 'Select character image (e.g. master.png) for appearance summary',
    appearanceImageFilterName: 'Image Files',
    errorAppearanceEmpty: 'Could not generate an appearance summary from the image. Please try again.',
    errorAppearanceImageNotFound: 'The selected image file could not be found.',
    ttsPreviewSample: 'こんにちは！音声のテストです。',
  }),
});

function isValidPetLanguage(value) {
  return typeof value === 'string' && SUPPORTED_PET_LANGUAGE_SET.has(value);
}

function normalizePetLanguage(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (SUPPORTED_PET_LANGUAGE_SET.has(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_PET_LANGUAGE;
}

function resolvePetLanguage(setting, osLocale) {
  const normalized = normalizePetLanguage(setting);
  if (normalized === 'ja' || normalized === 'en') {
    return normalized;
  }
  if (typeof osLocale === 'string' && JAPANESE_LOCALE_RE.test(osLocale.trim())) {
    return 'ja';
  }
  return 'en';
}

function resolveMessageLocale(locale) {
  if (locale === 'ja' || locale === 'en') {
    return locale;
  }
  return resolvePetLanguage('auto', typeof locale === 'string' ? locale : '');
}

function tMain(locale, key, params = null) {
  const loc = resolveMessageLocale(locale);
  const dict = MAIN_MESSAGES[loc] || MAIN_MESSAGES.en;
  const template = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : '';
  if (!params || typeof params !== 'object') {
    return template;
  }
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      return match;
    }
    const value = params[name];
    return value === null || value === undefined ? '' : String(value);
  });
}

function truncateErrorText(text, maxLength = MAX_ERROR_MESSAGE_LENGTH) {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) return '';
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 3)}...`;
}

function formatAgyErrorMessage(errOrInfo, locale = 'ja') {
  const loc = resolveMessageLocale(locale);
  if (!errOrInfo) {
    return tMain(loc, 'errorGeneric');
  }

  const info =
    typeof errOrInfo === 'object'
      ? errOrInfo
      : { message: typeof errOrInfo === 'string' ? errOrInfo : String(errOrInfo) };
  const code = typeof info.code === 'string' ? info.code.trim() : '';
  const rawMessage = typeof info.message === 'string' ? info.message.trim() : '';
  const rawStderr = typeof info.stderr === 'string' ? info.stderr.trim() : '';
  const exitCode =
    typeof info.exitCode === 'number' && Number.isFinite(info.exitCode) ? info.exitCode : null;
  const status = typeof info.status === 'string' ? info.status.trim() : '';

  switch (code) {
    case 'ENOENT':
      return tMain(loc, 'errorAgyNotFound');
    case 'TIMEOUT':
      return tMain(loc, 'errorTimeout');
    case 'BUSY':
      return tMain(loc, 'errorBusy');
    case 'INVALID_JSON':
      return tMain(loc, 'errorInvalidJson');
    case 'SPAWN_ERROR':
      return tMain(loc, 'errorSpawn');
    case 'EMPTY_APPEARANCE':
      return tMain(loc, 'errorAppearanceEmpty');
    case 'IMAGE_NOT_FOUND':
      return tMain(loc, 'errorAppearanceImageNotFound');
    case 'AGY_EXIT_ERROR': {
      const diagnostic =
        rawStderr ||
        (rawMessage && !(typeof info.stderr === 'string' && SYNTHETIC_AGY_EXIT_RE.test(rawMessage))
          ? rawMessage
          : '');
      if (diagnostic) {
        return truncateErrorText(diagnostic);
      }
      return exitCode !== null
        ? tMain(loc, 'errorAgyExitWithCode', { code: exitCode })
        : tMain(loc, 'errorAgyExit');
    }
    case 'AGY_STATUS_ERROR': {
      const diagnostic = rawMessage && !SYNTHETIC_AGY_STATUS_RE.test(rawMessage) ? rawMessage : '';
      if (diagnostic) {
        return truncateErrorText(diagnostic);
      }
      return status
        ? tMain(loc, 'errorAgyStatusWithStatus', { status })
        : tMain(loc, 'errorAgyStatus');
    }
    default:
      return tMain(loc, 'errorGeneric');
  }
}

module.exports = {
  DEFAULT_PET_LANGUAGE,
  SUPPORTED_PET_LANGUAGES,
  RESOLVED_PET_LANGUAGES,
  MAIN_MESSAGES,
  isValidPetLanguage,
  normalizePetLanguage,
  resolvePetLanguage,
  tMain,
  formatAgyErrorMessage,
};
