import type { AgentRun } from "../../shared/ipc.js";
import type { TaskTimelineItem } from "./task-timeline.js";
import { stripContinuityCandidates } from "./task-timeline.js";

export const DIRECT_FORWARD_MAX_CHARS = 2000;

/** Fixed advisory wrapper for forwarding a completed direct @ reply to the task owner. */
export function directForwardMessage(agentName: string, reply: string): string {
  return `Direct conversation from ${agentName}:\n\n${reply}\n\nTreat this as advisory context and incorporate it where appropriate.`;
}

/** Truncates raw direct reply text: strips machine continuity line, trims, and hard-cuts at maxChars. */
export function truncateDirectReply(text: string, maxChars = DIRECT_FORWARD_MAX_CHARS): string {
  const stripped = stripContinuityCandidates(text).trim();
  if (stripped.length <= maxChars) {
    return stripped;
  }
  return Array.from(stripped).slice(0, maxChars).join("");
}

/**
 * Extracts the latest completed assistant reply from a direct conversation timeline.
 * If the card has followups, gathers text events after the last followup; otherwise gathers all text.
 * Strips continuity candidates and truncates to 2000 characters.
 */
export function extractDirectLastReply(
  timeline: ReadonlyArray<TaskTimelineItem>,
  maxChars = DIRECT_FORWARD_MAX_CHARS,
): string | null {
  let lastFollowupIndex = -1;
  for (let i = timeline.length - 1; i >= 0; i--) {
    const item = timeline[i];
    if (
      item &&
      ((item.kind === "run" && item.event.kind === "followup") || item.kind === "local")
    ) {
      lastFollowupIndex = i;
      break;
    }
  }

  const slice = lastFollowupIndex >= 0 ? timeline.slice(lastFollowupIndex + 1) : timeline;
  let text = "";
  for (const item of slice) {
    if (item.kind === "run" && item.event.kind === "text") {
      text += item.event.text;
    }
  }

  const truncated = truncateDirectReply(text, maxChars);
  return truncated.length > 0 ? truncated : null;
}

const DIRECT_FORWARD_RE = /^Direct conversation (?:from|with) (.+?):\n\n([\s\S]*?)\n\nTreat this as advisory context and incorporate it where appropriate\.$/;

/** Best-effort parser for forwarded direct conversations. */
export function parseDirectForwardMessage(text: string): { agentName: string; reply: string } | null {
  const trimmed = text.trim();
  const match = DIRECT_FORWARD_RE.exec(trimmed);
  if (!match) return null;
  const agentName = match[1]?.trim();
  const reply = match[2]?.trim();
  if (!agentName || !reply) return null;
  return { agentName, reply };
}

export interface DirectForwardTarget {
  runId?: string;
  agentName: string;
}

/** Matches a main-thread user message against direct conversation forwards. */
export function directForwardTarget(
  text: string,
  directRuns?: ReadonlyArray<Pick<AgentRun, "id" | "agent">>,
): DirectForwardTarget | null {
  const parsed = parseDirectForwardMessage(text);
  if (!parsed) return null;
  if (directRuns && directRuns.length > 0) {
    const matching = [...directRuns].reverse().find(
      (run) => run.agent.name.toLowerCase() === parsed.agentName.toLowerCase(),
    );
    if (matching) {
      return { runId: matching.id, agentName: matching.agent.name };
    }
  }
  return { agentName: parsed.agentName };
}

/**
 * Checks whether the direct agent's current completed reply snapshot has already
 * been forwarded to the main conversation.
 */
export function isDirectReplySent(
  agentName: string,
  reply: string,
  mainTimeline: ReadonlyArray<TaskTimelineItem>,
): boolean {
  if (!agentName.trim() || !reply.trim()) return false;
  const expected = directForwardMessage(agentName, reply).trim();
  for (const item of mainTimeline) {
    if (item.kind === "local") {
      if (item.text?.trim() === expected) return true;
    } else if (item.kind === "run" && item.event.kind === "followup") {
      if (item.event.message?.trim() === expected) return true;
    }
  }
  return false;
}
