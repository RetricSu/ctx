import { MAX_SPEECH_SYNTHESIS_CHARACTERS, type SpeechSynthesis } from "../../shared/ipc.js";

const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });

/** A complete opening sentence can be synthesized while the rest is still arriving. */
export function firstSpokenSentence(text: string): string | undefined {
  const first = sentences.segment(text).containing(0)?.segment.trim();
  if (first && /[.!?。！？][”’"'）)]*$/u.test(first)) return first;
  return undefined;
}

type Synthesize = (text: string) => Promise<SpeechSynthesis>;
export interface PreparedVoiceLead {
  text: string;
  audio: Promise<SpeechSynthesis | null>;
}

export function prepareVoiceLead(text: string, synthesize: Synthesize): PreparedVoiceLead {
  return { text, audio: synthesize(text).catch(() => null) };
}

/** Called only with the confirmed reply. Keep at most one later batch in flight. */
export async function playVoiceReply(
  text: string, prepared: PreparedVoiceLead | null, synthesize: Synthesize,
  play: (audio: SpeechSynthesis) => Promise<void>, signal: AbortSignal,
): Promise<void> {
  // Let the existing IPC validator report overlong replies as a single request.
  const lead = text.length <= MAX_SPEECH_SYNTHESIS_CHARACTERS ? firstSpokenSentence(text) : undefined;
  const cached = lead && prepared?.text === lead ? await prepared.audio : null;
  if (signal.aborted) return;
  const audio = cached ?? await synthesize(lead ?? text);
  if (signal.aborted) return;
  const playing = play(audio);
  const tail = lead ? text.slice(lead.length).trim() : "";
  if (!tail || signal.aborted) return playing;
  const [, next] = await Promise.all([playing, synthesize(tail)]);
  if (!signal.aborted) await play(next);
}
