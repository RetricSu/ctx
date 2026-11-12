import { mergeToolDetail } from "../../shared/tool-detail.js";
import { hasTaskStarted, isFollowupSource, isTaskLabel, type AgentMention, type AgentRun, type ImageAttachmentMetadata, type RunEventRecord, type RuntimeError, type TaskPermissionRequest, type TaskQuestionRequest, type TaskRecord, type TaskRunEvent, type TaskStatus } from "../../shared/ipc.js";

export interface MessageTiming {
  startedAt: string;
  completedAt: string | null;
  state: "working" | "completed" | "stopped";
}

export type TaskTimelineItem =
  | { id: string; kind: "local"; taskId: string; text: string; attachments?: ImageAttachmentMetadata[]; queued?: boolean; sequence?: number | undefined; createdAt: string; updatedAt: string }
  | { id: string; kind: "run"; taskId: string; event: TaskRunEvent; sequence?: number | undefined; createdAt: string; updatedAt: string };

const CONTINUES_ASSISTANT_TEXT = new Set<TaskRunEvent["kind"]>([
  "text",
  "idle",
  "status",
  "delivery-review",
  "task-renamed",
  "question-replied",
]);

/** True when this event should start a new assistant bubble instead of joining the current one. */
export function splitsAssistantText(kind: TaskRunEvent["kind"]): boolean {
  return !CONTINUES_ASSISTANT_TEXT.has(kind);
}

// Machine-contract line parsed in the main process; display-only strip. Do not strip stored outputText.
const CONTINUITY_CANDIDATES_LINE = /^[ \t]*AGENT_CONTINUITY_CANDIDATES:\s*\[[^\n]*\][ \t]*$/gm;

export function stripContinuityCandidates(text: string): string {
  const stripped = text.replace(CONTINUITY_CANDIDATES_LINE, "").replace(/\s+$/u, "");
  return stripped === text ? text : stripped;
}

const WORKING_BUSY_ACTIONS = new Set(["create-task", "run-task", "desk-send"]);
const WORKING_TASK_STATUSES = new Set<TaskStatus>(["running", "checking"]);
const WORKING_RUN_STATUSES = new Set(["pending", "starting", "running"]);

/** True while the Agent is busy but the current turn has no visible assistant work yet. */
export function shouldShowAgentWorkingHint(input: {
  timeline: TaskTimelineItem[];
  taskStatus: TaskStatus;
  busyAction: string | null;
  runStatuses: string[];
  projectKickoff?: boolean;
  memoryStage?: string;
}): boolean {
  if (input.projectKickoff || (input.memoryStage != null && input.memoryStage !== "idle")) return false;
  if (input.taskStatus === "needs_permission" || input.taskStatus === "needs_input") return false;
  const busy = input.busyAction !== null && WORKING_BUSY_ACTIONS.has(input.busyAction);
  const running = WORKING_TASK_STATUSES.has(input.taskStatus)
    || input.runStatuses.some((status) => WORKING_RUN_STATUSES.has(status));
  if (!busy && !running) return false;

  for (let index = input.timeline.length - 1; index >= 0; index -= 1) {
    const item = input.timeline[index];
    if (!item) continue;
    if (item.kind === "local") return true;
    const event = item.event;
    if (event.kind === "followup") {
      if (event.source === "initial") continue;
      return event.status === "queued" || event.status === "sent";
    }
    if (event.kind === "text" || event.kind === "tool") return false;
    if (event.kind === "idle" || event.kind === "error") return false;
    if (event.kind === "permission" || event.kind === "question") return false;
  }
  return true;
}

/**
 * True when the task thread should show the history restoration progress indicator.
 * Only shown when restoring persisted history for a task that has actually started before.
 * Never shown on unstarted tasks (even if abandoned or queued), nor during live working
 * turns where history is already restored.
 */
export function shouldShowTaskHistoryLoading(input: {
  historyLoading?: boolean | undefined;
  task: Pick<TaskRecord, "status" | "agentSnapshot" | "conversation">;
  timelineLength: number;
}): boolean {
  if (!input.historyLoading || input.timelineLength > 0) return false;
  return hasTaskStarted(input.task);
}

export function buildMessageTimings(
  timeline: TaskTimelineItem[],
  runs: AgentRun[],
  task: Pick<TaskRecord, "status" | "updatedAt">,
): Map<string, MessageTiming> {
  const timings = new Map<string, MessageTiming>();
  const runById = new Map(runs.map((run) => [run.id, run]));
  const turns = new Map<string, { startedAt: string; lastTextId: string | null }>();

  const turnFor = (runKey: string, fallback: string) => {
    const existing = turns.get(runKey);
    if (existing) return existing;
    const startedAt = runById.get(runKey)?.startedAt ?? fallback;
    const created: { startedAt: string; lastTextId: string | null } = { startedAt, lastTextId: null };
    turns.set(runKey, created);
    return created;
  };

  for (const item of timeline) {
    if (item.kind !== "run") continue;
    const event = item.event;
    const runKey = event.runId ?? ("sessionId" in event && typeof event.sessionId === "string" ? event.sessionId : "task");
    const turn = turnFor(runKey, item.createdAt);
    if (event.kind === "followup" && event.status === "sent") {
      if (turn.lastTextId && !timings.has(turn.lastTextId)) {
        timings.set(turn.lastTextId, { startedAt: turn.startedAt, completedAt: item.updatedAt, state: "completed" });
      }
      turn.startedAt = item.updatedAt;
      turn.lastTextId = null;
      continue;
    }
    if (event.kind === "text") {
      turn.lastTextId = item.id;
      continue;
    }
    if (closesTurnAsCompleted(event) && turn.lastTextId) {
      timings.set(turn.lastTextId, { startedAt: turn.startedAt, completedAt: item.createdAt, state: "completed" });
      turn.lastTextId = null;
      continue;
    }
    if (event.kind === "error" && turn.lastTextId) {
      timings.set(turn.lastTextId, { startedAt: turn.startedAt, completedAt: item.createdAt, state: "stopped" });
      turn.lastTextId = null;
    }
  }

  for (const [runKey, turn] of turns) {
    if (!turn.lastTextId || timings.has(turn.lastTextId)) continue;
    const run = runById.get(runKey);
    const stopped = run ? ["failed", "stopped", "stale", "needs_attention"].includes(run.status) : ["abandoned", "needs_attention"].includes(task.status);
    const parked = run ? ["idle", "completed"].includes(run.status) : ["delivery_review", "accepted"].includes(task.status);
    const completedAt = run?.completedAt ?? (stopped || parked || ["accepted", "abandoned"].includes(task.status) ? task.updatedAt : null);
    timings.set(turn.lastTextId, {
      startedAt: turn.startedAt,
      completedAt,
      state: stopped ? "stopped" : completedAt ? "completed" : "working",
    });
  }
  return timings;
}

function closesTurnAsCompleted(event: TaskRunEvent): boolean {
  return event.kind === "idle"
    || (event.kind === "status" && (event.status === "checking" || event.status === "delivery_review"));
}

export function appendLocalMessage(
  current: TaskTimelineItem[],
  taskId: string,
  text: string,
  id: string,
  options?: { occurredAt?: string; attachments?: ImageAttachmentMetadata[]; queued?: boolean },
): TaskTimelineItem[] {
  const occurredAt = options?.occurredAt ?? new Date().toISOString();
  return sortTimeline([...current, {
    id,
    kind: "local",
    taskId,
    text,
    ...(options?.attachments?.length ? { attachments: options.attachments } : {}),
    ...(options?.queued ? { queued: true } : {}),
    createdAt: occurredAt,
    updatedAt: occurredAt,
  }]);
}

export function appendRunEvent(
  current: TaskTimelineItem[],
  event: TaskRunEvent,
  id: string,
  occurredAt = new Date().toISOString(),
): TaskTimelineItem[] {
  const stableId = event.recordId ? `persisted-${event.recordId}` : id;
  if (event.recordId) {
    let existingIndex = -1;
    // Streaming text repeatedly updates the latest bubble. Scan backwards so
    // token deltas do not walk the entire restored conversation.
    for (let index = current.length - 1; index >= 0; index -= 1) {
      const item = current[index];
      if (item?.kind === "run" && item.event.recordId === event.recordId) {
        existingIndex = index;
        break;
      }
    }
    if (existingIndex >= 0) {
      const existing = current[existingIndex];
      if (existing?.kind === "run" && event.kind === "text" && existing.event.kind === "text" && event.text.length > existing.event.text.length) {
        return sortTimeline(current.map((item, index) => index === existingIndex
          ? { ...item, event: { ...existing.event, ...event, text: event.text }, updatedAt: occurredAt }
          : item));
      }
      return current;
    }
  }
  if (event.kind === "followup") {
    const existingIndex = current.findIndex((item) => item.kind === "run"
      && item.event.kind === "followup"
      && item.event.messageId === event.messageId);
    if (existingIndex >= 0) {
      const existing = current[existingIndex];
      if (existing?.kind !== "run" || existing.event.kind !== "followup") return current;
      const incomingIsNewer = compareEventOrder(event, occurredAt, existing.event, existing.updatedAt) >= 0;
      const sentAnchor = followupSentAnchor(existing, event, occurredAt);
      return sortTimeline(current.map((item, index) => index === existingIndex
        ? {
            ...item,
            id: incomingIsNewer ? stableId : item.id,
            event: incomingIsNewer ? event : existing.event,
            sequence: sentAnchor.sequence,
            createdAt: sentAnchor.createdAt,
            updatedAt: incomingIsNewer ? occurredAt : item.updatedAt,
          }
        : item));
    }
    if (event.source !== "initial") {
      const localIndex = current.findIndex((item) => item.kind === "local"
        && item.taskId === event.taskId
        && item.text === event.message
        && sameLocalAttachments(item.attachments, event.attachments));
      if (localIndex >= 0) {
        return sortTimeline(current.map((item, index) => index === localIndex
          ? { id: stableId, kind: "run" as const, taskId: event.taskId, event, sequence: event.sequence, createdAt: item.createdAt, updatedAt: occurredAt }
          : item));
      }
    }
  }
  if (event.kind === "tool") {
    const existingIndex = findToolEvent(current, event);
    const existing = existingIndex >= 0 ? current[existingIndex] : null;
    if (existing?.kind === "run" && existing.event.kind === "tool") {
      const incomingIsNewer = compareEventOrder(event, occurredAt, existing.event, existing.updatedAt) >= 0;
      const older = incomingIsNewer ? existing.event : event;
      const newer = incomingIsNewer ? event : existing.event;
      const callId = newer.callId ?? older.callId;
      const detail = mergeToolDetail(older.detail, newer.detail);
      const merged: TaskRunEvent = {
        ...older,
        ...newer,
        title: newer.title ?? older.title,
        ...(callId !== undefined ? { callId } : {}),
        ...(detail !== undefined ? { detail } : {}),
      };
      return sortTimeline(current.map((item, index) => index === existingIndex
        ? {
            ...item,
            id: incomingIsNewer ? stableId : item.id,
            event: merged,
            sequence: earliestSequence(item.sequence, event.sequence),
            createdAt: earlierTime(item.createdAt, occurredAt),
            updatedAt: incomingIsNewer ? occurredAt : item.updatedAt,
          }
        : item));
    }
  }
  return sortTimeline([...current, {
    id: stableId,
    kind: "run",
    taskId: event.taskId,
    event,
    sequence: event.sequence,
    createdAt: occurredAt,
    updatedAt: occurredAt,
  }]);
}

export function appendRunEventRecords(
  current: TaskTimelineItem[],
  records: RunEventRecord[],
): TaskTimelineItem[] {
  if (records.length === 0) return current;
  // Index the common persisted identities once. Reuse the single-event reducer
  // on matched items so hydration and live updates retain the same merge rules.
  let next = [...current];
  let changed = false;
  const byRecord = new Map<string, number>();
  const byFollowup = new Map<string, number>();
  const byTool = new Map<string, number>();
  let hasLocal = false;
  const toolKey = (event: Extract<TaskRunEvent, { kind: "tool" }>) =>
    JSON.stringify([event.taskId, event.sessionId, event.callId]);
  const indexItem = (item: TaskTimelineItem, index: number) => {
    if (item.kind === "local") {
      hasLocal = true;
      return;
    }
    const event = item.event;
    if (event.recordId && !byRecord.has(event.recordId)) byRecord.set(event.recordId, index);
    if (event.kind === "followup" && !byFollowup.has(event.messageId)) byFollowup.set(event.messageId, index);
    if (event.kind === "tool" && event.callId) byTool.set(toolKey(event), index);
  };
  const rebuild = () => {
    byRecord.clear();
    byFollowup.clear();
    byTool.clear();
    hasLocal = false;
    next.forEach(indexItem);
  };
  rebuild();
  for (const record of records) {
    const event = taskRunEventFromRecord(record);
    if (!event) continue;
    const recordIndex = byRecord.get(record.id);
    const index = recordIndex ?? (event.kind === "followup" ? byFollowup.get(event.messageId)
      : event.kind === "tool" && event.callId ? byTool.get(toolKey(event)) : undefined);
    // Legacy tools without call IDs depend on the chronologically last item;
    // optimistic followups depend on attachment matching. Keep their exact path.
    if ((recordIndex === undefined && event.kind === "tool" && !event.callId)
      || (index === undefined && hasLocal && event.kind === "followup" && event.source !== "initial")) {
      next = appendRunEvent(sortTimeline(next), event, `persisted-${record.id}`, record.createdAt);
      changed = true;
      rebuild();
      continue;
    }
    if (index === undefined) {
      const item: TaskTimelineItem = {
        id: `persisted-${record.id}`, kind: "run", taskId: event.taskId, event,
        sequence: event.sequence, createdAt: record.createdAt, updatedAt: record.createdAt,
      };
      next.push(item);
      indexItem(item, next.length - 1);
      changed = true;
      continue;
    }
    const previous = next[index]!;
    const merged = appendRunEvent([previous], event, `persisted-${record.id}`, record.createdAt)[0]!;
    if (merged === previous) continue;
    // Reordering an existing item can change stable-sort tie order. Sort before
    // replacing it, just as the live reducer does, then rebuild the indices.
    if (timelineOrder(previous.sequence, previous.createdAt) !== timelineOrder(merged.sequence, merged.createdAt)) {
      next = appendRunEvent(sortTimeline(next), event, `persisted-${record.id}`, record.createdAt);
      rebuild();
    } else {
      if (previous.kind === "run" && previous.event.recordId) byRecord.delete(previous.event.recordId);
      next[index] = merged;
      indexItem(merged, index);
    }
    changed = true;
  }
  return changed ? sortTimeline(next) : current;
}

function taskRunEventFromRecord(record: RunEventRecord): TaskRunEvent | null {
  const base = { taskId: record.taskId, runId: record.runId, recordId: record.id, sequence: record.sequence, occurredAt: record.createdAt };
  const payload = record.payload;
  if (record.kind === "status" && isTaskStatus(payload.status) && typeof payload.message === "string") {
    return { ...base, kind: "status", status: payload.status, message: payload.message };
  }
  if (record.kind === "task-renamed" && typeof payload.title === "string") {
    return {
      ...base,
      kind: "task-renamed",
      title: payload.title,
      ...(isTaskLabel(payload.label) ? { label: payload.label } : {}),
    };
  }
  if (record.kind === "image" && isImageAttachment(payload.attachment)) {
    return {
      ...base,
      kind: "image",
      attachment: payload.attachment,
      caption: typeof payload.caption === "string" && payload.caption.trim() ? payload.caption : null,
    };
  }
  if (
    record.kind === "text-preview"
    && typeof payload.name === "string"
    && typeof payload.content === "string"
    && typeof payload.truncated === "boolean"
  ) {
    return {
      ...base,
      kind: "text-preview",
      name: payload.name,
      content: payload.content,
      caption: typeof payload.caption === "string" && payload.caption.trim() ? payload.caption : null,
      truncated: payload.truncated,
    };
  }
  if (record.kind === "text" && typeof payload.sessionId === "string" && typeof payload.text === "string") {
    return { ...base, kind: "text", sessionId: payload.sessionId, text: payload.text };
  }
  if (record.kind === "tool" && typeof payload.sessionId === "string" && typeof payload.tool === "string" && typeof payload.status === "string") {
    return {
      ...base,
      kind: "tool",
      sessionId: payload.sessionId,
      tool: payload.tool,
      status: payload.status,
      title: typeof payload.title === "string" ? payload.title : null,
      callId: typeof payload.callId === "string" ? payload.callId : null,
      detail: typeof payload.detail === "string" ? payload.detail : null,
      ...(payload.abortScope === "tool" || payload.abortScope === "turn" ? { abortScope: payload.abortScope } : {}),
    };
  }
  if (record.kind === "followup" && typeof payload.messageId === "string" && typeof payload.message === "string" && isFollowupStatus(payload.status)) {
    return {
      ...base,
      kind: "followup",
      messageId: payload.messageId,
      message: payload.message,
      status: payload.status,
      ...(isImageAttachments(payload.attachments) ? { attachments: payload.attachments } : {}),
      ...(isFollowupSource(payload.source) ? { source: payload.source } : {}),
      ...(typeof payload.reason === "string" && payload.reason.trim() ? { reason: payload.reason } : {}),
      ...(isAgentMentions(payload.mentions) ? { mentions: payload.mentions } : {}),
    };
  }
  if (record.kind === "permission" && isPermissionRequest(payload.request)) {
    return { ...base, kind: "permission", request: payload.request };
  }
  if (record.kind === "permission-replied" && typeof payload.sessionId === "string" && typeof payload.requestId === "string" && typeof payload.reply === "string") {
    return { ...base, kind: "permission-replied", sessionId: payload.sessionId, requestId: payload.requestId, reply: payload.reply };
  }
  if (record.kind === "question" && isQuestionRequest(payload.request)) {
    return { ...base, kind: "question", request: payload.request };
  }
  if (record.kind === "question-replied" && typeof payload.sessionId === "string" && typeof payload.requestId === "string" && isAnswerMap(payload.answers)) {
    return {
      ...base,
      kind: "question-replied",
      sessionId: payload.sessionId,
      requestId: payload.requestId,
      answers: payload.answers,
      ...(payload.rejected === true ? { rejected: true } : {}),
    };
  }
  if (record.kind === "side-review-report" && typeof payload.report === "string") {
    return { ...base, kind: "side-review-report", report: payload.report };
  }
  if (record.kind === "side-chat-summary" && typeof payload.summary === "string") {
    return { ...base, kind: "side-chat-summary", summary: payload.summary };
  }
  if (record.kind === "error" && typeof payload.message === "string") {
    return {
      ...base,
      kind: "error",
      sessionId: typeof payload.sessionId === "string" ? payload.sessionId : null,
      message: payload.message,
      ...(isRuntimeError(payload.runtimeError) ? { runtimeError: payload.runtimeError } : {}),
    };
  }
  return null;
}

function isFollowupStatus(value: unknown): value is "queued" | "sent" | "cancelled" {
  return value === "queued" || value === "sent" || value === "cancelled";
}

function isAgentMentions(value: unknown): value is AgentMention[] {
  return Array.isArray(value) && value.every((entry) => entry
    && typeof entry === "object"
    && !Array.isArray(entry)
    && typeof (entry as AgentMention).agentId === "string"
    && typeof (entry as AgentMention).name === "string"
    && ((entry as AgentMention).runtimeOverride === undefined
      || (entry as AgentMention).runtimeOverride === null
      || typeof (entry as AgentMention).runtimeOverride === "object"));
}

function isRuntimeError(value: unknown): value is RuntimeError {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const error = value as Record<string, unknown>;
  return typeof error.runtimeId === "string"
    && typeof error.category === "string"
    && typeof error.message === "string"
    && typeof error.retryable === "boolean";
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return value === "context_review"
    || value === "ready_to_run"
    || value === "running"
    || value === "needs_permission"
    || value === "needs_input"
    || value === "needs_attention"
    || value === "checking"
    || value === "delivery_review"
    || value === "accepted"
    || value === "abandoned";
}

function sameLocalAttachments(
  local: ImageAttachmentMetadata[] | undefined,
  incoming: ImageAttachmentMetadata[] | undefined,
): boolean {
  const current = local ?? [];
  const next = incoming ?? [];
  if (current.length !== next.length) return false;
  return current.every((entry, index) => entry.name === next[index]?.name && entry.size === next[index]?.size);
}

function isImageAttachments(value: unknown): value is ImageAttachmentMetadata[] {
  return Array.isArray(value) && value.every((entry) => isImageAttachment(entry));
}

function isImageAttachment(value: unknown): value is ImageAttachmentMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const attachment = value as Record<string, unknown>;
  return typeof attachment.name === "string"
    && typeof attachment.mimeType === "string"
    && typeof attachment.size === "number"
    && (attachment.storageId === undefined || typeof attachment.storageId === "string");
}

function isPermissionRequest(value: unknown): value is TaskPermissionRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  return typeof request.requestId === "string"
    && typeof request.sessionId === "string"
    && typeof request.action === "string"
    && Array.isArray(request.resources)
    && request.resources.every((resource) => typeof resource === "string")
    && typeof request.metadata === "object"
    && request.metadata !== null
    && !Array.isArray(request.metadata);
}

function isQuestionRequest(value: unknown): value is TaskQuestionRequest {
  if (!isRecord(value) || typeof value.requestId !== "string" || typeof value.sessionId !== "string" || !Array.isArray(value.questions)) return false;
  return value.questions.every((question) => {
    if (!isRecord(question) || typeof question.id !== "string" || typeof question.header !== "string" || typeof question.question !== "string" || !Array.isArray(question.options)) return false;
    return question.options.every((option) => isRecord(option) && typeof option.label === "string" && typeof option.description === "string");
  });
}

function isAnswerMap(value: unknown): value is Record<string, string[]> {
  if (!isRecord(value)) return false;
  return Object.values(value).every((answers) => Array.isArray(answers) && answers.every((answer) => typeof answer === "string"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}


function findToolEvent(current: TaskTimelineItem[], event: Extract<TaskRunEvent, { kind: "tool" }>): number {
  if (event.callId) {
    for (let index = current.length - 1; index >= 0; index -= 1) {
      const item = current[index];
      if (item?.kind === "run"
        && item.event.kind === "tool"
        && item.taskId === event.taskId
        && item.event.sessionId === event.sessionId
        && item.event.callId === event.callId) return index;
    }
    return -1;
  }
  const lastIndex = current.length - 1;
  const last = current[lastIndex];
  if (last?.kind !== "run" || last.event.kind !== "tool") return -1;
  const sameTool = last.taskId === event.taskId
    && last.event.sessionId === event.sessionId
    && last.event.tool === event.tool;
  const priorStillActive = !["completed", "error"].includes(last.event.status);
  const compatibleTitle = !last.event.title || !event.title || last.event.title === event.title;
  return sameTool && priorStillActive && compatibleTitle ? lastIndex : -1;
}

function compareEventOrder(left: TaskRunEvent, leftAt: string, right: TaskRunEvent, rightAt: string): number {
  return timelineOrder(left.sequence, leftAt) - timelineOrder(right.sequence, rightAt);
}

/** Delivered follow-ups belong at send-time so prior-turn wrap-up stays above them. */
function followupSentAnchor(
  existing: Extract<TaskTimelineItem, { kind: "run" }>,
  event: Extract<TaskRunEvent, { kind: "followup" }>,
  occurredAt: string,
): { sequence: number | undefined; createdAt: string } {
  if (event.status === "sent") return { sequence: event.sequence, createdAt: occurredAt };
  if (existing.event.kind === "followup" && existing.event.status === "sent") {
    return { sequence: existing.sequence, createdAt: existing.createdAt };
  }
  return {
    sequence: earliestSequence(existing.sequence, event.sequence),
    createdAt: earlierTime(existing.createdAt, occurredAt),
  };
}

function sortTimeline(items: TaskTimelineItem[]): TaskTimelineItem[] {
  // Nearly all appends and same-record text updates are already ordered. Avoid
  // cloning and sorting thousands of messages for every streamed token.
  for (let index = 1; index < items.length; index += 1) {
    const previous = items[index - 1]!;
    const current = items[index]!;
    if (timelineOrder(previous.sequence, previous.createdAt) > timelineOrder(current.sequence, current.createdAt)) {
      return [...items].sort((left, right) => {
        return timelineOrder(left.sequence, left.createdAt) - timelineOrder(right.sequence, right.createdAt);
      });
    }
  }
  return items;
}

function earliestSequence(left: number | undefined, right: number | undefined): number | undefined {
  return left === undefined || right === undefined ? undefined : Math.min(left, right);
}

function earlierTime(left: string, right: string): string {
  return left.localeCompare(right) <= 0 ? left : right;
}

function timelineOrder(sequence: number | undefined, occurredAt: string): number {
  if (sequence !== undefined) return sequence;
  const timestamp = Date.parse(occurredAt);
  return Number.isFinite(timestamp) ? timestamp * 1_000 : 0;
}

export interface PairNail {
  id: string;
  question: string;
  answer: string | null;
  state: "Asked" | "Answered" | "Held" | "Dropped";
  askedAt?: string;
}

export function extractPairNails(
  pairRun: AgentRun,
  pairTimeline: TaskTimelineItem[],
  mainTimeline: TaskTimelineItem[],
  isLive: boolean,
  mainStatus?: string,
): PairNail[] {
  const nails: PairNail[] = [];

  const askedQuestions: Array<{ id: string; question: string; createdAt?: string }> = [];
  for (const item of pairTimeline) {
    if (item.kind !== "run") continue;
    const event = item.event;
    if (event.kind === "tool" && event.tool === "ask_main_agent") {
      let question = event.title || "";
      if (event.detail) {
        try {
          const parsed = JSON.parse(event.detail);
          if (typeof parsed?.question === "string") question = parsed.question;
        } catch {
          if (!question) question = event.detail;
        }
      }
      if (question) {
        askedQuestions.push({ id: item.id, question, createdAt: item.createdAt });
      }
    }
  }

  const deliveredExchanges: Array<{
    followupId: string;
    question: string;
    answer: string;
    hasPermissionPending: boolean;
    isFinished: boolean;
    createdAt?: string;
  }> = [];

  let currentExchange: {
    followupId: string;
    question: string;
    answer: string;
    hasPermissionPending: boolean;
    isFinished: boolean;
    createdAt?: string;
  } | null = null;

  for (const item of mainTimeline) {
    if (item.kind === "local") {
      if (item.queued) continue;
      if (currentExchange) {
        currentExchange.isFinished = true;
        currentExchange = null;
      }
      continue;
    }
    if (item.kind !== "run") continue;
    const event = item.event;
    if (event.kind === "followup") {
      if (event.source === "pair-question") {
        if (currentExchange) currentExchange.isFinished = true;
        currentExchange = {
          followupId: item.id,
          question: event.message,
          answer: "",
          hasPermissionPending: false,
          isFinished: false,
          createdAt: item.createdAt,
        };
        deliveredExchanges.push(currentExchange);
      } else {
        if (currentExchange) {
          currentExchange.isFinished = true;
          currentExchange = null;
        }
      }
      continue;
    }
    if (currentExchange) {
      if (event.kind === "text") {
        currentExchange.answer += event.text;
      } else if (event.kind === "permission" || event.kind === "question") {
        currentExchange.hasPermissionPending = true;
      } else if (event.kind === "idle" || (event.kind === "status" && event.status === "delivery_review")) {
        currentExchange.isFinished = true;
        currentExchange = null;
      }
    }
  }

  const matchedExchangeIndices = new Set<number>();

  for (let i = 0; i < askedQuestions.length; i++) {
    const asked = askedQuestions[i]!;
    let matchIdx = deliveredExchanges.findIndex((ex, idx) => !matchedExchangeIndices.has(idx) && (ex.question === asked.question || ex.question.includes(asked.question) || asked.question.includes(ex.question)));
    if (matchIdx < 0 && i < deliveredExchanges.length && !matchedExchangeIndices.has(i)) {
      matchIdx = i;
    }

    if (matchIdx >= 0) {
      matchedExchangeIndices.add(matchIdx);
      const ex = deliveredExchanges[matchIdx]!;
      let state: PairNail["state"] = "Asked";
      if (ex.hasPermissionPending) {
        state = "Held";
      } else if (ex.answer.trim() && (ex.isFinished || mainStatus === "idle" || mainStatus === "delivery_review")) {
        state = "Answered";
      } else {
        state = "Asked";
      }
      nails.push({
        id: asked.id,
        question: asked.question,
        answer: ex.answer.trim() || null,
        state,
        ...(asked.createdAt ? { askedAt: asked.createdAt } : {}),
      });
    } else {
      const state: PairNail["state"] = isLive ? "Asked" : "Dropped";
      nails.push({
        id: asked.id,
        question: asked.question,
        answer: null,
        state,
        ...(asked.createdAt ? { askedAt: asked.createdAt } : {}),
      });
    }
  }

  for (let idx = 0; idx < deliveredExchanges.length; idx++) {
    if (matchedExchangeIndices.has(idx)) continue;
    const ex = deliveredExchanges[idx]!;
    let state: PairNail["state"] = "Asked";
    if (ex.hasPermissionPending) {
      state = "Held";
    } else if (ex.answer.trim()) {
      state = "Answered";
    }
    nails.push({
      id: ex.followupId,
      question: ex.question,
      answer: ex.answer.trim() || null,
      state,
      ...(ex.createdAt ? { askedAt: ex.createdAt } : {}),
    });
  }

  return nails;
}
