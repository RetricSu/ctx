import { useCallback, useEffect, useRef, useState } from "react";

const MAX_RECORDING_MS = 120_000;
const TARGET_SAMPLE_RATE = 16_000;
const PROCESSOR_BUFFER_SIZE = 1_024;

export type VoiceInputStatus = "idle" | "checking" | "recording" | "transcribing";

export function useVoiceInput(options: {
  requireSynthesis?: boolean;
  onTranscript(text: string): void;
  onError(message: string): void;
  onRecordingLimit?(): void;
}): {
  status: VoiceInputStatus;
  elapsedSeconds: number;
  /** Live partial transcript while streaming recognition is active. */
  partialText: string;
  toggle(): Promise<void>;
  cancel(): void;
} {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const generationRef = useRef(0);
  const [status, setStatusState] = useState<VoiceInputStatus>("idle");
  const statusRef = useRef<VoiceInputStatus>("idle");
  const setStatus = useCallback((value: VoiceInputStatus) => {
    statusRef.current = value;
    setStatusState(value);
  }, []);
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

  const stopCapture = useCallback((stopTracks = true) => {
    processorRef.current?.disconnect();
    sourceRef.current?.disconnect();
    processorRef.current = null;
    sourceRef.current = null;
    void audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
    if (stopTracks) streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    unsubscribePartialRef.current?.();
    unsubscribePartialRef.current = null;
  }, []);

  const finishStreamingRecording = useCallback(async () => {
    const generation = generationRef.current;
    streamingRef.current = false;
    stopCapture();
    clearTimers();
    if (mountedRef.current) setStatus("transcribing");
    try {
      const api = window.ctxDesktop;
      if (!api) throw new Error("Desktop speech API is unavailable.");
      const result = await api.endSpeechStream();
      if (mountedRef.current && generation === generationRef.current) optionsRef.current.onTranscript(result.text);
    } catch (error) {
      if (mountedRef.current && generation === generationRef.current) optionsRef.current.onError(errorMessage(error));
    } finally {
      if (mountedRef.current && generation === generationRef.current) {
        setStatus("idle");
        setElapsedSeconds(0);
        setPartialText("");
      }
    }
  }, [clearTimers, stopCapture]);

  const finishLegacyRecording = useCallback(async () => {
    const generation = generationRef.current;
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
      if (mountedRef.current && generation === generationRef.current) optionsRef.current.onTranscript(result.text);
    } catch (error) {
      if (mountedRef.current && generation === generationRef.current) optionsRef.current.onError(errorMessage(error));
    } finally {
      chunksRef.current = [];
      if (mountedRef.current && generation === generationRef.current) {
        setStatus("idle");
        setElapsedSeconds(0);
      }
    }
  }, [clearTimers]);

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
    const generation = generationRef.current;
    await api.startSpeechStream({ language: "auto" });
    if (!mountedRef.current || generation !== generationRef.current) {
      await api.cancelSpeechStream();
      throw new DOMException("Recording cancelled", "AbortError");
    }
    unsubscribePartialRef.current = api.onSpeechStreamEvent((event) => {
      if (event.kind === "partial" && mountedRef.current) setPartialText(event.text);
    });
    // A fixed-rate AudioContext resamples the device input to the recognizer's
    // 16 kHz; ScriptProcessorNode is deprecated but remains the only capture
    // path that needs no extra worklet asset inside the sandboxed renderer.
    const context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
    audioContextRef.current = context;
    const source = context.createMediaStreamSource(stream);
    sourceRef.current = source;
    const processor = context.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
    processorRef.current = processor;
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
    streamRef.current = stream;
    streamingRef.current = true;
  }, []);

  const startRecording = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) throw new Error("Desktop speech API is unavailable.");
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone capture is unavailable in this environment.");
    const generation = ++generationRef.current;
    setStatus("checking");
    if (optionsRef.current.requireSynthesis) {
      // Kokoro loads on its own worker while permission and recognition prepare.
      void api.prepareSpeechSynthesis().catch(() => undefined);
    }
    const streamPromise = navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    }).then((stream) => {
      // Permission can resolve before inspection. Keep the tracks cancellable
      // immediately, including when inspection itself is still pending.
      if (!mountedRef.current || generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
      } else streamRef.current = stream;
      return stream;
    });
    void streamPromise.catch(() => undefined);
    try {
      const inspection = await api.inspectSpeech();
      if (optionsRef.current.requireSynthesis && !inspection.synthesis.ready) throw new Error(inspection.synthesis.detail);
      if (!inspection.transcription.ready) throw new Error(inspection.transcription.detail);
    } catch (error) {
      void streamPromise.then((stream) => stream.getTracks().forEach((track) => track.stop())).catch(() => undefined);
      throw error;
    }
    const stream = await streamPromise;
    if (!mountedRef.current || generation !== generationRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    streamRef.current = stream;
    setPartialText("");
    // Prefer streaming recognition; providers without streaming support (e.g. a
    // user-hosted whisper.cpp endpoint) fall back to batch transcription.
    try {
      await startStreamingCapture(stream);
      if (!mountedRef.current || generation !== generationRef.current) {
        streamingRef.current = false;
        stopCapture();
        await api.cancelSpeechStream();
        return;
      }
    } catch {
      streamingRef.current = false;
      stopCapture(false);
      // startSpeechStream may have succeeded while a later capture step failed;
      // never leave a dangling stream session in the main process.
      void api.cancelSpeechStream().catch(() => undefined);
      if (!mountedRef.current || generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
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
    limitRef.current = setTimeout(() => {
      if (optionsRef.current.onRecordingLimit) optionsRef.current.onRecordingLimit();
      else void finishRecording();
    }, MAX_RECORDING_MS);
  }, [finishRecording, startStreamingCapture, stopCapture]);

  const toggle = useCallback(async () => {
    let generation = generationRef.current;
    try {
      if (statusRef.current === "recording") {
        await finishRecording();
        return;
      }
      if (statusRef.current === "idle") {
        const started = startRecording();
        generation = generationRef.current;
        await started;
      }
    } catch (error) {
      if (!mountedRef.current || generation !== generationRef.current) return;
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
        optionsRef.current.onError(errorMessage(error));
      }
    }
  }, [clearTimers, finishRecording, startRecording, stopCapture]);

  const cancel = useCallback(() => {
    generationRef.current += 1;
    statusRef.current = "idle";
    const wasStreaming = streamingRef.current;
    streamingRef.current = false;
    stopCapture();
    clearTimers();
    if (wasStreaming) void window.ctxDesktop?.cancelSpeechStream().catch(() => undefined);
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorder?.stream.getTracks().forEach((track) => track.stop());
    chunksRef.current = [];
    if (mountedRef.current) {
      setStatus("idle");
      setElapsedSeconds(0);
      setPartialText("");
    }
  }, [clearTimers, stopCapture]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancel();
    };
  }, [cancel]);

  return { status, elapsedSeconds, partialText, toggle, cancel };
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
