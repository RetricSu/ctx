import type { AgentRun, AgentRunLane } from "../../shared/ipc.js";

export interface RunHydrationClaim {
  /** Runs whose history is missing from the timeline; reserved until released. */
  runs: AgentRun[];
  /**
   * Give the reservation back. Call this whenever the fetched history was dropped
   * instead of merged — the effect was superseded, or the fetch failed — so the
   * next workspace update fetches these runs again instead of assuming their
   * history is already in the timeline.
   */
  release(): void;
}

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
    claim(scope: string, runs: readonly AgentRun[]): RunHydrationClaim {
      if (scope !== selected) {
        selected = scope;
        for (const [runId, lane] of hydrated) {
          if (lane !== "main") hydrated.delete(runId);
        }
      }
      const fresh = runs.filter((run) => !hydrated.has(run.id));
      for (const run of fresh) hydrated.set(run.id, run.lane);
      return {
        runs: fresh,
        release: () => {
          for (const run of fresh) hydrated.delete(run.id);
        },
      };
    },
  };
}
