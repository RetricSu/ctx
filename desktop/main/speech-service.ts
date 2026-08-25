import { Worker } from "node:worker_threads";
import type {
  SpeechCapability,
  SpeechInspection,
  SpeechTranscription,
  TranscribeSpeechInput,
} from "../shared/ipc.js";

const DEFAULT_WHISPER_ENDPOINT = "http://127.0.0.1:8080/inference";
const INSPECTION_TIMEOUT_MS = 1_200;
const TRANSCRIPTION_TIMEOUT_MS = 120_000;
const LOCAL_WHISPER_MODEL = "onnx-community/whisper-base";

export interface SpeechToTextProvider {
  inspect(): Promise<SpeechCapability>;
  transcribe(input: TranscribeSpeechInput): Promise<SpeechTranscription>;
  stop?(): Promise<void>;
}

export interface TextToSpeechProvider {
  inspect(): Promise<SpeechCapability>;
  synthesize(text: string): Promise<{ audio: Uint8Array; mimeType: "audio/wav" }>;
  stop?(): Promise<void>;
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

  transcribe(input: TranscribeSpeechInput): Promise<SpeechTranscription> {
    return this.transcription.transcribe(input);
  }

  async stop(): Promise<void> {
    await Promise.all([
      this.transcription.stop?.(),
      this.synthesis?.stop?.(),
    ]);
  }
}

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

interface WorkerPort {
  postMessage(value: SpeechWorkerRequest, transferList?: readonly ArrayBuffer[]): void;
  on(event: "message", listener: (response: SpeechWorkerResponse) => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  on(event: "exit", listener: (code: number) => void): this;
  terminate(): Promise<number>;
}

export class TransformersJsSpeechProvider implements SpeechToTextProvider {
  private worker: WorkerPort | null = null;
  private nextRequestId = 1;
  private readonly pending = new Map<number, {
    resolve(value: SpeechTranscription): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(private readonly options: {
    workerPath: string;
    cacheDir: string;
    createWorker?: (workerPath: string) => WorkerPort;
  }) {}

  async inspect(): Promise<SpeechCapability> {
    return {
      ready: true,
      provider: "Transformers.js",
      model: LOCAL_WHISPER_MODEL,
      detail: "Local Whisper is ready. The model downloads once on first use, then runs offline in an isolated worker.",
    };
  }

  transcribe(input: TranscribeSpeechInput): Promise<SpeechTranscription> {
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
    });
  }

  async stop(): Promise<void> {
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
      if (this.worker === worker) this.worker = null;
      this.rejectPending(error);
    });
    worker.on("exit", (code) => {
      if (this.worker === worker) this.worker = null;
      if (code !== 0) this.rejectPending(new Error(`Local speech worker exited with code ${code}.`));
    });
    this.worker = worker;
    return worker;
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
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
