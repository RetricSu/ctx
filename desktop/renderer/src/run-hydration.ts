import type { AgentRun, AgentRunLane } from "../../shared/ipc.js";

/**
 * Remembers which runs already had their persisted history merged into the
 * timeline. Workspace updates only fetch runs that are new to the selection
 * instead of re-reading every run of the task on each status change.
 *
 * Main-lane items stay in the timeline across selection changes; side, member,
 * direct, and pair timelines are cleared on selection change, so those runs are
 * fetched again when their task is selected again.
 */
export function createRunHydration() {
  let selected: string | null = null;
  const hydrated = new Map<string, AgentRunLane>();

  return {
    /** Runs still needing a history fetch; every returned run is marked hydrated. */
    pendingFor(scope: string, runs: readonly AgentRun[]): AgentRun[] {
      if (scope !== selected) {
        selected = scope;
        for (const [runId, lane] of hydrated) {
          if (lane !== "main") hydrated.delete(runId);
        }
      }
      const fresh = runs.filter((run) => !hydrated.has(run.id));
      for (const run of fresh) hydrated.set(run.id, run.lane);
      return fresh;
    },
    /** Drop one run so its history is fetched again, e.g. after a rebuild. */
    forget(runId: string): void {
      hydrated.delete(runId);
    },
    /** Forget everything, e.g. when the timeline is emptied. */
    reset(): void {
      selected = null;
      hydrated.clear();
    },
    hydratedCount(): number {
      return hydrated.size;
    },
  };
}
