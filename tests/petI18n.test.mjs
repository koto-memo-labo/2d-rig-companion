import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DEFAULT_PET_LANGUAGE,
  SUPPORTED_PET_LANGUAGES,
  RESOLVED_PET_LANGUAGES,
  MAIN_MESSAGES,
  isValidPetLanguage,
  normalizePetLanguage,
  resolvePetLanguage,
  tMain,
  formatAgyErrorMessage,
} = require('../electron/petI18n.cjs');

function extractPlaceholders(text) {
  return Array.from(new Set(Array.from(text.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]))).sort();
}

test('exports frozen pet language constants and validates/normalizes language settings', () => {
  assert.equal(DEFAULT_PET_LANGUAGE, 'auto');
  assert.deepEqual(SUPPORTED_PET_LANGUAGES, ['auto', 'ja', 'en']);
  assert.deepEqual(RESOLVED_PET_LANGUAGES, ['ja', 'en']);
  assert.equal(Object.isFrozen(SUPPORTED_PET_LANGUAGES), true);
  assert.equal(Object.isFrozen(RESOLVED_PET_LANGUAGES), true);

  assert.equal(isValidPetLanguage('auto'), true);
  assert.equal(isValidPetLanguage('ja'), true);
  assert.equal(isValidPetLanguage('en'), true);
  assert.equal(isValidPetLanguage(' ja '), false);
  assert.equal(isValidPetLanguage('JA'), false);
  assert.equal(isValidPetLanguage('fr'), false);
  assert.equal(isValidPetLanguage(''), false);
  assert.equal(isValidPetLanguage(null), false);
  assert.equal(isValidPetLanguage(42), false);

  assert.equal(normalizePetLanguage('auto'), 'auto');
  assert.equal(normalizePetLanguage('ja'), 'ja');
  assert.equal(normalizePetLanguage('en'), 'en');
  assert.equal(normalizePetLanguage('  EN  '), 'en');
  assert.equal(normalizePetLanguage('  Ja '), 'ja');
  assert.equal(normalizePetLanguage('fr'), 'auto');
  assert.equal(normalizePetLanguage(''), 'auto');
  assert.equal(normalizePetLanguage(null), 'auto');
  assert.equal(normalizePetLanguage(undefined), 'auto');
});

test('resolvePetLanguage handles explicit ja/en and auto OS locale resolution', () => {
  assert.equal(resolvePetLanguage('ja', 'en-US'), 'ja');
  assert.equal(resolvePetLanguage('en', 'ja-JP'), 'en');
  assert.equal(resolvePetLanguage('auto', 'ja'), 'ja');
  assert.equal(resolvePetLanguage('auto', 'ja-JP'), 'ja');
  assert.equal(resolvePetLanguage('auto', 'JA_JP'), 'ja');
  assert.equal(resolvePetLanguage('auto', '  ja-jp  '), 'ja');
  assert.equal(resolvePetLanguage('auto', 'en'), 'en');
  assert.equal(resolvePetLanguage('auto', 'en-US'), 'en');
  assert.equal(resolvePetLanguage('auto', 'zh-CN'), 'en');
  assert.equal(resolvePetLanguage('auto', 'japanese'), 'en');
  assert.equal(resolvePetLanguage('auto', ''), 'en');
  assert.equal(resolvePetLanguage('auto', null), 'en');
  assert.equal(resolvePetLanguage('auto', undefined), 'en');
  assert.equal(resolvePetLanguage('invalid', 'ja-JP'), 'ja');
  assert.equal(resolvePetLanguage('invalid', 'en-US'), 'en');
});

test('MAIN_MESSAGES has identical frozen keys and placeholders across ja and en', () => {
  assert.equal(Object.isFrozen(MAIN_MESSAGES), true);
  assert.equal(Object.isFrozen(MAIN_MESSAGES.ja), true);
  assert.equal(Object.isFrozen(MAIN_MESSAGES.en), true);

  const jaKeys = Object.keys(MAIN_MESSAGES.ja).sort();
  const enKeys = Object.keys(MAIN_MESSAGES.en).sort();
  assert.deepEqual(jaKeys, enKeys);
  assert.ok(jaKeys.length > 0);

  for (const key of jaKeys) {
    const jaVal = MAIN_MESSAGES.ja[key];
    const enVal = MAIN_MESSAGES.en[key];
    assert.equal(typeof jaVal, 'string', `ja.${key} must be a string`);
    assert.equal(typeof enVal, 'string', `en.${key} must be a string`);
    assert.ok(jaVal.trim().length > 0, `ja.${key} must be non-empty`);
    assert.ok(enVal.trim().length > 0, `en.${key} must be non-empty`);
    assert.deepEqual(
      extractPlaceholders(jaVal),
      extractPlaceholders(enVal),
      `Placeholders mismatch for key "${key}"`
    );
  }

  // tMain substitution & fallback checks
  assert.equal(tMain('ja', 'menuSettings'), '設定...');
  assert.equal(tMain('en', 'menuSettings'), 'Settings...');
  assert.equal(
    tMain('ja', 'errorAgyExitWithCode', { code: 2 }),
    'Antigravity CLI (agy) がエラーで終了しました (コード: 2)。'
  );
  assert.equal(
    tMain('en', 'errorAgyExitWithCode', { code: 2 }),
    'Antigravity CLI (agy) exited with an error (code: 2).'
  );
  assert.equal(tMain('en', 'nonexistentKey'), '');
});

test('formatAgyErrorMessage translates all error codes and enforces 260-char diagnostic cap', () => {
  // ENOENT
  assert.equal(formatAgyErrorMessage({ code: 'ENOENT', message: 'spawn agy ENOENT' }, 'ja'), MAIN_MESSAGES.ja.errorAgyNotFound);
  assert.equal(formatAgyErrorMessage({ code: 'ENOENT', message: 'spawn agy ENOENT' }, 'en'), MAIN_MESSAGES.en.errorAgyNotFound);

  // TIMEOUT
  assert.equal(formatAgyErrorMessage({ code: 'TIMEOUT', message: 'timed out' }, 'ja'), MAIN_MESSAGES.ja.errorTimeout);
  assert.equal(formatAgyErrorMessage({ code: 'TIMEOUT', message: 'timed out' }, 'en'), MAIN_MESSAGES.en.errorTimeout);

  // BUSY
  assert.equal(formatAgyErrorMessage({ code: 'BUSY', message: 'already busy' }, 'ja'), MAIN_MESSAGES.ja.errorBusy);
  assert.equal(formatAgyErrorMessage({ code: 'BUSY', message: 'already busy' }, 'en'), MAIN_MESSAGES.en.errorBusy);

  // INVALID_JSON
  assert.equal(formatAgyErrorMessage({ code: 'INVALID_JSON', message: 'bad json' }, 'ja'), MAIN_MESSAGES.ja.errorInvalidJson);
  assert.equal(formatAgyErrorMessage({ code: 'INVALID_JSON', message: 'bad json' }, 'en'), MAIN_MESSAGES.en.errorInvalidJson);

  // SPAWN_ERROR
  assert.equal(formatAgyErrorMessage({ code: 'SPAWN_ERROR', message: 'spawn fail' }, 'ja'), MAIN_MESSAGES.ja.errorSpawn);
  assert.equal(formatAgyErrorMessage({ code: 'SPAWN_ERROR', message: 'spawn fail' }, 'en'), MAIN_MESSAGES.en.errorSpawn);

  // AGY_EXIT_ERROR with diagnostic message
  assert.equal(
    formatAgyErrorMessage({ code: 'AGY_EXIT_ERROR', message: 'not authenticated' }, 'ja'),
    'not authenticated'
  );
  assert.equal(
    formatAgyErrorMessage({ code: 'AGY_EXIT_ERROR', message: 'not authenticated' }, 'en'),
    'not authenticated'
  );
  const longDiag = 'x'.repeat(300);
  const truncatedExit = formatAgyErrorMessage({ code: 'AGY_EXIT_ERROR', message: longDiag }, 'en');
  assert.equal(truncatedExit.length, 260);
  assert.equal(truncatedExit.endsWith('...'), true);

  // AGY_EXIT_ERROR with empty message or empty stderr synthetic fallback -> translated fallback
  assert.equal(
    formatAgyErrorMessage({ code: 'AGY_EXIT_ERROR', message: '   ', exitCode: 127 }, 'ja'),
    tMain('ja', 'errorAgyExitWithCode', { code: 127 })
  );
  assert.equal(
    formatAgyErrorMessage({ code: 'AGY_EXIT_ERROR', message: '', exitCode: 127 }, 'en'),
    tMain('en', 'errorAgyExitWithCode', { code: 127 })
  );
  assert.equal(
    formatAgyErrorMessage({ code: 'AGY_EXIT_ERROR', message: '' }, 'en'),
    MAIN_MESSAGES.en.errorAgyExit
  );
  assert.equal(
    formatAgyErrorMessage(
      { code: 'AGY_EXIT_ERROR', message: 'agy models exited with code 1', stderr: '', exitCode: 1 },
      'ja'
    ),
    tMain('ja', 'errorAgyExitWithCode', { code: 1 })
  );

  // AGY_STATUS_ERROR with diagnostic message and empty fallback
  assert.equal(
    formatAgyErrorMessage({ code: 'AGY_STATUS_ERROR', message: 'Quota exceeded' }, 'ja'),
    'Quota exceeded'
  );
  const truncatedStatus = formatAgyErrorMessage(
    { code: 'AGY_STATUS_ERROR', message: 'y'.repeat(290) },
    'ja'
  );
  assert.equal(truncatedStatus.length, 260);
  assert.equal(truncatedStatus.endsWith('...'), true);

  assert.equal(
    formatAgyErrorMessage({ code: 'AGY_STATUS_ERROR', message: '', status: 'failed' }, 'ja'),
    tMain('ja', 'errorAgyStatusWithStatus', { status: 'failed' })
  );
  assert.equal(
    formatAgyErrorMessage(
      { code: 'AGY_STATUS_ERROR', message: 'agy returned error status: error', status: 'error' },
      'en'
    ),
    tMain('en', 'errorAgyStatusWithStatus', { status: 'error' })
  );
  assert.equal(
    formatAgyErrorMessage({ code: 'AGY_STATUS_ERROR', message: '' }, 'en'),
    MAIN_MESSAGES.en.errorAgyStatus
  );

  // Generic errors
  assert.equal(formatAgyErrorMessage(null, 'ja'), MAIN_MESSAGES.ja.errorGeneric);
  assert.equal(formatAgyErrorMessage(undefined, 'en'), MAIN_MESSAGES.en.errorGeneric);
  assert.equal(formatAgyErrorMessage(new Error('unexpected'), 'ja'), MAIN_MESSAGES.ja.errorGeneric);
  assert.equal(formatAgyErrorMessage(new Error('unexpected'), 'en'), MAIN_MESSAGES.en.errorGeneric);
});

test('MAIN_MESSAGES uses 2D Rig Companion branding and contains no legacy brand names', () => {
  assert.equal(MAIN_MESSAGES.ja.settingsWindowTitle, '2D Rig Companion 設定');
  assert.equal(MAIN_MESSAGES.en.settingsWindowTitle, '2D Rig Companion Settings');

  const legacyBrandRe = /(Nekomimi|LangCore|Live2D|Noumi|语核|語核|어핵|랑코어)/i;
  for (const locale of RESOLVED_PET_LANGUAGES) {
    for (const [key, value] of Object.entries(MAIN_MESSAGES[locale])) {
      assert.equal(
        legacyBrandRe.test(value),
        false,
        `MAIN_MESSAGES.${locale}.${key} must not contain legacy brand terms: "${value}"`
      );
    }
  }
});
