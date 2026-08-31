import { useCallback, useEffect, useRef, useState } from "react";

const MAX_RECORDING_MS = 120_000;
const TARGET_SAMPLE_RATE = 16_000;

export type VoiceInputStatus = "idle" | "checking" | "recording" | "transcribing";

export function useVoiceInput(options: {
  onTranscript(text: string): void;
  onError(message: string): void;
}): {
  status: VoiceInputStatus;
  elapsedSeconds: number;
  toggle(): Promise<void>;
} {
  const [status, setStatus] = useState<VoiceInputStatus>("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const limitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const clearTimers = useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    if (limitRef.current) clearTimeout(limitRef.current);
    intervalRef.current = null;
    limitRef.current = null;
  }, []);

  const finishRecording = useCallback(async () => {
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
        language: await preferredSpeechLanguage(),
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

  const startRecording = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) throw new Error("Desktop speech API is unavailable.");
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone capture is unavailable in this environment.");
    setStatus("checking");
    const inspection = await api.inspectSpeech();
    if (!inspection.transcription.ready) throw new Error(inspection.transcription.detail);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    const mimeType = preferredRecordingMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    chunksRef.current = [];
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    });
    recorderRef.current = recorder;
    startedAtRef.current = Date.now();
    recorder.start(250);
    setElapsedSeconds(0);
    setStatus("recording");
    intervalRef.current = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1_000));
    }, 250);
    limitRef.current = setTimeout(() => void finishRecording(), MAX_RECORDING_MS);
  }, [finishRecording]);

  const toggle = useCallback(async () => {
    try {
      if (status === "recording") {
        await finishRecording();
        return;
      }
      if (status === "idle") await startRecording();
    } catch (error) {
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
      recorderRef.current = null;
      chunksRef.current = [];
      clearTimers();
      if (mountedRef.current) {
        setStatus("idle");
        setElapsedSeconds(0);
        options.onError(errorMessage(error));
      }
    }
  }, [clearTimers, finishRecording, options, startRecording, status]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      recorder?.stream.getTracks().forEach((track) => track.stop());
    };
  }, [clearTimers]);

  return { status, elapsedSeconds, toggle };
}

function preferredRecordingMimeType(): string | undefined {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
    .find((mimeType) => MediaRecorder.isTypeSupported(mimeType));
}

async function preferredSpeechLanguage(): Promise<string> {
  const locales = await preferredSystemLanguages();
  const locale = locales.find(Boolean) ?? navigator.languages.find(Boolean) ?? navigator.language ?? "en";
  return locale.toLowerCase().split("-", 1)[0] || "en";
}

async function preferredSystemLanguages(): Promise<string[]> {
  const api = window.ctxDesktop;
  if (!api?.getPreferredSystemLanguages) return [];
  try {
    return await api.getPreferredSystemLanguages();
  } catch {
    return [];
  }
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
