import type { TaskRunEvent } from "../../shared/ipc.js";

export type TaskTimelineItem =
  | { id: string; kind: "local"; taskId: string; text: string }
  | { id: string; kind: "run"; taskId: string; event: TaskRunEvent };

const MAX_TIMELINE_ITEMS = 500;

export function appendLocalMessage(
  current: TaskTimelineItem[],
  taskId: string,
  text: string,
  id: string,
): TaskTimelineItem[] {
  return trimTimeline([...current, { id, kind: "local", taskId, text }]);
}

export function appendRunEvent(
  current: TaskTimelineItem[],
  event: TaskRunEvent,
  id: string,
): TaskTimelineItem[] {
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
      { ...last, event: { ...last.event, text: last.event.text + event.text } },
    ];
  }
  return trimTimeline([...current, { id, kind: "run", taskId: event.taskId, event }]);
}

function trimTimeline(items: TaskTimelineItem[]): TaskTimelineItem[] {
  return items.length > MAX_TIMELINE_ITEMS ? items.slice(-MAX_TIMELINE_ITEMS) : items;
}
