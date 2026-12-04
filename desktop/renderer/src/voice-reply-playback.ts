import type { SpeechSynthesis } from "../../shared/ipc.js";

type Synthesize = (text: string) => Promise<SpeechSynthesis>;

/** Synthesize the confirmed reply as one utterance so Kokoro keeps sentence-level prosody. */
export async function playVoiceReply(
  text: string, synthesize: Synthesize,
  play: (audio: SpeechSynthesis) => Promise<void>, signal: AbortSignal,
): Promise<void> {
  const audio = await synthesize(text);
  if (!signal.aborted) await play(audio);
}
