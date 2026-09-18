import type { AgentRunStatus } from "../../shared/ipc.js";

export type SideChatTransferPhase = "summarizing" | "sending";

export interface SideChatTransfer {
  taskId: string;
  phase: SideChatTransferPhase;
}

/** Fixed wrapper used to forward a side chat into the main conversation. */
export function sideChatForwardMessage(agentName: string, summary: string): string {
  return `Side chat from ${agentName}:\n\n${summary}\n\nTreat this as advisory context and incorporate it where appropriate.`;
}

/** Best-effort attribution: does this main-thread user message match a forwarded side-chat summary? */
export function sideChatForwardTarget(
  text: string,
  forwards: ReadonlyArray<{ runId: string; agentName: string; summary: string }>,
): { runId: string; agentName: string } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  for (const entry of forwards) {
    if (!entry.agentName || !entry.summary.trim()) continue;
    if (sideChatForwardMessage(entry.agentName, entry.summary).trim() === trimmed) {
      return { runId: entry.runId, agentName: entry.agentName };
    }
  }
  return null;
}

// Single source of truth for side-chat interaction state, shared by the drawer
// footer, the reopen banner above the composer, and the Side chats history rows
// in the Agent control panel. Keep enablement decisions here, not per surface.

const LIVE_COMPOSE_STATUSES = new Set<AgentRunStatus>(["idle", "pending", "starting", "running"]);
const LIVE_WORKING_STATUSES = new Set<AgentRunStatus>(["pending", "starting", "running", "needs_permission", "needs_input"]);
const RESUME_STATUSES = new Set<AgentRunStatus>(["idle", "needs_attention", "stopped", "failed"]);

export function sideChatUiState(status: AgentRunStatus, live: boolean): {
  working: boolean;
  canReply: boolean;
  canResume: boolean;
  canCompose: boolean;
  canSendToMain: boolean;
  canEnd: boolean;
} {
  const working = live && LIVE_WORKING_STATUSES.has(status);
  const canReply = live && LIVE_COMPOSE_STATUSES.has(status);
  const canResume = !live && RESUME_STATUSES.has(status);
  const canCompose = canReply || canResume;
  return {
    working,
    canReply,
    canResume,
    canCompose,
    canSendToMain: status === "completed" || (canCompose && !working),
    canEnd: working || canReply,
  };
}

export function sideChatFooterHint(status: AgentRunStatus, canResume: boolean): string {
  if (status === "stale") return "This chat inspected an older snapshot. Start a new side chat to continue.";
  if (canResume) return "Session ended. Your next message resumes the chat against the current snapshot.";
  return "Read-only. The main Agent sees only the summary you send.";
}

/** User-facing row state for one side chat in history. Maps the engine status
 * vocabulary to the three states users care about (working / awaiting you /
 * terminal), with "Sent to main" and "Stale" called out explicitly. */
export function sideChatRowPresentation(status: AgentRunStatus, live: boolean): { label: string; tone: "working" | "success" | "warning" | "muted" } {
  if (status === "stale") return { label: "Stale", tone: "warning" };
  if (status === "completed") return { label: "Sent to main", tone: "success" };
  if (["pending", "starting", "running", "checking", "needs_permission", "needs_input"].includes(status)) {
    return { label: "Working", tone: "working" };
  }
  if (live && status === "idle") return { label: "Awaiting you", tone: "working" };
  return { label: "Ended", tone: "muted" };
}
