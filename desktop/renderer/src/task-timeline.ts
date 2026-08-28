import type { TaskRunEvent } from "../../shared/ipc.js";

export type TaskTimelineItem =
  | { id: string; kind: "local"; taskId: string; text: string; createdAt: string; updatedAt: string }
  | { id: string; kind: "run"; taskId: string; event: TaskRunEvent; createdAt: string; updatedAt: string };

const MAX_TIMELINE_ITEMS = 500;

export function appendLocalMessage(
  current: TaskTimelineItem[],
  taskId: string,
  text: string,
  id: string,
  occurredAt = new Date().toISOString(),
): TaskTimelineItem[] {
  return trimTimeline([...current, { id, kind: "local", taskId, text, createdAt: occurredAt, updatedAt: occurredAt }]);
}

export function appendRunEvent(
  current: TaskTimelineItem[],
  event: TaskRunEvent,
  id: string,
  occurredAt = new Date().toISOString(),
): TaskTimelineItem[] {
  if (event.kind === "followup") {
    const existingIndex = current.findIndex((item) => item.kind === "run"
      && item.event.kind === "followup"
      && item.event.messageId === event.messageId);
    if (existingIndex >= 0) {
      return current.map((item, index) => index === existingIndex
        ? { ...item, event, updatedAt: occurredAt }
        : item);
    }
  }
  if (event.kind === "tool") {
    const existingIndex = findToolEvent(current, event);
    const existing = existingIndex >= 0 ? current[existingIndex] : null;
    if (existing?.kind === "run" && existing.event.kind === "tool") {
      const callId = event.callId ?? existing.event.callId;
      const detail = mergeToolDetail(existing.event.detail, event.detail);
      const merged: TaskRunEvent = {
        ...existing.event,
        ...event,
        title: event.title ?? existing.event.title,
        ...(callId !== undefined ? { callId } : {}),
        ...(detail !== undefined ? { detail } : {}),
      };
      return current.map((item, index) => index === existingIndex
        ? { ...item, event: merged, updatedAt: occurredAt }
        : item);
    }
  }
  const last = current.at(-1);
  if (
    last?.kind === "run"
    && last.event.kind === "text"
    && event.kind === "text"
    && last.taskId === event.taskId
    && last.event.sessionId === event.sessionId
  ) {
    return [
      ...current.slice(0, -1),
      { ...last, event: { ...last.event, text: last.event.text + event.text }, updatedAt: occurredAt },
    ];
  }
  return trimTimeline([...current, {
    id,
    kind: "run",
    taskId: event.taskId,
    event,
    createdAt: occurredAt,
    updatedAt: occurredAt,
  }]);
}

function mergeToolDetail(previous?: string | null, next?: string | null): string | null | undefined {
  if (!previous) return next;
  if (!next || previous === next || previous.includes(next)) return previous;
  if (next.includes(previous)) return next;
  return `${previous}\n\n${next}`.slice(-20_000);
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

function trimTimeline(items: TaskTimelineItem[]): TaskTimelineItem[] {
  return items.length > MAX_TIMELINE_ITEMS ? items.slice(-MAX_TIMELINE_ITEMS) : items;
}
