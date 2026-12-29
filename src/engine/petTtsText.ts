export type PetTtsVoice = 'mio' | 'yamato' | 'maid-k2-3481';

export const DEFAULT_TTS_VOICE: PetTtsVoice = 'mio';
export const VALID_TTS_VOICES: readonly PetTtsVoice[] = ['mio', 'yamato', 'maid-k2-3481'];
export const DEFAULT_TTS_MAX_CHARS = 500;

const JAPANESE_CHAR_RE = /[\u3040-\u309F\u30A0-\u30FF\uFF66-\uFF9F\u4E00-\u9FFF\u3400-\u4DBF\u3005]/;
const SENTENCE_ENDS = '。．！？!?…';
const OPENING_BRACKETS = '「『（(【〈《“‘';
const CLOSING_BRACKETS = '」』）)】〉》"\'”’';

export function isValidTtsVoice(value: unknown): value is PetTtsVoice {
  return value === 'mio' || value === 'yamato' || value === 'maid-k2-3481';
}

export function normalizeTtsVoice(value: unknown): PetTtsVoice {
  return isValidTtsVoice(value) ? value : DEFAULT_TTS_VOICE;
}

export function containsJapanese(text: string): boolean {
  if (typeof text !== 'string' || text.length === 0) return false;
  return JAPANESE_CHAR_RE.test(text);
}

/**
 * Remove code blocks, URLs, Markdown formatting syntax, and control whitespace
 * so TTS reads clean natural text.
 */
export function preprocessTtsText(raw: string, maxChars: number = DEFAULT_TTS_MAX_CHARS): string {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/\r\n?/g, '\n');

  // 1. Remove fenced code blocks (```...``` or ~~~...~~~)
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/~~~[\s\S]*?~~~/g, ' ');
  // Remove unclosed trailing fenced code block if present
  text = text.replace(/```[\s\S]*$/g, ' ');

  // 2. Remove Markdown images ![alt](url)
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');

  // 3. Replace Markdown links [label](url) with label
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/|\.\.?\/)[^)]*\)/g, '$1');

  // 4. Remove bare URLs
  text = text.replace(/https?:\/\/[^\s<>()「」『』（）【】、。]+/gi, ' ');
  text = text.replace(/\bwww\.[^\s<>()「」『』（）【】、。]+/gi, ' ');

  // 5. Remove inline code backticks (keep content only if it contains Japanese, else drop technical identifiers)
  text = text.replace(/`([^`\n]+)`/g, (_m, inner: string) =>
    JAPANESE_CHAR_RE.test(inner) ? inner : ' '
  );

  // 6. Remove horizontal rules
  text = text.replace(/^\s*(?:[-*_]\s*){3,}$/gm, ' ');

  // 7. Remove Markdown heading prefixes, blockquote prefixes, and list bullets
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s{0,3}>\s?/gm, '');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  text = text.replace(/^\s*\d+\.\s+/gm, '');

  // 8. Remove HTML tags and Markdown emphasis/table symbols
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
  text = text.replace(/(\*\*|__|~~|\*|_)/g, '');
  text = text.replace(/\|/g, ' ');

  // 9. Collapse whitespace per line, preserving line breaks as sentence boundaries
  const lines = text
    .split('\n')
    .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  text = lines.join('\n').trim();
  if (!text) return '';

  // 10. Safely cap long text
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : DEFAULT_TTS_MAX_CHARS;
  const chars = [...text];
  if (chars.length <= limit) {
    return text;
  }

  const sliced = chars.slice(0, limit).join('');
  // Prefer truncating at the last sentence boundary in the second half of the budget
  const minBoundaryIdx = Math.floor(sliced.length * 0.45);
  let bestCut = -1;
  for (let i = sliced.length - 1; i >= minBoundaryIdx; i--) {
    const ch = sliced[i];
    if (SENTENCE_ENDS.includes(ch) || ch === '\n') {
      bestCut = i + 1;
      break;
    }
  }
  if (bestCut === -1) {
    for (let i = sliced.length - 1; i >= minBoundaryIdx; i--) {
      const ch = sliced[i];
      if (ch === '、' || ch === '，' || ch === ',') {
        bestCut = i + 1;
        break;
      }
    }
  }

  return (bestCut > 0 ? sliced.slice(0, bestCut) : sliced).trim();
}

/**
 * Split cleaned text into sentences (mirroring chibi-runtime's sentence boundary rules).
 */
export function splitTtsSentences(text: string): string[] {
  if (!text || !text.trim()) return [];
  const parts: string[] = [];

  for (const line of text.split(/[\r\n]+/)) {
    const chars = [...line.replace(/\s+/g, ' ').trim()];
    let current = '';
    let depth = 0;
    let ended = false;

    chars.forEach((char, i) => {
      if (ended && (CLOSING_BRACKETS.includes(char) || SENTENCE_ENDS.includes(char))) {
        parts[parts.length - 1] += char;
        return;
      }
      ended = false;
      current += char;
      if (OPENING_BRACKETS.includes(char)) {
        depth += 1;
      } else if (CLOSING_BRACKETS.includes(char) && depth > 0) {
        depth -= 1;
      } else if (SENTENCE_ENDS.includes(char) && depth === 0) {
        const isDecimal =
          char === '．' &&
          i > 0 &&
          i < chars.length - 1 &&
          /\d/.test(chars[i - 1]) &&
          /\d/.test(chars[i + 1]);
        if (!isDecimal) {
          parts.push(current);
          current = '';
          ended = true;
        }
      }
    });

    if (current.trim()) {
      parts.push(current);
    }
  }

  const merged: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (merged.length > 0 && !/[\p{L}\p{N}]/u.test(trimmed)) {
      merged[merged.length - 1] += trimmed;
    } else {
      merged.push(trimmed);
    }
  }

  return merged
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && /[\p{L}\p{N}]/u.test(s))
    .map((s) => {
      // Ensure each sentence ends cleanly for prosody
      let end = s.length;
      while (end > 0 && CLOSING_BRACKETS.includes(s[end - 1])) {
        end -= 1;
      }
      const last = end > 0 ? s[end - 1] : '';
      return last && (SENTENCE_ENDS + '、，,').includes(last) ? s : `${s}。`;
    });
}

export interface PreparedTtsInput {
  speakable: boolean;
  cleanedText: string;
  sentences: string[];
}

export interface PrepareTtsOptions {
  language?: string | null;
  maxChars?: number;
  ignoreLanguageCheck?: boolean;
}

/**
 * Full preparation pipeline: language gate, Markdown/URL cleanup, Japanese check, and sentence split.
 */
export function prepareTtsInput(raw: string, options: PrepareTtsOptions = {}): PreparedTtsInput {
  if (!options.ignoreLanguageCheck && options.language === 'en') {
    return { speakable: false, cleanedText: '', sentences: [] };
  }

  const cleanedText = preprocessTtsText(raw, options.maxChars ?? DEFAULT_TTS_MAX_CHARS);
  if (!cleanedText || !containsJapanese(cleanedText)) {
    return { speakable: false, cleanedText: '', sentences: [] };
  }

  const sentences = splitTtsSentences(cleanedText).filter((sentence) => containsJapanese(sentence));
  if (sentences.length === 0) {
    return { speakable: false, cleanedText: '', sentences: [] };
  }

  return {
    speakable: true,
    cleanedText,
    sentences,
  };
}
