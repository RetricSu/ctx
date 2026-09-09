import type { TaskRunEvent } from "./ipc.js";

/** Other tasks only affect the selector/reminders when their metadata changes. */
export function affectsTrayPreview(event: TaskRunEvent, selectedTaskId: string | null): boolean {
  if (event.kind === "status" || event.kind === "task-renamed" || event.kind === "task-deleted") return true;
  return event.lane !== "side" && (selectedTaskId === null || event.taskId === selectedTaskId);
}

