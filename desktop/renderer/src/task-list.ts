import type { TaskRecord } from "../../shared/ipc.js";

export const SIDEBAR_TASK_PAGE_SIZE = 6;

const FINISHED_TASK_STATUSES: ReadonlySet<TaskRecord["status"]> = new Set(["accepted", "abandoned"]);

export function isFinishedTask(task: Pick<TaskRecord, "status">): boolean {
  return FINISHED_TASK_STATUSES.has(task.status);
}

/** Keep the existing order within each group while putting unfinished work first. */
export function orderSidebarTasks<T extends Pick<TaskRecord, "status">>(tasks: readonly T[]): T[] {
  const unfinished: T[] = [];
  const finished: T[] = [];
  for (const task of tasks) {
    (isFinishedTask(task) ? finished : unfinished).push(task);
  }
  return [...unfinished, ...finished];
}

export function nextSidebarTaskCount(current: number | undefined, total: number): number {
  return Math.min((current ?? SIDEBAR_TASK_PAGE_SIZE) + SIDEBAR_TASK_PAGE_SIZE, total);
}
