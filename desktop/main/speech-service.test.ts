import assert from "node:assert/strict";
import test from "node:test";
import {
  KokoroSpeechProvider,
  LOCAL_KOKORO_MODEL,
  LocalSpeechService,
  TransformersJsSpeechProvider,
  WhisperCppHttpProvider,
} from "./speech-service.js";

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

test("Kokoro provider returns locally generated WAV audio through the shared speech worker", async () => {
  const requests: Array<{ id: number; type: string; text?: string; language?: string }> = [];
  const listeners: Partial<Record<"message" | "error" | "exit", (value: unknown) => void>> = {};
  const fakeWorker = {
    postMessage(request: { id: number; type: string; text?: string; language?: string }): void {
      requests.push(request);
      const wav = new TextEncoder().encode("RIFFlocal-wave").buffer;
      queueMicrotask(() => listeners.message?.({ id: request.id, audio: wav, mimeType: "audio/wav" }));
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

  const result = await service.synthesize("先确认项目目标。", "zh-CN");

  assert.deepEqual(requests, [{
    id: 1,
    type: "synthesize",
    text: "先确认项目目标。",
    cacheDir: "/app/speech-models",
    language: "zh-CN",
  }]);
  assert.equal(result.mimeType, "audio/wav");
  assert.equal(result.provider, "sherpa-onnx");
  assert.equal(result.model, LOCAL_KOKORO_MODEL);
  assert.equal(new TextDecoder().decode(result.audio).startsWith("RIFF"), true);
  await service.stop();
});
