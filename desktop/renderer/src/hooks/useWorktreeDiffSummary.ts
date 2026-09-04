import { useEffect, useState } from "react";
import type { WorktreeDiffSummary } from "../../../shared/ipc.js";

const POLL_MS = 2_500;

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
    let timer: ReturnType<typeof setTimeout> | null = null;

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

    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(() => {
        void load().finally(schedule);
      }, POLL_MS);
    };

    void load().finally(schedule);
    const onWake = () => { void load(); };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [repoId, taskId, refreshKey]);

  return summary;
}
