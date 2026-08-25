import { useCallback, useEffect, useRef, useState } from "react";

export type SpeechPlaybackStatus = "idle" | "preparing" | "speaking" | "unavailable";

export function useSpeechPlayback(onError: (message: string) => void): {
  status: SpeechPlaybackStatus;
  speak(text: string): void;
  stop(): void;
} {
  const [status, setStatus] = useState<SpeechPlaybackStatus>(() => window.ctxDesktop ? "idle" : "unavailable");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const requestRef = useRef(0);

  const releaseAudio = useCallback(() => {
    const audio = audioRef.current;
    audioRef.current = null;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
  }, []);

  const stop = useCallback(() => {
    requestRef.current += 1;
    releaseAudio();
    setStatus(window.ctxDesktop ? "idle" : "unavailable");
  }, [releaseAudio]);

  const speak = useCallback((text: string) => {
    const api = window.ctxDesktop;
    if (!api) {
      setStatus("unavailable");
      onError("Local speech playback is unavailable in this app session.");
      return;
    }
    const content = text.trim();
    if (!content) return;
    const requestId = ++requestRef.current;
    releaseAudio();
    setStatus("preparing");
    void api.synthesizeSpeech({ text: content, language: preferredLocale(content) }).then(async (result) => {
      if (requestRef.current !== requestId) return;
      const bytes = Uint8Array.from(result.audio);
      const url = URL.createObjectURL(new Blob([bytes.buffer], { type: result.mimeType }));
      const audio = new Audio(url);
      audioRef.current = audio;
      audioUrlRef.current = url;
      audio.addEventListener("playing", () => {
        if (requestRef.current === requestId) setStatus("speaking");
      }, { once: true });
      audio.addEventListener("ended", () => {
        if (requestRef.current !== requestId) return;
        releaseAudio();
        setStatus("idle");
      }, { once: true });
      audio.addEventListener("error", () => {
        if (requestRef.current !== requestId) return;
        releaseAudio();
        setStatus("idle");
        onError("Could not play the locally generated kickoff question.");
      }, { once: true });
      await audio.play();
    }).catch((error) => {
      if (requestRef.current !== requestId) return;
      releaseAudio();
      setStatus("idle");
      onError(errorMessage(error));
    });
  }, [onError, releaseAudio]);

  useEffect(() => stop, [stop]);

  return { status, speak, stop };
}

function preferredLocale(text: string): string {
  const locales = [...navigator.languages, navigator.language].filter(Boolean);
  const requestedLanguage = /[\u3400-\u9fff]/u.test(text) ? "zh" : "en";
  return locales.find((locale) => locale.toLowerCase().startsWith(`${requestedLanguage}-`))
    ?? (requestedLanguage === "zh" ? "zh-CN" : "en-US");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
