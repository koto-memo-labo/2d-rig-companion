import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TTS_MAX_CHARS,
  containsJapanese,
  isValidTtsVoice,
  normalizeTtsVoice,
  prepareTtsInput,
  preprocessTtsText,
  splitTtsSentences,
} from '../src/engine/petTtsText.ts';
import {
  MAX_TTS_TOTAL_FRAMES,
  adjustTtsDurations,
  buildPhonemeVisemeTimeline,
} from '../src/engine/petTtsTiming.ts';
import { findSegmentAt } from '../src/engine/viseme.ts';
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

  // Voice validation & normalization helpers
  assert.equal(isValidTtsVoice('mio'), true);
  assert.equal(isValidTtsVoice('yamato'), true);
  assert.equal(isValidTtsVoice('maid-k2-3481'), true);
  assert.equal(isValidTtsVoice('unknown'), false);
  assert.equal(normalizeTtsVoice('mio'), 'mio');
  assert.equal(normalizeTtsVoice('yamato'), 'yamato');
  assert.equal(normalizeTtsVoice('maid-k2-3481'), 'maid-k2-3481');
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

test('adjustTtsDurations equalizes laugh beats, tames final laugh vowel, and protects consonant/vowel floors', () => {
  // Leading laugh: あはは、そうだね。
  const ahahaSymbols = ['<bos>', 'a', 'h', 'a', 'h', 'a', '_', 's', 'o', 'o', 'd', 'a', 'n', 'e', '_', '<eos>'];
  const ahahaFrames = [12, 9, 2, 12, 3, 30, 30, 6, 12, 8, 2, 11, 2, 22, 0, 27];
  const ahahaOut = adjustTtsDurations({
    sentence: 'あはは、そうだね。',
    symbols: ahahaSymbols,
    frames: ahahaFrames,
  });
  assert.equal(ahahaOut.length, ahahaFrames.length);
  assert.ok(ahahaOut.every((n) => Number.isInteger(n) && n >= 0));
  // Consonant `h` must never collapse below 2
  assert.ok(ahahaOut[2] >= 2);
  assert.ok(ahahaOut[4] >= 2);
  // Final laugh vowel (`a:30`) is significantly tamed while staying >= 4
  assert.ok(ahahaOut[5] < ahahaFrames[5]);
  assert.ok(ahahaOut[5] >= 4);
  // Non-laugh clause (`そうだね`) and 0-frame final `_` stay untouched
  assert.deepEqual(ahahaOut.slice(7), ahahaFrames.slice(7));

  // Leading laugh: えへへ、ほめられちゃった。
  const eheheSymbols = ['<bos>', 'e', 'h', 'e', 'h', 'e', '_', 'h', 'o', 'm', 'e', '_', '<eos>'];
  const eheheFrames = [4, 8, 2, 12, 2, 24, 34, 3, 10, 2, 10, 0, 24];
  const eheheOut = adjustTtsDurations({
    sentence: 'えへへ、ほめられちゃった。',
    symbols: eheheSymbols,
    frames: eheheFrames,
  });
  assert.equal(eheheOut[2], 2);
  assert.equal(eheheOut[4], 2);
  assert.ok(eheheOut[5] < eheheFrames[5] && eheheOut[5] >= 4);
  assert.equal(eheheOut[11], 0);

  // Laugh with devoiced vowel `U`, internal `<sp>:0`, and `cl`: ふふっ、内緒だよ。
  const fufuSymbols = ['<bos>', 'f', 'U', '<sp>', 'f', 'u', 'cl', '_', 'n', 'a', 'i', 'sh', 'o', '_', '<eos>'];
  const fufuFrames = [6, 2, 7, 0, 2, 13, 15, 32, 4, 13, 11, 2, 11, 0, 23];
  const fufuOut = adjustTtsDurations({
    sentence: 'ふふっ、内緒だよ。',
    symbols: fufuSymbols,
    frames: fufuFrames,
  });
  assert.equal(fufuOut[1], 2); // consonant f protected
  assert.equal(fufuOut[3], 0); // <sp>:0 preserved
  assert.equal(fufuOut[4], 2); // consonant f protected
  assert.ok(fufuOut[5] < fufuFrames[5] && fufuOut[5] >= 4); // final laugh vowel tamed
  assert.ok(fufuOut[6] < fufuFrames[6] && fufuOut[6] >= 2); // cl tightened safely
  assert.deepEqual(fufuOut.slice(8), fufuFrames.slice(8)); // following clause untouched

  // Trailing laugh clause: それは面白いね、あはは！
  const tailSymbols = ['<bos>', 's', 'o', 'r', 'e', '_', 'a', 'h', 'a', 'h', 'a', '!', '<eos>'];
  const tailFrames = [16, 7, 9, 2, 11, 40, 16, 2, 13, 2, 24, 0, 7];
  const tailOut = adjustTtsDurations({
    sentence: 'それは面白いね、あはは！',
    symbols: tailSymbols,
    frames: tailFrames,
  });
  // First clause untouched
  assert.deepEqual(tailOut.slice(0, 6), tailFrames.slice(0, 6));
  // Trailing laugh adjusted, consonants >= 2, !:0 preserved
  assert.equal(tailOut[7], 2);
  assert.equal(tailOut[9], 2);
  assert.ok(tailOut[10] < tailFrames[10] && tailOut[10] >= 4);
  assert.equal(tailOut[11], 0);
});

test('adjustTtsDurations does not false-trigger on non-laugh words containing similar syllables', () => {
  const cases = [
    {
      sentence: '母は元気です。',
      symbols: ['<bos>', 'h', 'a', 'h', 'a', 'w', 'a', '_', 'g', 'e', 'N', 'k', 'i', 'd', 'e', 's', 'U', '_', '<eos>'],
      frames: [10, 2, 10, 2, 11, 2, 14, 20, 2, 10, 7, 2, 9, 2, 10, 2, 9, 0, 20],
    },
    {
      sentence: '皮膚科に行く。',
      symbols: ['<bos>', 'h', 'i', 'f', 'u', 'k', 'a', 'n', 'i', 'i', 'k', 'u', '_', '<eos>'],
      frames: [8, 2, 8, 2, 10, 2, 11, 2, 9, 8, 2, 18, 0, 18],
    },
    {
      sentence: '夫婦で旅行する。',
      symbols: ['<bos>', 'f', 'u', 'u', 'f', 'u', 'd', 'e', '_', 'r', 'y', 'o', 'k', 'o', 'o', '_', '<eos>'],
      frames: [8, 2, 10, 8, 2, 12, 2, 11, 18, 2, 2, 10, 2, 10, 16, 0, 18],
    },
    {
      sentence: 'ははは元気です。',
      symbols: ['<bos>', 'h', 'a', 'h', 'a', 'w', 'a', '<sp>', 'g', 'e', 'N', 'k', 'i', '_', '<eos>'],
      frames: [10, 2, 9, 2, 10, 2, 12, 0, 2, 10, 7, 2, 18, 0, 20],
    },
  ];

  for (const tc of cases) {
    const out = adjustTtsDurations(tc, { emotion: 'neutral' });
    assert.deepEqual(out, tc.frames, `unexpected change for "${tc.sentence}"`);
  }
});

test('adjustTtsDurations applies 6 emotions with intensity scaling and protects floors', () => {
  const base = {
    sentence: 'こんにちは、いい天気ですね。',
    symbols: ['<bos>', 'k', 'o', 'N', 'n', 'i', 'ch', 'i', 'w', 'a', '_', 't', 'e', 'N', 'k', 'i', 'n', 'e', '_', '<eos>'],
    frames: [12, 2, 10, 7, 2, 12, 2, 9, 2, 22, 25, 2, 11, 8, 2, 8, 2, 24, 0, 20],
  };
  const pauseIdx = 10; // _:25
  const finalVowelIdx = 17; // e:24
  const zeroPauseIdx = 18; // _:0

  // neutral & intensity=0 -> untouched
  assert.deepEqual(adjustTtsDurations(base, { emotion: 'neutral', intensity: 1.0 }), base.frames);
  assert.deepEqual(adjustTtsDurations(base, { emotion: 'happy', intensity: 0 }), base.frames);

  // happy -> shorter pause & slightly shorter final vowel
  const happyFull = adjustTtsDurations(base, { emotion: 'happy', intensity: 1.0 });
  const happyHalf = adjustTtsDurations(base, { emotion: 'happy', intensity: 0.5 });
  assert.ok(happyFull[pauseIdx] < happyHalf[pauseIdx] && happyHalf[pauseIdx] < base.frames[pauseIdx]);
  assert.ok(happyFull[finalVowelIdx] < base.frames[finalVowelIdx]);
  assert.equal(happyFull[zeroPauseIdx], 0);

  // surprised -> shorter <bos>, shorter pause, shorter final vowel
  const surprised = adjustTtsDurations(base, { emotion: 'surprised', intensity: 1.0 });
  assert.ok(surprised[0] < base.frames[0]);
  assert.ok(surprised[pauseIdx] < base.frames[pauseIdx]);
  assert.ok(surprised[finalVowelIdx] < base.frames[finalVowelIdx]);

  // shy -> longer pause & slightly longer final vowel
  const shy = adjustTtsDurations(base, { emotion: 'shy', intensity: 1.0 });
  assert.ok(shy[pauseIdx] > base.frames[pauseIdx]);
  assert.ok(shy[finalVowelIdx] > base.frames[finalVowelIdx]);

  // troubled -> longer pause & longer final vowel (stronger than shy)
  const troubled = adjustTtsDurations(base, { emotion: 'troubled', intensity: 1.0 });
  assert.ok(troubled[pauseIdx] >= shy[pauseIdx] && troubled[pauseIdx] > base.frames[pauseIdx]);
  assert.ok(troubled[finalVowelIdx] >= shy[finalVowelIdx] && troubled[finalVowelIdx] > base.frames[finalVowelIdx]);

  // smug -> longer pause, unchanged final vowel
  const smug = adjustTtsDurations(base, { emotion: 'smug', intensity: 1.0 });
  assert.ok(smug[pauseIdx] > base.frames[pauseIdx]);
  assert.equal(smug[finalVowelIdx], base.frames[finalVowelIdx]);

  // intensity=null uses default (0.85)
  assert.deepEqual(
    adjustTtsDurations(base, { emotion: 'shy', intensity: null }),
    adjustTtsDurations(base, { emotion: 'shy', intensity: 0.85 })
  );

  // High-speed short-frame floor protection (pause >= 8, vowel >= 4)
  const fastTiming = {
    sentence: 'えっ、うん。',
    symbols: ['<bos>', 'e', 'cl', '_', 'u', 'N', '_', '<eos>'],
    frames: [3, 4, 2, 9, 4, 4, 0, 6],
  };
  const fastSurprised = adjustTtsDurations(fastTiming, { emotion: 'surprised', intensity: 1.0 });
  assert.ok(fastSurprised[3] >= 8); // pause protected at >= 8
  assert.ok(fastSurprised[4] >= 4); // final vowel protected at >= 4
  assert.equal(fastSurprised[6], 0); // 0 preserved
});

test('adjustTtsDurations bypasses all changes when isPreview is true', () => {
  const timing = {
    sentence: 'えへへ、こんにちは！',
    symbols: ['<bos>', 'e', 'h', 'e', 'h', 'e', '_', 'k', 'o', 'N', 'n', 'i', 'ch', 'i', 'w', 'a', '!', '<eos>'],
    frames: [8, 8, 2, 12, 2, 24, 30, 2, 10, 7, 2, 10, 2, 8, 2, 22, 0, 20],
  };
  const out = adjustTtsDurations(timing, {
    emotion: 'troubled',
    intensity: 1.0,
    isPreview: true,
  });
  assert.deepEqual(out, timing.frames);
});

test('adjustTtsDurations clamps total frames to <= MAX_TTS_TOTAL_FRAMES while preserving zeros and integer counts', () => {
  // Construct a long utterance with many pauses that would exceed 2950 when lengthened by troubled emotion
  const symbols = ['<bos>'];
  const frames = [20];
  for (let i = 0; i < 60; i++) {
    symbols.push('k', 'a', '_', '<sp>');
    frames.push(4, 20, 24, 0);
  }
  symbols.push('_', '<eos>');
  frames.push(0, 20);
  // Original sum = 20 + 60 * 48 + 20 = 2920; troubled pause lengthening (+32%) pushes it well past 2950
  const out = adjustTtsDurations(
    { sentence: '長い文テスト。', symbols, frames },
    { emotion: 'troubled', intensity: 1.0 }
  );
  const sum = out.reduce((acc, n) => acc + n, 0);
  assert.equal(out.length, frames.length);
  assert.ok(sum <= MAX_TTS_TOTAL_FRAMES, `expected total frames <= ${MAX_TTS_TOTAL_FRAMES}, got ${sum}`);
  assert.ok(sum > 0);
  for (let i = 0; i < frames.length; i++) {
    assert.ok(Number.isInteger(out[i]));
    if (frames[i] === 0) {
      assert.equal(out[i], 0);
    } else {
      assert.ok(out[i] >= 1);
    }
  }
});

test('buildPhonemeVisemeTimeline maps vowels/devoiced vowels/consonants/pauses, skips 0 frames, and merges adjacent visemes', () => {
  const frameMs = 10;
  const tl = buildPhonemeVisemeTimeline({
    symbols: ['<bos>', 'k', 'o', 'o', 'N', 's', 'U', '<sp>', 't', 'a', 'A', 'i', 'I', 'e', 'E', 'O', 'cl', '_', '<eos>'],
    frames: [5, 2, 10, 8, 6, 3, 7, 0, 2, 9, 4, 6, 3, 5, 2, 8, 5, 0, 10],
    frameMs,
  });
  assert.ok(tl !== null);

  // Expected merged sequence:
  // REST: <bos>(5) + k(2) = 70ms
  // O: o(10) + o(8) = 180ms
  // REST: N(6) + s(3) = 90ms
  // U: U(7) = 70ms
  // REST: <sp>(0 skipped) + t(2) = 20ms
  // A: a(9) + A(4) = 130ms
  // I: i(6) + I(3) = 90ms
  // E: e(5) + E(2) = 70ms
  // O: O(8) = 80ms
  // REST: cl(5) + _(0 skipped) + <eos>(10) = 150ms
  assert.deepEqual(
    tl.segments.map((s) => [s.viseme, s.startMs, s.durMs]),
    [
      ['REST', 0, 70],
      ['O', 70, 180],
      ['REST', 250, 90],
      ['U', 340, 70],
      ['REST', 410, 20],
      ['A', 430, 130],
      ['I', 560, 90],
      ['E', 650, 70],
      ['O', 720, 80],
      ['REST', 800, 150],
    ]
  );
  assert.equal(tl.totalMs, 950);

  // Works seamlessly with existing viseme lookup
  assert.equal(findSegmentAt(tl, 0)?.viseme, 'REST');
  assert.equal(findSegmentAt(tl, 100)?.viseme, 'O');
  assert.equal(findSegmentAt(tl, 360)?.viseme, 'U');
  assert.equal(findSegmentAt(tl, 450)?.viseme, 'A');
  assert.equal(findSegmentAt(tl, 900)?.viseme, 'REST');
});

test('buildPhonemeVisemeTimeline returns null for empty or invalid timing inputs', () => {
  assert.equal(buildPhonemeVisemeTimeline(null), null);
  assert.equal(buildPhonemeVisemeTimeline(undefined), null);
  assert.equal(buildPhonemeVisemeTimeline({ symbols: [], frames: [], frameMs: 10.67 }), null);
  assert.equal(buildPhonemeVisemeTimeline({ symbols: ['a'], frames: [5, 5], frameMs: 10.67 }), null);
  assert.equal(buildPhonemeVisemeTimeline({ symbols: ['a'], frames: [5], frameMs: 0 }), null);
  assert.equal(buildPhonemeVisemeTimeline({ symbols: ['a'], frames: [5], frameMs: -1 }), null);
  assert.equal(buildPhonemeVisemeTimeline({ symbols: ['a'], frames: [5], frameMs: Number.NaN }), null);
  assert.equal(buildPhonemeVisemeTimeline({ symbols: ['<sp>', '_'], frames: [0, 0], frameMs: 10.67 }), null);
});
