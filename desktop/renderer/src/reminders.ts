import type { RuntimeInventory, SavedProject, TaskRecord } from "../../shared/ipc.js";
import { WAITING_TASK_STATUSES, waitingTaskTone, type ReminderTone } from "../../shared/reminders.js";

export type ReminderDestination =
  | { kind: "task"; taskId: string }
  | { kind: "runtime" }
  | { kind: "context"; repoId: string };

export interface ReminderItem {
  id: string;
  title: string;
  detail: string;
  tone: ReminderTone;
  destination: ReminderDestination;
}

export interface BuildRemindersInput {
  projects: Pick<SavedProject, "repoId" | "name" | "ctxStatus" | "ctxSummary">[];
  tasks: Pick<TaskRecord, "id" | "repoId" | "title" | "status" | "issue" | "updatedAt">[];
  runtime: {
    status: "checking" | "ready" | "blocked";
    inspection?: RuntimeInventory | { runtimes: Array<{ issue?: string | null; compatible?: boolean }> } | null;
  };
}

export function taskReminderDetail(
  task: Pick<TaskRecord, "status" | "issue">,
): string {
  if (task.status === "needs_input") {
    return task.issue?.trim() || "Waiting for an answer";
  }
  if (task.status === "delivery_review") {
    return task.issue?.trim() || "Ready for delivery review";
  }
  if (task.status === "needs_permission") {
    return "Waiting for permission";
  }
  if (task.status === "needs_attention") {
    return task.issue?.trim() || "Needs attention";
  }
  return task.status;
}

/** Live inbox of work that still needs a human. The bell badge is unseen-only and clears when the panel opens. */
export function buildReminders(props: BuildRemindersInput): ReminderItem[] {
  const reminders: ReminderItem[] = [];

  if (props.runtime.status === "blocked") {
    const issue = props.runtime.inspection?.runtimes.map((runtime) => runtime.issue).filter(Boolean).join(" ");
    reminders.push({
      id: "runtime",
      title: "Runtime needs attention",
      detail: issue || "No compatible agent runtime was found.",
      tone: "danger",
      destination: { kind: "runtime" },
    });
  }

  for (const project of props.projects) {
    if (project.ctxStatus !== "needs_attention") continue;
    reminders.push({
      id: `ctx:${project.repoId}`,
      title: `${project.name} needs review`,
      detail: project.ctxSummary || "Protected context may be impacted.",
      tone: "warning",
      destination: { kind: "context", repoId: project.repoId },
    });
  }

  const waitingTasks = props.tasks
    .filter((task) => WAITING_TASK_STATUSES.includes(task.status))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  for (const task of waitingTasks) {
    reminders.push({
      id: `task:${task.id}`,
      title: task.title,
      detail: taskReminderDetail(task),
      tone: waitingTaskTone(task.status, task.issue),
      destination: { kind: "task", taskId: task.id },
    });
  }

  return reminders;
}
