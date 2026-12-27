import { limitPeak, load, type Speaker } from 'chibi-runtime/tts';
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

let speakerPromise: Promise<Speaker> | null = null;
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

function ensureSpeaker(baseUrl: string): Promise<Speaker> {
  if (!speakerPromise) {
    loadedBaseUrl = baseUrl || './tts';
    speakerPromise = load('chibi-tts', {
      base: loadedBaseUrl,
      cache: false,
    }).catch((err) => {
      speakerPromise = null;
      throw err;
    });
  }
  return speakerPromise;
}

async function handleSpeak(req: Extract<PetTtsWorkerRequest, { type: 'speak' }>): Promise<void> {
  const { gen, sentences, voice, speed, emotion, intensity, isPreview } = req;
  if (gen < activeGen) return;

  let speaker: Speaker;
  try {
    speaker = await ensureSpeaker(loadedBaseUrl);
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
    void ensureSpeaker(loadedBaseUrl)
      .then((speaker) => {
        post({
          type: 'ready',
          sampleRate: speaker.sampleRate,
          voices: [...speaker.voices],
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
