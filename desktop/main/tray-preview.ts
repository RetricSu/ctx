import { pageTrayMessages } from "../shared/tray-history.js";
import { mergeToolDetail } from "../shared/tool-detail.js";
import {
  hasLiveMainSession,
  isDeskTaskId,
  type AgentRun,
  type LiveSessionSnapshot,
  type RunEventRecord,
  type TaskRecord,
  type TrayPreview,
  type TrayHistoryWindow,
  type TrayPreviewAgent,
  type TrayPreviewMessage,
  type TrayNotification,
  type TrayPreviewTask,
  type TrayPreviewTier,
} from "../shared/ipc.js";
import { WAITING_TASK_STATUSES, waitingTaskLabel, waitingTaskTone } from "../shared/reminders.js";

const RUNNING_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set([
  "running",
  "checking",
  "needs_permission",
  "needs_input",
  "needs_attention",
  "context_review",
  "delivery_review",
]);
const TODO_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set(["ready_to_run"]);
const DONE_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set(["accepted", "abandoned"]);
const LIVE_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set(["running", "checking"]);
const CONTINUITY_CANDIDATES_LINE = /^[ \t]*AGENT_CONTINUITY_CANDIDATES:\s*\[[^\n]*\][ \t]*$/gm;

export interface TrayPreviewDataSource {
  listTasks(): Promise<TaskRecord[]>;
  listTaskAgentRuns(taskId: string): Promise<AgentRun[]>;
  listRunEvents(runId: string): Promise<RunEventRecord[]>;
  listLiveSessions(): LiveSessionSnapshot;
  /** Display name of the repo a task belongs to; falls back to the repoId. */
  resolveProjectName(repoId: string): Promise<string>;
  /** Owner mark for a task, used to badge assistant bubbles; null when unknown. */
  resolveOwnerAgent(task: TaskRecord): Promise<TrayPreviewAgent | null>;
}

/** Classify a task status into the tray selector tier it belongs to. */
export function trayTierForStatus(status: TaskRecord["status"]): TrayPreviewTier | null {
  if (RUNNING_TASK_STATUSES.has(status)) return "running";
  if (TODO_TASK_STATUSES.has(status)) return "todo";
  if (DONE_TASK_STATUSES.has(status)) return "done";
  return null;
}

/**
 * Pick the tray selector tier, preferring running work, then queued todo, then
 * finished history. Returned candidates are the non-desk tasks in that tier.
 */
export function selectTrayCandidates<T extends Pick<TaskRecord, "id" | "status" | "updatedAt">>(
  tasks: readonly T[],
): { tier: TrayPreviewTier | null; candidates: T[] } {
  const nonDesk = tasks.filter((task) => !isDeskTaskId(task.id));
  for (const tier of ["running", "todo", "done"] as const) {
    const candidates = nonDesk.filter((task) => trayTierForStatus(task.status) === tier);
    if (candidates.length > 0) return { tier, candidates };
  }
  return { tier: null, candidates: [] };
}

/** Pick the newest task in a tier, keeping the newest across ties on updatedAt. */
export function selectLatestTrayTask<T extends Pick<TaskRecord, "id" | "status" | "updatedAt">>(
  tasks: readonly T[],
): T | null {
  if (tasks.length === 0) return null;
  return [...tasks].sort(compareTasksByUpdatedAt).at(-1) ?? null;
}

/** Preserve the stored conversation, merging tool transitions at their first position. */
export function extractTrayPreviewMessages(events: readonly RunEventRecord[]): TrayPreviewMessage[] {
  const ordered = [...events].sort(compareEvents);
  const latestFollowups = latestFollowupRecords(ordered);
  const messages: TrayPreviewMessage[] = [];
  const tools = new Map<string, TrayPreviewMessage>();
  let previousTool: { key: string; message: TrayPreviewMessage } | null = null;
  for (const event of ordered) {
    const payload = event.payload;
    if (event.kind === "tool" && typeof payload.tool === "string" && typeof payload.status === "string") {
      const key = JSON.stringify([event.runId, payload.sessionId, payload.callId]);
      const title = typeof payload.title === "string" ? payload.title : null;
      const detail = typeof payload.detail === "string" ? payload.detail : null;
      const prior = payload.callId ? tools.get(key) : previousTool?.key === key
        && previousTool.message.tool?.name === payload.tool
        && !["completed", "error"].includes(previousTool.message.tool.status)
        && (!title || !previousTool.message.tool.title || title === previousTool.message.tool.title)
        ? previousTool.message : undefined;
      if (prior?.tool) {
        prior.tool = {
          name: payload.tool,
          status: payload.status,
          title: title ?? prior.tool.title,
          detail: mergeToolDetail(prior.tool.detail, detail, Infinity) ?? null,
        };
      } else {
        const message: TrayPreviewMessage = {
          id: event.id, role: "assistant", text: "",
          tool: { name: payload.tool, status: payload.status, title, detail },
        };
        messages.push(message);
        tools.set(key, message);
        previousTool = { key, message };
      }
      continue;
    }
    previousTool = null;
    if (event.kind === "text") {
      const text = trayText(payload.text);
      if (text) messages.push({ id: event.id, role: "assistant", text });
    }
    if (event.kind !== "followup" || payload.source === "initial") continue;
    if (payload.source === "manager-intervention" || payload.source === "pair-question") continue;
    const message = trayText(payload.message);
    if (!message) continue;
    const messageId = typeof payload.messageId === "string" ? payload.messageId : null;
    if (messageId && latestFollowups.get(messageId) !== event) continue;
    if (payload.status === "cancelled") continue;
    messages.push({ id: messageId ? `followup:${messageId}` : event.id, role: "user", text: message });
  }
  return messages;
}

export async function inspectTrayPreview(
  sources: TrayPreviewDataSource,
  selectedTaskId?: string | null,
  history: TrayHistoryWindow = {},
): Promise<TrayPreview> {
  const tasks = await sources.listTasks();
  const { tier, candidates } = selectTrayCandidates(tasks);
  if (!tier || candidates.length === 0) {
    return { tasks: [], task: null, tier: null, messages: [], notifications: [], live: false, agent: null };
  }

  const displayTasks = sortTasksNewestFirst(candidates);
  const requested = selectedTaskId == null || selectedTaskId === ""
    ? undefined
    : candidates.find((task) => task.id === selectedTaskId);
  // candidates is non-empty here (guarded above), so the newest is always present.
  const task = requested ?? selectLatestTrayTask(candidates)!;

  const projectNames = new Map<string, Promise<string>>();
  const taskSources = {
    ...sources,
    resolveProjectName: (repoId: string) => {
      let name = projectNames.get(repoId);
      if (!name) {
        name = sources.resolveProjectName(repoId);
        projectNames.set(repoId, name);
      }
      return name;
    },
  };
  const [taskPreviews, agent] = await Promise.all([
    Promise.all(displayTasks.map((item) => resolveTrayTask(taskSources, item))),
    sources.resolveOwnerAgent(task).catch(() => null),
  ]);
  const notifications = buildTrayNotifications(tasks, taskPreviews);

  const runs = await sources.listTaskAgentRuns(task.id);
  const mainRuns = runs.filter((run) => run.lane === "main");
  const eventGroups = await Promise.all(mainRuns.map((run) => sources.listRunEvents(run.id)));
  let messages = extractTrayPreviewMessages(eventGroups.flat());
  const opening = trayText(task.initialMessage ?? task.title);
  if (opening) {
    const openingMessage: TrayPreviewMessage = { id: `task-opening:${task.id}`, role: "user", text: opening };
    messages = [openingMessage, ...messages];
  }

  const liveSessions = sources.listLiveSessions();
  const live = LIVE_TASK_STATUSES.has(task.status)
    || hasLiveMainSession(liveSessions.sessions, task.id);
  return {
    tasks: taskPreviews,
    task: taskPreviews.find((item) => item.id === task.id) ?? null,
    tier,
    ...pageTrayMessages(messages, history),
    notifications,
    live,
    agent,
  };
}

function buildTrayNotifications(
  tasks: readonly TaskRecord[],
  taskPreviews: readonly TrayPreviewTask[],
): TrayNotification[] {
  const sourceTasks = new Map(tasks.map((item) => [item.id, item]));
  return taskPreviews
    .filter((item) => WAITING_TASK_STATUSES.includes(item.status))
    .map((item) => {
      const source = sourceTasks.get(item.id);
      return {
        id: `task:${item.id}`,
        title: item.title,
        detail: [waitingTaskLabel(item.status, source?.issue), item.projectName, source?.issue].filter(Boolean).join(" · "),
        tone: waitingTaskTone(item.status, source?.issue),
        taskId: item.id,
      };
    });
}

async function resolveTrayTask(
  sources: TrayPreviewDataSource,
  task: Pick<TaskRecord, "id" | "title" | "status" | "updatedAt" | "repoId">,
): Promise<TrayPreviewTask> {
  const projectName = await sources.resolveProjectName(task.repoId).catch(() => task.repoId);
  return toTrayTask(task, projectName);
}

function toTrayTask(
  task: Pick<TaskRecord, "id" | "title" | "status" | "updatedAt">,
  projectName: string,
): TrayPreviewTask {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    updatedAt: task.updatedAt,
    projectName,
  };
}

function sortTasksNewestFirst<T extends Pick<TaskRecord, "id" | "updatedAt">>(tasks: readonly T[]): T[] {
  return [...tasks].sort(compareTasksByUpdatedAt).reverse();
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
  return value.replace(CONTINUITY_CANDIDATES_LINE, "").trim();
}
