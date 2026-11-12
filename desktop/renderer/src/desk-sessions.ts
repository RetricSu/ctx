import type { AgentRun, AgentRunStatus } from "../../shared/ipc.js";
import { isAgentRunInProgress } from "../../shared/ipc.js";
import { splitsAssistantText, stripContinuityCandidates, type TaskTimelineItem } from "./task-timeline.js";

// The Manager desk is one pseudo-task per project whose whole history renders
// as a single thread. Underneath, each run is one conversation: follow-ups
// reuse the same live run and runtime session, a parked run is resumed in the
// same run, and a fresh run starts only for a new conversation. This module
// groups the flat timeline back into per-run sessions so the session list can
// pick one conversation as the send target.

export const DESK_LOCAL_SESSION_KEY = "desk-local";

export interface DeskSession {
  /** Run id, or DESK_LOCAL_SESSION_KEY for the optimistic tail of unsent messages. */
  key: string;
  runId: string | null;
  run: AgentRun | null;
  items: TaskTimelineItem[];
  /** First user message in the session, shown on the collapsed card. */
  firstUserMessage: string | null;
  startedAt: string;
  failed: boolean;
  /** The run status, or null for the optimistic tail session. */
  status: AgentRunStatus | null;
}

const FAILED_RUN_STATUSES: ReadonlySet<AgentRunStatus> = new Set(["failed", "stopped", "stale", "needs_attention"]);

export function groupDeskSessions(timeline: readonly TaskTimelineItem[], runs: readonly AgentRun[]): DeskSession[] {
  const runById = new Map(runs.map((run) => [run.id, run]));
  const sessions: DeskSession[] = [];
  const byKey = new Map<string, DeskSession>();
  for (const item of timeline) {
    const runId = item.kind === "run" ? item.event.runId ?? null : null;
    const key = runId ?? DESK_LOCAL_SESSION_KEY;
    let session = byKey.get(key);
    if (!session) {
      const run = runId ? runById.get(runId) ?? null : null;
      session = {
        key,
        runId,
        run,
        items: [],
        firstUserMessage: null,
        startedAt: run?.startedAt ?? item.createdAt,
        failed: run ? FAILED_RUN_STATUSES.has(run.status) : false,
        status: run?.status ?? null,
      };
      byKey.set(key, session);
      sessions.push(session);
    }
    session.items.push(item);
    if (session.firstUserMessage === null) {
      const message = firstUserMessageOf(item);
      if (message) session.firstUserMessage = message;
    }
  }
  return sessions;
}

function firstUserMessageOf(item: TaskTimelineItem): string | null {
  if (item.kind === "local") return item.text.trim() || null;
  const event = item.event;
  if (event.kind === "followup" && event.status === "sent" && event.source !== "initial") {
    return event.message.trim() || null;
  }
  return null;
}

export function deskSessionDurationMs(session: Pick<DeskSession, "run">): number {
  if (!session.run?.startedAt || !session.run.completedAt) return 0;
  const start = Date.parse(session.run.startedAt);
  const end = Date.parse(session.run.completedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, end - start);
}

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "14:30" for same-day sessions, "Sep 2, 14:30" within the year, "Sep 2 2025, 14:30" beyond. */
export function formatDeskSessionStartedAt(iso: string, nowMs: number): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const date = new Date(ms);
  const now = new Date(nowMs);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) return time;
  const label = `${MONTH_LABELS[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === now.getFullYear() ? `${label}, ${time}` : `${label} ${date.getFullYear()}, ${time}`;
}

export function formatDeskSessionDuration(durationMs: number): string {
  const minutes = Math.floor(Math.max(0, durationMs) / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

/** "now" / "5m" / "3h" / "2d", then the absolute started-at label. */
export function formatDeskRelativeTime(iso: string, nowMs: number): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffMs = Math.max(0, nowMs - ms);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return formatDeskSessionStartedAt(iso, nowMs);
}

export interface DeskExchangeSummary {
  /** Latest response, assembled from streamed chunks, or the unanswered request. */
  text: string;
  source: "assistant" | "user";
  at: string;
  failed: boolean;
  /** The latest session's run status (null for the optimistic tail). */
  runStatus: AgentRunStatus | null;
}

/** The strip is a one-line plain-text excerpt; markdown markers only read as noise there. */
function toStripExcerpt(text: string): string {
  return text.replace(/\s+/g, " ").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").trim();
}

/** What the collapsed desk strip shows: the tail of the latest session. */
export function latestDeskExchange(timeline: readonly TaskTimelineItem[], runs: readonly AgentRun[]): DeskExchangeSummary | null {
  const sessions = groupDeskSessions(timeline, runs);
  const latest = sessions.filter((session) => session.items.some((item) => item.kind !== "local" || !item.queued)).at(-1);
  if (!latest) return null;
  let text = "";
  let at = "";
  let userText = "";
  let userAt = "";
  let boundary = true;
  for (const item of latest.items) {
    if (item.kind === "local") {
      if (item.queued) continue;
      userText = item.text;
      userAt = item.createdAt;
      text = "";
      boundary = true;
      continue;
    }
    const event = item.event;
    if (event.kind === "followup" && event.status === "sent" && event.source !== "initial" && event.source !== "manager-supervisor") {
      userText = event.message;
      userAt = item.createdAt;
      text = "";
      boundary = true;
    } else if (event.kind === "text") {
      if (boundary) text = "";
      text += event.text;
      at = item.updatedAt;
      boundary = false;
    } else if (splitsAssistantText(event.kind)) {
      boundary = true;
    }
  }
  const answer = toStripExcerpt(stripContinuityCandidates(text));
  return {
    text: answer || toStripExcerpt(userText),
    source: answer ? "assistant" : "user",
    at: (answer ? at : userAt) || latest.startedAt,
    failed: latest.failed,
    runStatus: latest.status,
  };
}

/** Card meta line: start time plus run duration when the run has completed. */
export function formatDeskSessionMeta(session: DeskSession, nowMs: number): string {
  const started = formatDeskSessionStartedAt(session.startedAt, nowMs);
  const durationMs = deskSessionDurationMs(session);
  const duration = durationMs > 0 ? formatDeskSessionDuration(durationMs) : null;
  return [started, duration].filter((part) => part).join(" · ");
}

/** How a desk run reads to the human: the few words a row or status line needs. */
export function deskRunStatusLabel(status: AgentRunStatus | null): string {
  if (status === null) return "New";
  if (isAgentRunInProgress(status)) {
    if (status === "needs_permission" || status === "needs_input") return "Waiting";
    return "Running";
  }
  if (status === "idle") return "Idle";
  if (status === "stopped") return "Stopped";
  if (status === "completed") return "Completed";
  if (status === "failed" || status === "stale" || status === "needs_attention") return "Failed";
  return "Finished";
}
