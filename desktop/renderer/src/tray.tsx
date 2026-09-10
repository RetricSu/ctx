import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { TrayPreview, TrayHistoryWindow } from "../../shared/ipc.js";
import { MIN_TRAY_HEIGHT, TRAY_HEIGHT_KEY } from "../../shared/tray-geometry.js";
import { TrayPreviewCard } from "./components/TrayPreviewCard.js";
import { affectsTrayPreview, createTrayRefresh } from "./tray-refresh.js";
import "./app.css";

document.documentElement.classList.add("is-tray");
const anchor = new URLSearchParams(window.location.search).get("anchor");
if (anchor === "below") document.documentElement.classList.add("tray-anchor-below");
else if (anchor === "above") document.documentElement.classList.add("tray-anchor-above");

const EMPTY_PREVIEW: TrayPreview = { tasks: [], task: null, tier: null, messages: [], notifications: [], live: false, agent: null };

function TrayApp() {
  const [preview, setPreview] = useState<TrayPreview>(EMPTY_PREVIEW);
  const refreshRef = useRef<ReturnType<typeof createTrayRefresh<TrayPreview>> | null>(null);
  const previewRef = useRef(preview);
  const historyRef = useRef<TrayHistoryWindow>({});
  const readingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    try {
      const raw = window.localStorage.getItem(TRAY_HEIGHT_KEY);
      if (raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= MIN_TRAY_HEIGHT) {
          void api.setTrayHeight(parsed);
        }
      }
    } catch {
      // Storage can be unavailable
    }
  }, []);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    const refresh = createTrayRefresh({
      request: (taskId) => api.inspectTrayPreview(taskId, historyRef.current),
      receive: (next) => {
        if (next.task?.id !== previewRef.current.task?.id) readingRef.current = false;
        previewRef.current = next;
        historyRef.current = readingRef.current && next.messages[0] ? { fromId: next.messages[0].id } : {};
        setPreview(next);
        setError(null);
        return next.task?.id ?? null;
      },
      onError: () => setError("Chat could not refresh. Retrying…"),
    });
    refreshRef.current = refresh;
    const stopTask = api.onTaskEvent((event) => {
      if (affectsTrayPreview(event, refresh.selected())) refresh.invalidate();
    });
    let liveKey = "";
    const stopLive = api.onLiveSessions((snapshot) => {
      const nextKey = JSON.stringify(snapshot.sessions.filter((session) => session.taskId === refresh.selected()));
      if (nextKey !== liveKey) { liveKey = nextKey; refresh.invalidate(); }
    });
    const visibility = () => refresh.setActive(!document.hidden);
    const focus = () => { visibility(); refresh.invalidate(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", focus);
    visibility();
    return () => {
      refresh.dispose();
      refreshRef.current = null;
      stopTask(); stopLive();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", focus);
    };
  }, []);
  const select = useCallback((taskId: string) => {
    historyRef.current = {};
    readingRef.current = false;
    refreshRef.current?.select(taskId);
  }, []);
  const follow = useCallback((following: boolean) => {
    const current = previewRef.current;
    if (refreshRef.current?.selected() !== current.task?.id) return;
    readingRef.current = !following;
    historyRef.current = !following && current.messages[0] ? { fromId: current.messages[0].id } : {};
    // Supersede any in-flight request for the old reading window.
    if (current.task) refreshRef.current?.select(current.task.id);
  }, []);
  const earlier = useCallback(() => {
    const current = previewRef.current;
    if (!current.task || !current.messages[0] || refreshRef.current?.selected() !== current.task.id) return;
    readingRef.current = true;
    historyRef.current = { beforeId: current.messages[0].id };
    refreshRef.current?.select(current.task.id);
  }, []);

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
      <TrayPreviewCard preview={preview} onSelect={select} onOpen={open} onOpenTask={openTask} error={error} onLoadEarlier={earlier} onFollowChange={follow} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TrayApp />
  </StrictMode>,
);
