import type { AgentRun } from "../../shared/ipc.js";
import { splitsAssistantText, stripContinuityCandidates, type TaskTimelineItem } from "./task-timeline.js";

// Repeated on each spoken turn so returning to text does not depend on a sticky
// session persona. This is presentation guidance, never additional authority.
export function managerVoiceMessage(text: string): string {
  return `${text.trim()}\n\n[Voice conversation: for this reply, use the language I spoke. Answer naturally in one or two short sentences. Avoid Markdown, code, lists, raw paths, run IDs, and version strings. Describe technical work in plain spoken language; if a name matters, say it as words rather than punctuation. Ask one brief question if needed. All existing approval and permission boundaries still apply.]`;
}

export type ManagerVoiceReply = { kind: "waiting" } | { kind: "answer"; text: string } | { kind: "attention"; message: string };

/** Only consume this send's run and events which arrived after its snapshot. */
export function managerVoiceReply(
  timeline: readonly TaskTimelineItem[], run: Pick<AgentRun, "id" | "status"> | undefined, baseline: ReadonlySet<string>, message: string,
): ManagerVoiceReply {
  if (!run) return { kind: "waiting" };
  if (["failed", "stopped", "stale", "needs_attention"].includes(run.status)) {
    return { kind: "attention", message: "Manager stopped. Check Activity before continuing." };
  }
  let started = false;
  let text = "";
  let boundary = true;
  for (const item of timeline) {
    if (baseline.has(item.id) || item.kind !== "run" || item.event.runId !== run.id) continue;
    const event = item.event;
    if (event.kind === "followup" && event.status === "sent") {
      if (started) return { kind: "attention", message: "Another message reached Manager. Check Activity before continuing." };
      started = event.message === managerVoiceMessage(message);
      continue;
    }
    if (!started) continue;
    if (event.kind === "permission" || event.kind === "question") {
      return { kind: "attention", message: "Manager needs your response in Activity. Voice conversation is paused." };
    }
    if (event.kind === "error") return { kind: "attention", message: event.message };
    if (event.kind === "text") {
      if (boundary) text = "";
      text += event.text;
      boundary = false;
    } else if (event.kind === "idle") {
      const answer = spokenManagerText(text);
      return answer ? { kind: "answer", text: answer }
        : { kind: "attention", message: "Manager finished without a spoken reply. Check Activity." };
    } else if (splitsAssistantText(event.kind)) boundary = true;
  }
  return { kind: "waiting" };
}

export function spokenManagerText(text: string): string {
  const readable = stripContinuityCandidates(text)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/gm, "")
    .replace(/[*`~]/g, "")
    .replace(/(^|\s)_{1,2}(?=\S)/g, "$1")
    .replace(/(?<=\S)_{1,2}(?=\s|$)/g, "")
    .replace(/\s+/g, " ").trim();
  return speakableIdentifiers(readable);
}

const fileTypes: Record<string, string> = {
  ts: "Type Script file", tsx: "Type Script file", js: "Java Script file", jsx: "Java Script file",
  json: "JSON file", md: "Markdown file", css: "CSS file", html: "HTML file", wav: "WAV file",
};

/** Keep residual identifiers intelligible when a model ignores the voice-only prompt. */
function speakableIdentifiers(text: string): string {
  return text
    .replace(/\.(ts|tsx|js|jsx|json|md|css|html|wav)\b/gi, (_match, extension: string) => ` ${fileTypes[extension.toLowerCase()]}`)
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\b(?:STT|TTS|IPC|API|URL|JSON|CSS|HTML|WAV|PCM|ID)(?:\/(?:STT|TTS|IPC|API|URL|JSON|CSS|HTML|WAV|PCM|ID))*\b/g,
      (value) => value.split("/").map((acronym) => [...acronym].join(" ")).join(", "))
    .replace(/(?<=\d)_(?=\d)/g, ".")
    .replace(/[A-Za-z\d]+(?:[_/\\-][A-Za-z\d]+)+/g, (identifier) => identifier.replace(/[_/\\-]+/g, " "))
    .replace(/(?<=[A-Za-z])\.(?=[A-Za-z])/g, " ")
    .replace(/\b([A-Za-z]+)(\d+)\b/g, "$1 $2")
    .replace(/\bId\b/g, "I D")
    .replace(/@(?=[A-Za-z])/g, "")
    .replace(/\s+/g, " ").trim();
}
