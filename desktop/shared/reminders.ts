import type { TaskStatus } from "./ipc.js";

export type ReminderTone = "info" | "warning" | "danger";

export const SEEN_REMINDERS_KEY = "ctx-desktop:seen-reminders";

/** Task states that represent work waiting for a human response or review. */
export const WAITING_TASK_STATUSES: readonly TaskStatus[] = [
  "needs_permission",
  "needs_input",
  "delivery_review",
  "needs_attention",
];

/** Keep waiting-state copy identical between the main sidebar and the tray. */
export function waitingTaskLabel(status: TaskStatus, issue?: string | null): string {
  if (status === "needs_permission") return "Waiting for permission";
  if (status === "needs_input") return "Waiting for an answer";
  if (status === "delivery_review") {
    return isAcceptanceCheckIssue(issue) ? "Acceptance check failed" : "Ready for delivery review";
  }
  if (status === "needs_attention") return "Needs attention";
  return status;
}

/** Keep waiting-state emphasis identical across every notification surface. */
export function waitingTaskTone(status: TaskStatus, issue?: string | null): ReminderTone {
  if (status === "needs_input") return "info";
  if (status === "delivery_review" && isAcceptanceCheckIssue(issue)) return "danger";
  return "warning";
}

function isAcceptanceCheckIssue(issue: string | null | undefined): boolean {
  return Boolean(issue && /Check command (exited|timed out|was stopped)/i.test(issue));
}
