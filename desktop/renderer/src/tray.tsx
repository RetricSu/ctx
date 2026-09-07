import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { TrayPreview } from "../../shared/ipc.js";
import { TrayPreviewCard } from "./components/TrayPreviewCard.js";
import "./app.css";

document.documentElement.classList.add("is-tray");

const EMPTY_PREVIEW: TrayPreview = { task: null, messages: [], live: false };

function TrayApp() {
  const [preview, setPreview] = useState<TrayPreview>(EMPTY_PREVIEW);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    let cancelled = false;
    let timer: number | null = null;
    const load = () => {
      void api.inspectTrayPreview().then((next) => {
        if (!cancelled) setPreview(next);
      }).catch(() => {
        if (!cancelled) setPreview(EMPTY_PREVIEW);
      });
    };
    const schedule = () => {
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(load, 80);
    };
    load();
    const stopTask = api.onTaskEvent(schedule);
    const stopLive = api.onLiveSessions(schedule);
    const onFocus = () => load();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") window.close();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKey);
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
      stopTask();
      stopLive();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const open = useCallback(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    void api.openTaskFromTray(preview.task?.id ?? null).catch(() => undefined);
  }, [preview.task?.id]);

  return (
    <div className="tray-shell">
      <TrayPreviewCard preview={preview} onOpen={open} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TrayApp />
  </StrictMode>,
);
