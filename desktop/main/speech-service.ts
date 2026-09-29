import { access } from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type {
  SpeechCapability,
  SpeechInspection,
  SpeechStreamEvent,
  SpeechSynthesis,
  SpeechTranscription,
  TranscribeSpeechInput,
} from "../shared/ipc.js";
import { POCKET_TTS_MODEL, SENSE_VOICE_MODEL, STREAMING_ZIPFORMER_MODEL } from "./speech-models.js";
import { decodePcm16Wav, float32ToInt16Bytes } from "./speech-pcm.js";
import { finalizeTranscript } from "./speech-text.js";

const DEFAULT_WHISPER_ENDPOINT = "http://127.0.0.1:8080/inference";
const INSPECTION_TIMEOUT_MS = 1_200;
const TRANSCRIPTION_TIMEOUT_MS = 120_000;
const SYNTHESIS_TIMEOUT_MS = 300_000;
const DEFAULT_SPEECH_IDLE_UNLOAD_MS = 60_000;
const LOCAL_WHISPER_MODEL = "onnx-community/whisper-small";
export const LOCAL_KOKORO_MODEL = "sherpa-onnx/kokoro-int8-multi-lang-v1_1";
const LOCAL_KOKORO_DIRECTORY = "kokoro-int8-multi-lang-v1_1";
type SynthesisEngine = "kokoro" | "pocket";

export interface SpeechToTextProvider {
  inspect(): Promise<SpeechCapability>;
  transcribe(input: TranscribeSpeechInput): Promise<SpeechTranscription>;
  stop?(): Promise<void>;
}

/** Providers that can transcribe incrementally while the user is still speaking. */
export interface StreamingSpeechToTextProvider extends SpeechToTextProvider {
  startStream(): Promise<void>;
  /** Mono 16 kHz int16 PCM, headerless. Fire-and-forget; partials arrive via onStreamPartial. */
  pushStreamChunk(samples: Uint8Array): void;
  endStream(options?: SpeechStreamFinalizeOptions): Promise<SpeechTranscription>;
  cancelStream(): Promise<void>;
  onStreamPartial(listener: (text: string) => void): () => void;
}

export interface SpeechStreamFinalizeOptions {
  /** Skip the slower offline refinement pass when turn latency matters more than punctuation polish. */
  refine?: boolean;
}

export function isStreamingSpeechProvider(
  provider: SpeechToTextProvider,
): provider is StreamingSpeechToTextProvider {
  return "startStream" in provider && "pushStreamChunk" in provider && "endStream" in provider;
}

export interface TextToSpeechProvider {
  inspect(): Promise<SpeechCapability>;
  prepare?(): Promise<void>;
  synthesize(text: string, language?: string, speakerId?: number): Promise<SpeechSynthesis>;
  synthesizeStream?(
    text: string,
    language: string | undefined,
    speakerId: number | undefined,
    options: SpeechSynthesisStreamOptions,
  ): Promise<void>;
  stop?(): Promise<void>;
}

export interface SpeechSynthesisStreamChunk {
  /** Headerless mono little-endian int16 PCM. */
  pcm: Uint8Array;
  sampleRate: number;
  progress: number;
}

export interface SpeechSynthesisStreamOptions {
  signal?: AbortSignal;
  onChunk(chunk: SpeechSynthesisStreamChunk): void;
}

export class LocalSpeechService {
  constructor(
    private readonly transcription: SpeechToTextProvider,
    private readonly synthesis: TextToSpeechProvider | null = null,
  ) {}

  async inspect(): Promise<SpeechInspection> {
    const [transcription, synthesis] = await Promise.all([
      this.transcription.inspect(),
      this.synthesis?.inspect() ?? Promise.resolve(unavailableSynthesis()),
    ]);
    return { transcription, synthesis };
  }

  async transcribe(input: TranscribeSpeechInput): Promise<SpeechTranscription> {
    const result = await this.transcription.transcribe(input);
    const text = finalizeTranscript(result.text);
    if (!text) throw new Error("No speech detected. Try recording again.");
    return { ...result, text };
  }

  async startStream(): Promise<void> {
    return requireStreamingProvider(this.transcription).startStream();
  }

  pushStreamChunk(samples: Uint8Array): void {
    requireStreamingProvider(this.transcription).pushStreamChunk(samples);
  }

  async endStream(options?: SpeechStreamFinalizeOptions): Promise<SpeechTranscription> {
    const result = await requireStreamingProvider(this.transcription).endStream(options);
    const text = finalizeTranscript(result.text);
    if (!text) throw new Error("No speech detected. Try recording again.");
    return { ...result, text };
  }

  async cancelStream(): Promise<void> {
    return requireStreamingProvider(this.transcription).cancelStream();
  }

  /** Streams live partial transcripts when the transcription provider supports it. */
  onStreamEvent(listener: (event: SpeechStreamEvent) => void): () => void {
    if (!isStreamingSpeechProvider(this.transcription)) return () => undefined;
    return this.transcription.onStreamPartial((text) => listener({ kind: "partial", text }));
  }

  /** Whether voice input can stream partial transcripts instead of batch-transcribing. */
  supportsStreaming(): boolean {
    return isStreamingSpeechProvider(this.transcription);
  }

  synthesize(text: string, language?: string, speakerId?: number): Promise<SpeechSynthesis> {
    if (!this.synthesis) throw new Error("Local speech synthesis is not configured.");
    return this.synthesis.synthesize(text, language, speakerId);
  }

  synthesizeStream(
    text: string,
    language: string | undefined,
    speakerId: number | undefined,
    options: SpeechSynthesisStreamOptions,
  ): Promise<void> {
    if (!this.synthesis?.synthesizeStream) {
      throw new Error("The configured speech provider does not support streaming synthesis.");
    }
    return this.synthesis.synthesizeStream(text, language, speakerId, options);
  }

  async prepareSynthesis(): Promise<void> {
    if (!this.synthesis) throw new Error("Local speech synthesis is not configured.");
    await this.synthesis.prepare?.();
  }

  async stop(): Promise<void> {
    await Promise.all([
      this.transcription.stop?.(),
      this.synthesis?.stop?.(),
    ]);
  }
}

function requireStreamingProvider(provider: SpeechToTextProvider): StreamingSpeechToTextProvider {
  if (!isStreamingSpeechProvider(provider)) {
    throw new Error("The configured speech provider does not support streaming transcription.");
  }
  return provider;
}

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

type SpeechWorkerRequest = PrepareWorkerRequest
  | TranscriptionWorkerRequest
  | SynthesisWorkerRequest
  | StreamingSynthesisWorkerRequest
  | CancelSynthesisWorkerRequest;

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
  error?: string;
}

interface WorkerPort {
  postMessage(value: SpeechWorkerRequest, transferList?: readonly ArrayBuffer[]): void;
  on(event: "message", listener: (response: SpeechWorkerResponse) => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  on(event: "exit", listener: (code: number) => void): this;
  terminate(): Promise<number>;
}

/** Terminates an idle speech worker so ONNX models are actually released. */
class SpeechIdleUnloader {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(
    private readonly idleUnloadMs: number,
    private readonly isBusy: () => boolean,
    private readonly unload: () => void,
  ) {}

  hold(): void {
    this.clearTimer();
  }

  release(): void {
    this.clearTimer();
    if (this.disposed || this.isBusy()) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.disposed && !this.isBusy()) this.unload();
    }, this.idleUnloadMs);
    this.timer.unref?.();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  private clearTimer(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
  }
}

export class TransformersJsSpeechProvider implements SpeechToTextProvider {
  private worker: WorkerPort | null = null;
  private nextRequestId = 1;
  private readonly pending = new Map<number, {
    resolve(value: SpeechTranscription): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private readonly pendingSynthesis = new Map<number, {
    resolve(value: SpeechSynthesis): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
    engine: SynthesisEngine;
  }>();
  private readonly pendingStreamingSynthesis = new Map<number, {
    resolve(): void;
    reject(error: Error): void;
    onChunk(chunk: SpeechSynthesisStreamChunk): void;
    timer: ReturnType<typeof setTimeout>;
    removeAbortListener(): void;
  }>();
  private readonly pendingPrepare = new Map<number, {
    resolve(): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private readonly idle: SpeechIdleUnloader;

  constructor(private readonly options: {
    workerPath: string;
    cacheDir: string;
    createWorker?: (workerPath: string) => WorkerPort;
    idleUnloadMs?: number;
  }) {
    this.idle = new SpeechIdleUnloader(
      options.idleUnloadMs ?? DEFAULT_SPEECH_IDLE_UNLOAD_MS,
      () => this.pending.size > 0
        || this.pendingSynthesis.size > 0
        || this.pendingStreamingSynthesis.size > 0
        || this.pendingPrepare.size > 0,
      () => this.unloadIdleWorker(),
    );
  }

  async inspect(): Promise<SpeechCapability> {
    try {
      await this.prepare();
      return {
        ready: true,
        provider: "Transformers.js",
        model: LOCAL_WHISPER_MODEL,
        detail: "Local Whisper small is ready and runs offline after a one-time 260 MB download.",
      };
    } catch (error) {
      return {
        ready: false,
        provider: "Transformers.js",
        model: LOCAL_WHISPER_MODEL,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  prepare(): Promise<void> {
    this.idle.hold();
    const worker = this.requireWorker();
    const id = this.nextRequestId++;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPrepare.delete(id);
        reject(new Error("Local speech recognition timed out while loading."));
      }, TRANSCRIPTION_TIMEOUT_MS);
      timer.unref?.();
      this.pendingPrepare.set(id, { resolve, reject, timer });
      worker.postMessage({
        id,
        type: "prepare",
        cacheDir: this.options.cacheDir,
      });
    }).finally(() => this.idle.release());
  }

  prepareSynthesis(engine: SynthesisEngine = "kokoro"): Promise<void> {
    this.idle.hold();
    const worker = this.requireWorker();
    const id = this.nextRequestId++;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPrepare.delete(id);
        reject(new Error("Local speech synthesis timed out while loading."));
      }, SYNTHESIS_TIMEOUT_MS);
      timer.unref?.();
      this.pendingPrepare.set(id, { resolve, reject, timer });
      worker.postMessage({
        id,
        type: "prepare",
        cacheDir: this.options.cacheDir,
        synthesis: true,
        synthesisEngine: engine,
      });
    }).finally(() => this.idle.release());
  }

  transcribe(input: TranscribeSpeechInput): Promise<SpeechTranscription> {
    this.idle.hold();
    const worker = this.requireWorker();
    const id = this.nextRequestId++;
    const audio = Uint8Array.from(input.audio);
    return new Promise<SpeechTranscription>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Local speech recognition timed out."));
      }, TRANSCRIPTION_TIMEOUT_MS);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      worker.postMessage({
        id,
        type: "transcribe",
        audio: audio.buffer,
        cacheDir: this.options.cacheDir,
        language: input.language?.trim() || "auto",
      }, [audio.buffer]);
    }).finally(() => this.idle.release());
  }

  async inspectSynthesis(): Promise<SpeechCapability> {
    const modelPath = path.join(this.options.cacheDir, LOCAL_KOKORO_DIRECTORY, "model.int8.onnx");
    const installed = await access(modelPath).then(() => true, () => false);
    return {
      ready: true,
      provider: "sherpa-onnx",
      model: LOCAL_KOKORO_MODEL,
      detail: installed
        ? "Local Kokoro Chinese-English speech synthesis is ready and runs offline."
        : "Kokoro Chinese-English speech synthesis will download about 147 MB on first playback, then run locally and offline.",
    };
  }

  async inspectPocketSynthesis(): Promise<SpeechCapability> {
    const modelPath = path.join(
      this.options.cacheDir,
      POCKET_TTS_MODEL.directory,
      POCKET_TTS_MODEL.requiredFiles[0]!,
    );
    const installed = await access(modelPath).then(() => true, () => false);
    return {
      ready: true,
      provider: "sherpa-onnx",
      model: POCKET_TTS_MODEL.modelId,
      detail: installed
        ? "Pocket TTS English speech synthesis is ready and runs offline."
        : "Pocket TTS English speech synthesis will download about 98 MB on the first phone call, then run locally and offline.",
    };
  }

  synthesize(
    text: string,
    language = "auto",
    speakerId?: number,
    engine: SynthesisEngine = "kokoro",
  ): Promise<SpeechSynthesis> {
    this.idle.hold();
    const worker = this.requireWorker();
    const id = this.nextRequestId++;
    return new Promise<SpeechSynthesis>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSynthesis.delete(id);
        reject(new Error("Local speech synthesis timed out."));
      }, SYNTHESIS_TIMEOUT_MS);
      timer.unref?.();
      this.pendingSynthesis.set(id, { resolve, reject, timer, engine });
      worker.postMessage({
        id,
        type: "synthesize",
        text,
        cacheDir: this.options.cacheDir,
        language: language.trim() || "auto",
        synthesisEngine: engine,
        ...(speakerId !== undefined ? { speakerId } : {}),
      });
    }).finally(() => this.idle.release());
  }

  synthesizeStream(
    text: string,
    language = "auto",
    speakerId: number | undefined,
    options: SpeechSynthesisStreamOptions,
    engine: SynthesisEngine = "kokoro",
  ): Promise<void> {
    if (options.signal?.aborted) return Promise.reject(abortedSynthesisError());
    this.idle.hold();
    const worker = this.requireWorker();
    const id = this.nextRequestId++;
    return new Promise<void>((resolve, reject) => {
      const finishWithError = (error: Error): void => {
        const pending = this.pendingStreamingSynthesis.get(id);
        if (!pending) return;
        clearTimeout(pending.timer);
        pending.removeAbortListener();
        this.pendingStreamingSynthesis.delete(id);
        reject(error);
      };
      const timer = setTimeout(() => {
        worker.postMessage({ id: this.nextRequestId++, type: "synthesize-cancel", targetId: id });
        finishWithError(new Error("Local streaming speech synthesis timed out."));
      }, SYNTHESIS_TIMEOUT_MS);
      timer.unref?.();
      const abort = (): void => {
        worker.postMessage({ id: this.nextRequestId++, type: "synthesize-cancel", targetId: id });
        finishWithError(abortedSynthesisError());
      };
      options.signal?.addEventListener("abort", abort, { once: true });
      this.pendingStreamingSynthesis.set(id, {
        resolve,
        reject,
        onChunk: options.onChunk,
        timer,
        removeAbortListener: () => options.signal?.removeEventListener("abort", abort),
      });
      worker.postMessage({
        id,
        type: "synthesize-stream",
        text,
        cacheDir: this.options.cacheDir,
        language: language.trim() || "auto",
        synthesisEngine: engine,
        ...(speakerId !== undefined ? { speakerId } : {}),
      });
    }).finally(() => this.idle.release());
  }

  async stop(): Promise<void> {
    this.idle.dispose();
    const worker = this.worker;
    this.worker = null;
    this.rejectPending(new Error("Local speech worker stopped."));
    if (worker) await worker.terminate().catch(() => undefined);
  }

  private requireWorker(): WorkerPort {
    if (this.worker) return this.worker;
    const worker = this.options.createWorker?.(this.options.workerPath)
      ?? new Worker(this.options.workerPath);
    worker.on("message", (response) => {
      const prepare = this.pendingPrepare.get(response.id);
      if (prepare) {
        clearTimeout(prepare.timer);
        this.pendingPrepare.delete(response.id);
        if (response.error) prepare.reject(new Error(response.error));
        else prepare.resolve();
        return;
      }
      const synthesis = this.pendingSynthesis.get(response.id);
      if (synthesis) {
        clearTimeout(synthesis.timer);
        this.pendingSynthesis.delete(response.id);
        if (response.error) synthesis.reject(new Error(response.error));
        else if (response.audio && response.mimeType === "audio/wav") synthesis.resolve({
          audio: new Uint8Array(response.audio),
          mimeType: response.mimeType,
          provider: "sherpa-onnx",
          model: synthesis.engine === "pocket" ? POCKET_TTS_MODEL.modelId : LOCAL_KOKORO_MODEL,
        });
        else synthesis.reject(new Error("Local speech synthesis returned no audio."));
        return;
      }
      const streamingSynthesis = this.pendingStreamingSynthesis.get(response.id);
      if (streamingSynthesis) {
        if (response.audioChunk && response.sampleRate && response.sampleRate > 0) {
          try {
            streamingSynthesis.onChunk({
              pcm: new Uint8Array(response.audioChunk),
              sampleRate: response.sampleRate,
              progress: response.progress ?? 0,
            });
          } catch (error) {
            clearTimeout(streamingSynthesis.timer);
            streamingSynthesis.removeAbortListener();
            this.pendingStreamingSynthesis.delete(response.id);
            worker.postMessage({ id: this.nextRequestId++, type: "synthesize-cancel", targetId: response.id });
            streamingSynthesis.reject(error instanceof Error ? error : new Error(String(error)));
          }
          return;
        }
        clearTimeout(streamingSynthesis.timer);
        streamingSynthesis.removeAbortListener();
        this.pendingStreamingSynthesis.delete(response.id);
        if (response.error) streamingSynthesis.reject(new Error(response.error));
        else if (response.synthesisDone) streamingSynthesis.resolve();
        else streamingSynthesis.reject(new Error("Local streaming speech synthesis ended unexpectedly."));
        return;
      }
      const pending = this.pending.get(response.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(response.id);
      if (response.error) pending.reject(new Error(response.error));
      else if (response.text?.trim()) pending.resolve({
        text: response.text.trim(),
        provider: "Transformers.js",
        model: LOCAL_WHISPER_MODEL,
      });
      else pending.reject(new Error("Local speech recognition returned no text."));
    });
    worker.on("error", (error) => {
      if (this.worker !== worker) return;
      this.worker = null;
      this.rejectPending(error);
    });
    worker.on("exit", (code) => {
      if (this.worker !== worker) return;
      this.worker = null;
      if (code !== 0) this.rejectPending(new Error(`Local speech worker exited with code ${code}.`));
    });
    this.worker = worker;
    return worker;
  }

  private unloadIdleWorker(): void {
    const worker = this.worker;
    if (!worker) return;
    this.worker = null;
    void worker.terminate().catch(() => undefined);
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    for (const pending of this.pendingSynthesis.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingSynthesis.clear();
    for (const pending of this.pendingStreamingSynthesis.values()) {
      clearTimeout(pending.timer);
      pending.removeAbortListener();
      pending.reject(error);
    }
    this.pendingStreamingSynthesis.clear();
    for (const pending of this.pendingPrepare.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingPrepare.clear();
  }
}

interface StreamPrepareRequest {
  id: number;
  type: "stream-prepare";
  cacheDir: string;
}

interface StreamStartRequest {
  id: number;
  type: "stream-start";
  cacheDir: string;
}

interface StreamChunkRequest {
  id: number;
  type: "stream-chunk";
  samples: ArrayBuffer;
}

interface StreamEndRequest {
  id: number;
  type: "stream-end";
  cacheDir: string;
  refine: boolean;
}

interface StreamCancelRequest {
  id: number;
  type: "stream-cancel";
}

type StreamingWorkerRequest =
  | StreamPrepareRequest
  | StreamStartRequest
  | StreamChunkRequest
  | StreamEndRequest
  | StreamCancelRequest;

interface StreamingWorkerResponse {
  id: number;
  prepared?: boolean;
  partial?: string;
  text?: string;
  partialText?: string;
  error?: string;
}

interface StreamingWorkerPort {
  postMessage(value: StreamingWorkerRequest, transferList?: readonly ArrayBuffer[]): void;
  on(event: "message", listener: (response: StreamingWorkerResponse) => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  on(event: "exit", listener: (code: number) => void): this;
  terminate(): Promise<number>;
}

const STREAM_PROVIDER_NAME = "sherpa-onnx";
/** Defensive cap mirroring the renderer's 120 s recording limit (int16 bytes). */
const MAX_STREAM_CHUNK_BYTES_TOTAL = 16_000 * 120 * 2;

/**
 * Default STT: sherpa-onnx streaming zipformer (bilingual zh/en) for live
 * partials, with a SenseVoice offline pass producing the final transcript when
 * recording stops. Runs fully local and offline after a one-time download.
 */
export class SherpaStreamingSpeechProvider implements StreamingSpeechToTextProvider {
  private worker: StreamingWorkerPort | null = null;
  private nextRequestId = 1;
  private streaming = false;
  private pushedChunkBytes = 0;
  private readonly pendingPrepare = new Map<number, {
    resolve(): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private readonly pendingEnd = new Map<number, {
    resolve(value: SpeechTranscription): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
    refine: boolean;
  }>();
  private readonly partialListeners = new Set<(text: string) => void>();
  private readonly idle: SpeechIdleUnloader;

  constructor(private readonly options: {
    workerPath: string;
    cacheDir: string;
    createWorker?: (workerPath: string) => StreamingWorkerPort;
    idleUnloadMs?: number;
  }) {
    this.idle = new SpeechIdleUnloader(
      options.idleUnloadMs ?? DEFAULT_SPEECH_IDLE_UNLOAD_MS,
      () => this.streaming || this.pendingPrepare.size > 0 || this.pendingEnd.size > 0,
      () => this.unloadIdleWorker(),
    );
  }

  async inspect(): Promise<SpeechCapability> {
    try {
      await this.prepare();
      return {
        ready: true,
        provider: STREAM_PROVIDER_NAME,
        model: STREAMING_ZIPFORMER_MODEL.modelId,
        detail: "Local streaming speech recognition is ready and runs offline; a SenseVoice final pass refines the transcript when you stop.",
      };
    } catch (error) {
      return {
        ready: false,
        provider: STREAM_PROVIDER_NAME,
        model: STREAMING_ZIPFORMER_MODEL.modelId,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  prepare(): Promise<void> {
    this.idle.hold();
    const worker = this.requireWorker();
    const id = this.nextRequestId++;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPrepare.delete(id);
        reject(new Error("Local streaming speech recognition timed out while loading."));
      }, TRANSCRIPTION_TIMEOUT_MS);
      timer.unref?.();
      this.pendingPrepare.set(id, { resolve, reject, timer });
      worker.postMessage({ id, type: "stream-prepare", cacheDir: this.options.cacheDir });
    }).finally(() => this.idle.release());
  }

  async startStream(): Promise<void> {
    if (this.streaming) throw new Error("A speech stream is already active.");
    this.idle.hold();
    const worker = this.requireWorker();
    const id = this.nextRequestId++;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPrepare.delete(id);
        reject(new Error("Local streaming speech recognition timed out while starting."));
      }, TRANSCRIPTION_TIMEOUT_MS);
      timer.unref?.();
      this.pendingPrepare.set(id, {
        resolve: () => {
          this.streaming = true;
          this.pushedChunkBytes = 0;
          resolve();
        },
        reject,
        timer,
      });
      worker.postMessage({ id, type: "stream-start", cacheDir: this.options.cacheDir });
    }).finally(() => this.idle.release());
  }

  pushStreamChunk(samples: Uint8Array): void {
    const worker = this.worker;
    if (!this.streaming || !worker) return;
    if (this.pushedChunkBytes >= MAX_STREAM_CHUNK_BYTES_TOTAL) return;
    this.pushedChunkBytes += samples.byteLength;
    const copy = samples.slice().buffer as ArrayBuffer;
    worker.postMessage({ id: this.nextRequestId++, type: "stream-chunk", samples: copy }, [copy]);
  }

  async endStream(options: SpeechStreamFinalizeOptions = {}): Promise<SpeechTranscription> {
    if (!this.streaming) throw new Error("No active speech stream to finish.");
    this.idle.hold();
    this.streaming = false;
    const worker = this.requireWorker();
    const id = this.nextRequestId++;
    const refine = options.refine !== false;
    return new Promise<SpeechTranscription>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingEnd.delete(id);
        reject(new Error("Local speech recognition timed out."));
      }, TRANSCRIPTION_TIMEOUT_MS);
      timer.unref?.();
      this.pendingEnd.set(id, { resolve, reject, timer, refine });
      worker.postMessage({ id, type: "stream-end", cacheDir: this.options.cacheDir, refine });
    }).finally(() => this.idle.release());
  }

  async cancelStream(): Promise<void> {
    if (!this.streaming) return;
    this.streaming = false;
    this.worker?.postMessage({ id: this.nextRequestId++, type: "stream-cancel" });
    this.idle.release();
  }

  onStreamPartial(listener: (text: string) => void): () => void {
    this.partialListeners.add(listener);
    return () => this.partialListeners.delete(listener);
  }

  /** Batch compatibility: routes a finished WAV recording through the stream path. */
  async transcribe(input: TranscribeSpeechInput): Promise<SpeechTranscription> {
    const wav = input.audio.buffer.slice(
      input.audio.byteOffset,
      input.audio.byteOffset + input.audio.byteLength,
    ) as ArrayBuffer;
    const samples = decodePcm16Wav(wav);
    await this.startStream();
    try {
      this.pushStreamChunk(float32ToInt16Bytes(samples));
      return await this.endStream();
    } catch (error) {
      await this.cancelStream();
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.idle.dispose();
    const worker = this.worker;
    this.worker = null;
    this.streaming = false;
    this.rejectPending(new Error("Local speech worker stopped."));
    if (worker) await worker.terminate().catch(() => undefined);
  }

  private requireWorker(): StreamingWorkerPort {
    if (this.worker) return this.worker;
    const worker = this.options.createWorker?.(this.options.workerPath)
      ?? new Worker(this.options.workerPath);
    worker.on("message", (response) => {
      if (Object.prototype.hasOwnProperty.call(response, "partial")) {
        const text = response.partial ?? "";
        if (text) for (const listener of this.partialListeners) listener(text);
        return;
      }
      const prepare = this.pendingPrepare.get(response.id);
      if (prepare) {
        clearTimeout(prepare.timer);
        this.pendingPrepare.delete(response.id);
        if (response.error) prepare.reject(new Error(response.error));
        else prepare.resolve();
        return;
      }
      const pending = this.pendingEnd.get(response.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingEnd.delete(response.id);
      if (response.error) pending.reject(new Error(response.error));
      else if (response.text?.trim()) pending.resolve({
        text: response.text.trim(),
        provider: STREAM_PROVIDER_NAME,
        model: pending.refine
          ? `${STREAMING_ZIPFORMER_MODEL.modelId} + ${SENSE_VOICE_MODEL.modelId}`
          : STREAMING_ZIPFORMER_MODEL.modelId,
      });
      else pending.reject(new Error("Local speech recognition returned no text."));
    });
    worker.on("error", (error) => {
      if (this.worker !== worker) return;
      this.worker = null;
      this.streaming = false;
      this.rejectPending(error);
    });
    worker.on("exit", (code) => {
      if (this.worker !== worker) return;
      this.worker = null;
      this.streaming = false;
      if (code !== 0) this.rejectPending(new Error(`Local speech worker exited with code ${code}.`));
    });
    this.worker = worker;
    return worker;
  }

  private unloadIdleWorker(): void {
    const worker = this.worker;
    if (!worker) return;
    this.worker = null;
    void worker.terminate().catch(() => undefined);
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pendingPrepare.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingPrepare.clear();
    for (const pending of this.pendingEnd.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingEnd.clear();
  }
}

export class KokoroSpeechProvider implements TextToSpeechProvider {
  constructor(private readonly workerProvider: TransformersJsSpeechProvider) {}

  inspect(): Promise<SpeechCapability> {
    return this.workerProvider.inspectSynthesis();
  }

  prepare(): Promise<void> {
    return this.workerProvider.prepareSynthesis();
  }

  synthesize(text: string, language?: string, speakerId?: number): Promise<SpeechSynthesis> {
    return this.workerProvider.synthesize(text, language, speakerId);
  }

  synthesizeStream(
    text: string,
    language: string | undefined,
    speakerId: number | undefined,
    options: SpeechSynthesisStreamOptions,
  ): Promise<void> {
    return this.workerProvider.synthesizeStream(text, language, speakerId, options);
  }

  stop(): Promise<void> {
    return this.workerProvider.stop();
  }
}

/** English Pocket TTS for the phone line, sharing the existing speech worker. */
export class PocketSpeechProvider implements TextToSpeechProvider {
  constructor(private readonly workerProvider: TransformersJsSpeechProvider) {}

  inspect(): Promise<SpeechCapability> {
    return this.workerProvider.inspectPocketSynthesis();
  }

  prepare(): Promise<void> {
    return this.workerProvider.prepareSynthesis("pocket");
  }

  synthesize(text: string, language?: string, speakerId?: number): Promise<SpeechSynthesis> {
    return this.workerProvider.synthesize(text, language, speakerId, "pocket");
  }

  synthesizeStream(
    text: string,
    language: string | undefined,
    speakerId: number | undefined,
    options: SpeechSynthesisStreamOptions,
  ): Promise<void> {
    return this.workerProvider.synthesizeStream(text, language, speakerId, options, "pocket");
  }
}

function abortedSynthesisError(): Error {
  const error = new Error("Local streaming speech synthesis was cancelled.");
  error.name = "AbortError";
  return error;
}

export class WhisperCppHttpProvider implements SpeechToTextProvider {
  private readonly endpoint: URL;
  private readonly fetcher: typeof fetch;

  constructor(options: { endpoint?: string; fetcher?: typeof fetch } = {}) {
    this.endpoint = assertLoopbackEndpoint(options.endpoint ?? process.env.CTX_STT_ENDPOINT ?? DEFAULT_WHISPER_ENDPOINT);
    this.fetcher = options.fetcher ?? fetch;
  }

  async inspect(): Promise<SpeechCapability> {
    const controller = timeoutController(INSPECTION_TIMEOUT_MS);
    try {
      const healthUrl = new URL("/", this.endpoint);
      const response = await this.fetcher(healthUrl, { signal: controller.signal });
      return response.ok
        ? readyTranscription(this.endpoint)
        : unavailableTranscription(this.endpoint, `whisper.cpp returned HTTP ${response.status}.`);
    } catch {
      return unavailableTranscription(
        this.endpoint,
        `Start a local whisper.cpp server at ${this.endpoint.origin}, or set CTX_STT_ENDPOINT.`,
      );
    } finally {
      controller.abort();
    }
  }

  async transcribe(input: TranscribeSpeechInput): Promise<SpeechTranscription> {
    const controller = timeoutController(TRANSCRIPTION_TIMEOUT_MS);
    try {
      const form = new FormData();
      const audio = Uint8Array.from(input.audio);
      form.append("file", new Blob([audio.buffer], { type: input.mimeType }), "ctx-recording.wav");
      form.append("response_format", "json");
      form.append("language", input.language?.trim() || "auto");
      form.append("temperature", "0.0");
      const response = await this.fetcher(this.endpoint, {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      const body = await response.text();
      if (!response.ok) {
        throw new Error(`Local speech recognition failed with HTTP ${response.status}${body ? `: ${body.slice(0, 240)}` : "."}`);
      }
      const text = transcriptionText(body).trim();
      if (!text) throw new Error("Local speech recognition returned no text.");
      return { text, provider: "whisper.cpp", model: null };
    } catch (error) {
      if (controller.signal.aborted) throw new Error("Local speech recognition timed out.");
      if (error instanceof Error && error.message.startsWith("Local speech recognition")) throw error;
      throw new Error(`Could not reach local speech recognition at ${this.endpoint.origin}. Start whisper-server and try again.`);
    } finally {
      controller.abort();
    }
  }
}

function assertLoopbackEndpoint(value: string): URL {
  let endpoint: URL;
  try {
    endpoint = new URL(value);
  } catch {
    throw new Error("CTX_STT_ENDPOINT must be a valid loopback URL.");
  }
  const host = endpoint.hostname.replace(/^\[|\]$/g, "");
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!loopback || !["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error("CTX_STT_ENDPOINT must use HTTP(S) on localhost, 127.0.0.1, or ::1 without credentials.");
  }
  return endpoint;
}

function transcriptionText(body: string): string {
  try {
    const parsed = JSON.parse(body) as { text?: unknown };
    return typeof parsed.text === "string" ? parsed.text : "";
  } catch {
    return body;
  }
}

function timeoutController(milliseconds: number): AbortController {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  timer.unref?.();
  controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  return controller;
}

function readyTranscription(endpoint: URL): SpeechCapability {
  return {
    ready: true,
    provider: "whisper.cpp",
    model: null,
    detail: `Local transcription is ready at ${endpoint.origin}.`,
  };
}

function unavailableTranscription(endpoint: URL, detail: string): SpeechCapability {
  return { ready: false, provider: "whisper.cpp", model: null, detail: `${detail} Expected endpoint: ${endpoint.href}` };
}

function unavailableSynthesis(): SpeechCapability {
  return {
    ready: false,
    provider: "not configured",
    model: null,
    detail: "Local speech synthesis is reserved for the guided ctx interview flow.",
  };
}
