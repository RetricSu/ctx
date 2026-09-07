import {
  hasLiveMainSession,
  isDeskTaskId,
  type AgentRun,
  type LiveSessionSnapshot,
  type RunEventRecord,
  type TaskRecord,
  type TrayPreview,
  type TrayPreviewMessage,
} from "../shared/ipc.js";

export const TRAY_PREVIEW_MESSAGE_LIMIT = 6;
export const TRAY_PREVIEW_TEXT_LIMIT = 240;

const FINISHED_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set(["accepted", "abandoned"]);
const LIVE_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set(["running", "checking"]);
const CONTINUITY_CANDIDATES_LINE = /^[ \t]*AGENT_CONTINUITY_CANDIDATES:\s*\[[^\n]*\][ \t]*$/gm;

export interface TrayPreviewDataSource {
  listTasks(): Promise<TaskRecord[]>;
  listTaskAgentRuns(taskId: string): Promise<AgentRun[]>;
  listRunEvents(runId: string): Promise<RunEventRecord[]>;
  listLiveSessions(): LiveSessionSnapshot;
}

/** Pick the newest non-desk task, keeping unfinished work ahead of history. */
export function selectLatestTrayTask<T extends Pick<TaskRecord, "id" | "status" | "updatedAt">>(
  tasks: readonly T[],
): T | null {
  const candidates = tasks.filter((task) => !isDeskTaskId(task.id));
  if (candidates.length === 0) return null;
  const unfinished = candidates.filter((task) => !FINISHED_TASK_STATUSES.has(task.status));
  const pool = unfinished.length > 0 ? unfinished : candidates;
  return [...pool].sort(compareTasksByUpdatedAt).at(-1) ?? null;
}

/**
 * Extract the compact, human conversation from persisted events. Tool calls,
 * permissions, status updates, and other runtime protocol records never cross
 * this boundary. Follow-up state transitions are collapsed to one message.
 */
export function extractTrayPreviewMessages(
  events: readonly RunEventRecord[],
  limit = TRAY_PREVIEW_MESSAGE_LIMIT,
): TrayPreviewMessage[] {
  if (limit <= 0 || events.length === 0) return [];
  const ordered = [...events].sort(compareEvents);
  const latestFollowups = latestFollowupRecords(ordered);
  const messages: TrayPreviewMessage[] = [];

  for (const event of ordered) {
    if (event.kind === "text") {
      const text = trayText(event.payload.text);
      if (text) messages.push({ id: event.id, role: "assistant", text });
      continue;
    }
    if (event.kind !== "followup") continue;
    if (event.payload.source === "initial") continue;
    const message = trayText(event.payload.message);
    if (!message) continue;
    const messageId = typeof event.payload.messageId === "string" ? event.payload.messageId : null;
    if (messageId && latestFollowups.get(messageId) !== event) continue;
    if (event.payload.status === "cancelled") continue;
    messages.push({ id: event.id, role: "user", text: message });
  }

  return messages.slice(-limit);
}

export async function inspectTrayPreview(sources: TrayPreviewDataSource): Promise<TrayPreview> {
  const tasks = await sources.listTasks();
  const task = selectLatestTrayTask(tasks);
  if (!task) return { task: null, messages: [], live: false };

  const runs = await sources.listTaskAgentRuns(task.id).catch(() => []);
  const mainRuns = runs.filter((run) => run.lane === "main");
  const eventGroups = await Promise.all(mainRuns.map((run) => sources.listRunEvents(run.id).catch(() => [])));
  let messages = extractTrayPreviewMessages(eventGroups.flat());
  const opening = trayText(task.initialMessage ?? task.title);
  if (opening && !messages.some((message) => message.role === "user" && message.text === opening)) {
    const openingMessage: TrayPreviewMessage = { id: `task-opening:${task.id}`, role: "user", text: opening };
    messages = [openingMessage, ...messages].slice(-TRAY_PREVIEW_MESSAGE_LIMIT);
  }

  const liveSessions = sources.listLiveSessions();
  const live = LIVE_TASK_STATUSES.has(task.status)
    || hasLiveMainSession(liveSessions.sessions, task.id);
  return {
    task: {
      id: task.id,
      title: task.title,
      status: task.status,
      updatedAt: task.updatedAt,
    },
    messages,
    live,
  };
}

function compareTasksByUpdatedAt<T extends Pick<TaskRecord, "id" | "updatedAt">>(left: T, right: T): number {
  return left.updatedAt.localeCompare(right.updatedAt) || left.id.localeCompare(right.id);
}

function compareEvents(left: RunEventRecord, right: RunEventRecord): number {
  if (left.sequence !== undefined && right.sequence !== undefined && left.sequence !== right.sequence) {
    return left.sequence - right.sequence;
  }
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}

function latestFollowupRecords(events: readonly RunEventRecord[]): Map<string, RunEventRecord> {
  const latest = new Map<string, RunEventRecord>();
  for (const event of events) {
    if (event.kind !== "followup" || typeof event.payload.messageId !== "string") continue;
    latest.set(event.payload.messageId, event);
  }
  return latest;
}

function trayText(value: unknown): string {
  if (typeof value !== "string") return "";
  const stripped = value.replace(CONTINUITY_CANDIDATES_LINE, "").trim();
  const normalized = stripped.replace(/\s+/g, " ");
  if (!normalized) return "";
  if (normalized.length <= TRAY_PREVIEW_TEXT_LIMIT) return normalized;
  return `${normalized.slice(0, TRAY_PREVIEW_TEXT_LIMIT - 1).trimEnd()}…`;
}
