import type { SavedProject, TaskRecord } from "../../shared/ipc.js";
import { splitAcceptanceCommand } from "./acceptance-check-preset.js";

/** Recommend setup on the first accepted delivery, regardless of which UI accepted it. */
export function projectsNeedingMergeSetup(
  previousTasks: readonly Pick<TaskRecord, "repoId" | "status">[] | null,
  tasks: readonly Pick<TaskRecord, "repoId" | "status">[],
  projects: readonly Pick<SavedProject, "repoId" | "kind" | "acceptCheck">[],
): string[] {
  // Loading existing history is not a new acceptance.
  if (!previousTasks) return [];
  const previouslyAccepted = new Set(previousTasks.filter((task) => task.status === "accepted").map((task) => task.repoId));
  const accepted = new Set(tasks.filter((task) => task.status === "accepted").map((task) => task.repoId));
  return projects.filter((project) => project.kind !== "inbox"
    && accepted.has(project.repoId)
    && !previouslyAccepted.has(project.repoId)
    && splitAcceptanceCommand(project.acceptCheck).mergeStrategy === "none",
  ).map((project) => project.repoId);
}
