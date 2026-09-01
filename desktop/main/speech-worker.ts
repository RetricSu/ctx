import { parentPort } from "node:worker_threads";
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline as streamPipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import { audioHasSpeech } from "./speech-text.js";

const MODEL_ID = "onnx-community/whisper-small";
const KOKORO_MODEL_ID = "sherpa-onnx/kokoro-int8-multi-lang-v1_1";
const KOKORO_DIRECTORY = "kokoro-int8-multi-lang-v1_1";
const KOKORO_ARCHIVE_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2";
const MAX_KOKORO_ARCHIVE_BYTES = 220 * 1024 * 1024;
const execFileAsync = promisify(execFile);
let transcriberPromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let synthesizerPromise: Promise<OfflineTts> | null = null;
let configuredCacheDir: string | null = null;

interface PrepareWorkerRequest {
  id: number;
  type: "prepare";
  cacheDir: string;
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
}

type SpeechWorkerRequest = PrepareWorkerRequest | TranscriptionWorkerRequest | SynthesisWorkerRequest;

interface SpeechWorkerResponse {
  id: number;
  text?: string;
  audio?: ArrayBuffer;
  mimeType?: "audio/wav";
  prepared?: boolean;
  error?: string;
}

interface GeneratedAudio {
  samples: Float32Array;
  sampleRate: number;
}

interface OfflineTts {
  generate(input: {
    text: string;
    enableExternalBuffer: boolean;
    generationConfig: unknown;
  }): GeneratedAudio;
}

interface SherpaOnnxModule {
  OfflineTts: { createAsync(config: Record<string, unknown>): Promise<OfflineTts> };
  GenerationConfig: new (options: Record<string, unknown>) => unknown;
}

if (!parentPort) throw new Error("Speech worker must run inside a worker thread.");

parentPort.on("message", (request: SpeechWorkerRequest) => {
  const operation: Promise<SpeechWorkerResponse> = request.type === "prepare"
    ? requireTranscriber(request.cacheDir).then(() => ({ id: request.id, prepared: true } satisfies SpeechWorkerResponse))
    : request.type === "transcribe"
      ? transcribe(request).then((text) => ({ id: request.id, text } satisfies SpeechWorkerResponse))
      : synthesize(request).then((audio) => ({ id: request.id, audio: audio.buffer as ArrayBuffer, mimeType: "audio/wav" as const }));
  void operation.then(
    (response) => parentPort?.postMessage(response, response.audio ? [response.audio] : []),
    (error) => parentPort?.postMessage({ id: request.id, error: errorMessage(error) } satisfies SpeechWorkerResponse),
  );
});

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
  const chinese = /[\u3400-\u9fff]/u.test(request.text) || request.language.toLowerCase().startsWith("zh");
  const text = normalizeKokoroText(request.text);
  if (!text) throw new Error("Speech synthesis text is empty.");
  const sherpa = requireSherpaOnnx();
  const synthesizer = await requireSynthesizer(request.cacheDir, sherpa);
  // sherpa's async Node binding can intermittently reject with
  // "TTS settlement failed". This code already runs in an isolated worker, so
  // the synchronous API is safer and also serializes requests naturally.
  const audio = synthesizer.generate({
    text,
    // Electron cannot expose sherpa's native external buffer safely across the
    // worker boundary. Let the addon return owned samples and transfer our WAV.
    enableExternalBuffer: false,
    generationConfig: new sherpa.GenerationConfig({
      sid: chinese ? 3 : 0,
      speed: 0.98,
      silenceScale: 0.18,
    }),
  });
  if (!audio.samples.length || !Number.isFinite(audio.sampleRate) || audio.sampleRate <= 0) {
    throw new Error("Local Kokoro speech synthesis returned no audio.");
  }
  return encodePcm16Wav(audio.samples, audio.sampleRate);
}

function normalizeKokoroText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/❓/gu, "?")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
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
      return pipeline("automatic-speech-recognition", MODEL_ID, { dtype: "q8", device: "cpu" });
    });
  }
  return transcriberPromise;
}

async function requireSynthesizer(cacheDir: string, sherpa: SherpaOnnxModule): Promise<OfflineTts> {
  if (configuredCacheDir && configuredCacheDir !== cacheDir) {
    throw new Error("Local speech cache directory cannot change while the worker is running.");
  }
  configuredCacheDir = cacheDir;
  if (!synthesizerPromise) {
    synthesizerPromise = ensureKokoroModel(cacheDir).then(async (modelRoot) => {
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
      synthesizerPromise = null;
      throw error;
    });
  }
  return synthesizerPromise;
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
  const modelRoot = path.join(cacheDir, KOKORO_DIRECTORY);
  if (await modelIsReady(modelRoot)) return modelRoot;
  await mkdir(cacheDir, { recursive: true });
  const staging = await mkdtemp(path.join(cacheDir, ".kokoro-download-"));
  const archivePath = path.join(staging, "model.tar.bz2");
  try {
    await downloadModelArchive(archivePath);
    try {
      await execFileAsync("tar", ["-xjf", archivePath, "-C", staging]);
    } catch (error) {
      throw new Error(`Could not extract the local Kokoro model. Ensure the system tar command supports bzip2. ${errorMessage(error)}`);
    }
    const extracted = path.join(staging, KOKORO_DIRECTORY);
    if (!(await modelIsReady(extracted))) throw new Error("Downloaded Kokoro model is incomplete.");
    await rm(modelRoot, { recursive: true, force: true });
    await rename(extracted, modelRoot);
    return modelRoot;
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function downloadModelArchive(destination: string): Promise<void> {
  const response = await fetch(KOKORO_ARCHIVE_URL, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Could not download ${KOKORO_MODEL_ID}: HTTP ${response.status}.`);
  }
  const declaredSize = Number(response.headers.get("content-length") ?? "0");
  if (declaredSize > MAX_KOKORO_ARCHIVE_BYTES) throw new Error("Kokoro model archive exceeds the download limit.");
  let received = 0;
  const source = Readable.fromWeb(response.body as never);
  source.on("data", (chunk: Buffer) => {
    received += chunk.byteLength;
    if (received > MAX_KOKORO_ARCHIVE_BYTES) source.destroy(new Error("Kokoro model archive exceeds the download limit."));
  });
  await streamPipeline(source, createWriteStream(destination, { flags: "wx" }));
}

async function modelIsReady(modelRoot: string): Promise<boolean> {
  const required = [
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
  ];
  return Promise.all(required.map((entry) => access(path.join(modelRoot, entry)).then(() => true, () => false)))
    .then((results) => results.every(Boolean));
}

function requireSherpaOnnx(): SherpaOnnxModule {
  const require = createRequire(import.meta.url);
  return require("sherpa-onnx-node") as SherpaOnnxModule;
}

function decodePcm16Wav(buffer: ArrayBuffer): Float32Array {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44 || ascii(view, 0, 4) !== "RIFF" || ascii(view, 8, 4) !== "WAVE") {
    throw new Error("Recorded audio is not a valid WAV file.");
  }
  let offset = 12;
  let format: { channels: number; sampleRate: number; bitsPerSample: number } | null = null;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= view.byteLength) {
    const chunkId = ascii(view, offset, 4);
    const chunkLength = view.getUint32(offset + 4, true);
    const chunkData = offset + 8;
    if (chunkData + chunkLength > view.byteLength) throw new Error("Recorded WAV contains a truncated chunk.");
    if (chunkId === "fmt " && chunkLength >= 16) {
      if (view.getUint16(chunkData, true) !== 1) throw new Error("Recorded WAV must use PCM audio.");
      format = {
        channels: view.getUint16(chunkData + 2, true),
        sampleRate: view.getUint32(chunkData + 4, true),
        bitsPerSample: view.getUint16(chunkData + 14, true),
      };
    }
    if (chunkId === "data") {
      dataOffset = chunkData;
      dataLength = chunkLength;
      break;
    }
    offset = chunkData + chunkLength + (chunkLength % 2);
  }
  if (!format || dataOffset < 0) throw new Error("Recorded WAV is missing format or sample data.");
  if (format.channels !== 1 || format.sampleRate !== 16_000 || format.bitsPerSample !== 16) {
    throw new Error("Recorded WAV must be mono, 16 kHz, 16-bit PCM.");
  }
  const samples = new Float32Array(Math.floor(dataLength / 2));
  for (let index = 0; index < samples.length; index += 1) {
    const sample = view.getInt16(dataOffset + index * 2, true);
    samples[index] = sample < 0 ? sample / 0x8000 : sample / 0x7fff;
  }
  return samples;
}

function encodePcm16Wav(samples: Float32Array, sampleRate: number): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
}

function ascii(view: DataView, offset: number, length: number): string {
  let value = "";
  for (let index = 0; index < length; index += 1) value += String.fromCharCode(view.getUint8(offset + index));
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
