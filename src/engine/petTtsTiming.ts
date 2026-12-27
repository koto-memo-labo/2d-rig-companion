import type { Viseme, VisemeSegment, VisemeTimeline } from './viseme';

export interface PetTtsTimingInput {
  sentence: string;
  symbols: readonly string[];
  frames: readonly number[];
}

export interface PetTtsDurationOptions {
  emotion?: string;
  intensity?: number | null;
  isPreview?: boolean;
}

export interface PetTtsPhonemeTiming {
  symbols: string[];
  frames: number[];
  frameMs: number;
}

/** Safety cap below chibi-tts WASM's max_frames (3000) to prevent synthesize() overflow errors. */
export const MAX_TTS_TOTAL_FRAMES = 2950;
export const DEFAULT_TTS_EMOTION_INTENSITY = 0.85;

const MIN_CONSONANT_FRAMES = 2;
const MIN_VOWEL_FRAMES = 4;
const MIN_CL_FRAMES = 2;
const MIN_SHORTENED_PAUSE_FRAMES = 8;

const VOWEL_FOLD: Record<string, string> = {
  a: 'a',
  i: 'i',
  u: 'u',
  e: 'e',
  o: 'o',
  A: 'a',
  I: 'i',
  U: 'u',
  E: 'e',
  O: 'o',
};

const SYMBOL_TO_VISEME: Record<string, Viseme> = {
  a: 'A',
  A: 'A',
  i: 'I',
  I: 'I',
  u: 'U',
  U: 'U',
  e: 'E',
  E: 'E',
  o: 'O',
  O: 'O',
};

const MAJOR_BOUNDARY_SYMBOLS: ReadonlySet<string> = new Set([
  '<pad>',
  '<bos>',
  '<eos>',
  '_',
  '?',
  '!',
]);

const ALL_BOUNDARY_SYMBOLS: ReadonlySet<string> = new Set([
  '<pad>',
  '<bos>',
  '<eos>',
  '<sp>',
  '<unk>',
  '_',
  '?',
  '!',
]);

interface EmotionTimingProfile {
  bos?: number;
  pause?: number;
  finalVowel?: number;
}

const EMOTION_TIMING_PROFILES: Record<string, EmotionTimingProfile> = {
  happy: { pause: 0.82, finalVowel: 0.92 },
  surprised: { bos: 0.75, pause: 0.76, finalVowel: 0.92 },
  shy: { pause: 1.28, finalVowel: 1.08 },
  troubled: { pause: 1.32, finalVowel: 1.1 },
  smug: { pause: 1.2, finalVowel: 1.0 },
};

interface LaughPatternDef {
  /** Normalized hiragana text (without trailing っ / ー / 〜) */
  text: string;
  /** Expected spoken phones (vowels lowercase, without trailing cl) */
  phones: readonly string[];
  /** Whether a trailing っ (cl) is required or optional */
  requireCl?: boolean;
}

/**
 * Known Japanese laugh expressions matched only as complete clauses (bounded by
 * sentence edges, punctuation, whitespace, or quotes) to prevent false positives
 * on ordinary words like 「母」「皮膚」「夫婦」.
 */
const LAUGH_PATTERNS: readonly LaughPatternDef[] = [
  { text: 'あははは', phones: ['a', 'h', 'a', 'h', 'a', 'h', 'a'] },
  { text: 'あはは', phones: ['a', 'h', 'a', 'h', 'a'] },
  { text: 'あは', phones: ['a', 'h', 'a'], requireCl: true },
  { text: 'えへへへ', phones: ['e', 'h', 'e', 'h', 'e', 'h', 'e'] },
  { text: 'えへへ', phones: ['e', 'h', 'e', 'h', 'e'] },
  { text: 'えへ', phones: ['e', 'h', 'e'], requireCl: true },
  { text: 'うふふふ', phones: ['u', 'f', 'u', 'f', 'u', 'f', 'u'] },
  { text: 'うふふ', phones: ['u', 'f', 'u', 'f', 'u'] },
  { text: 'ふふふ', phones: ['f', 'u', 'f', 'u', 'f', 'u'] },
  { text: 'ふふ', phones: ['f', 'u', 'f', 'u'], requireCl: true },
  { text: 'はははは', phones: ['h', 'a', 'h', 'a', 'h', 'a', 'h', 'a'] },
  { text: 'ははは', phones: ['h', 'a', 'h', 'a', 'h', 'a'] },
  { text: 'へへへ', phones: ['h', 'e', 'h', 'e', 'h', 'e'] },
  { text: 'へへ', phones: ['h', 'e', 'h', 'e'], requireCl: true },
  { text: 'おほほ', phones: ['o', 'h', 'o', 'h', 'o'] },
  { text: 'わはは', phones: ['w', 'a', 'h', 'a', 'h', 'a'] },
  { text: 'くす', phones: ['k', 'u', 's', 'u'], requireCl: true },
  { text: 'くすくす', phones: ['k', 'u', 's', 'u', 'k', 'u', 's', 'u'] },
];

interface DetectedLaughClause {
  phones: string[];
  allowExtraTrailingVowel: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function isVowelSymbol(sym: string): boolean {
  return sym in VOWEL_FOLD;
}

function foldSymbol(sym: string): string {
  return VOWEL_FOLD[sym] ?? sym;
}

function isConsonantSymbol(sym: string): boolean {
  return !ALL_BOUNDARY_SYMBOLS.has(sym) && !isVowelSymbol(sym) && sym !== 'N' && sym !== 'cl';
}

function toHiragana(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCharCode(code - 0x60);
    } else {
      out += text[i];
    }
  }
  return out;
}

/**
 * Extract clause-level laugh expressions from `sentence`.
 * Only matches whole clauses separated by punctuation/whitespace/brackets.
 */
function detectLaughClauses(sentence: string): DetectedLaughClause[] {
  if (typeof sentence !== 'string' || !sentence.trim()) return [];
  const normalized = toHiragana(sentence.normalize('NFKC'))
    .replace(/[「」『』（）()【】〈〉《》"'\u201c\u201d\u2018\u2019]/g, ' ');
  const clauses = normalized
    .split(/[、，,。．！？!?…\s\u3000・]+/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

  const detected: DetectedLaughClause[] = [];

  for (const clause of clauses) {
    const hasTrailingLong = /[ー〜～]+$/.test(clause);
    const withoutLong = clause.replace(/[ー〜～]+$/g, '');
    const hasTrailingCl = withoutLong.endsWith('っ');
    const stem = hasTrailingCl ? withoutLong.slice(0, -1) : withoutLong;

    for (const def of LAUGH_PATTERNS) {
      if (stem !== def.text) continue;
      if (def.requireCl && !hasTrailingCl) continue;
      const phones = hasTrailingCl ? [...def.phones, 'cl'] : [...def.phones];
      detected.push({
        phones,
        allowExtraTrailingVowel: hasTrailingLong && !hasTrailingCl,
      });
      break;
    }
  }

  return detected;
}

interface MajorSpan {
  /** Indices into `symbols` belonging to spoken phones (excluding `<sp>`). */
  phoneIndices: number[];
  /** Folded phone names matching `phoneIndices`. */
  foldedPhones: string[];
}

function extractMajorSpans(symbols: readonly string[]): MajorSpan[] {
  const spans: MajorSpan[] = [];
  let phoneIndices: number[] = [];
  let foldedPhones: string[] = [];

  const flush = () => {
    if (phoneIndices.length > 0) {
      spans.push({ phoneIndices, foldedPhones });
      phoneIndices = [];
      foldedPhones = [];
    }
  };

  for (let i = 0; i < symbols.length; i++) {
    const sym = symbols[i];
    if (MAJOR_BOUNDARY_SYMBOLS.has(sym)) {
      flush();
      continue;
    }
    if (sym === '<sp>' || sym === '<unk>') {
      continue;
    }
    phoneIndices.push(i);
    foldedPhones.push(foldSymbol(sym));
  }
  flush();
  return spans;
}

function phonesMatchLaugh(
  actual: readonly string[],
  expected: readonly string[],
  allowExtraTrailingVowel: boolean
): boolean {
  if (actual.length === expected.length) {
    for (let i = 0; i < expected.length; i++) {
      if (actual[i] !== expected[i]) return false;
    }
    return true;
  }
  if (allowExtraTrailingVowel && actual.length > expected.length && expected.length > 0) {
    for (let i = 0; i < expected.length; i++) {
      if (actual[i] !== expected[i]) return false;
    }
    const lastVowel = expected[expected.length - 1];
    if (!isVowelSymbol(lastVowel)) return false;
    for (let i = expected.length; i < actual.length; i++) {
      if (actual[i] !== lastVowel) return false;
    }
    return true;
  }
  return false;
}

function applyLaughAdjustment(
  spanIndices: readonly number[],
  symbols: readonly string[],
  origFrames: readonly number[],
  frames: number[],
  laughAdjustedIndices: Set<number>
): void {
  const vowelIndices: number[] = [];
  for (const idx of spanIndices) {
    laughAdjustedIndices.add(idx);
    if (origFrames[idx] <= 0) continue;
    const sym = symbols[idx];
    if (isVowelSymbol(sym)) {
      vowelIndices.push(idx);
    } else if (isConsonantSymbol(sym)) {
      const floor = Math.min(origFrames[idx], MIN_CONSONANT_FRAMES);
      frames[idx] = Math.max(floor, Math.round(origFrames[idx] * 0.85));
    } else if (sym === 'cl') {
      const floor = Math.min(origFrames[idx], MIN_CL_FRAMES);
      frames[idx] = Math.max(floor, Math.round(origFrames[idx] * 0.82));
    }
  }

  if (vowelIndices.length >= 2) {
    const nonFinal = vowelIndices.slice(0, -1);
    const avgNonFinal =
      nonFinal.reduce((sum, idx) => sum + origFrames[idx], 0) / nonFinal.length;
    const beatTarget = Math.max(MIN_VOWEL_FRAMES, Math.round(avgNonFinal * 0.85));

    for (const idx of nonFinal) {
      const floor = Math.min(origFrames[idx], MIN_VOWEL_FRAMES);
      const blended = Math.round(origFrames[idx] * 0.4 + beatTarget * 0.6);
      frames[idx] = Math.max(floor, blended);
    }

    const lastIdx = vowelIndices[vowelIndices.length - 1];
    const lastOrig = origFrames[lastIdx];
    const lastFloor = Math.min(lastOrig, MIN_VOWEL_FRAMES);
    const maxTail = Math.max(beatTarget + 3, Math.round(beatTarget * 1.35));
    const scaledTail = Math.round(lastOrig * 0.72);
    frames[lastIdx] = Math.max(lastFloor, Math.min(lastOrig, Math.min(scaledTail, maxTail)));
  } else if (vowelIndices.length === 1) {
    const idx = vowelIndices[0];
    const floor = Math.min(origFrames[idx], MIN_VOWEL_FRAMES);
    frames[idx] = Math.max(floor, Math.round(origFrames[idx] * 0.85));
  }
}

function enforceTotalFrameCap(
  frames: number[],
  origFrames: readonly number[],
  symbols: readonly string[],
  lengthenedPauses: ReadonlySet<number>,
  maxTotalFrames: number
): void {
  let total = frames.reduce((sum, n) => sum + n, 0);
  if (total <= maxTotalFrames) return;

  // Stage 1: compress pause extensions back toward original pause lengths
  if (lengthenedPauses.size > 0) {
    let totalExcess = 0;
    for (const idx of lengthenedPauses) {
      if (frames[idx] > origFrames[idx]) {
        totalExcess += frames[idx] - origFrames[idx];
      }
    }
    if (totalExcess > 0) {
      const overflow = total - maxTotalFrames;
      const keepRatio = overflow >= totalExcess ? 0 : (totalExcess - overflow) / totalExcess;
      for (const idx of lengthenedPauses) {
        if (frames[idx] > origFrames[idx]) {
          const excess = frames[idx] - origFrames[idx];
          frames[idx] = origFrames[idx] + Math.floor(excess * keepRatio);
        }
      }
    }
  }

  total = frames.reduce((sum, n) => sum + n, 0);
  if (total <= maxTotalFrames) return;

  // Stage 2: compress non-zero boundary silences (_, <bos>, <eos>) down to safe floors
  const boundaryIndices: number[] = [];
  for (let i = 0; i < symbols.length; i++) {
    if (origFrames[i] <= 0) continue;
    const sym = symbols[i];
    if (sym === '_' || sym === '<bos>' || sym === '<eos>') {
      boundaryIndices.push(i);
    }
  }
  if (boundaryIndices.length > 0) {
    let reducible = 0;
    for (const idx of boundaryIndices) {
      const floor = symbols[idx] === '_' ? Math.min(origFrames[idx], 4) : Math.min(origFrames[idx], 2);
      if (frames[idx] > floor) reducible += frames[idx] - floor;
    }
    if (reducible > 0) {
      const overflow = total - maxTotalFrames;
      const keepRatio = overflow >= reducible ? 0 : (reducible - overflow) / reducible;
      for (const idx of boundaryIndices) {
        const floor = symbols[idx] === '_' ? Math.min(origFrames[idx], 4) : Math.min(origFrames[idx], 2);
        if (frames[idx] > floor) {
          frames[idx] = floor + Math.floor((frames[idx] - floor) * keepRatio);
        }
      }
    }
  }

  total = frames.reduce((sum, n) => sum + n, 0);
  if (total <= maxTotalFrames) return;

  // Stage 3: proportional compression across all non-zero frames (keeping each >= 1)
  let reducibleAll = 0;
  for (let i = 0; i < frames.length; i++) {
    if (origFrames[i] > 0 && frames[i] > 1) {
      reducibleAll += frames[i] - 1;
    }
  }
  if (reducibleAll > 0) {
    const overflow = total - maxTotalFrames;
    const keepRatio = overflow >= reducibleAll ? 0 : (reducibleAll - overflow) / reducibleAll;
    for (let i = 0; i < frames.length; i++) {
      if (origFrames[i] > 0 && frames[i] > 1) {
        frames[i] = 1 + Math.floor((frames[i] - 1) * keepRatio);
      }
    }
  }

  // Final deterministic trim if rounding left a small residual overflow
  total = frames.reduce((sum, n) => sum + n, 0);
  while (total > maxTotalFrames) {
    let largestIdx = -1;
    let largestVal = 1;
    for (let i = 0; i < frames.length; i++) {
      if (origFrames[i] > 0 && frames[i] > largestVal) {
        largestVal = frames[i];
        largestIdx = i;
      }
    }
    if (largestIdx < 0) break;
    frames[largestIdx] -= 1;
    total -= 1;
  }
}

/**
 * Pure duration adjuster for chibi-runtime@0.6.0 `durations({ sentence, symbols, frames })`.
 * - Bypasses all modifications when `options.isPreview === true`.
 * - Equalizes laugh beats only when the text contains a clause-level laugh expression matching the phoneme span.
 * - Subtly adjusts pauses (`_`), `<bos>`, and utterance-final vowel based on emotion and intensity.
 * - Preserves `0`-frame symbols, protects consonant/vowel minimums, and caps total frames <= 2950.
 */
export function adjustTtsDurations(
  timing: PetTtsTimingInput,
  options: PetTtsDurationOptions = {}
): number[] {
  const rawFrames = Array.isArray(timing?.frames) ? timing.frames : [];
  const origFrames = rawFrames.map((v) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0
  );

  if (options.isPreview === true) {
    return origFrames;
  }

  const symbols = Array.isArray(timing?.symbols) ? timing.symbols : [];
  if (symbols.length !== origFrames.length || origFrames.length === 0) {
    return origFrames;
  }

  const frames = origFrames.slice();
  const laughAdjustedIndices = new Set<number>();

  // 1. Laugh beat equalization (text-gated + exact phoneme-span match)
  const detectedLaughs = detectLaughClauses(timing.sentence);
  if (detectedLaughs.length > 0) {
    const majorSpans = extractMajorSpans(symbols);
    const usedSpanIndices = new Set<number>();
    for (const laugh of detectedLaughs) {
      for (let sIdx = 0; sIdx < majorSpans.length; sIdx++) {
        if (usedSpanIndices.has(sIdx)) continue;
        const span = majorSpans[sIdx];
        if (phonesMatchLaugh(span.foldedPhones, laugh.phones, laugh.allowExtraTrailingVowel)) {
          usedSpanIndices.add(sIdx);
          applyLaughAdjustment(span.phoneIndices, symbols, origFrames, frames, laughAdjustedIndices);
          break;
        }
      }
    }
  }

  // 2. Emotion + intensity timing adjustments (pauses, <bos>, utterance-final vowel)
  const emotionKey = typeof options.emotion === 'string' ? options.emotion.trim().toLowerCase() : '';
  const profile = emotionKey && emotionKey !== 'neutral' ? EMOTION_TIMING_PROFILES[emotionKey] : undefined;
  const weight = clamp(
    typeof options.intensity === 'number' && Number.isFinite(options.intensity)
      ? options.intensity
      : DEFAULT_TTS_EMOTION_INTENSITY,
    0,
    1
  );

  const lengthenedPauses = new Set<number>();

  if (profile && weight > 0) {
    // 2a. Leading <bos> adjustment (e.g. surprised quick onset)
    if (profile.bos !== undefined && profile.bos !== 1 && symbols[0] === '<bos>' && origFrames[0] > 0) {
      const factor = 1 + (profile.bos - 1) * weight;
      const floor = Math.min(origFrames[0], 2);
      frames[0] = Math.max(floor, Math.round(frames[0] * factor));
    }

    // 2b. Mid-utterance pause `_` adjustment (only where original frames > 0)
    if (profile.pause !== undefined && profile.pause !== 1) {
      const factor = 1 + (profile.pause - 1) * weight;
      for (let i = 0; i < symbols.length; i++) {
        if (symbols[i] !== '_' || origFrames[i] <= 0) continue;
        const scaled = Math.round(frames[i] * factor);
        if (factor < 1) {
          const floor = Math.min(origFrames[i], MIN_SHORTENED_PAUSE_FRAMES);
          frames[i] = Math.max(floor, scaled);
        } else {
          frames[i] = Math.max(origFrames[i], scaled);
          if (frames[i] > origFrames[i]) {
            lengthenedPauses.add(i);
          }
        }
      }
    }

    // 2c. Utterance-final vowel adjustment (skip if already tuned as part of a laugh)
    if (profile.finalVowel !== undefined && profile.finalVowel !== 1) {
      let lastVowelIdx = -1;
      for (let i = symbols.length - 1; i >= 0; i--) {
        if (origFrames[i] > 0 && isVowelSymbol(symbols[i])) {
          lastVowelIdx = i;
          break;
        }
      }
      if (lastVowelIdx >= 0 && !laughAdjustedIndices.has(lastVowelIdx)) {
        const factor = 1 + (profile.finalVowel - 1) * weight;
        const floor = Math.min(origFrames[lastVowelIdx], MIN_VOWEL_FRAMES);
        frames[lastVowelIdx] = Math.max(floor, Math.round(frames[lastVowelIdx] * factor));
      }
    }
  }

  // 3. Absolute guards: preserve 0-frame symbols, integer values, and total frame cap <= 2950
  for (let i = 0; i < frames.length; i++) {
    if (origFrames[i] === 0) {
      frames[i] = 0;
    } else {
      frames[i] = Math.max(1, Math.round(frames[i]));
    }
  }

  enforceTotalFrameCap(frames, origFrames, symbols, lengthenedPauses, MAX_TTS_TOTAL_FRAMES);

  return frames;
}

/**
 * Convert confirmed chibi-tts phoneme timing (`symbols`, `frames`, `frameMs`)
 * into a VisemeTimeline fully compatible with `src/engine/viseme.ts`.
 * Returns `null` if the input is empty or invalid so callers can fall back to text-based visemes.
 */
export function buildPhonemeVisemeTimeline(timing: PetTtsPhonemeTiming | null | undefined): VisemeTimeline | null {
  if (!timing || typeof timing !== 'object') return null;
  const { symbols, frames, frameMs } = timing;
  if (
    !Array.isArray(symbols) ||
    !Array.isArray(frames) ||
    symbols.length === 0 ||
    symbols.length !== frames.length ||
    typeof frameMs !== 'number' ||
    !Number.isFinite(frameMs) ||
    frameMs <= 0
  ) {
    return null;
  }

  const segments: VisemeSegment[] = [];
  let cursorMs = 0;

  for (let i = 0; i < symbols.length; i++) {
    const count = frames[i];
    if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) {
      continue;
    }
    const durMs = count * frameMs;
    const sym = typeof symbols[i] === 'string' ? symbols[i] : '';
    const viseme: Viseme = SYMBOL_TO_VISEME[sym] ?? 'REST';
    const last = segments[segments.length - 1];
    if (last && last.viseme === viseme) {
      last.durMs += durMs;
    } else {
      segments.push({
        viseme,
        startMs: cursorMs,
        durMs,
        charIndex: 0,
      });
    }
    cursorMs += durMs;
  }

  if (segments.length === 0 || cursorMs <= 0) {
    return null;
  }

  return {
    segments,
    totalMs: cursorMs,
  };
}
