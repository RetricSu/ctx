import { useEffect, useState } from "react";
import type { WorktreeDiffSummary } from "../../../shared/ipc.js";
import { createSingleFlight } from "../../../shared/single-flight.js";

export interface WorktreeDiffSummaryState {
  summary: WorktreeDiffSummary | null;
  loading: boolean;
}

export function useWorktreeDiffSummary(
  repoId: string | null | undefined,
  taskId: string | null | undefined,
  refreshKey?: unknown,
  initialSummary?: WorktreeDiffSummary | null,
): WorktreeDiffSummaryState {
  const [summary, setSummary] = useState<WorktreeDiffSummary | null>(initialSummary ?? null);
  const [loading, setLoading] = useState<boolean>(Boolean(repoId));

  useEffect(() => {
    setSummary(initialSummary ?? null);
    setLoading(Boolean(repoId));
  }, [repoId, taskId]);

  useEffect(() => {
    if (!repoId) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    const performLoad = async () => {
      if (document.hidden) return;
      const api = window.ctxDesktop;
      if (!api) return;
      setLoading(true);
      try {
        const next = await api.listWorktreeDiffSummary({
          repoId,
          ...(taskId ? { taskId } : {}),
        });
        if (!cancelled) {
          setSummary(next);
        }
      } catch {
        if (!cancelled) setSummary(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    const singleFlightLoad = createSingleFlight(performLoad);

    void singleFlightLoad();
    const onWake = () => { void singleFlightLoad(); };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [repoId, taskId, refreshKey]);

  return { summary, loading };
}
