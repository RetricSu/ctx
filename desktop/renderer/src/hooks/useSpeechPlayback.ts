import { useCallback, useEffect, useRef, useState } from "react";

export type SpeechPlaybackStatus = "idle" | "speaking" | "unavailable";

export function useSpeechPlayback(onError: (message: string) => void): {
  status: SpeechPlaybackStatus;
  speak(text: string): void;
  stop(): void;
} {
  const [status, setStatus] = useState<SpeechPlaybackStatus>(() => "speechSynthesis" in window ? "idle" : "unavailable");
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const stop = useCallback(() => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    utteranceRef.current = null;
    setStatus("idle");
  }, []);

  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) {
      setStatus("unavailable");
      onError("Local speech playback is unavailable on this system.");
      return;
    }
    const content = text.trim();
    if (!content) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(content);
    utterance.rate = 0.96;
    utterance.pitch = 1;
    utterance.lang = preferredLocale(content);
    const voice = preferredLocalVoice(window.speechSynthesis.getVoices(), utterance.lang);
    if (voice) utterance.voice = voice;
    utterance.addEventListener("start", () => setStatus("speaking"), { once: true });
    utterance.addEventListener("end", () => {
      if (utteranceRef.current === utterance) utteranceRef.current = null;
      setStatus("idle");
    }, { once: true });
    utterance.addEventListener("error", (event) => {
      if (event.error === "canceled" || event.error === "interrupted") return;
      if (utteranceRef.current === utterance) utteranceRef.current = null;
      setStatus("idle");
      onError("Could not play the kickoff question with the local system voice.");
    }, { once: true });
    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
  }, [onError]);

  useEffect(() => stop, [stop]);

  return { status, speak, stop };
}

function preferredLocale(text: string): string {
  const locales = [...navigator.languages, navigator.language].filter(Boolean);
  const requestedLanguage = /[\u3400-\u9fff]/u.test(text) ? "zh" : "en";
  return locales.find((locale) => locale.toLowerCase().startsWith(`${requestedLanguage}-`))
    ?? (requestedLanguage === "zh" ? "zh-CN" : "en-US");
}

function preferredLocalVoice(voices: SpeechSynthesisVoice[], locale: string): SpeechSynthesisVoice | null {
  const language = locale.toLowerCase().split("-", 1)[0];
  return voices.find((voice) => voice.localService && voice.lang.toLowerCase() === locale.toLowerCase())
    ?? voices.find((voice) => voice.localService && voice.lang.toLowerCase().startsWith(`${language}-`))
    ?? voices.find((voice) => voice.localService)
    ?? null;
}
