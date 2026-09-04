import { useEffect, useState } from "react";
import type { WorktreeDiffSummary } from "../../../shared/ipc.js";

export function useWorktreeDiffSummary(
  repoId: string | null | undefined,
  taskId: string | null | undefined,
  refreshKey?: unknown,
): WorktreeDiffSummary | null {
  const [summary, setSummary] = useState<WorktreeDiffSummary | null>(null);

  useEffect(() => {
    setSummary(null);
  }, [repoId, taskId]);

  useEffect(() => {
    if (!repoId) return;

    let cancelled = false;
    let seq = 0;

    const load = async () => {
      if (document.hidden) return;
      const api = window.ctxDesktop;
      if (!api) return;
      const current = ++seq;
      try {
        const next = await api.listWorktreeDiffSummary({
          repoId,
          ...(taskId ? { taskId } : {}),
        });
        if (!cancelled && current === seq) setSummary(next);
      } catch {
        if (!cancelled && current === seq) setSummary(null);
      }
    };

    void load();
    const onWake = () => { void load(); };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [repoId, taskId, refreshKey]);

  return summary;
}
