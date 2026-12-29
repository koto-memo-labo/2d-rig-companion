import { fetchChecked } from 'chibi-runtime';
import { limitPeak, load as loadTts, type Speaker } from 'chibi-runtime/tts';
import { load as loadYomi } from 'chibi-runtime/yomi';
import { VALID_TTS_VOICES } from './petTtsText';
import { adjustTtsDurations, type PetTtsPhonemeTiming } from './petTtsTiming';

export type PetTtsWorkerRequest =
  | { type: 'init'; baseUrl: string }
  | {
      type: 'speak';
      gen: number;
      sentences: string[];
      voice: string;
      speed: number;
      emotion?: string;
      intensity?: number | null;
      isPreview?: boolean;
    }
  | { type: 'cancel'; gen: number };

export type PetTtsWorkerResponse =
  | { type: 'ready'; sampleRate: number; voices: string[] }
  | {
      type: 'chunk';
      gen: number;
      sentenceIndex: number;
      sentence: string;
      samples: Float32Array;
      sampleRate: number;
      timing?: PetTtsPhonemeTiming;
    }
  | { type: 'done'; gen: number; spokenChunks: number }
  | { type: 'error'; gen?: number; message: string };

type TtsModelKey = 'chibi-tts' | 'maid-k2-3481';
type YomiReader = Awaited<ReturnType<typeof loadYomi>>;

const MAID_K2_MODEL_REL_PATH = 'maid-k2-3481/chibi-tts-int8.gguf';
const MAID_K2_MODEL_CHECK = {
  size: 5049152,
  sha256: '879d457ca7ee1270746beac53f3c5b616d5a0aeac0748196b063f66d0bd028c7',
} as const;

let readerPromise: Promise<YomiReader> | null = null;
let readerBaseUrl = '';

let activeSpeaker: Speaker | null = null;
let activeModelKey: TtsModelKey | null = null;
let activeSpeakerBaseUrl = '';
let speakerTransition: Promise<void> = Promise.resolve();

let loadedBaseUrl = './tts';
let activeGen = 0;

function post(msg: PetTtsWorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, { transfer });
  } else {
    self.postMessage(msg);
  }
}

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function resolveModelKey(voice: string): TtsModelKey {
  return voice === 'maid-k2-3481' ? 'maid-k2-3481' : 'chibi-tts';
}

function joinBaseUrl(base: string, relPath: string): string {
  return `${base.replace(/\/+$/, '')}/${relPath.replace(/^\/+/, '')}`;
}

function ensureReader(baseUrl: string): Promise<YomiReader> {
  const targetBase = baseUrl || './tts';
  if (!readerPromise || readerBaseUrl !== targetBase) {
    readerBaseUrl = targetBase;
    readerPromise = loadYomi('chibi-yomi', {
      base: targetBase,
      cache: false,
    }).catch((err) => {
      readerPromise = null;
      throw err;
    });
  }
  return readerPromise;
}

function releaseActiveSpeaker(): void {
  if (!activeSpeaker) return;
  const prev = activeSpeaker;
  activeSpeaker = null;
  activeModelKey = null;
  activeSpeakerBaseUrl = '';
  try {
    prev.synthesizer.free();
  } catch {
    // Ignore errors when freeing an already-disposed synthesizer
  }
}

async function ensureSpeaker(
  modelKey: TtsModelKey,
  baseUrl: string,
  gen: number
): Promise<Speaker | null> {
  const targetBase = baseUrl || './tts';
  let resolvedSpeaker: Speaker | null = null;

  const runTransition = async (): Promise<void> => {
    if (gen !== activeGen) return;

    if (
      activeSpeaker &&
      activeModelKey === modelKey &&
      activeSpeakerBaseUrl === targetBase
    ) {
      resolvedSpeaker = activeSpeaker;
      return;
    }

    const reader = await ensureReader(targetBase);
    if (gen !== activeGen) return;

    let nextSpeaker: Speaker;
    if (modelKey === 'maid-k2-3481') {
      const modelUrl = joinBaseUrl(targetBase, MAID_K2_MODEL_REL_PATH);
      const bytes = await fetchChecked(modelUrl, MAID_K2_MODEL_CHECK, {
        cache: false,
      });
      if (gen !== activeGen) return;
      releaseActiveSpeaker();
      nextSpeaker = await loadTts(bytes, { reader });
    } else {
      releaseActiveSpeaker();
      nextSpeaker = await loadTts('chibi-tts', {
        base: targetBase,
        cache: false,
        reader,
      });
    }

    activeSpeaker = nextSpeaker;
    activeModelKey = modelKey;
    activeSpeakerBaseUrl = targetBase;

    if (gen !== activeGen) return;
    resolvedSpeaker = nextSpeaker;
  };

  const nextChain = speakerTransition.then(runTransition, runTransition);
  speakerTransition = nextChain.catch(() => {});
  await nextChain;

  return gen === activeGen ? resolvedSpeaker : null;
}

async function handleSpeak(req: Extract<PetTtsWorkerRequest, { type: 'speak' }>): Promise<void> {
  const { gen, sentences, voice, speed, emotion, intensity, isPreview } = req;
  if (gen < activeGen) return;

  const modelKey = resolveModelKey(voice);

  let speaker: Speaker | null;
  try {
    speaker = await ensureSpeaker(modelKey, loadedBaseUrl, gen);
  } catch (err) {
    if (gen === activeGen) {
      post({
        type: 'error',
        gen,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (!speaker || gen !== activeGen) return;

  const chosenVoice = speaker.voices.includes(voice)
    ? voice
    : speaker.voices.includes('mio')
      ? 'mio'
      : speaker.voices[0] ?? 0;

  const clampedSpeed = Math.max(0.7, Math.min(1.5, Number.isFinite(speed) ? speed : 1.0));
  let spokenChunks = 0;

  for (let sentenceIndex = 0; sentenceIndex < sentences.length; sentenceIndex++) {
    if (gen !== activeGen) return;

    const sentence = sentences[sentenceIndex];
    if (!sentence || !sentence.trim()) continue;

    let utterances;
    try {
      utterances = speaker.utterances(sentence);
    } catch {
      continue;
    }

    if (!Array.isArray(utterances) || utterances.length === 0) {
      continue;
    }

    for (let uIdx = 0; uIdx < utterances.length; uIdx++) {
      if (gen !== activeGen) return;

      const utterance = utterances[uIdx];
      let rawSamples: Float32Array;
      let capturedTiming: PetTtsPhonemeTiming | undefined;
      try {
        rawSamples = speaker.synthesize(utterance, {
          voice: chosenVoice,
          speed: clampedSpeed,
          durations(timing) {
            let adjusted: number[];
            try {
              adjusted = adjustTtsDurations(timing, {
                emotion,
                intensity,
                isPreview,
              });
            } catch {
              adjusted = timing.frames;
            }
            capturedTiming = {
              symbols: timing.symbols,
              frames: adjusted,
              frameMs: speaker.frameMs,
            };
            return adjusted;
          },
        });
      } catch (err) {
        if (gen === activeGen) {
          post({
            type: 'error',
            gen,
            message: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      if (gen !== activeGen) return;
      if (!rawSamples || rawSamples.length === 0) continue;

      // Ensure a standalone buffer before transferring
      const samples =
        rawSamples.byteOffset === 0 && rawSamples.buffer.byteLength === rawSamples.byteLength
          ? rawSamples
          : new Float32Array(rawSamples);

      limitPeak(samples);
      spokenChunks += 1;

      post(
        {
          type: 'chunk',
          gen,
          sentenceIndex,
          sentence,
          samples,
          sampleRate: speaker.sampleRate,
          ...(capturedTiming ? { timing: capturedTiming } : {}),
        },
        [samples.buffer]
      );

      // Yield to event loop so cancel/new-speak messages can preempt remaining synthesis
      await yieldMacrotask();
      if (gen !== activeGen) return;
    }
  }

  if (gen === activeGen) {
    post({
      type: 'done',
      gen,
      spokenChunks,
    });
  }
}

self.onmessage = (event: MessageEvent<PetTtsWorkerRequest>) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'init') {
    loadedBaseUrl = data.baseUrl || './tts';
    void ensureReader(loadedBaseUrl)
      .then(() => {
        post({
          type: 'ready',
          sampleRate: 24000,
          voices: [...VALID_TTS_VOICES],
        });
      })
      .catch((err) => {
        post({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return;
  }

  if (data.type === 'cancel') {
    if (data.gen >= activeGen) {
      activeGen = data.gen;
    }
    return;
  }

  if (data.type === 'speak') {
    activeGen = data.gen;
    void handleSpeak(data);
  }
};
