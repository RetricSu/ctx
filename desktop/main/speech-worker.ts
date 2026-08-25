import { parentPort } from "node:worker_threads";
import type { AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

const MODEL_ID = "onnx-community/whisper-base";
let transcriberPromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let configuredCacheDir: string | null = null;

interface SpeechWorkerRequest {
  id: number;
  type: "transcribe";
  audio: ArrayBuffer;
  cacheDir: string;
  language: string;
}

interface SpeechWorkerResponse {
  id: number;
  text?: string;
  error?: string;
}

if (!parentPort) throw new Error("Speech worker must run inside a worker thread.");

parentPort.on("message", (request: SpeechWorkerRequest) => {
  void transcribe(request).then(
    (text) => parentPort?.postMessage({ id: request.id, text } satisfies SpeechWorkerResponse),
    (error) => parentPort?.postMessage({ id: request.id, error: errorMessage(error) } satisfies SpeechWorkerResponse),
  );
});

async function transcribe(request: SpeechWorkerRequest): Promise<string> {
  if (request.type !== "transcribe") throw new Error("Unknown speech worker request.");
  const transcriber = await requireTranscriber(request.cacheDir);
  const audio = decodePcm16Wav(request.audio);
  const options = request.language === "auto"
    ? { task: "transcribe" as const }
    : { task: "transcribe" as const, language: request.language };
  const result = await transcriber(audio, options);
  if (Array.isArray(result)) throw new Error("Local speech model returned an unexpected batch result.");
  return result.text.trim();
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

function ascii(view: DataView, offset: number, length: number): string {
  let value = "";
  for (let index = 0; index < length; index += 1) value += String.fromCharCode(view.getUint8(offset + index));
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
