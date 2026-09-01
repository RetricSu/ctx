import { useCallback, useEffect, useRef, useState } from "react";

const MAX_RECORDING_MS = 120_000;
const TARGET_SAMPLE_RATE = 16_000;
const PROCESSOR_BUFFER_SIZE = 4_096;

export type VoiceInputStatus = "idle" | "checking" | "recording" | "transcribing";

export function useVoiceInput(options: {
  onTranscript(text: string): void;
  onError(message: string): void;
}): {
  status: VoiceInputStatus;
  elapsedSeconds: number;
  /** Live partial transcript while streaming recognition is active. */
  partialText: string;
  toggle(): Promise<void>;
} {
  const [status, setStatus] = useState<VoiceInputStatus>("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [partialText, setPartialText] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const limitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const streamingRef = useRef(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const unsubscribePartialRef = useRef<(() => void) | null>(null);

  const clearTimers = useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    if (limitRef.current) clearTimeout(limitRef.current);
    intervalRef.current = null;
    limitRef.current = null;
  }, []);

  const stopCapture = useCallback(() => {
    processorRef.current?.disconnect();
    sourceRef.current?.disconnect();
    processorRef.current = null;
    sourceRef.current = null;
    void audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    unsubscribePartialRef.current?.();
    unsubscribePartialRef.current = null;
  }, []);

  const finishStreamingRecording = useCallback(async () => {
    streamingRef.current = false;
    stopCapture();
    clearTimers();
    if (mountedRef.current) setStatus("transcribing");
    try {
      const api = window.ctxDesktop;
      if (!api) throw new Error("Desktop speech API is unavailable.");
      const result = await api.endSpeechStream();
      if (mountedRef.current) options.onTranscript(result.text);
    } catch (error) {
      if (mountedRef.current) options.onError(errorMessage(error));
    } finally {
      if (mountedRef.current) {
        setStatus("idle");
        setElapsedSeconds(0);
        setPartialText("");
      }
    }
  }, [clearTimers, options, stopCapture]);

  const finishLegacyRecording = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    recorderRef.current = null;
    clearTimers();
    const stopped = new Promise<Blob>((resolve) => {
      recorder.addEventListener("stop", () => {
        resolve(new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }));
      }, { once: true });
    });
    recorder.stop();
    recorder.stream.getTracks().forEach((track) => track.stop());
    if (mountedRef.current) setStatus("transcribing");
    try {
      const blob = await stopped;
      if (blob.size === 0) throw new Error("No audio was recorded.");
      const wav = await audioBlobToWav(blob);
      const api = window.ctxDesktop;
      if (!api) throw new Error("Desktop speech API is unavailable.");
      const result = await api.transcribeSpeech({
        audio: wav,
        mimeType: "audio/wav",
        language: "auto",
      });
      if (mountedRef.current) options.onTranscript(result.text);
    } catch (error) {
      if (mountedRef.current) options.onError(errorMessage(error));
    } finally {
      chunksRef.current = [];
      if (mountedRef.current) {
        setStatus("idle");
        setElapsedSeconds(0);
      }
    }
  }, [clearTimers, options]);

  const finishRecording = useCallback(async () => {
    if (streamingRef.current) {
      await finishStreamingRecording();
      return;
    }
    await finishLegacyRecording();
  }, [finishLegacyRecording, finishStreamingRecording]);

  /** Starts the streaming sherpa-onnx path. Throws when the provider cannot stream. */
  const startStreamingCapture = useCallback(async (stream: MediaStream) => {
    const api = window.ctxDesktop;
    if (!api) throw new Error("Desktop speech API is unavailable.");
    await api.startSpeechStream({ language: "auto" });
    unsubscribePartialRef.current = api.onSpeechStreamEvent((event) => {
      if (event.kind === "partial" && mountedRef.current) setPartialText(event.text);
    });
    // A fixed-rate AudioContext resamples the device input to the recognizer's
    // 16 kHz; ScriptProcessorNode is deprecated but remains the only capture
    // path that needs no extra worklet asset inside the sandboxed renderer.
    const context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
    const silent = context.createGain();
    silent.gain.value = 0;
    processor.onaudioprocess = (event) => {
      if (!streamingRef.current) return;
      const samples = event.inputBuffer.getChannelData(0);
      api.pushSpeechStreamChunk({ samples: float32ToInt16Bytes(samples) });
    };
    source.connect(processor);
    processor.connect(silent);
    silent.connect(context.destination);
    audioContextRef.current = context;
    sourceRef.current = source;
    processorRef.current = processor;
    streamRef.current = stream;
    streamingRef.current = true;
  }, []);

  const startRecording = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) throw new Error("Desktop speech API is unavailable.");
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone capture is unavailable in this environment.");
    setStatus("checking");
    const streamPromise = navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    try {
      const inspection = await api.inspectSpeech();
      if (!inspection.transcription.ready) throw new Error(inspection.transcription.detail);
    } catch (error) {
      void streamPromise.then((stream) => stream.getTracks().forEach((track) => track.stop())).catch(() => undefined);
      throw error;
    }
    const stream = await streamPromise;
    setPartialText("");
    // Prefer streaming recognition; providers without streaming support (e.g. a
    // user-hosted whisper.cpp endpoint) fall back to batch transcription.
    try {
      await startStreamingCapture(stream);
    } catch {
      streamingRef.current = false;
      stopCapture();
      // startSpeechStream may have succeeded while a later capture step failed;
      // never leave a dangling stream session in the main process.
      void api.cancelSpeechStream().catch(() => undefined);
      const mimeType = preferredRecordingMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      });
      recorderRef.current = recorder;
      recorder.start(250);
    }
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
    setStatus("recording");
    intervalRef.current = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1_000));
    }, 250);
    limitRef.current = setTimeout(() => void finishRecording(), MAX_RECORDING_MS);
  }, [finishRecording, startStreamingCapture, stopCapture]);

  const toggle = useCallback(async () => {
    try {
      if (status === "recording") {
        await finishRecording();
        return;
      }
      if (status === "idle") await startRecording();
    } catch (error) {
      streamingRef.current = false;
      stopCapture();
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
      recorderRef.current = null;
      chunksRef.current = [];
      clearTimers();
      void window.ctxDesktop?.cancelSpeechStream().catch(() => undefined);
      if (mountedRef.current) {
        setStatus("idle");
        setElapsedSeconds(0);
        setPartialText("");
        options.onError(errorMessage(error));
      }
    }
  }, [clearTimers, finishRecording, options, startRecording, status, stopCapture]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
      const wasStreaming = streamingRef.current;
      streamingRef.current = false;
      stopCapture();
      if (wasStreaming) void window.ctxDesktop?.cancelSpeechStream().catch(() => undefined);
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      recorder?.stream.getTracks().forEach((track) => track.stop());
    };
  }, [clearTimers, stopCapture]);

  return { status, elapsedSeconds, partialText, toggle };
}

function preferredRecordingMimeType(): string | undefined {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
    .find((mimeType) => MediaRecorder.isTypeSupported(mimeType));
}

/** Converts mono float32 PCM in [-1, 1] to little-endian int16 bytes. */
function float32ToInt16Bytes(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return bytes;
}

async function audioBlobToWav(blob: Blob): Promise<Uint8Array> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const frameCount = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    return encodePcm16Wav(rendered.getChannelData(0), TARGET_SAMPLE_RATE);
  } finally {
    await context.close();
  }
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

function errorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Microphone access was denied. Allow microphone access for ctx in system settings, then try again.";
  }
  return error instanceof Error ? error.message : String(error);
}
