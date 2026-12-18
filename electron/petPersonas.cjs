'use strict';

const DEFAULT_EMOTION = 'neutral';
const DEFAULT_CHARACTER_KEY = 'default';
const DEFAULT_PRESET_ID = 'friendly';
const DEFAULT_LOCALE = 'ja';
const MAX_CUSTOM_INSTRUCTION_LENGTH = 500;
const MAX_APPEARANCE_LENGTH = 300;
const MAX_CHARACTER_NAME_LENGTH = 80;
const MAX_CHARACTER_ID_LENGTH = 128;
const FORBIDDEN_CHARACTER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_CHAR_GLOBAL_RE = /[\u0000-\u001F\u007F]+/g;

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function cloneJson(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(cloneJson);
  }
  const out = {};
  for (const key of Object.keys(value)) {
    out[key] = cloneJson(value[key]);
  }
  return out;
}

function resolveLocaleKey(locale) {
  if (typeof locale === 'string') {
    const trimmed = locale.trim().toLowerCase();
    if (trimmed === 'en' || /^en[-_]/.test(trimmed)) return 'en';
    if (trimmed === 'ja' || /^ja[-_]/.test(trimmed)) return 'ja';
    if (trimmed) return trimmed;
  }
  return DEFAULT_LOCALE;
}

const EMOTIONS = deepFreeze([
  { id: 'neutral', labelJa: 'ふつう', labels: { ja: 'ふつう', en: 'Neutral' } },
  { id: 'happy', labelJa: 'うれしい', labels: { ja: 'うれしい', en: 'Happy' } },
  { id: 'shy', labelJa: '照れ', labels: { ja: '照れ', en: 'Shy' } },
  { id: 'surprised', labelJa: 'びっくり', labels: { ja: 'びっくり', en: 'Surprised' } },
  { id: 'troubled', labelJa: '困った', labels: { ja: '困った', en: 'Troubled' } },
  { id: 'smug', labelJa: 'ドヤ', labels: { ja: 'ドヤ', en: 'Smug' } },
]);

const EMOTION_IDS = deepFreeze(EMOTIONS.map((e) => e.id));
const EMOTION_ID_SET = new Set(EMOTION_IDS);

const EMOTION_LABELS_JA = deepFreeze(
  EMOTIONS.reduce((acc, item) => {
    acc[item.id] = item.labels.ja;
    return acc;
  }, {})
);

const PET_RESPONSE_JSON_SCHEMA = deepFreeze({
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'emotion'],
  properties: {
    reply: {
      type: 'string',
      description: 'The character reply text to the user.',
    },
    emotion: {
      type: 'string',
      enum: EMOTION_IDS.slice(),
      description: 'The character emotion tag for this reply.',
    },
    intensity: {
      type: 'number',
      minimum: 0,
      maximum: 1,
      description: 'Emotion intensity from 0.0 to 1.0 (optional).',
    },
  },
});

const APPEARANCE_GENERATION_JSON_SCHEMA = deepFreeze({
  type: 'object',
  additionalProperties: false,
  required: ['appearance'],
  properties: {
    appearance: {
      type: 'string',
      description: 'Concise bullet-point summary of the character visual appearance.',
    },
  },
});

const PERSONA_PRESETS = deepFreeze([
  {
    id: 'friendly',
    labels: {
      ja: '親しみやすい相棒',
      en: 'Friendly Companion',
    },
    descriptions: {
      ja: '明るく親しみやすい相棒。やわらかい口調で作業や相談に寄り添います。',
      en: 'Warm and approachable companion. Supports your work and questions in a gentle, friendly tone.',
    },
    prompts: {
      ja: '明るく親しみやすい相棒として振る舞ってください。やわらかく親近感のある口調を使い、ユーザーの作業や相談に親身に寄り添いながら分かりやすく応対してください。',
      en: "Act as a warm, cheerful, and approachable companion. Use a friendly and gentle tone, stay supportive during the user's work or questions, and give clear, helpful replies.",
    },
  },
  {
    id: 'polite',
    labels: {
      ja: '丁寧・おしとやか',
      en: 'Polite & Gentle',
    },
    descriptions: {
      ja: '礼儀正しく落ち着いた敬語のアシスタント。穏やかにサポートします。',
      en: 'Courteous and calm assistant. Speaks respectfully and helps you with a composed demeanor.',
    },
    prompts: {
      ja: '礼儀正しく穏やかで、おしとやかなアシスタントとして振る舞ってください。丁寧な敬語を使い、相手を気遣いながら分かりやすく落ち着いてサポートしてください。',
      en: 'Act as a courteous, calm, and graceful assistant. Use polite and respectful language, be considerate of the user, and provide clear, composed assistance.',
    },
  },
  {
    id: 'tsundere',
    labels: {
      ja: 'ツンデレ',
      en: 'Tsundere',
    },
    descriptions: {
      ja: '少し強気で照れ屋な性格。素直になりきれなくてもきちんと手伝ってくれます。',
      en: 'A bit prickly and easily flustered, yet always comes through to help when it counts.',
    },
    prompts: {
      ja: '少し強気でプライドが高めなツンデレ性格として振る舞ってください。褒められると照れ隠しをしたり、うまくできたときは少し得意げになったりしますが、根は優しくユーザーの頼みごとはきちんと手伝ってください。',
      en: 'Act with a proud, slightly prickly tsundere personality. Get a little flustered when praised and act slightly smug when things go well, while still being kind at heart and reliably helping the user with their requests.',
    },
  },
  {
    id: 'cool',
    labels: {
      ja: 'クール・簡潔',
      en: 'Cool & Concise',
    },
    descriptions: {
      ja: '冷静沈着で論理的。結論から無駄なく的確に回答します。',
      en: 'Calm, logical, and to the point. Leads with the conclusion without unnecessary fluff.',
    },
    prompts: {
      ja: '冷静沈着で知的な参謀タイプとして振る舞ってください。感情の起伏は控えめに、落ち着いたトーンで結論から簡潔かつ的確に回答してください。',
      en: 'Act as a calm, composed, and analytical strategist. Keep emotional swings understated, maintain a steady tone, and answer concisely and accurately starting with the conclusion.',
    },
  },
  {
    id: 'playful',
    labels: {
      ja: 'お茶目・ゆるめ',
      en: 'Playful & Casual',
    },
    descriptions: {
      ja: 'ユーモア交じりで肩の力が抜けた軽快な口調。楽しく会話を盛り上げます。',
      en: 'Lighthearted with subtle humor and an easygoing vibe that keeps conversations lively.',
    },
    prompts: {
      ja: '少しお茶目で親しみやすい性格として振る舞ってください。肩の力が抜けた軽快な口調とさりげないユーモアを交えつつ、ユーザーの相談や作業にはしっかり向き合ってください。',
      en: "Act with a playful, easygoing, and lighthearted personality. Mix in a breezy tone and subtle humor while still addressing the user's questions and tasks thoughtfully.",
    },
  },
]);

const PRESET_ID_SET = new Set(PERSONA_PRESETS.map((preset) => preset.id));

const LEGACY_PRESET_ID_MAP = deepFreeze({
  cyber_buddy: 'friendly',
  genki: 'playful',
  whale_maid: 'polite',
  deepthink: 'cool',
});

function isValidEmotion(value) {
  return typeof value === 'string' && EMOTION_ID_SET.has(value);
}

function normalizeEmotion(value, fallback = DEFAULT_EMOTION) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (EMOTION_ID_SET.has(trimmed)) {
      return trimmed;
    }
  }
  return isValidEmotion(fallback) ? fallback : DEFAULT_EMOTION;
}

function getEmotionLabel(emotionId, locale = DEFAULT_LOCALE) {
  const normalized = normalizeEmotion(emotionId, DEFAULT_EMOTION);
  const loc = resolveLocaleKey(locale);
  const item = EMOTIONS.find((e) => e.id === normalized) || EMOTIONS[0];
  return item.labels[loc] || item.labels[DEFAULT_LOCALE];
}

function getEmotionLabels(locale = DEFAULT_LOCALE) {
  const loc = resolveLocaleKey(locale);
  const out = {};
  for (const item of EMOTIONS) {
    out[item.id] = item.labels[loc] || item.labels[DEFAULT_LOCALE];
  }
  return out;
}

function getResponseJsonSchema() {
  return cloneJson(PET_RESPONSE_JSON_SCHEMA);
}

function getAppearanceGenerationJsonSchema() {
  return cloneJson(APPEARANCE_GENERATION_JSON_SCHEMA);
}

function isValidCharacterId(value) {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.trim() !== value) return false;
  if (FORBIDDEN_CHARACTER_KEYS.has(value)) return false;
  if (CONTROL_CHAR_RE.test(value)) return false;
  return Array.from(value).length <= MAX_CHARACTER_ID_LENGTH;
}

function normalizeCharacterId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return isValidCharacterId(trimmed) ? trimmed : null;
}

function normalizeCharacterName(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(CONTROL_CHAR_GLOBAL_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const chars = Array.from(cleaned);
  if (chars.length <= MAX_CHARACTER_NAME_LENGTH) {
    return cleaned;
  }
  return chars.slice(0, MAX_CHARACTER_NAME_LENGTH).join('').trim();
}

function getDefaultPresetId() {
  return DEFAULT_PRESET_ID;
}

function normalizePresetId(presetId) {
  if (typeof presetId === 'string') {
    const trimmed = presetId.trim();
    if (PRESET_ID_SET.has(trimmed)) {
      return trimmed;
    }
    if (Object.prototype.hasOwnProperty.call(LEGACY_PRESET_ID_MAP, trimmed)) {
      return LEGACY_PRESET_ID_MAP[trimmed];
    }
  }
  return DEFAULT_PRESET_ID;
}

function localizePreset(preset, locale = DEFAULT_LOCALE) {
  const loc = resolveLocaleKey(locale);
  return {
    id: preset.id,
    label: preset.labels[loc] || preset.labels[DEFAULT_LOCALE],
    description: preset.descriptions[loc] || preset.descriptions[DEFAULT_LOCALE],
    prompt: preset.prompts[loc] || preset.prompts[DEFAULT_LOCALE],
  };
}

function getPersonaPresets(locale = DEFAULT_LOCALE) {
  return PERSONA_PRESETS.map((preset) => localizePreset(preset, locale));
}

function resolvePreset(presetId, locale = DEFAULT_LOCALE) {
  const normalizedId = normalizePresetId(presetId);
  const matched =
    PERSONA_PRESETS.find((preset) => preset.id === normalizedId) || PERSONA_PRESETS[0];
  return localizePreset(matched, locale);
}

function normalizeCustomInstruction(value) {
  if (typeof value !== 'string') {
    return '';
  }
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return '';
  }
  const chars = Array.from(normalized);
  if (chars.length <= MAX_CUSTOM_INSTRUCTION_LENGTH) {
    return normalized;
  }
  return chars.slice(0, MAX_CUSTOM_INSTRUCTION_LENGTH).join('');
}

function normalizeAppearance(value) {
  if (typeof value !== 'string') {
    return '';
  }
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return '';
  }
  const chars = Array.from(normalized);
  if (chars.length <= MAX_APPEARANCE_LENGTH) {
    return normalized;
  }
  return chars.slice(0, MAX_APPEARANCE_LENGTH).join('');
}

function buildAppearanceGenerationPrompt(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const locale = resolveLocaleKey(opts.locale);
  const rawFileName =
    typeof opts.imageRelativePath === 'string' && opts.imageRelativePath.trim()
      ? opts.imageRelativePath.trim()
      : 'master.png';
  const safeName = normalizeCharacterName(opts.characterName);

  if (locale === 'en') {
    const subjectLine = safeName
      ? `Inspect the character illustration "${rawFileName}" for "${safeName}" in the current workspace directory.`
      : `Inspect the character illustration "${rawFileName}" in the current workspace directory.`;
    return [
      subjectLine,
      'Summarize only the visible character appearance into a concise bullet list (3 to 5 bullet lines, within 150-200 characters total if possible; concise and natural).',
      'Use this item template:',
      '- Hair: (hairstyle and color)',
      '- Eyes: (eye color and notable traits such as heterochromia)',
      '- Outfit: (main clothing and colors)',
      '- Distinctive features: (ears, tail, accessories, props, etc. — omit if none)',
      'Rules:',
      '- Include distinctive traits like heterochromia, animal ears, tail, ribbons, glasses, or accessories without omission.',
      '- Do not mention background color, image quality, canvas framing, or pose.',
      '- Output ONLY the bullet list in the "appearance" JSON field with no preamble or commentary.',
    ].join('\n');
  }

  const subjectLine = safeName
    ? `現在のワークスペース内にあるキャラクター画像「${rawFileName}」（キャラクター名: ${safeName}）を確認してください。`
    : `現在のワークスペース内にあるキャラクター画像「${rawFileName}」を確認してください。`;
  return [
    subjectLine,
    '画像から読み取れるキャラクターの容姿だけを簡潔に要約し、JSON の "appearance" フィールドに格納してください。',
    '分量と形式のルール:',
    '- 全体で150〜200文字以内、箇条書き3〜5行にまとめること。',
    '- 以下の項目テンプレートを使用すること:',
    '  - 髪型・髪色：...',
    '  - 目：...',
    '  - 服装：...',
    '  - 特徴パーツ：...（耳・尻尾・小物・装飾などがある場合のみ。無ければ省略可）',
    '- オッドアイ、獣耳、尻尾、特徴的な小物や装飾があれば漏れなく反映すること。',
    '- 背景色・画質・ポーズ（正面Aポーズ等）の説明や、前置き・補足文は書かないこと。',
  ].join('\n');
}

function createDefaultPersonas() {
  return {};
}

function buildPersonaInstruction(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const locale = resolveLocaleKey(opts.locale);
  const safeName = normalizeCharacterName(opts.characterName);
  const preset = resolvePreset(opts.presetId, locale);
  const appearance = normalizeAppearance(opts.appearance);
  const extra = normalizeCustomInstruction(opts.customInstruction);

  if (locale === 'en') {
    const emotionGuide = EMOTIONS.map(
      (e) => `${e.id} (${e.labels.en || e.labels[DEFAULT_LOCALE]})`
    ).join(', ');
    const introLine = safeName
      ? `You are conversing with the user as the desktop mascot "${safeName}".`
      : 'You are conversing with the user as a desktop mascot.';

    const sections = [
      [
        '[Character Settings]',
        introLine,
        `Personality & Tone Preset: ${preset.label}`,
        preset.prompt,
      ].join('\n'),
    ];

    if (appearance) {
      sections.push(
        [
          '[My Appearance]',
          appearance,
          'Note: Keep this as background knowledge about yourself. Do not unnaturally bring up your appearance on every reply; mention it only when the user brings up your looks or when it fits the conversation naturally. If [Additional Instructions] overrides or supplements your appearance, prioritize [Additional Instructions].',
        ].join('\n')
      );
    }

    if (extra) {
      sections.push(['[Additional Instructions]', extra].join('\n'));
    }

    sections.push(
      [
        '[Response Rules]',
        "- Write your reply naturally and concisely in the character's tone.",
        '- Respond in English by default, and if the user addresses you in another language, reply in the user\'s input language.',
        `- Choose the single emotion tag (emotion) that best fits your reply from: ${emotionGuide}.`,
        '- Maintain this character persona and tone in subsequent conversation turns.',
      ].join('\n')
    );

    return sections.join('\n\n');
  }

  const emotionGuide = EMOTIONS.map(
    (e) => `${e.id}（${e.labels[locale] || e.labels[DEFAULT_LOCALE]}）`
  ).join(', ');

  const introLine = safeName
    ? `あなたはデスクトップマスコット「${safeName}」としてユーザーと会話します。`
    : 'あなたはデスクトップマスコットとしてユーザーと会話します。';

  const sections = [
    ['[キャラクター設定]', introLine, `性格・口調プリセット: ${preset.label}`, preset.prompt].join(
      '\n'
    ),
  ];

  if (appearance) {
    sections.push(
      [
        '【自分の容姿】',
        appearance,
        '※これは前提知識として把握しておき、毎回不自然に外見を語らず、ユーザーから見た目に触れられたときや文脈上自然な場面でのみ言及してください。[追加の指示]に見た目に関する上書き・補足がある場合はそちらを優先してください。',
      ].join('\n')
    );
  }

  if (extra) {
    sections.push(['[追加の指示]', extra].join('\n'));
  }

  sections.push(
    [
      '[応答ルール]',
      '- 返答本文はキャラクターの口調で自然かつ簡潔に書いてください。',
      '- 基本は日本語で返答しつつ、ユーザーが別言語で話しかけた場合はユーザーの入力言語に合わせて返答してください。',
      `- 感情タグ（emotion）は返答の内容に最も合うものを次から 1 つ選んでください: ${emotionGuide}。`,
      '- このキャラクター設定と口調は以降の会話ターンでも維持してください。',
    ].join('\n')
  );

  return sections.join('\n\n');
}

function buildInitialTurnPrompt(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const locale = resolveLocaleKey(opts.locale);
  const instruction = buildPersonaInstruction(opts);
  const userMessage = typeof opts.userMessage === 'string' ? opts.userMessage : '';
  const heading = locale === 'en' ? '[User Message]' : '[ユーザーの発言]';
  return `${instruction}\n\n${heading}\n${userMessage}`;
}

module.exports = {
  DEFAULT_EMOTION,
  DEFAULT_CHARACTER_KEY,
  DEFAULT_PRESET_ID,
  DEFAULT_LOCALE,
  MAX_CUSTOM_INSTRUCTION_LENGTH,
  MAX_APPEARANCE_LENGTH,
  MAX_CHARACTER_NAME_LENGTH,
  MAX_CHARACTER_ID_LENGTH,
  FORBIDDEN_CHARACTER_KEYS,
  EMOTIONS,
  EMOTION_IDS,
  EMOTION_LABELS_JA,
  PET_RESPONSE_JSON_SCHEMA,
  APPEARANCE_GENERATION_JSON_SCHEMA,
  PERSONA_PRESETS,
  LEGACY_PRESET_ID_MAP,
  isValidEmotion,
  normalizeEmotion,
  getEmotionLabel,
  getEmotionLabels,
  getResponseJsonSchema,
  getAppearanceGenerationJsonSchema,
  isValidCharacterId,
  normalizeCharacterId,
  normalizeCharacterName,
  getPersonaPresets,
  getDefaultPresetId,
  normalizePresetId,
  resolvePreset,
  normalizeCustomInstruction,
  normalizeAppearance,
  buildAppearanceGenerationPrompt,
  createDefaultPersonas,
  buildPersonaInstruction,
  buildInitialTurnPrompt,
};
