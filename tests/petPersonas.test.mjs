import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const personasModule = require('../electron/petPersonas.cjs');
const {
  DEFAULT_CHARACTER_KEY,
  DEFAULT_EMOTION,
  DEFAULT_LOCALE,
  DEFAULT_PRESET_ID,
  EMOTIONS,
  EMOTION_IDS,
  EMOTION_LABELS_JA,
  FORBIDDEN_CHARACTER_KEYS,
  LEGACY_PRESET_ID_MAP,
  MAX_APPEARANCE_LENGTH,
  MAX_CHARACTER_ID_LENGTH,
  MAX_CHARACTER_NAME_LENGTH,
  MAX_CUSTOM_INSTRUCTION_LENGTH,
  APPEARANCE_GENERATION_JSON_SCHEMA,
  PERSONA_PRESETS,
  PET_RESPONSE_JSON_SCHEMA,
  buildAppearanceGenerationPrompt,
  buildInitialTurnPrompt,
  buildPersonaInstruction,
  createDefaultPersonas,
  getAppearanceGenerationJsonSchema,
  getDefaultPresetId,
  getEmotionLabel,
  getEmotionLabels,
  getPersonaPresets,
  getResponseJsonSchema,
  isValidCharacterId,
  isValidEmotion,
  normalizeAppearance,
  normalizeCharacterId,
  normalizeCharacterName,
  normalizeCustomInstruction,
  normalizeEmotion,
  normalizePresetId,
  resolvePreset,
} = personasModule;

test('removes legacy fixed 3-character exports in favor of universal persona primitives', () => {
  assert.equal(personasModule.DEFAULT_CHARACTER_ID, undefined);
  assert.equal(personasModule.CHARACTER_PERSONAS, undefined);
  assert.equal(personasModule.SUPPORTED_CHARACTER_IDS, undefined);
  assert.equal(personasModule.isSupportedCharacterId, undefined);
  assert.equal(personasModule.getCharacterPersonaConfig, undefined);

  assert.equal(DEFAULT_CHARACTER_KEY, 'default');
  assert.equal(DEFAULT_PRESET_ID, 'friendly');
  assert.equal(DEFAULT_LOCALE, 'ja');
  assert.equal(MAX_CHARACTER_NAME_LENGTH, 80);
  assert.equal(MAX_CHARACTER_ID_LENGTH, 128);
  assert.deepEqual(
    Array.from(FORBIDDEN_CHARACTER_KEYS).sort(),
    ['__proto__', 'constructor', 'prototype']
  );
});

test('defines all 6 emotions with ja/en labels and Japanese compatibility helpers', () => {
  assert.deepEqual(EMOTION_IDS, ['neutral', 'happy', 'shy', 'surprised', 'troubled', 'smug']);
  assert.deepEqual(EMOTION_LABELS_JA, {
    neutral: 'ふつう',
    happy: 'うれしい',
    shy: '照れ',
    surprised: 'びっくり',
    troubled: '困った',
    smug: 'ドヤ',
  });
  const expectedEn = {
    neutral: 'Neutral',
    happy: 'Happy',
    shy: 'Shy',
    surprised: 'Surprised',
    troubled: 'Troubled',
    smug: 'Smug',
  };
  assert.equal(EMOTIONS.length, 6);
  assert.equal(DEFAULT_EMOTION, 'neutral');
  assert.equal(Object.isFrozen(EMOTIONS), true);
  assert.equal(Object.isFrozen(EMOTION_IDS), true);
  assert.equal(Object.isFrozen(EMOTION_LABELS_JA), true);

  for (const item of EMOTIONS) {
    assert.equal(Object.isFrozen(item), true);
    assert.equal(Object.isFrozen(item.labels), true);
    assert.equal(item.labels.ja, EMOTION_LABELS_JA[item.id]);
    assert.equal(item.labels.en, expectedEn[item.id]);
    assert.equal(isValidEmotion(item.id), true);
    assert.equal(normalizeEmotion(`  ${item.id}  `), item.id);
    assert.equal(getEmotionLabel(item.id), EMOTION_LABELS_JA[item.id]);
    assert.equal(getEmotionLabel(item.id, 'ja'), EMOTION_LABELS_JA[item.id]);
    assert.equal(getEmotionLabel(item.id, 'en'), expectedEn[item.id]);
    assert.equal(getEmotionLabel(item.id, 'en-US'), expectedEn[item.id]);
    assert.equal(getEmotionLabel(item.id, 'fr'), EMOTION_LABELS_JA[item.id]);
  }

  const labelsJa = getEmotionLabels('ja');
  const labelsEn = getEmotionLabels('en');
  assert.deepEqual(labelsJa, EMOTION_LABELS_JA);
  assert.deepEqual(labelsEn, expectedEn);
  assert.deepEqual(getEmotionLabels('fr'), EMOTION_LABELS_JA);
  labelsEn.happy = 'mutated';
  assert.equal(getEmotionLabels('en').happy, 'Happy');

  assert.equal(isValidEmotion('angry'), false);
  assert.equal(isValidEmotion(null), false);
  assert.equal(normalizeEmotion('angry'), 'neutral');
  assert.equal(normalizeEmotion('angry', 'happy'), 'happy');
  assert.equal(normalizeEmotion('angry', 'invalid-fallback'), 'neutral');
  assert.equal(getEmotionLabel('unknown'), 'ふつう');
  assert.equal(getEmotionLabel('unknown', 'en'), 'Neutral');
});

test('PET_RESPONSE_JSON_SCHEMA matches agy --json-schema requirements with English descriptions', () => {
  assert.equal(PET_RESPONSE_JSON_SCHEMA.type, 'object');
  assert.equal(PET_RESPONSE_JSON_SCHEMA.additionalProperties, false);
  assert.deepEqual(PET_RESPONSE_JSON_SCHEMA.required, ['reply', 'emotion']);

  const { reply, emotion, intensity } = PET_RESPONSE_JSON_SCHEMA.properties;
  assert.equal(reply.type, 'string');
  assert.equal(Object.prototype.hasOwnProperty.call(reply, 'minLength'), false);
  assert.equal(emotion.type, 'string');
  assert.deepEqual(emotion.enum, EMOTION_IDS);
  assert.equal(intensity.type, 'number');
  assert.equal(intensity.minimum, 0);
  assert.equal(intensity.maximum, 1);
  assert.equal(PET_RESPONSE_JSON_SCHEMA.required.includes('intensity'), false);

  const jaCharRe = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
  for (const field of [reply, emotion, intensity]) {
    assert.equal(typeof field.description, 'string');
    assert.ok(field.description.trim().length > 0);
    assert.doesNotMatch(field.description, jaCharRe);
  }

  const cloned = getResponseJsonSchema();
  assert.deepEqual(cloned, PET_RESPONSE_JSON_SCHEMA);
  cloned.properties.emotion.enum.push('mutated');
  assert.deepEqual(PET_RESPONSE_JSON_SCHEMA.properties.emotion.enum, EMOTION_IDS);
});

test('defines 5 character-agnostic universal presets with ja/en localized structure and defensive copies', () => {
  assert.equal(Object.isFrozen(PERSONA_PRESETS), true);
  assert.deepEqual(
    PERSONA_PRESETS.map((p) => p.id),
    ['friendly', 'polite', 'tsundere', 'cool', 'playful']
  );
  assert.equal(getDefaultPresetId(), 'friendly');

  const forbiddenTerms =
    /(猫耳|ねこみみ|サイバー|クジラ|メイド|語核|ディーシー|nekomimi|cat\s*ear|cyber|whale|maid|langcore|dafeiyu)/i;

  for (const preset of PERSONA_PRESETS) {
    assert.equal(Object.isFrozen(preset), true);
    assert.equal(Object.isFrozen(preset.labels), true);
    assert.equal(Object.isFrozen(preset.descriptions), true);
    assert.equal(Object.isFrozen(preset.prompts), true);
    for (const loc of ['ja', 'en']) {
      assert.ok(preset.labels[loc].trim().length > 0);
      assert.ok(preset.descriptions[loc].trim().length > 0);
      assert.ok(preset.prompts[loc].trim().length > 0);
      assert.doesNotMatch(preset.labels[loc], forbiddenTerms);
      assert.doesNotMatch(preset.descriptions[loc], forbiddenTerms);
      assert.doesNotMatch(preset.prompts[loc], forbiddenTerms);
    }
  }

  const localizedJa = getPersonaPresets('ja');
  const localizedEn = getPersonaPresets('en');
  assert.equal(localizedJa.length, 5);
  assert.equal(localizedEn.length, 5);
  assert.notDeepEqual(localizedEn, localizedJa);
  assert.equal(localizedEn[0].label, 'Friendly Companion');
  localizedJa[0].label = 'mutated';
  assert.notEqual(getPersonaPresets('ja')[0].label, 'mutated');
  // Unknown locale safely falls back to ja
  assert.deepEqual(getPersonaPresets('fr'), getPersonaPresets('ja'));
});

test('normalizePresetId and resolvePreset migrate legacy preset IDs and fall back to friendly', () => {
  assert.deepEqual(LEGACY_PRESET_ID_MAP, {
    cyber_buddy: 'friendly',
    genki: 'playful',
    whale_maid: 'polite',
    deepthink: 'cool',
  });

  // Current universal presets
  assert.equal(normalizePresetId('friendly'), 'friendly');
  assert.equal(normalizePresetId('  polite  '), 'polite');
  assert.equal(normalizePresetId('tsundere'), 'tsundere');
  assert.equal(normalizePresetId('cool'), 'cool');
  assert.equal(normalizePresetId('playful'), 'playful');

  // Legacy migration
  assert.equal(normalizePresetId('cyber_buddy'), 'friendly');
  assert.equal(normalizePresetId('  genki  '), 'playful');
  assert.equal(normalizePresetId('whale_maid'), 'polite');
  assert.equal(normalizePresetId('deepthink'), 'cool');

  // Unknown / invalid fallback
  assert.equal(normalizePresetId('unknown-preset'), 'friendly');
  assert.equal(normalizePresetId(''), 'friendly');
  assert.equal(normalizePresetId(null), 'friendly');
  assert.equal(normalizePresetId(123), 'friendly');

  assert.equal(resolvePreset('deepthink').id, 'cool');
  assert.equal(resolvePreset('whale_maid').id, 'polite');
  assert.equal(resolvePreset('invalid').id, 'friendly');
  assert.ok(resolvePreset('tsundere').label.includes('ツンデレ'));
});

test('isValidCharacterId, normalizeCharacterId, and normalizeCharacterName enforce safety and limits', () => {
  assert.equal(isValidCharacterId('avatar-01'), true);
  assert.equal(isValidCharacterId('custom_pack.v2'), true);
  assert.equal(isValidCharacterId('a'.repeat(128)), true);
  assert.equal(isValidCharacterId('a'.repeat(129)), false);
  assert.equal(isValidCharacterId(''), false);
  assert.equal(isValidCharacterId('   '), false);
  assert.equal(isValidCharacterId(' avatar '), false);
  assert.equal(isValidCharacterId('bad\nid'), false);
  assert.equal(isValidCharacterId('bad\x00id'), false);
  assert.equal(isValidCharacterId('__proto__'), false);
  assert.equal(isValidCharacterId('constructor'), false);
  assert.equal(isValidCharacterId('prototype'), false);
  assert.equal(isValidCharacterId(null), false);

  assert.equal(normalizeCharacterId('  avatar-01  '), 'avatar-01');
  assert.equal(normalizeCharacterId('__proto__'), null);
  assert.equal(normalizeCharacterId('constructor'), null);
  assert.equal(normalizeCharacterId('prototype'), null);
  assert.equal(normalizeCharacterId('   '), null);
  assert.equal(normalizeCharacterId('line1\nline2'), null);
  assert.equal(normalizeCharacterId('a'.repeat(129)), null);
  assert.equal(normalizeCharacterId(42), null);

  assert.equal(normalizeCharacterName('  アリス\r\nボブ\tちゃん  '), 'アリス ボブ ちゃん');
  assert.equal(normalizeCharacterName('  \x07\x1F  '), '');
  assert.equal(normalizeCharacterName(null), '');
  assert.equal(normalizeCharacterName(999), '');

  const longName = 'あ'.repeat(95);
  assert.equal(Array.from(normalizeCharacterName(longName)).length, 80);
  const emojiName = '🌟'.repeat(90);
  assert.equal(Array.from(normalizeCharacterName(emojiName)).length, 80);
});

test('normalizeCustomInstruction trims, normalizes newlines, and truncates at 500 Unicode chars', () => {
  assert.equal(MAX_CUSTOM_INSTRUCTION_LENGTH, 500);
  assert.equal(normalizeCustomInstruction(null), '');
  assert.equal(normalizeCustomInstruction(123), '');
  assert.equal(normalizeCustomInstruction({}), '');
  assert.equal(normalizeCustomInstruction('   \r\n  '), '');
  assert.equal(normalizeCustomInstruction('  語尾は短く\r\n箇条書き歓迎  '), '語尾は短く\n箇条書き歓迎');

  const overLimit = 'あ'.repeat(620);
  const truncated = normalizeCustomInstruction(overLimit);
  assert.equal(Array.from(truncated).length, 500);
  assert.equal(truncated, 'あ'.repeat(500));

  const emojiOverLimit = '🌟'.repeat(510);
  const truncatedEmoji = normalizeCustomInstruction(emojiOverLimit);
  assert.equal(Array.from(truncatedEmoji).length, 500);
});

test('createDefaultPersonas returns a fresh empty object', () => {
  const defaults = createDefaultPersonas();
  assert.deepEqual(defaults, {});
  defaults.custom = { presetId: 'cool', customInstruction: '' };
  assert.deepEqual(createDefaultPersonas(), {});
});

test('buildPersonaInstruction and buildInitialTurnPrompt handle named and unnamed characters cleanly', () => {
  const namedInstruction = buildPersonaInstruction({
    characterName: 'カスタム相棒\nテスト',
    presetId: 'tsundere',
    customInstruction: '   ',
  });
  assert.ok(
    namedInstruction.includes('あなたはデスクトップマスコット「カスタム相棒 テスト」としてユーザーと会話します。')
  );
  assert.match(namedInstruction, /ツンデレ/);
  assert.doesNotMatch(namedInstruction, /\[追加の指示\]/);
  for (const item of EMOTIONS) {
    assert.ok(namedInstruction.includes(item.id));
    assert.ok(namedInstruction.includes(item.labels.ja));
  }

  const unnamedInstruction = buildPersonaInstruction({
    characterName: '   \r\n  ',
    presetId: 'cool',
    customInstruction: '回答は3行以内でお願い',
  });
  assert.ok(unnamedInstruction.includes('あなたはデスクトップマスコットとしてユーザーと会話します。'));
  assert.equal(unnamedInstruction.includes('「」'), false);
  assert.match(unnamedInstruction, /クール・簡潔/);
  assert.match(unnamedInstruction, /\[追加の指示\]\n回答は3行以内でお願い/);

  const initialPrompt = buildInitialTurnPrompt({
    characterName: 'テストキャラ',
    presetId: 'deepthink', // legacy preset migrates to cool
    customInstruction: '箇条書きで答えて',
    userMessage: '今日の予定を整理して',
  });
  assert.ok(
    initialPrompt.includes('あなたはデスクトップマスコット「テストキャラ」としてユーザーと会話します。')
  );
  assert.match(initialPrompt, /クール・簡潔/);
  assert.match(initialPrompt, /\[追加の指示\]\n箇条書きで答えて/);
  assert.match(initialPrompt, /\[ユーザーの発言\]\n今日の予定を整理して$/);

  const fallbackPrompt = buildInitialTurnPrompt({
    characterName: null,
    presetId: 'missing',
    customInstruction: null,
    userMessage: null,
  });
  assert.ok(fallbackPrompt.includes('あなたはデスクトップマスコットとしてユーザーと会話します。'));
  assert.match(fallbackPrompt, /親しみやすい相棒/);
  assert.match(fallbackPrompt, /基本は日本語で返答しつつ、ユーザーが別言語で話しかけた場合はユーザーの入力言語に合わせて返答/);
  assert.match(fallbackPrompt, /\[ユーザーの発言\]\n$/);

  // English persona instruction & initial turn prompt
  const enNamed = buildPersonaInstruction({
    characterName: 'Alpha\nPartner',
    presetId: 'cool',
    customInstruction: 'Answer in bullet points.',
    locale: 'en',
  });
  assert.ok(enNamed.includes('[Character Settings]'));
  assert.ok(enNamed.includes('You are conversing with the user as the desktop mascot "Alpha Partner".'));
  assert.ok(enNamed.includes('Cool & Concise'));
  assert.ok(enNamed.includes('[Additional Instructions]\nAnswer in bullet points.'));
  assert.ok(enNamed.includes('[Response Rules]'));
  assert.match(enNamed, /Respond in English by default, and if the user addresses you in another language, reply in the user's input language/);
  for (const item of EMOTIONS) {
    assert.ok(enNamed.includes(`${item.id} (${item.labels.en})`));
  }

  const enUnnamedPrompt = buildInitialTurnPrompt({
    characterName: '   ',
    presetId: 'playful',
    customInstruction: '',
    locale: 'en',
    userMessage: 'Plan my day',
  });
  assert.ok(enUnnamedPrompt.includes('You are conversing with the user as a desktop mascot.'));
  assert.equal(enUnnamedPrompt.includes('[Additional Instructions]'), false);
  assert.equal(enUnnamedPrompt.includes('[My Appearance]'), false);
  assert.match(enUnnamedPrompt, /Playful & Casual/);
  assert.match(enUnnamedPrompt, /\[User Message\]\nPlan my day$/);
});

test('appearance normalization, prompt injection order, control guidance, and generation template work cleanly', () => {
  assert.equal(MAX_APPEARANCE_LENGTH, 300);
  assert.equal(normalizeAppearance(null), '');
  assert.equal(normalizeAppearance(42), '');
  assert.equal(normalizeAppearance('   \r\n  '), '');
  assert.equal(
    normalizeAppearance('  - 髪型・髪色：黒髪\r\n- 目：金と青のオッドアイ  '),
    '- 髪型・髪色：黒髪\n- 目：金と青のオッドアイ'
  );
  const longAppearance = 'あ'.repeat(350);
  assert.equal(Array.from(normalizeAppearance(longAppearance)).length, 300);

  // Japanese prompt: 【自分の容姿】 appears after [キャラクター設定] and before [追加の指示]
  const sampleAppearance = [
    '- 髪型・髪色：銀髪のボブカット',
    '- 目：右が赤・左が青のオッドアイ',
    '- 服装：黒いセーラー服に青いリボン',
    '- 特徴パーツ：白い猫耳と長い尻尾',
  ].join('\n');

  const jaInstruction = buildPersonaInstruction({
    characterName: 'ルナ',
    presetId: 'friendly',
    appearance: sampleAppearance,
    customInstruction: '今日は眼鏡をかけていることにしてください。',
    locale: 'ja',
  });
  const charIdx = jaInstruction.indexOf('[キャラクター設定]');
  const appIdx = jaInstruction.indexOf('【自分の容姿】');
  const extraIdx = jaInstruction.indexOf('[追加の指示]');
  const rulesIdx = jaInstruction.indexOf('[応答ルール]');
  assert.ok(charIdx >= 0 && appIdx > charIdx && extraIdx > appIdx && rulesIdx > extraIdx);
  assert.ok(jaInstruction.includes(sampleAppearance));
  assert.match(jaInstruction, /前提知識として把握/);
  assert.match(jaInstruction, /\[追加の指示\]に見た目に関する上書き・補足がある場合はそちらを優先/);

  // Without appearance -> section omitted cleanly
  const jaNoAppearance = buildPersonaInstruction({
    characterName: 'ルナ',
    presetId: 'friendly',
    appearance: '   ',
    locale: 'ja',
  });
  assert.equal(jaNoAppearance.includes('【自分の容姿】'), false);

  // English prompt: [My Appearance] appears after [Character Settings] and before [Additional Instructions]
  const enInstruction = buildPersonaInstruction({
    characterName: 'Luna',
    presetId: 'cool',
    appearance: '- Hair: Silver bob\n- Eyes: Heterochromia (red & blue)',
    customInstruction: 'Mention wearing glasses if asked.',
    locale: 'en',
  });
  const enCharIdx = enInstruction.indexOf('[Character Settings]');
  const enAppIdx = enInstruction.indexOf('[My Appearance]');
  const enExtraIdx = enInstruction.indexOf('[Additional Instructions]');
  const enRulesIdx = enInstruction.indexOf('[Response Rules]');
  assert.ok(enCharIdx >= 0 && enAppIdx > enCharIdx && enExtraIdx > enAppIdx && enRulesIdx > enExtraIdx);
  assert.match(enInstruction, /background knowledge/i);
  assert.match(enInstruction, /prioritize \[Additional Instructions\]/i);

  // Appearance generation schema & prompt
  assert.equal(APPEARANCE_GENERATION_JSON_SCHEMA.type, 'object');
  assert.deepEqual(APPEARANCE_GENERATION_JSON_SCHEMA.required, ['appearance']);
  const schemaClone = getAppearanceGenerationJsonSchema();
  assert.deepEqual(schemaClone, APPEARANCE_GENERATION_JSON_SCHEMA);
  schemaClone.required.push('mutated');
  assert.deepEqual(APPEARANCE_GENERATION_JSON_SCHEMA.required, ['appearance']);

  const jaGenPrompt = buildAppearanceGenerationPrompt({
    imageRelativePath: './.tmp/master.png',
    characterName: 'ルナ',
    locale: 'ja',
  });
  assert.ok(jaGenPrompt.includes('./.tmp/master.png'));
  assert.ok(jaGenPrompt.includes('150〜200文字以内'));
  assert.ok(jaGenPrompt.includes('箇条書き3〜5行'));
  assert.ok(jaGenPrompt.includes('髪型・髪色'));
  assert.ok(jaGenPrompt.includes('特徴パーツ'));

  const enGenPrompt = buildAppearanceGenerationPrompt({
    imageRelativePath: './.tmp/master.png',
    characterName: 'Luna',
    locale: 'en',
  });
  assert.ok(enGenPrompt.includes('./.tmp/master.png'));
  assert.ok(enGenPrompt.includes('Hair:'));
  assert.ok(enGenPrompt.includes('Distinctive features:'));
});
