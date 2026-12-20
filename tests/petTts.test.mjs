import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TTS_MAX_CHARS,
  containsJapanese,
  normalizeTtsVoice,
  prepareTtsInput,
  preprocessTtsText,
  splitTtsSentences,
} from '../src/engine/petTtsText.ts';
import { createDefaultParams } from '../src/types/live2d.ts';
import {
  DEFAULT_SLEEP_DROWSY_START_SEC,
  PetInteractionController,
  SLEEP_FULL_OFFSET_SEC,
} from '../src/engine/petInteractions.ts';

test('containsJapanese detects hiragana, katakana, kanji, and mixed Japanese, and rejects non-Japanese', () => {
  assert.equal(containsJapanese('こんにちは'), true);
  assert.equal(containsJapanese('テスト'), true);
  assert.equal(containsJapanese('ﾃｽﾄ'), true);
  assert.equal(containsJapanese('日本語'), true);
  assert.equal(containsJapanese('Reactのフックを使います'), true);

  assert.equal(containsJapanese(''), false);
  assert.equal(containsJapanese('Hello world!'), false);
  assert.equal(containsJapanese('1234567890 !?@#'), false);
  assert.equal(containsJapanese('🎉✨🚀'), false);
});

test('preprocessTtsText strips code blocks, URLs, and Markdown syntax while preserving readable Japanese', () => {
  const raw = [
    '# 見出しタイトル',
    '',
    'これは**とても大事**な説明です。[公式ドキュメント](https://example.com/docs)を見てね！',
    '![preview](https://example.com/img.png)',
    '詳しくは https://example.com/more?a=1&b=2 や www.example.org を確認してね。',
    '',
    '```ts',
    'const x = "コード内の日本語は読まない";',
    'console.log(x);',
    '```',
    '',
    '- 箇条書きの1つ目（`myVariable` と `設定画面`）',
    '> 引用メッセージです。',
  ].join('\n');

  const cleaned = preprocessTtsText(raw);
  assert.ok(!cleaned.includes('```'));
  assert.ok(!cleaned.includes('コード内の日本語は読まない'));
  assert.ok(!cleaned.includes('https://'));
  assert.ok(!cleaned.includes('www.example.org'));
  assert.ok(!cleaned.includes('myVariable'));
  assert.ok(!cleaned.includes('**'));
  assert.ok(!cleaned.includes('# '));
  assert.ok(cleaned.includes('見出しタイトル'));
  assert.ok(cleaned.includes('とても大事な説明です。'));
  assert.ok(cleaned.includes('公式ドキュメントを見てね！'));
  assert.ok(cleaned.includes('設定画面'));
  assert.ok(cleaned.includes('引用メッセージです。'));
});

test('preprocessTtsText safely caps long text at sentence boundaries within maxChars', () => {
  const unit = '今日はとても良い天気ですね。';
  const longText = unit.repeat(60); // > 700 chars
  const capped = preprocessTtsText(longText, DEFAULT_TTS_MAX_CHARS);
  assert.ok([...capped].length <= DEFAULT_TTS_MAX_CHARS);
  assert.ok(capped.endsWith('。'));
  assert.ok([...capped].length >= DEFAULT_TTS_MAX_CHARS - unit.length);
});

test('splitTtsSentences splits multi-sentence text cleanly and preserves quotes', () => {
  const sentences = splitTtsSentences('「行こう！」と言った。次の文です\n最後の文');
  assert.deepEqual(sentences, ['「行こう！」と言った。', '次の文です。', '最後の文。']);
});

test('prepareTtsInput gates on language=en and Japanese presence, and supports preview override', () => {
  // Japanese mode + Japanese text -> speakable
  const jaRes = prepareTtsInput('こんにちは！今日はいい天気ですね。', { language: 'ja' });
  assert.equal(jaRes.speakable, true);
  assert.deepEqual(jaRes.sentences, ['こんにちは！', '今日はいい天気ですね。']);

  // English mode -> skipped for normal chat replies
  const enModeRes = prepareTtsInput('こんにちは！今日はいい天気ですね。', { language: 'en' });
  assert.equal(enModeRes.speakable, false);
  assert.deepEqual(enModeRes.sentences, []);

  // English mode with ignoreLanguageCheck (Settings preview) -> speakable
  const previewRes = prepareTtsInput('こんにちは！音声のテストです。', {
    language: 'en',
    ignoreLanguageCheck: true,
  });
  assert.equal(previewRes.speakable, true);
  assert.equal(previewRes.sentences.length, 2);

  // Pure English or code-only reply in Japanese mode -> skipped (falls back to silent viseme)
  assert.equal(prepareTtsInput('Hello! Everything looks great.', { language: 'ja' }).speakable, false);
  assert.equal(
    prepareTtsInput('```js\nconst a = "日本語";\n```\nhttps://example.com', { language: 'ja' })
      .speakable,
    false
  );

  // Mixed English sentence + Japanese sentence -> only Japanese sentence kept
  const mixedRes = prepareTtsInput('Hello there! 今日はよろしくお願いします。', { language: 'ja' });
  assert.equal(mixedRes.speakable, true);
  assert.deepEqual(mixedRes.sentences, ['今日はよろしくお願いします。']);

  // Voice normalization helper
  assert.equal(normalizeTtsVoice('mio'), 'mio');
  assert.equal(normalizeTtsVoice('yamato'), 'yamato');
  assert.equal(normalizeTtsVoice('unknown'), 'mio');
});

test('PetInteractionController suppresses sleep during TTS playback and resets idle timer after TTS ends', () => {
  const ctrl = new PetInteractionController(0, () => 0.5);
  const fullSleepMs = (DEFAULT_SLEEP_DROWSY_START_SEC + SLEEP_FULL_OFFSET_SEC + 5) * 1000;

  // Start TTS playback before idle threshold
  ctrl.setTtsSpeaking(true, 1000);
  assert.equal(ctrl.isTtsSpeaking(), true);

  // Advance well past full sleep duration while TTS is speaking
  let now = 1000;
  while (now < fullSleepMs + 10_000) {
    now += 50;
    const working = createDefaultParams();
    ctrl.step(working, {
      dt: 0.05,
      nowMs: now,
      externalFaceActive: false,
      audioActive: true,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isCurrentlySleeping(), false);

  // Stop TTS playback -> idle timer refreshes, so pet stays awake right after playback finishes
  ctrl.setTtsSpeaking(false, now);
  assert.equal(ctrl.isTtsSpeaking(), false);
  for (let i = 0; i < 40; i++) {
    now += 50;
    const working = createDefaultParams();
    ctrl.step(working, {
      dt: 0.05,
      nowMs: now,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isCurrentlySleeping(), false);

  // After remaining idle past drowsy+full duration, pet falls asleep normally
  const targetSleepAt = now + (DEFAULT_SLEEP_DROWSY_START_SEC + SLEEP_FULL_OFFSET_SEC + 4) * 1000;
  while (now < targetSleepAt) {
    now += 50;
    const working = createDefaultParams();
    ctrl.step(working, {
      dt: 0.05,
      nowMs: now,
      externalFaceActive: false,
      audioActive: false,
      cursorFollowEnabled: true,
    });
  }
  assert.equal(ctrl.isCurrentlySleeping(), true);
});
