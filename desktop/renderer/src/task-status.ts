import type { TaskStatus } from "../../shared/ipc.js";

export type TaskStatusTone = "todo" | "working" | "attention" | "completed" | "abandoned";

export function taskStatusTone(status: TaskStatus): TaskStatusTone {
  switch (status) {
    case "ready_to_run":
      return "todo";
    case "running":
    case "checking":
      return "working";
    case "accepted":
      return "completed";
    case "abandoned":
      return "abandoned";
    default:
      return "attention";
  }
}

export function taskStatusLabel(status: TaskStatus): string {
  switch (status) {
    case "context_review":
      return "Context review";
    case "ready_to_run":
      return "Todo";
    case "running":
      return "Running";
    case "needs_permission":
      return "Waiting for permission";
    case "needs_input":
      return "Waiting for an answer";
    case "needs_attention":
      return "Needs attention";
    case "checking":
      return "Checking";
    case "delivery_review":
      return "Ready for delivery review";
    case "accepted":
      return "Completed";
    case "abandoned":
      return "Abandoned";
  }
}
