/** Keep the sidebar's project order stable while the workspace refreshes. */

export function mergeSidebarProjects<T extends { repoId: string; kind?: string }>(
  current: readonly T[],
  next: readonly T[],
): T[] {
  if (current.length === 0) return [...next];
  const incoming = new Map(next.map((project) => [project.repoId, project]));
  const merged: T[] = [];
  const seen = new Set<string>();
  for (const project of current) {
    const updated = incoming.get(project.repoId);
    if (!updated) continue;
    merged.push(updated);
    seen.add(project.repoId);
  }
  const additions = next.filter((project) => !seen.has(project.repoId));
  if (additions.length === 0) return merged;
  const newInbox = additions.filter((project) => project.kind === "inbox");
  const newRepos = additions.filter((project) => project.kind !== "inbox");
  const existingInbox = merged.filter((project) => project.kind === "inbox");
  const existingRepos = merged.filter((project) => project.kind !== "inbox");
  return [...newInbox, ...existingInbox, ...newRepos, ...existingRepos];
}

/**
 * Insert `dragId` before or after `targetId` within `ids`.
 * Returns null when the drop is a no-op or the ids are unknown.
 */
export function moveProjectId(
  ids: readonly string[],
  dragId: string,
  targetId: string,
  position: "before" | "after",
): string[] | null {
  if (dragId === targetId || !ids.includes(dragId)) return null;
  const remaining = ids.filter((id) => id !== dragId);
  let index = remaining.indexOf(targetId);
  if (index < 0) return null;
  if (position === "after") index += 1;
  remaining.splice(index, 0, dragId);
  return remaining.every((id, currentIndex) => id === ids[currentIndex]) ? null : remaining;
}

export type ProjectStatusTone = "attention" | "working" | "todo";

export interface ProjectStatusInfo {
  tone: ProjectStatusTone;
  label: string;
}

/**
 * Summary label for the project row's attention indicator.
 * Returns null when neither Context nor any project task needs attention.
 */
export function projectAttentionLabel(
  project: { ctxStatus?: string | null },
  tasks: readonly { status: string }[],
): string | null {
  const reviewCount = tasks.filter((task) => task.status === "delivery_review").length;
  const otherAttentionCount = tasks.filter(
    (task) =>
      task.status !== "delivery_review" &&
      (task.status === "needs_attention" ||
        task.status === "needs_permission" ||
        task.status === "needs_input" ||
        task.status === "context_review"),
  ).length;
  const ctxNeedsAttention = project.ctxStatus === "needs_attention";

  const parts: string[] = [];
  if (reviewCount > 0) {
    parts.push(reviewCount === 1 ? "1 task ready for delivery review" : `${reviewCount} tasks ready for delivery review`);
  }
  if (otherAttentionCount > 0) {
    parts.push(otherAttentionCount === 1 ? "1 task needs attention" : `${otherAttentionCount} tasks need attention`);
  }
  if (ctxNeedsAttention) {
    parts.push("ctx needs attention");
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Summary status dot tone and label for a project in the sidebar.
 * Prioritizes attention (red/warning) > working/running (green/success) > todo (blue/lavender).
 * Returns null when there are no attention, running, or queued todo tasks.
 */
export function projectStatusSummary(
  project: { ctxStatus?: string | null },
  tasks: readonly { status: string }[],
): ProjectStatusInfo | null {
  const attention = projectAttentionLabel(project, tasks);
  if (attention) {
    return { tone: "attention", label: attention };
  }

  const runningCount = tasks.filter((task) => task.status === "running").length;
  const checkingCount = tasks.filter((task) => task.status === "checking").length;
  if (runningCount > 0 || checkingCount > 0) {
    let label: string;
    if (runningCount > 0 && checkingCount > 0) {
      const runningLabel = runningCount === 1 ? "1 task running" : `${runningCount} tasks running`;
      const checkingLabel = checkingCount === 1 ? "1 task checking" : `${checkingCount} tasks checking`;
      label = `${runningLabel} · ${checkingLabel}`;
    } else if (checkingCount > 0) {
      label = checkingCount === 1 ? "1 task checking" : `${checkingCount} tasks checking`;
    } else {
      label = runningCount === 1 ? "1 task running" : `${runningCount} tasks running`;
    }
    return { tone: "working", label };
  }

  const todoCount = tasks.filter((task) => task.status === "ready_to_run").length;
  if (todoCount > 0) {
    return {
      tone: "todo",
      label: todoCount === 1 ? "1 todo task" : `${todoCount} todo tasks`,
    };
  }

  return null;
}


