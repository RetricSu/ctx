import { useCallback, useEffect, useRef, useState } from "react";
import type { SpeechSynthesis } from "../../../shared/ipc.js";
import { playVoiceReply, type PreparedVoiceLead } from "../voice-reply-playback.js";

export type SpeechPlaybackStatus = "idle" | "preparing" | "speaking" | "unavailable";

export function synthesizeLocalSpeech(text: string, language = preferredLocale(text)): Promise<SpeechSynthesis> {
  const api = window.ctxDesktop;
  if (!api) return Promise.reject(new Error("Local speech playback is unavailable in this app session."));
  return api.synthesizeSpeech({ text, language });
}

export function useSpeechPlayback(onError: (message: string) => void): {
  status: SpeechPlaybackStatus;
  speak(text: string, prepared?: PreparedVoiceLead | null): void;
  stop(): void;
} {
  const [status, setStatus] = useState<SpeechPlaybackStatus>(() => window.ctxDesktop ? "idle" : "unavailable");
  const active = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setStatus(window.ctxDesktop ? "idle" : "unavailable");
  }, []);

  const speak = useCallback((text: string, prepared?: PreparedVoiceLead | null) => {
    if (!window.ctxDesktop) {
      setStatus("unavailable");
      onError("Local speech playback is unavailable in this app session.");
      return;
    }
    const content = text.trim();
    if (!content) return;
    active.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setStatus("preparing");
    const play = (result: SpeechSynthesis) => playWav(result, signal, () => setStatus("speaking"));
    const language = preferredLocale(content);
    const synthesize = (segment: string) => synthesizeLocalSpeech(segment, language);
    const playback = prepared === undefined
      ? synthesize(content).then(play)
      : playVoiceReply(content, prepared && preferredLocale(prepared.text) === language ? prepared : null, synthesize, play, signal);
    void playback.then(() => {
      if (!signal.aborted) setStatus("idle");
    }, (error: unknown) => {
      if (signal.aborted) return;
      controller.abort();
      setStatus("idle");
      onError(error instanceof Error ? error.message : String(error));
    });
  }, [onError]);

  useEffect(() => stop, [stop]);
  return { status, speak, stop };
}

async function playWav(result: SpeechSynthesis, signal: AbortSignal, onPlaying: () => void): Promise<void> {
  if (signal.aborted) return;
  const bytes = Uint8Array.from(result.audio);
  const url = URL.createObjectURL(new Blob([bytes.buffer], { type: result.mimeType }));
  const audio = new Audio(url);
  let stop: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      stop = () => {
        audio.pause();
        resolve();
      };
      signal.addEventListener("abort", stop, { once: true });
      audio.onplaying = () => { if (!signal.aborted) onPlaying(); };
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error("Could not play the locally generated speech."));
      void audio.play().catch(reject);
    });
  } finally {
    if (stop) signal.removeEventListener("abort", stop);
    audio.onplaying = audio.onended = audio.onerror = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(url);
  }
}

function preferredLocale(text: string): string {
  const locales = [...navigator.languages, navigator.language].filter(Boolean);
  const requestedLanguage = /[\u3400-\u9fff]/u.test(text) ? "zh" : "en";
  return locales.find((locale) => locale.toLowerCase().startsWith(`${requestedLanguage}-`))
    ?? (requestedLanguage === "zh" ? "zh-CN" : "en-US");
}
