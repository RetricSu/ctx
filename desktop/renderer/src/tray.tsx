import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { TrayPreview } from "../../shared/ipc.js";
import { TrayPreviewCard } from "./components/TrayPreviewCard.js";
import "./app.css";

document.documentElement.classList.add("is-tray");
const anchor = new URLSearchParams(window.location.search).get("anchor");
if (anchor === "below") document.documentElement.classList.add("tray-anchor-below");
else if (anchor === "above") document.documentElement.classList.add("tray-anchor-above");

const EMPTY_PREVIEW: TrayPreview = { tasks: [], task: null, tier: null, messages: [], notifications: [], live: false, agent: null };

function TrayApp() {
  const [preview, setPreview] = useState<TrayPreview>(EMPTY_PREVIEW);
  // Which task id the next inspect requests; null means "default to newest in tier".
  const selectedRef = useRef<string | null>(null);
  // Monotonic request token so a slow earlier response never overwrites a newer pick.
  const seqRef = useRef(0);

  const request = useCallback((taskId: string | null) => {
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    const api = window.ctxDesktop;
    if (!api) {
      setPreview(EMPTY_PREVIEW);
      return;
    }
    void api.inspectTrayPreview(taskId).then((next) => {
      if (seqRef.current !== seq) return;
      selectedRef.current = next.task?.id ?? null;
      setPreview(next);
    }).catch(() => {
      // Keep the last good preview on a transient refresh failure instead of
      // flashing the empty placeholder.
    });
  }, []);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    let timer: number | null = null;
    const schedule = () => {
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => request(selectedRef.current), 80);
    };
    request(selectedRef.current);
    const stopTask = api.onTaskEvent(schedule);
    const stopLive = api.onLiveSessions(schedule);
    const onFocus = () => request(selectedRef.current);
    window.addEventListener("focus", onFocus);
    return () => {
      if (timer != null) window.clearTimeout(timer);
      stopTask();
      stopLive();
      window.removeEventListener("focus", onFocus);
    };
  }, [request]);

  const select = useCallback((taskId: string) => {
    selectedRef.current = taskId;
    request(taskId);
  }, [request]);

  const open = useCallback(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    void api.openTaskFromTray(preview.task?.id ?? null).catch(() => undefined);
  }, [preview.task?.id]);

  const openTask = useCallback((taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    void api.openTaskFromTray(taskId).catch(() => undefined);
  }, []);

  return (
    <div className="tray-shell">
      <TrayPreviewCard preview={preview} onSelect={select} onOpen={open} onOpenTask={openTask} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TrayApp />
  </StrictMode>,
);
