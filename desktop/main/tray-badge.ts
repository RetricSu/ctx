import type { TaskRecord } from "../shared/ipc.js";
import { WAITING_TASK_STATUSES } from "../shared/reminders.js";

export type TrayBadgeTask = Pick<TaskRecord, "id" | "status" | "updatedAt">;

/**
 * Tracks which waiting task notifications have already been seen by the user,
 * so the tray icon red dot indicator only appears when there are unread / new reminders.
 */
export class TrayBadgeTracker {
  private readonly seenKeys = new Set<string>();

  /**
   * Returns true if any active waiting task has not yet been seen.
   */
  hasUnseenReminders(tasks: readonly TrayBadgeTask[]): boolean {
    const waiting = tasks.filter((task) => WAITING_TASK_STATUSES.includes(task.status));
    if (waiting.length === 0) return false;
    return waiting.some((task) => !this.seenKeys.has(this.reminderKey(task)));
  }

  /**
   * Marks all current waiting tasks as seen (e.g. when the user opens the tray preview).
   */
  markSeen(tasks: readonly TrayBadgeTask[]): void {
    for (const task of tasks) {
      if (WAITING_TASK_STATUSES.includes(task.status)) {
        this.seenKeys.add(this.reminderKey(task));
      }
    }
  }

  /**
   * Marks a specific task as seen (e.g. when opened from tray or sidebar).
   */
  markTaskSeen(task: TrayBadgeTask): void {
    if (WAITING_TASK_STATUSES.includes(task.status)) {
      this.seenKeys.add(this.reminderKey(task));
    }
  }

  /**
   * Marks specific tasks seen by their task IDs.
   */
  markTaskIdsSeen(tasks: readonly TrayBadgeTask[], taskIds: readonly string[]): void {
    const idSet = new Set(taskIds);
    for (const task of tasks) {
      if (idSet.has(task.id) && WAITING_TASK_STATUSES.includes(task.status)) {
        this.seenKeys.add(this.reminderKey(task));
      }
    }
  }

  /**
   * Prunes seen keys for tasks that are no longer waiting (resolved, accepted, running, etc.),
   * preventing memory growth while keeping active seen state intact.
   */
  prune(tasks: readonly TrayBadgeTask[]): void {
    const activeKeys = new Set(
      tasks
        .filter((task) => WAITING_TASK_STATUSES.includes(task.status))
        .map((task) => this.reminderKey(task)),
    );
    for (const key of this.seenKeys) {
      if (!activeKeys.has(key)) {
        this.seenKeys.delete(key);
      }
    }
  }

  /**
   * Clears all recorded seen keys.
   */
  clear(): void {
    this.seenKeys.clear();
  }

  private reminderKey(task: TrayBadgeTask): string {
    return `${task.id}:${task.status}:${task.updatedAt}`;
  }
}
