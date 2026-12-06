import { parentPort } from "node:worker_threads";
import { access, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import {
  POCKET_TTS_MODEL,
  SENSE_VOICE_MODEL,
  STREAMING_ZIPFORMER_MODEL,
  ensureModelArchive,
  type ModelArchiveSpec,
} from "./speech-models.js";
import { decodePcm16Wav, encodePcm16Wav, float32ToInt16Bytes, int16BytesToFloat32 } from "./speech-pcm.js";
import { audioHasSpeech } from "./speech-text.js";

const MODEL_ID = "onnx-community/whisper-small";
const MODEL_REVISION = "36050c46d777d46dc4b5f43f6d90574fc38f8732";
const KOKORO_MODEL_ID = "sherpa-onnx/kokoro-int8-multi-lang-v1_1";
const KOKORO_MODEL: ModelArchiveSpec = {
  modelId: KOKORO_MODEL_ID,
  directory: "kokoro-int8-multi-lang-v1_1",
  archiveUrl: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2",
  maxArchiveBytes: 220 * 1024 * 1024,
  sha256: "259c9c8bc906d6078e4e0570421885dabb68b539c2f970fcbb890a58eeaf3e9c",
  requiredFiles: [
    "model.int8.onnx",
    "voices.bin",
    "tokens.txt",
    "lexicon-us-en.txt",
    "lexicon-zh.txt",
    "espeak-ng-data",
    "dict",
    "phone-zh.fst",
    "date-zh.fst",
    "number-zh.fst",
  ],
};
const SAMPLE_RATE = 16_000;
type SynthesisEngine = "kokoro" | "pocket";
/** Mirrors the renderer's 120 s recording cap; bounds stream memory defensively. */
const MAX_STREAM_SAMPLES = SAMPLE_RATE * 120;
let transcriberPromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let kokoroSynthesizerPromise: Promise<OfflineTts> | null = null;
let pocketSynthesizerPromise: Promise<OfflineTts> | null = null;
let pocketReferencePromise: Promise<{ samples: Float32Array; sampleRate: number }> | null = null;
let onlineRecognizerPromise: Promise<OnlineRecognizer> | null = null;
let onlineRecognizerInstance: OnlineRecognizer | null = null;
let offlineRecognizerPromise: Promise<OfflineRecognizer> | null = null;
let configuredCacheDir: string | null = null;

interface ActiveSpeechStream {
  cacheDir: string;
  stream: OnlineStream;
  committedText: string;
  chunks: Float32Array[];
  sampleCount: number;
}

let activeStream: ActiveSpeechStream | null = null;

interface PrepareWorkerRequest {
  id: number;
  type: "prepare";
  cacheDir: string;
  synthesis?: boolean;
  synthesisEngine?: SynthesisEngine;
}

interface TranscriptionWorkerRequest {
  id: number;
  type: "transcribe";
  audio: ArrayBuffer;
  cacheDir: string;
  language: string;
}

interface SynthesisWorkerRequest {
  id: number;
  type: "synthesize";
  text: string;
  cacheDir: string;
  language: string;
  speakerId?: number;
  synthesisEngine?: SynthesisEngine;
}

interface StreamingSynthesisWorkerRequest {
  id: number;
  type: "synthesize-stream";
  text: string;
  cacheDir: string;
  language: string;
  speakerId?: number;
  synthesisEngine?: SynthesisEngine;
}

interface CancelSynthesisWorkerRequest {
  id: number;
  type: "synthesize-cancel";
  targetId: number;
}

interface StreamStartWorkerRequest {
  id: number;
  type: "stream-start";
  cacheDir: string;
}

interface StreamPrepareWorkerRequest {
  id: number;
  type: "stream-prepare";
  cacheDir: string;
}

interface StreamChunkWorkerRequest {
  id: number;
  type: "stream-chunk";
  /** Mono 16 kHz int16 PCM bytes, transferred for zero-copy. */
  samples: ArrayBuffer;
}

interface StreamEndWorkerRequest {
  id: number;
  type: "stream-end";
  cacheDir: string;
  refine: boolean;
}

interface StreamCancelWorkerRequest {
  id: number;
  type: "stream-cancel";
}

type SpeechWorkerRequest = PrepareWorkerRequest
  | TranscriptionWorkerRequest
  | SynthesisWorkerRequest
  | StreamingSynthesisWorkerRequest
  | CancelSynthesisWorkerRequest
  | StreamPrepareWorkerRequest
  | StreamStartWorkerRequest
  | StreamChunkWorkerRequest
  | StreamEndWorkerRequest
  | StreamCancelWorkerRequest;

interface SpeechWorkerResponse {
  id: number;
  text?: string;
  audio?: ArrayBuffer;
  audioChunk?: ArrayBuffer;
  sampleRate?: number;
  progress?: number;
  synthesisDone?: boolean;
  mimeType?: "audio/wav";
  prepared?: boolean;
  /** Live partial transcript emitted in response to a stream chunk. */
  partial?: string;
  /** The streaming recognizer's own final text when the offline pass refined it. */
  partialText?: string;
  error?: string;
}

interface GeneratedAudio {
  samples: Float32Array;
  sampleRate: number;
}

interface OfflineTts {
  sampleRate: number;
  generate(input: {
    text: string;
    enableExternalBuffer: boolean;
    generationConfig: unknown;
  }): GeneratedAudio;
  generateAsync(input: {
    text: string;
    enableExternalBuffer: boolean;
    generationConfig: unknown;
    onProgress(info: { samples: Float32Array; progress: number }): number | boolean | void;
  }): Promise<GeneratedAudio>;
}

interface OnlineStream {
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void;
  inputFinished(): void;
}

interface OnlineRecognizer {
  createStream(): OnlineStream;
  isReady(stream: OnlineStream): boolean;
  decode(stream: OnlineStream): void;
  isEndpoint(stream: OnlineStream): boolean;
  reset(stream: OnlineStream): void;
  getResult(stream: OnlineStream): { text?: string };
}

interface OfflineStream {
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void;
}

interface OfflineRecognizer {
  createStream(): OfflineStream;
  decode(stream: OfflineStream): void;
  getResult(stream: OfflineStream): { text?: string };
}

interface SherpaOnnxModule {
  OfflineTts: { createAsync(config: Record<string, unknown>): Promise<OfflineTts> };
  GenerationConfig: new (options: Record<string, unknown>) => unknown;
  OnlineRecognizer: new (config: Record<string, unknown>) => OnlineRecognizer;
  OfflineRecognizer: { createAsync(config: Record<string, unknown>): Promise<OfflineRecognizer> };
  readWave(filename: string, enableExternalBuffer?: boolean): { samples: Float32Array; sampleRate: number };
}

if (!parentPort) throw new Error("Speech worker must run inside a worker thread.");

const cancelledSynthesis = new Set<number>();
const activeStreamingSynthesis = new Set<number>();

parentPort.on("message", (request: SpeechWorkerRequest) => {
  if (request.type === "synthesize-cancel") {
    if (activeStreamingSynthesis.has(request.targetId)) cancelledSynthesis.add(request.targetId);
    return;
  }
  const operation: Promise<SpeechWorkerResponse> = request.type === "prepare"
    ? (request.synthesis
      ? requireSynthesizer(request.cacheDir, requireSherpaOnnx(), request.synthesisEngine ?? "kokoro")
      : requireTranscriber(request.cacheDir))
      .then(() => ({ id: request.id, prepared: true } satisfies SpeechWorkerResponse))
    : request.type === "transcribe"
      ? transcribe(request).then((text) => ({ id: request.id, text } satisfies SpeechWorkerResponse))
      : request.type === "synthesize"
        ? synthesize(request).then((audio) => ({ id: request.id, audio: audio.buffer as ArrayBuffer, mimeType: "audio/wav" as const }))
        : request.type === "synthesize-stream"
          ? synthesizeStream(request).then(() => ({ id: request.id, synthesisDone: true } satisfies SpeechWorkerResponse))
        : request.type === "stream-prepare"
          ? requireOnlineRecognizer(request.cacheDir)
            .then(() => ({ id: request.id, prepared: true } satisfies SpeechWorkerResponse))
          : request.type === "stream-start"
            ? startStream(request.cacheDir).then(() => ({ id: request.id, prepared: true } satisfies SpeechWorkerResponse))
          : request.type === "stream-chunk"
            ? Promise.resolve(pushStreamChunk(request))
            : request.type === "stream-end"
              ? endStream(request.cacheDir, request.refine).then((result) => ({
                id: request.id,
                text: result.text,
                partialText: result.partialText,
              } satisfies SpeechWorkerResponse))
              : Promise.resolve(cancelStream(request.id));
  void operation.then(
    (response) => parentPort?.postMessage(response, response.audio ? [response.audio] : []),
    (error) => parentPort?.postMessage({ id: request.id, error: errorMessage(error) } satisfies SpeechWorkerResponse),
  );
});

async function startStream(cacheDir: string): Promise<void> {
  const recognizer = await requireOnlineRecognizer(cacheDir);
  activeStream = { cacheDir, stream: recognizer.createStream(), committedText: "", chunks: [], sampleCount: 0 };
}

function pushStreamChunk(request: StreamChunkWorkerRequest): SpeechWorkerResponse {
  const session = activeStream;
  if (!session) throw new Error("No active speech stream. Start one before pushing audio.");
  const recognizer = requireLoadedOnlineRecognizer();
  // The wire format is int16 PCM (half the IPC bytes of float32).
  let samples = int16BytesToFloat32(new Uint8Array(request.samples));
  if (session.sampleCount + samples.length > MAX_STREAM_SAMPLES) {
    const remaining = Math.max(0, MAX_STREAM_SAMPLES - session.sampleCount);
    samples = samples.subarray(0, remaining);
  }
  if (samples.length > 0) {
    if (session.sampleCount === 0) {
      // Load on the native async thread while the first microphone frames arrive.
      // Finalization shares this promise and retains its streaming-text fallback.
      void requireOfflineRecognizer(session.cacheDir).catch(() => undefined);
    }
    session.chunks.push(samples);
    session.sampleCount += samples.length;
    session.stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
    while (recognizer.isReady(session.stream)) recognizer.decode(session.stream);
    if (recognizer.isEndpoint(session.stream)) {
      session.committedText = joinTranscript(session.committedText, recognizer.getResult(session.stream).text ?? "");
      recognizer.reset(session.stream);
    }
  }
  const current = recognizer.getResult(session.stream).text ?? "";
  return { id: request.id, partial: joinTranscript(session.committedText, current) };
}

async function endStream(cacheDir: string, refine = true): Promise<{ text: string; partialText: string }> {
  const session = activeStream;
  activeStream = null;
  if (!session) throw new Error("No active speech stream to finish.");
  const recognizer = requireLoadedOnlineRecognizer();
  session.stream.inputFinished();
  // Tail padding so the recognizer flushes the final frames.
  session.stream.acceptWaveform({ samples: new Float32Array(Math.floor(SAMPLE_RATE * 0.5)), sampleRate: SAMPLE_RATE });
  while (recognizer.isReady(session.stream)) recognizer.decode(session.stream);
  const partialText = joinTranscript(session.committedText, recognizer.getResult(session.stream).text ?? "");
  const samples = concatSamples(session.chunks, session.sampleCount);
  if (!audioHasSpeech(samples)) throw new Error("No speech detected. Try recording again.");
  if (!refine) return { text: partialText, partialText };
  // High-quality final pass with SenseVoice on the whole utterance. Fall back to
  // the streaming transcript when the offline model is unavailable or fails.
  try {
    const offline = await requireOfflineRecognizer(cacheDir);
    const offlineStream = offline.createStream();
    offlineStream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
    offline.decode(offlineStream);
    const refined = offline.getResult(offlineStream).text ?? "";
    if (refined.trim()) return { text: refined, partialText };
  } catch {
    // The streaming transcript below remains the final result.
  }
  return { text: partialText, partialText };
}

function cancelStream(id: number): SpeechWorkerResponse {
  activeStream = null;
  return { id, prepared: true };
}

function joinTranscript(committed: string, current: string): string {
  const head = committed.trim();
  const tail = current.trim();
  if (!head) return tail;
  if (!tail) return head;
  return /[\u3400-\u9fff]$/u.test(head) && /^[\u3400-\u9fff]/u.test(tail) ? `${head}${tail}` : `${head} ${tail}`;
}

function concatSamples(chunks: Float32Array[], total: number): Float32Array {
  const samples = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    samples.set(chunk, offset);
    offset += chunk.length;
  }
  return samples;
}

async function transcribe(request: TranscriptionWorkerRequest): Promise<string> {
  const transcriber = await requireTranscriber(request.cacheDir);
  const audio = decodePcm16Wav(request.audio);
  if (!audioHasSpeech(audio)) throw new Error("No speech detected. Try recording again.");
  const language = request.language === "auto"
    ? await detectSpeechLanguage(transcriber, audio)
    : request.language;
  const result = await transcriber(audio, {
    task: "transcribe",
    language,
    chunk_length_s: 30,
    stride_length_s: 5,
  });
  if (Array.isArray(result)) throw new Error("Local speech model returned an unexpected batch result.");
  return result.text.trim();
}

async function detectSpeechLanguage(transcriber: AutomaticSpeechRecognitionPipeline, audio: Float32Array): Promise<string> {
  const whisper = transcriber as unknown as {
    processor: (samples: Float32Array) => Promise<{ input_features: unknown }>;
    model: {
      generation_config: {
        decoder_start_token_id: number;
        lang_to_id: Record<string, number> | null;
      };
      generate(options: Record<string, unknown>): Promise<{ 0: { tolist(): Array<number | bigint> } }>;
    };
  };
  const languageIds = whisper.model.generation_config.lang_to_id;
  const startToken = whisper.model.generation_config.decoder_start_token_id;
  if (!languageIds || !Number.isFinite(startToken)) return "en";
  const features = await whisper.processor(audio);
  const output = await whisper.model.generate({
    inputs: features.input_features,
    decoder_input_ids: [startToken],
    max_new_tokens: 1,
    language: "en",
    task: "transcribe",
    return_timestamps: false,
  });
  const tokens = output[0].tolist().map(Number);
  const detectedId = tokens[tokens.length - 1];
  const token = Object.entries(languageIds).find(([, id]) => Number(id) === detectedId)?.[0];
  const code = token?.match(/^<\|([a-z]{2})\|>$/)?.[1];
  return code ?? "en";
}

async function synthesize(request: SynthesisWorkerRequest): Promise<Uint8Array> {
  const engine = request.synthesisEngine ?? "kokoro";
  const chinese = engine === "kokoro"
    && (/[\u3400-\u9fff]/u.test(request.text) || request.language.toLowerCase().startsWith("zh"));
  const text = normalizeSynthesisText(request.text);
  if (!text) throw new Error("Speech synthesis text is empty.");
  const sherpa = requireSherpaOnnx();
  const synthesizer = await requireSynthesizer(request.cacheDir, sherpa, engine);
  // sherpa's async Node binding can intermittently reject with
  // "TTS settlement failed". This code already runs in an isolated worker, so
  // the synchronous API is safer and also serializes requests naturally.
  const audio = synthesizer.generate({
    text,
    // Electron cannot expose sherpa's native external buffer safely across the
    // worker boundary. Let the addon return owned samples and transfer our WAV.
    enableExternalBuffer: false,
    generationConfig: await synthesisGenerationConfig(request, chinese, engine, sherpa, request.cacheDir),
  });
  if (!audio.samples.length || !Number.isFinite(audio.sampleRate) || audio.sampleRate <= 0) {
    throw new Error(`Local ${engine === "pocket" ? "Pocket" : "Kokoro"} speech synthesis returned no audio.`);
  }
  return encodePcm16Wav(audio.samples, audio.sampleRate);
}

async function synthesizeStream(request: StreamingSynthesisWorkerRequest): Promise<void> {
  const engine = request.synthesisEngine ?? "kokoro";
  const chinese = engine === "kokoro"
    && (/[\u3400-\u9fff]/u.test(request.text) || request.language.toLowerCase().startsWith("zh"));
  const text = normalizeSynthesisText(request.text);
  if (!text) throw new Error("Speech synthesis text is empty.");
  const sherpa = requireSherpaOnnx();
  activeStreamingSynthesis.add(request.id);
  try {
    const synthesizer = await requireSynthesizer(request.cacheDir, sherpa, engine);
    if (cancelledSynthesis.has(request.id)) return;
    await synthesizer.generateAsync({
      text,
      enableExternalBuffer: false,
      generationConfig: await synthesisGenerationConfig(request, chinese, engine, sherpa, request.cacheDir),
      onProgress: ({ samples, progress }) => {
        if (cancelledSynthesis.has(request.id)) return false;
        if (!samples.length) return true;
        const pcm = float32ToInt16Bytes(samples);
        const audioChunk = pcm.buffer as ArrayBuffer;
        parentPort?.postMessage({
          id: request.id,
          audioChunk,
          sampleRate: synthesizer.sampleRate,
          progress,
        } satisfies SpeechWorkerResponse, [audioChunk]);
        return !cancelledSynthesis.has(request.id);
      },
    });
  } finally {
    activeStreamingSynthesis.delete(request.id);
    cancelledSynthesis.delete(request.id);
  }
}

async function synthesisGenerationConfig(
  request: Pick<SynthesisWorkerRequest, "speakerId">,
  chinese: boolean,
  engine: SynthesisEngine,
  sherpa: SherpaOnnxModule,
  cacheDir: string,
): Promise<unknown> {
  if (engine === "pocket") {
    const reference = await requirePocketReference(cacheDir, sherpa);
    return new sherpa.GenerationConfig({
      referenceAudio: reference.samples,
      referenceSampleRate: reference.sampleRate,
    });
  }
  return new sherpa.GenerationConfig({
    sid: chinese ? request.speakerId ?? 3 : 0,
    speed: request.speakerId === undefined ? 0.98 : 1,
    silenceScale: request.speakerId === undefined ? 0.18 : 0.2,
  });
}

function normalizeSynthesisText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/❓/gu, "?")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

async function requireOnlineRecognizer(cacheDir: string): Promise<OnlineRecognizer> {
  assertStableCacheDir(cacheDir);
  if (!onlineRecognizerPromise) {
    onlineRecognizerPromise = ensureModelArchive(cacheDir, STREAMING_ZIPFORMER_MODEL).then((modelRoot) => {
      const sherpa = requireSherpaOnnx();
      const recognizer = new sherpa.OnlineRecognizer({
        featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
        modelConfig: {
          transducer: {
            encoder: path.join(modelRoot, "encoder-epoch-99-avg-1.int8.onnx"),
            decoder: path.join(modelRoot, "decoder-epoch-99-avg-1.onnx"),
            joiner: path.join(modelRoot, "joiner-epoch-99-avg-1.int8.onnx"),
          },
          tokens: path.join(modelRoot, "tokens.txt"),
          numThreads: 2,
          provider: "cpu",
          debug: false,
        },
        // greedy_search can lock onto all-blank output for some voices
        // (observed on synthetic English); beam search recovers those clips.
        decodingMethod: "modified_beam_search",
        maxActivePaths: 4,
        enableEndpoint: true,
        rule1MinTrailingSilence: 2.4,
        rule2MinTrailingSilence: 1.2,
        rule3MinUtteranceLength: 20,
      });
      onlineRecognizerInstance = recognizer;
      return recognizer;
    }).catch((error) => {
      onlineRecognizerPromise = null;
      onlineRecognizerInstance = null;
      throw error;
    });
  }
  return onlineRecognizerPromise;
}

function requireLoadedOnlineRecognizer(): OnlineRecognizer {
  // stream-start awaits requireOnlineRecognizer before activeStream is set, so
  // any chunk/end handled while a stream exists always sees the instance.
  if (!onlineRecognizerInstance) throw new Error("Streaming speech recognizer is not loaded.");
  return onlineRecognizerInstance;
}

async function requireOfflineRecognizer(cacheDir: string): Promise<OfflineRecognizer> {
  assertStableCacheDir(cacheDir);
  if (!offlineRecognizerPromise) {
    offlineRecognizerPromise = ensureModelArchive(cacheDir, SENSE_VOICE_MODEL).then((modelRoot) => {
      const sherpa = requireSherpaOnnx();
      return sherpa.OfflineRecognizer.createAsync({
        featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
        modelConfig: {
          senseVoice: {
            model: path.join(modelRoot, "model.int8.onnx"),
            useInverseTextNormalization: 1,
          },
          tokens: path.join(modelRoot, "tokens.txt"),
          numThreads: 2,
          provider: "cpu",
          debug: false,
        },
      });
    }).catch((error) => {
      offlineRecognizerPromise = null;
      throw error;
    });
  }
  return offlineRecognizerPromise;
}

function assertStableCacheDir(cacheDir: string): void {
  if (configuredCacheDir && configuredCacheDir !== cacheDir) {
    throw new Error("Local speech cache directory cannot change while the worker is running.");
  }
  configuredCacheDir = cacheDir;
}

async function requireTranscriber(cacheDir: string): Promise<AutomaticSpeechRecognitionPipeline> {
  if (configuredCacheDir && configuredCacheDir !== cacheDir) {
    throw new Error("Local speech cache directory cannot change while the worker is running.");
  }
  configuredCacheDir = cacheDir;
  if (!transcriberPromise) {
    transcriberPromise = import("@huggingface/transformers").then(async ({ env, pipeline }) => {
      env.cacheDir = cacheDir;
      env.allowLocalModels = true;
      env.allowRemoteModels = true;
      return pipeline("automatic-speech-recognition", MODEL_ID, {
        dtype: "q8",
        device: "cpu",
        revision: MODEL_REVISION,
      });
    });
  }
  return transcriberPromise;
}

async function requireSynthesizer(
  cacheDir: string,
  sherpa: SherpaOnnxModule,
  engine: SynthesisEngine,
): Promise<OfflineTts> {
  if (configuredCacheDir && configuredCacheDir !== cacheDir) {
    throw new Error("Local speech cache directory cannot change while the worker is running.");
  }
  configuredCacheDir = cacheDir;
  if (engine === "pocket") {
    if (!pocketSynthesizerPromise) {
      pocketSynthesizerPromise = ensureModelArchive(cacheDir, POCKET_TTS_MODEL).then((modelRoot) =>
        sherpa.OfflineTts.createAsync({
          model: {
            pocket: {
              lmFlow: path.join(modelRoot, "lm_flow.int8.onnx"),
              lmMain: path.join(modelRoot, "lm_main.int8.onnx"),
              encoder: path.join(modelRoot, "encoder.onnx"),
              decoder: path.join(modelRoot, "decoder.int8.onnx"),
              textConditioner: path.join(modelRoot, "text_conditioner.onnx"),
              vocabJson: path.join(modelRoot, "vocab.json"),
              tokenScoresJson: path.join(modelRoot, "token_scores.json"),
              voiceEmbeddingCacheCapacity: 4,
            },
            debug: false,
            numThreads: 2,
            provider: "cpu",
          },
          maxNumSentences: 1,
        })).catch((error) => {
        pocketSynthesizerPromise = null;
        throw error;
      });
    }
    return pocketSynthesizerPromise;
  }
  if (!kokoroSynthesizerPromise) {
    kokoroSynthesizerPromise = ensureKokoroModel(cacheDir).then(async (modelRoot) => {
      const [tokens, chineseLexicon] = await Promise.all([
        ensureCompatibleTokens(modelRoot),
        ensureCompatibleChineseLexicon(modelRoot),
      ]);
      return sherpa.OfflineTts.createAsync({
        model: {
          kokoro: {
            model: path.join(modelRoot, "model.int8.onnx"),
            voices: path.join(modelRoot, "voices.bin"),
            tokens,
            dataDir: path.join(modelRoot, "espeak-ng-data"),
            dictDir: path.join(modelRoot, "dict"),
            // Keep the order used by sherpa's official bilingual Kokoro sample.
            lexicon: [chineseLexicon, path.join(modelRoot, "lexicon-us-en.txt")].join(","),
          },
          debug: false,
          numThreads: 2,
          provider: "cpu",
        },
        ruleFsts: ["phone-zh.fst", "date-zh.fst", "number-zh.fst"]
          .map((file) => path.join(modelRoot, file))
          .join(","),
        maxNumSentences: 1,
      });
    }).catch((error) => {
      kokoroSynthesizerPromise = null;
      throw error;
    });
  }
  return kokoroSynthesizerPromise;
}

async function requirePocketReference(
  cacheDir: string,
  sherpa: SherpaOnnxModule,
): Promise<{ samples: Float32Array; sampleRate: number }> {
  if (!pocketReferencePromise) {
    pocketReferencePromise = ensureModelArchive(cacheDir, POCKET_TTS_MODEL).then((modelRoot) => {
      // Electron forbids the native external ArrayBuffer that sherpa returns by
      // default. Pocket passes this reference audio back into the addon, so ask
      // sherpa for ordinary V8-owned memory at the read boundary.
      const wave = sherpa.readWave(path.join(modelRoot, "test_wavs", "bria.wav"), false);
      if (!wave.samples.length || !Number.isFinite(wave.sampleRate) || wave.sampleRate <= 0) {
        throw new Error("Pocket TTS reference voice is invalid.");
      }
      return wave;
    }).catch((error) => {
      pocketReferencePromise = null;
      throw error;
    });
  }
  return pocketReferencePromise;
}

async function ensureCompatibleChineseLexicon(modelRoot: string): Promise<string> {
  const compatible = path.join(modelRoot, "lexicon-zh.ctx.txt");
  if (await access(compatible).then(() => true, () => false)) return compatible;
  const original = await readFile(path.join(modelRoot, "lexicon-zh.txt"), "utf8");
  // The upstream v1.1 archive contains `呣 ❓`, but ❓ is not in tokens.txt.
  // Replace only that malformed entry and keep the downloaded lexicon intact.
  const normalized = original.replace(/^呣 ❓\r?$/mu, "呣 ㄇ 4");
  const temporary = path.join(modelRoot, `.lexicon-zh.ctx-${process.pid}-${Date.now()}.tmp`);
  try {
    await writeFile(temporary, normalized, { encoding: "utf8", flag: "wx" });
    await rename(temporary, compatible);
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
  return compatible;
}

async function ensureCompatibleTokens(modelRoot: string): Promise<string> {
  const compatible = path.join(modelRoot, "tokens.ctx.txt");
  if (await access(compatible).then(() => true, () => false)) return compatible;
  const original = await readFile(path.join(modelRoot, "tokens.txt"), "utf8");
  const schwaId = original.match(/^ə\s+(\d+)\r?$/mu)?.[1];
  if (!schwaId) throw new Error("Kokoro token table is missing the schwa token.");
  // macOS's US English phonemizer emits the rhotic schwa ɚ, while this Kokoro
  // package contains only ə + ɹ. Alias ɚ to the trained schwa id so the sound is
  // not dropped. The following ɹ token remains intact when present.
  const normalized = `${original.trimEnd()}\nɚ ${schwaId}\n`;
  const temporary = path.join(modelRoot, `.tokens.ctx-${process.pid}-${Date.now()}.tmp`);
  try {
    await writeFile(temporary, normalized, { encoding: "utf8", flag: "wx" });
    await rename(temporary, compatible);
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
  return compatible;
}

async function ensureKokoroModel(cacheDir: string): Promise<string> {
  return ensureModelArchive(cacheDir, KOKORO_MODEL);
}

function requireSherpaOnnx(): SherpaOnnxModule {
  const require = createRequire(import.meta.url);
  return require("sherpa-onnx-node") as SherpaOnnxModule;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
