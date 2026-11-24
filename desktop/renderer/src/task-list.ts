import type { TaskRecord } from "../../shared/ipc.js";

export const SIDEBAR_TASK_PAGE_SIZE = 6;

const FINISHED_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set(["accepted", "abandoned"]);
const TODO_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set(["ready_to_run"]);

export function isFinishedTask(task: Pick<TaskRecord, "status">): boolean {
  return FINISHED_TASK_STATUSES.has(task.status);
}

export function isTodoTask(task: Pick<TaskRecord, "status">): boolean {
  return TODO_TASK_STATUSES.has(task.status);
}

export function isActiveTask(task: Pick<TaskRecord, "status">): boolean {
  return !isFinishedTask(task) && !isTodoTask(task);
}

type TaskOrderingFields = Pick<TaskRecord, "status"> &
  Partial<Pick<TaskRecord, "updatedAt" | "statusChangedAt" | "createdAt" | "pinnedAt">>;

function taskRecency(task: TaskOrderingFields): string {
  return task.updatedAt ?? task.statusChangedAt ?? task.createdAt ?? "";
}

function compareTaskRecency(left: TaskOrderingFields, right: TaskOrderingFields): number {
  const leftTime = taskRecency(left);
  const rightTime = taskRecency(right);
  if (!leftTime || !rightTime || leftTime === rightTime) return 0;
  return rightTime.localeCompare(leftTime);
}

/**
 * Order tasks for the sidebar: pinned tasks first, then active work
 * (started, in-progress, attention, waiting), followed by queued todo
 * tasks, followed by finished history. Within each tier, tasks are sorted
 * by recency while preserving order when timestamps are equal or absent.
 */
export function orderSidebarTasks<T extends TaskOrderingFields>(tasks: readonly T[]): T[] {
  const pinned: T[] = [];
  const active: T[] = [];
  const todo: T[] = [];
  const finished: T[] = [];

  for (const task of tasks) {
    if (task.pinnedAt) {
      pinned.push(task);
    } else if (isFinishedTask(task)) {
      finished.push(task);
    } else if (isTodoTask(task)) {
      todo.push(task);
    } else {
      active.push(task);
    }
  }

  pinned.sort(compareTaskRecency);
  active.sort(compareTaskRecency);
  todo.sort(compareTaskRecency);
  finished.sort(compareTaskRecency);

  return [...pinned, ...active, ...todo, ...finished];
}

export function nextSidebarTaskCount(current: number | undefined, total: number): number {
  return Math.min((current ?? SIDEBAR_TASK_PAGE_SIZE) + SIDEBAR_TASK_PAGE_SIZE, total);
}
