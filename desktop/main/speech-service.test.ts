import assert from "node:assert/strict";
import test from "node:test";
import {
  KokoroSpeechProvider,
  LOCAL_KOKORO_MODEL,
  LocalSpeechService,
  PocketSpeechProvider,
  SherpaStreamingSpeechProvider,
  TransformersJsSpeechProvider,
  WhisperCppHttpProvider,
} from "./speech-service.js";
import { POCKET_TTS_MODEL } from "./speech-models.js";

test("Whisper provider rejects non-loopback endpoints", () => {
  assert.throws(
    () => new WhisperCppHttpProvider({ endpoint: "https://speech.example.com/inference" }),
    /loopback|localhost/i,
  );
});

test("speech inspection reports local transcription and reserved synthesis separately", async () => {
  const requests: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    requests.push(String(input));
    return new Response("whisper.cpp", { status: 200 });
  }) as typeof fetch;
  const service = new LocalSpeechService(new WhisperCppHttpProvider({ fetcher }));

  const inspection = await service.inspect();

  assert.equal(inspection.transcription.ready, true);
  assert.equal(inspection.transcription.provider, "whisper.cpp");
  assert.equal(inspection.synthesis.ready, false);
  assert.deepEqual(requests, ["http://127.0.0.1:8080/"]);
});

test("speech transcription posts WAV audio to whisper.cpp and returns only recognized text", async () => {
  const requests: Array<{ url: string; method: string | undefined; body: FormData | null }> = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(input),
      method: init?.method,
      body: init?.body instanceof FormData ? init.body : null,
    });
    return new Response(JSON.stringify({ text: "  先確認產品目標。  " }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const service = new LocalSpeechService(new WhisperCppHttpProvider({ fetcher }));

  const result = await service.transcribe({
    audio: new Uint8Array(64),
    mimeType: "audio/wav",
    language: "auto",
  });

  assert.equal(result.text, "先确认产品目标。");
  assert.equal(result.provider, "whisper.cpp");
  const request = requests[0];
  assert.ok(request);
  assert.equal(request.url, "http://127.0.0.1:8080/inference");
  assert.equal(request.method, "POST");
  assert.equal(request.body?.get("response_format"), "json");
  assert.equal(request.body?.get("language"), "auto");
  assert.equal(request.body?.get("file") instanceof Blob, true);
});

test("speech transcription drops Whisper silence hallucinations", async () => {
  const fetcher = (async () => new Response(JSON.stringify({ text: " you " }), {
    status: 200,
    headers: { "content-type": "application/json" },
  })) as typeof fetch;
  const service = new LocalSpeechService(new WhisperCppHttpProvider({ fetcher }));

  await assert.rejects(
    () => service.transcribe({ audio: new Uint8Array(64), mimeType: "audio/wav", language: "auto" }),
    /No speech detected/,
  );
});

test("default local provider resolves worker transcription without exposing model I/O", async () => {
  const fakeWorker = {
    postMessage(request: { id: number }): void {
      queueMicrotask(() => listeners.message?.({ id: request.id, text: "本地转写完成" }));
    },
    on(event: "message" | "error" | "exit", listener: (value: unknown) => void) {
      listeners[event] = listener;
      return this;
    },
    async terminate(): Promise<number> { return 0; },
  };
  const listeners: Partial<Record<"message" | "error" | "exit", (value: unknown) => void>> = {};
  const provider = new TransformersJsSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });

  const inspection = await provider.inspect();
  const result = await provider.transcribe({ audio: new Uint8Array(64), mimeType: "audio/wav", language: "zh" });

  assert.equal(inspection.ready, true);
  assert.equal(inspection.model, "onnx-community/whisper-small");
  assert.equal(result.text, "本地转写完成");
  await provider.stop();
});

test("Kokoro provider prepares and returns locally generated WAV audio through the shared speech worker", async () => {
  const requests: Array<{
    id: number;
    type: string;
    text?: string;
    language?: string;
    synthesis?: boolean;
    speakerId?: number;
    synthesisEngine?: string;
  }> = [];
  const listeners: Partial<Record<"message" | "error" | "exit", (value: unknown) => void>> = {};
  const fakeWorker = {
    postMessage(request: {
      id: number;
      type: string;
      text?: string;
      language?: string;
      synthesis?: boolean;
      speakerId?: number;
      synthesisEngine?: string;
    }): void {
      requests.push(request);
      const wav = new TextEncoder().encode("RIFFlocal-wave").buffer;
      queueMicrotask(() => listeners.message?.(request.type === "prepare"
        ? { id: request.id, prepared: true }
        : { id: request.id, audio: wav, mimeType: "audio/wav" }));
    },
    on(event: "message" | "error" | "exit", listener: (value: unknown) => void) {
      listeners[event] = listener;
      return this;
    },
    async terminate(): Promise<number> { return 0; },
  };
  const workerProvider = new TransformersJsSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });
  const service = new LocalSpeechService(workerProvider, new KokoroSpeechProvider(workerProvider));

  await service.prepareSynthesis();
  const result = await service.synthesize("先确认项目目标。", "zh-CN", 73);

  assert.deepEqual(requests, [
    { id: 1, type: "prepare", cacheDir: "/app/speech-models", synthesis: true, synthesisEngine: "kokoro" },
    {
      id: 2,
      type: "synthesize",
      text: "先确认项目目标。",
      cacheDir: "/app/speech-models",
      language: "zh-CN",
      synthesisEngine: "kokoro",
      speakerId: 73,
    },
  ]);
  assert.equal(result.mimeType, "audio/wav");
  assert.equal(result.provider, "sherpa-onnx");
  assert.equal(result.model, LOCAL_KOKORO_MODEL);
  assert.equal(new TextDecoder().decode(result.audio).startsWith("RIFF"), true);
  await service.stop();
});

test("Pocket provider selects Pocket for phone preparation and synthesis", async () => {
  const requests: Array<{ id: number; type: string; synthesisEngine?: string }> = [];
  const listeners: Partial<Record<"message" | "error" | "exit", (value: unknown) => void>> = {};
  const fakeWorker = {
    postMessage(request: { id: number; type: string; synthesisEngine?: string }): void {
      requests.push(request);
      const wav = new TextEncoder().encode("RIFFpocket-wave").buffer;
      queueMicrotask(() => listeners.message?.(request.type === "prepare"
        ? { id: request.id, prepared: true }
        : { id: request.id, audio: wav, mimeType: "audio/wav" }));
    },
    on(event: "message" | "error" | "exit", listener: (value: unknown) => void) {
      listeners[event] = listener;
      return this;
    },
    async terminate(): Promise<number> { return 0; },
  };
  const workerProvider = new TransformersJsSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });
  const provider = new PocketSpeechProvider(workerProvider);

  await provider.prepare();
  const result = await provider.synthesize("Here is the decision.", "en");

  assert.deepEqual(requests.map(({ type, synthesisEngine }) => ({ type, synthesisEngine })), [
    { type: "prepare", synthesisEngine: "pocket" },
    { type: "synthesize", synthesisEngine: "pocket" },
  ]);
  assert.equal(result.model, POCKET_TTS_MODEL.modelId);
  assert.equal(result.provider, "sherpa-onnx");
  await workerProvider.stop();
});

test("Kokoro streams PCM chunks from the speech worker and cancels on abort", async () => {
  const requests: Array<{ id: number; type: string; targetId?: number }> = [];
  const listeners: Partial<Record<"message" | "error" | "exit", (value: unknown) => void>> = {};
  let streamRequestId = 0;
  let streamCount = 0;
  const fakeWorker = {
    postMessage(request: { id: number; type: string; targetId?: number }): void {
      requests.push(request);
      if (request.type === "synthesize-stream") {
        streamCount += 1;
        streamRequestId = request.id;
        queueMicrotask(() => {
          listeners.message?.({
            id: request.id,
            audioChunk: new Uint8Array([1, 0, 2, 0]).buffer,
            sampleRate: 24_000,
            progress: 0.25,
          });
          if (streamCount === 1) listeners.message?.({ id: request.id, synthesisDone: true });
        });
      }
    },
    on(event: "message" | "error" | "exit", listener: (value: unknown) => void) {
      listeners[event] = listener;
      return this;
    },
    async terminate(): Promise<number> { return 0; },
  };
  const workerProvider = new TransformersJsSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });
  const service = new LocalSpeechService(workerProvider, new KokoroSpeechProvider(workerProvider));
  const completedChunks: Array<{ pcm: Uint8Array; sampleRate: number; progress: number }> = [];
  await service.synthesizeStream("先汇报结论。", "zh-CN", 56, { onChunk: (chunk) => completedChunks.push(chunk) });
  assert.deepEqual(Array.from(completedChunks[0]?.pcm ?? []), [1, 0, 2, 0]);

  const controller = new AbortController();
  const chunks: Array<{ pcm: Uint8Array; sampleRate: number; progress: number }> = [];

  const streaming = service.synthesizeStream("马上汇报。", "zh-CN", 56, {
    signal: controller.signal,
    onChunk: (chunk) => {
      chunks.push(chunk);
      controller.abort();
    },
  });

  await assert.rejects(streaming, (error: Error) => error.name === "AbortError");
  assert.equal(streamRequestId > 0, true);
  assert.deepEqual(Array.from(chunks[0]?.pcm ?? []), [1, 0, 2, 0]);
  assert.equal(chunks[0]?.sampleRate, 24_000);
  assert.ok(requests.some((request) => request.type === "synthesize-cancel" && request.targetId === streamRequestId));
  await service.stop();
});

interface FakeStreamRequest {
  id: number;
  type: string;
  samples?: ArrayBuffer;
  refine?: boolean;
}

function createFakeStreamingWorker(options: { finalText?: string; startError?: string; endDelayMs?: number } = {}) {
  const posted: FakeStreamRequest[] = [];
  const listeners: Partial<Record<"message" | "error" | "exit", (value: unknown) => void>> = {};
  const worker = {
    posted,
    terminateCount: 0,
    postMessage(request: FakeStreamRequest): void {
      posted.push(request);
      const chunkIndex = posted.filter((entry) => entry.type === "stream-chunk").length;
      const reply = (): void => {
        if (request.type === "stream-start" && options.startError) {
          listeners.message?.({ id: request.id, error: options.startError });
          return;
        }
        if (request.type === "stream-prepare" || request.type === "stream-start" || request.type === "stream-cancel") {
          listeners.message?.({ id: request.id, prepared: true });
        } else if (request.type === "stream-chunk") {
          listeners.message?.({ id: request.id, partial: `部分 ${chunkIndex}` });
        } else if (request.type === "stream-end") {
          listeners.message?.({ id: request.id, text: options.finalText ?? "  最終確認產品目標。  " });
        }
      };
      if (request.type === "stream-end" && options.endDelayMs) {
        setTimeout(reply, options.endDelayMs).unref?.();
        return;
      }
      queueMicrotask(reply);
    },
    on(event: "message" | "error" | "exit", listener: (value: unknown) => void) {
      listeners[event] = listener;
      return worker;
    },
    async terminate(): Promise<number> {
      worker.terminateCount += 1;
      return 0;
    },
  };
  return worker;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function minimalWav(seconds = 0.5): Uint8Array {
  const sampleCount = Math.floor(16_000 * seconds);
  const buffer = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(buffer);
  const write = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + sampleCount * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, sampleCount * 2, true);
  for (let index = 0; index < sampleCount; index += 1) {
    view.setInt16(44 + index * 2, Math.round(Math.sin(index / 25) * 8_000), true);
  }
  return new Uint8Array(buffer);
}

test("sherpa streaming provider streams partials and returns a finalized final transcript", async () => {
  const fakeWorker = createFakeStreamingWorker();
  const provider = new SherpaStreamingSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });
  const partials: string[] = [];
  const service = new LocalSpeechService(provider);
  const unsubscribe = service.onStreamEvent((event) => {
    if (event.kind === "partial") partials.push(event.text);
  });

  const inspection = await service.inspect();
  assert.equal(inspection.transcription.ready, true);
  assert.equal(inspection.transcription.provider, "sherpa-onnx");

  await service.startStream();
  service.pushStreamChunk(new Uint8Array(8_000));
  service.pushStreamChunk(new Uint8Array(8_000));
  await new Promise((resolve) => setImmediate(resolve));
  const result = await service.endStream();

  assert.deepEqual(partials, ["部分 1", "部分 2"]);
  // Final text goes through the same traditional-to-simplified finalization.
  assert.equal(result.text, "最终确认产品目标。");
  assert.equal(result.provider, "sherpa-onnx");
  const types = fakeWorker.posted.map((request) => request.type);
  assert.deepEqual(types, ["stream-prepare", "stream-start", "stream-chunk", "stream-chunk", "stream-end"]);
  assert.equal(fakeWorker.posted.find((request) => request.type === "stream-end")?.refine, true);
  unsubscribe();
  await service.stop();
});

test("sherpa streaming provider can finish a latency-sensitive turn without offline refinement", async () => {
  const fakeWorker = createFakeStreamingWorker({ finalText: "低延迟结果" });
  const provider = new SherpaStreamingSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });

  await provider.startStream();
  provider.pushStreamChunk(new Uint8Array(8_000));
  const result = await provider.endStream({ refine: false });

  assert.equal(result.text, "低延迟结果");
  assert.equal(result.model, "sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20");
  assert.equal(fakeWorker.posted.find((request) => request.type === "stream-end")?.refine, false);
  await provider.stop();
});

test("sherpa streaming provider batch shim routes WAV through start-chunk-end", async () => {
  const fakeWorker = createFakeStreamingWorker({ finalText: "批量结果" });
  const provider = new SherpaStreamingSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });
  const service = new LocalSpeechService(provider);

  const result = await service.transcribe({ audio: minimalWav(), mimeType: "audio/wav", language: "auto" });

  assert.equal(result.text, "批量结果");
  const types = fakeWorker.posted.map((request) => request.type);
  assert.deepEqual(types, ["stream-start", "stream-chunk", "stream-end"]);
  await service.stop();
});

test("sherpa streaming provider rejects end without start and surfaces worker errors", async () => {
  const fakeWorker = createFakeStreamingWorker({ startError: "model download failed" });
  const provider = new SherpaStreamingSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });

  await assert.rejects(() => provider.endStream(), /No active speech stream/);
  await assert.rejects(() => provider.startStream(), /model download failed/);
  // A failed start leaves no active stream behind.
  await assert.rejects(() => provider.endStream(), /No active speech stream/);
  await provider.stop();
});

test("non-streaming providers fail stream calls so the renderer can fall back to batch", async () => {
  const fetcher = (async () => new Response("ok", { status: 200 })) as typeof fetch;
  const service = new LocalSpeechService(new WhisperCppHttpProvider({ fetcher }));

  assert.equal(service.supportsStreaming(), false);
  await assert.rejects(() => service.startStream(), /does not support streaming/);
  await assert.rejects(() => service.endStream(), /does not support streaming/);
  // Partial subscription is a harmless no-op for batch providers.
  const unsubscribe = service.onStreamEvent(() => undefined);
  unsubscribe();
});

test("sherpa streaming provider stops accepting chunks beyond the duration cap", async () => {
  const fakeWorker = createFakeStreamingWorker();
  const provider = new SherpaStreamingSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    createWorker: () => fakeWorker as never,
  });
  await provider.startStream();
  const oneSecond = new Uint8Array(32_000);
  for (let second = 0; second < 130; second += 1) provider.pushStreamChunk(oneSecond);
  await provider.cancelStream();

  const chunks = fakeWorker.posted.filter((request) => request.type === "stream-chunk");
  assert.equal(chunks.length, 120);
  await provider.stop();
});

function createSherpaProvider(options: {
  idleUnloadMs?: number;
  workerOptions?: { finalText?: string; startError?: string; endDelayMs?: number };
} = {}) {
  const workers: Array<ReturnType<typeof createFakeStreamingWorker>> = [];
  const provider = new SherpaStreamingSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    ...(options.idleUnloadMs === undefined ? {} : { idleUnloadMs: options.idleUnloadMs }),
    createWorker: () => {
      const worker = createFakeStreamingWorker(options.workerOptions);
      workers.push(worker);
      return worker as never;
    },
  });
  return { provider, workers };
}

test("sherpa inspect/prepare unloads the worker after idle and reloads on the next start", async () => {
  const { provider, workers } = createSherpaProvider({ idleUnloadMs: 25 });

  const inspection = await provider.inspect();
  assert.equal(inspection.ready, true);
  assert.equal(workers.length, 1);
  await wait(80);
  assert.equal(workers[0]?.terminateCount, 1);

  const again = await provider.inspect();
  assert.equal(again.ready, true);
  assert.equal(workers.length, 2);

  await provider.startStream();
  assert.equal(workers.length, 2);
  await provider.cancelStream();
  await wait(80);
  assert.equal(workers[1]?.terminateCount, 1);
  await provider.stop();
});

test("sherpa does not unload while a stream or pending endStream is in flight", async () => {
  const { provider, workers } = createSherpaProvider({
    idleUnloadMs: 25,
    workerOptions: { endDelayMs: 80, finalText: "在途结果" },
  });

  await provider.startStream();
  await wait(80);
  assert.equal(workers[0]?.terminateCount, 0);

  const ended = provider.endStream();
  await wait(40);
  assert.equal(workers[0]?.terminateCount, 0);
  const result = await ended;
  assert.equal(result.text, "在途结果");
  assert.equal(workers[0]?.terminateCount, 0);
  await wait(80);
  assert.equal(workers[0]?.terminateCount, 1);
  await provider.stop();
});

test("Kokoro inspectSynthesis is a filesystem check and does not spawn a worker", async () => {
  let created = 0;
  const workerProvider = new TransformersJsSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/tmp/ctx-speech-inspect-synthesis-missing",
    createWorker: () => {
      created += 1;
      throw new Error("inspectSynthesis must not spawn a worker");
    },
  });
  const inspection = await new KokoroSpeechProvider(workerProvider).inspect();

  assert.equal(created, 0);
  assert.equal(inspection.ready, true);
  assert.equal(inspection.provider, "sherpa-onnx");
  assert.equal(inspection.model, LOCAL_KOKORO_MODEL);
});

test("Pocket inspection reports the phone model without spawning a worker", async () => {
  let created = 0;
  const workerProvider = new TransformersJsSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/tmp/ctx-speech-inspect-pocket-missing",
    createWorker: () => {
      created += 1;
      throw new Error("Pocket inspection must not spawn a worker");
    },
  });
  const inspection = await new PocketSpeechProvider(workerProvider).inspect();

  assert.equal(created, 0);
  assert.equal(inspection.ready, true);
  assert.equal(inspection.provider, "sherpa-onnx");
  assert.equal(inspection.model, POCKET_TTS_MODEL.modelId);
});

test("Kokoro synthesize unloads the worker after idle and reloads on the next call", async () => {
  const workers: Array<{ terminateCount: number }> = [];
  const workerProvider = new TransformersJsSpeechProvider({
    workerPath: "/app/speech-worker.js",
    cacheDir: "/app/speech-models",
    idleUnloadMs: 25,
    createWorker: () => {
      const posted: Array<{ id: number; type: string }> = [];
      const listeners: Partial<Record<"message" | "error" | "exit", (value: unknown) => void>> = {};
      const worker = {
        posted,
        terminateCount: 0,
        postMessage(request: { id: number; type: string }): void {
          posted.push(request);
          const wav = new TextEncoder().encode("RIFFlocal-wave").buffer;
          queueMicrotask(() => listeners.message?.({ id: request.id, audio: wav, mimeType: "audio/wav" }));
        },
        on(event: "message" | "error" | "exit", listener: (value: unknown) => void) {
          listeners[event] = listener;
          return worker;
        },
        async terminate(): Promise<number> {
          worker.terminateCount += 1;
          return 0;
        },
      };
      workers.push(worker);
      return worker as never;
    },
  });
  const provider = new KokoroSpeechProvider(workerProvider);

  await provider.synthesize("先确认项目目标。", "zh-CN");
  assert.equal(workers.length, 1);
  await wait(80);
  assert.equal(workers[0]?.terminateCount, 1);

  await provider.synthesize("再读一句。", "zh-CN");
  assert.equal(workers.length, 2);
  await wait(80);
  assert.equal(workers[1]?.terminateCount, 1);
  await provider.stop();
});
