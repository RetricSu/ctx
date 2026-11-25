import type { AgentRun } from "../../shared/ipc.js";
import { firstSpokenSentence } from "./voice-reply-playback.js";
import { splitsAssistantText, stripContinuityCandidates, type TaskTimelineItem } from "./task-timeline.js";

// Repeated on each spoken turn so returning to text does not depend on a sticky
// session persona. This is presentation guidance, never additional authority.
export function managerVoiceMessage(text: string): string {
  return `${text.trim()}\n\n[Voice conversation: for this reply, use the language I spoke. Answer naturally in one or two short sentences. Avoid Markdown, code, and lists; ask one brief question if needed. All existing approval and permission boundaries still apply.]`;
}

export type ManagerVoiceReply = { kind: "waiting"; lead?: string } | { kind: "answer"; text: string } | { kind: "attention"; message: string };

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
  const lead = !boundary && firstSpokenSentence(spokenManagerText(text));
  return lead && lead.length <= 200 ? { kind: "waiting", lead } : { kind: "waiting" };
}

export function spokenManagerText(text: string): string {
  return stripContinuityCandidates(text)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ").trim();
}
