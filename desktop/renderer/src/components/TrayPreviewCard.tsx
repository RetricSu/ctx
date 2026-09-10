import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";
import { Bell, ChevronLeft, ExternalLink, Folder } from "lucide-react";
import { SEEN_REMINDERS_KEY } from "../../../shared/reminders.js";
import { MIN_TRAY_HEIGHT, TRAY_HEIGHT_KEY } from "../../../shared/tray-geometry.js";
import type { TaskStatus, TrayNotification, TrayPreview, TrayPreviewMessage, TrayPreviewAgent } from "../../../shared/ipc.js";
import { MarkdownMessage, ThreadMessage, ToolEvent } from "./Conversation.js";

type TrayView = "task" | "notifications";

export function TrayPreviewCard(props: {
  preview: TrayPreview;
  onSelect(taskId: string): void;
  onOpen(): void;
  onOpenTask(taskId: string): void;
  /** Fixture-only initial state for checking the separate reminders view. */
  initialView?: TrayView;
  error?: string | null;
  onLoadEarlier?(): void;
  onFollowChange?(following: boolean): void;
}): ReactElement {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const readingTopRef = useRef(0);
  const prependRef = useRef<{ height: number; top: number } | null>(null);
  const taskRef = useRef<string | null>(null);
  const [firstId, setFirstId] = useState<string | null>(null);
  const [following, setFollowing] = useState(true);
  const [resizing, setResizing] = useState(false);
  const [fixtureHeight, setFixtureHeight] = useState<number | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const { tasks, task, tier, messages, notifications, agent } = props.preview;
  const [view, setView] = useState<TrayView>(props.initialView ?? "task");
  const [seenNotificationIds, setSeenNotificationIds] = useState<string[]>(() => loadSeenNotificationIds());
  const notificationIds = notifications.map((notification) => notification.id);
  const notificationIdKey = notificationIds.join("\n");
  const unseenCount = notificationIds.filter((id) => !seenNotificationIds.includes(id)).length;

  const sameTask = taskRef.current === (task?.id ?? null);
  const anchorIndex = sameTask && firstId ? messages.findIndex((message) => message.id === firstId) : -1;
  const paged = props.preview.hasEarlierMessages !== undefined;
  const start = paged ? 0 : anchorIndex >= 0 ? anchorIndex : Math.max(0, messages.length - 30);
  const visibleMessages = messages.slice(start);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (taskRef.current !== (task?.id ?? null)) {
      taskRef.current = task?.id ?? null;
      followingRef.current = true;
      setFollowing(true);
      setFirstId(null);
      prependRef.current = null;
    }
    if (prependRef.current) {
      scroller.scrollTop = prependRef.current.top + scroller.scrollHeight - prependRef.current.height;
      prependRef.current = null;
      readingTopRef.current = scroller.scrollTop;
    } else if (followingRef.current) {
      scroller.scrollTop = scroller.scrollHeight;
    } else {
      scroller.scrollTop = readingTopRef.current;
    }
  }, [messages, firstId, task?.id, view]);

  const trackScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    readingTopRef.current = scroller.scrollTop;
    if (prependRef.current) prependRef.current.top = scroller.scrollTop;
    const atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 32;
    if (atBottom !== followingRef.current) props.onFollowChange?.(atBottom);
    followingRef.current = atBottom;
    setFollowing(atBottom);
    // Freeze the first rendered row while reading, so new events cannot evict it.
    if (!atBottom && !firstId) setFirstId(messages[start]?.id ?? null);
  };
  const loadEarlier = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    followingRef.current = false;
    setFollowing(false);
    prependRef.current = { height: scroller.scrollHeight, top: scroller.scrollTop };
    if (paged && props.onLoadEarlier) props.onLoadEarlier();
    else setFirstId(messages[Math.max(0, start - 30)]?.id ?? null);
  };

  useEffect(() => {
    const live = new Set(notificationIdKey === "" ? [] : notificationIdKey.split("\n"));
    const next = seenNotificationIds.filter((id) => live.has(id));
    if (next.length === seenNotificationIds.length) return;
    setSeenNotificationIds(next);
    persistSeenNotificationIds(next);
  }, [notificationIdKey, seenNotificationIds]);

  const markNotificationsSeen = () => {
    const live = new Set(notificationIds);
    const next = [...new Set([...seenNotificationIds, ...notificationIds])].filter((id) => live.has(id));
    if (next.length === seenNotificationIds.length && next.every((id, index) => id === seenNotificationIds[index])) return;
    setSeenNotificationIds(next);
    persistSeenNotificationIds(next);
    const taskIds = notifications.map((n) => n.taskId).filter((id): id is string => typeof id === "string");
    void window.ctxDesktop?.markRemindersSeen?.(taskIds).catch(() => undefined);
  };

  const openNotifications = () => {
    markNotificationsSeen();
    setView("notifications");
  };

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startScreenY = event.screenY;
    const startHeight = typeof window !== "undefined" && window.ctxDesktop
      ? window.innerHeight
      : (cardRef.current?.getBoundingClientRect().height ?? 480);
    const anchor = typeof document !== "undefined" && document.documentElement.classList.contains("tray-anchor-above") ? "above" : "below";
    setResizing(true);
    let moved = false;
    let currentHeight = startHeight;
    let pendingFrame: number | null = null;

    const onMove = (move: PointerEvent) => {
      moved = true;
      const deltaY = move.screenY - startScreenY;
      const target = anchor === "below" ? startHeight + deltaY : startHeight - deltaY;
      currentHeight = Math.max(MIN_TRAY_HEIGHT, Math.round(target));
      if (!window.ctxDesktop) {
        setFixtureHeight(currentHeight);
      } else if (pendingFrame === null) {
        pendingFrame = requestAnimationFrame(() => {
          pendingFrame = null;
          void window.ctxDesktop?.setTrayHeight(currentHeight);
        });
      }
    };

    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      if (pendingFrame !== null) {
        cancelAnimationFrame(pendingFrame);
        pendingFrame = null;
      }
      setResizing(false);
      if (moved) {
        if (window.ctxDesktop) {
          void window.ctxDesktop.setTrayHeight(currentHeight);
        }
        try {
          window.localStorage?.setItem(TRAY_HEIGHT_KEY, String(currentHeight));
        } catch {
          // Storage can be unavailable
        }
      }
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  const resizeHandle = (
    <div
      className="tray-resize"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize tray panel"
      onPointerDown={onResizePointerDown}
    />
  );

  if (view === "notifications") {
    return (
      <article
        className={`tray-card${resizing ? " is-resizing" : ""}`}
        ref={cardRef}
        style={fixtureHeight !== null ? { height: fixtureHeight } : undefined}
      >
        <header className="tray-notifications-header">
          <button
            className="icon-button compact"
            type="button"
            onClick={() => setView("task")}
            aria-label="Back to task chat"
            title="Back to task chat"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <div className="tray-notifications-heading">
            <strong>Reminders</strong>
            <small>{notifications.length > 0 ? `${notifications.length} waiting` : "You're caught up"}</small>
          </div>
        </header>
        <div className="tray-notification-list" aria-label="Reminders">
          {notifications.length === 0 ? (
            <p className="tray-notifications-empty">Nothing needs you right now.</p>
          ) : notifications.map((notification) => (
            <button
              className="tray-notification"
              key={notification.id}
              type="button"
              disabled={notification.taskId === null}
              title={`${notification.title} — ${notification.detail}`}
              onClick={() => openNotification(notification, props.onOpenTask)}
            >
              <span className="status-dot is-attention" aria-hidden="true" />
              <span className="tray-notification-copy">
                <strong>{notification.title}</strong>
                <small>{notification.detail}</small>
              </span>
            </button>
          ))}
        </div>
        {resizeHandle}
      </article>
    );
  }

  if (!tier || !task) {
    return (
      <article
        className={`tray-card${resizing ? " is-resizing" : ""}`}
        ref={cardRef}
        style={fixtureHeight !== null ? { height: fixtureHeight } : undefined}
      >
        <header className="tray-card-header">
          <span className="tray-card-heading">
            <span className="status-dot is-idle" aria-hidden="true" />
            <h1 className="tray-card-title">Ctx</h1>
          </span>
          <TrayNotificationButton
            count={unseenCount}
            total={notifications.length}
            onClick={openNotifications}
          />
        </header>
        <div className="tray-card-empty">
          <p>No tasks yet.</p>
          <span>Open Ctx to start one.</span>
        </div>
        <footer className="tray-card-footer">
          <button className="button-primary" type="button" onClick={props.onOpen}>
            Open Ctx
          </button>
        </footer>
        {resizeHandle}
      </article>
    );
  }

  const openLabel = `Open ${task.title}`;

  return (
    <article
      className={`tray-card${resizing ? " is-resizing" : ""}`}
      ref={cardRef}
      style={fixtureHeight !== null ? { height: fixtureHeight } : undefined}
    >
      <header className="tray-selector">
        <div className="tray-selector-top">
          <span className="tray-selector-project" title={task.projectName}>
            <Folder size={12} aria-hidden="true" />
            <span className="tray-selector-project-name">{task.projectName}</span>
          </span>
          <div className="tray-selector-actions">
            <TrayNotificationButton
              count={unseenCount}
              total={notifications.length}
              onClick={openNotifications}
            />
            <button
              className="icon-button compact tray-open"
              type="button"
              onClick={props.onOpen}
              aria-label={openLabel}
              title={openLabel}
            >
              <ExternalLink size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="tray-selector-row">
          <span className={`status-dot ${trayStatusDot(task.status)}`} aria-hidden="true" />
          <select
            className="tray-task-select"
            value={task.id}
            onChange={(event) => props.onSelect(event.target.value)}
            aria-label="Tasks"
          >
            {tasks.map((item) => (
              <option key={item.id} value={item.id} title={item.title}>
                {item.title}
              </option>
            ))}
          </select>
        </div>
      </header>
      {props.error ? <p className="tray-refresh-error" role="status">{props.error}</p> : null}
      <div className="tray-chat" ref={scrollerRef} onScroll={trackScroll}>
        {start > 0 || props.preview.hasEarlierMessages ? <button className="button-quiet" type="button" onClick={loadEarlier}>Load earlier messages{start > 0 ? ` (${start})` : ""}</button> : null}
        {messages.length === 0 ? (
          <p className="tray-card-placeholder">No chat yet.</p>
        ) : visibleMessages.map((message) => (
          <TrayMessage key={message.id} message={message} agent={agent} />
        ))}
      </div>
      {!following ? <button className="button-quiet tray-jump-latest" type="button" onClick={() => {
        followingRef.current = true;
        props.onFollowChange?.(true);
        setFollowing(true);
        setFirstId(null);
        const scroller = scrollerRef.current;
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
      }}>Jump to latest</button> : null}
      {resizeHandle}
    </article>
  );
}

const TrayMessage = memo(function TrayMessage({ message, agent }: { message: TrayPreviewMessage; agent: TrayPreviewAgent | null }) {
  if (message.tool) return <ToolEvent tool={message.tool.name} status={message.tool.status} title={message.tool.title} detail={message.tool.detail} />;
  return <ThreadMessage role={message.role} agent={message.role === "assistant" ? agent : null}>
    <MarkdownMessage text={message.text} />
  </ThreadMessage>;
}, (previous, next) => previous.message.id === next.message.id
  && previous.message.text === next.message.text && previous.message.role === next.message.role
  && previous.message.tool?.name === next.message.tool?.name
  && previous.message.tool?.status === next.message.tool?.status
  && previous.message.tool?.title === next.message.tool?.title
  && previous.message.tool?.detail === next.message.tool?.detail
  && JSON.stringify(previous.agent) === JSON.stringify(next.agent));

function TrayNotificationButton(props: { count: number; total: number; onClick(): void }): ReactElement {
  const label = props.count > 0
    ? `Reminders, ${props.count} unseen`
    : props.total > 0
      ? `Reminders, ${props.total} waiting`
      : "Reminders";
  return (
    <button
      className="icon-button compact tray-notifications-toggle"
      type="button"
      onClick={props.onClick}
      aria-label={label}
      title={label}
    >
      <Bell size={14} aria-hidden="true" />
      {props.count > 0 ? <i aria-hidden="true" /> : null}
    </button>
  );
}

function openNotification(notification: TrayNotification, onOpenTask: (taskId: string) => void): void {
  if (notification.taskId) onOpenTask(notification.taskId);
}

function loadSeenNotificationIds(): string[] {
  try {
    const raw = window.localStorage.getItem(SEEN_REMINDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function persistSeenNotificationIds(ids: string[]): void {
  try {
    window.localStorage.setItem(SEEN_REMINDERS_KEY, JSON.stringify(ids));
  } catch {
    // Storage is only a convenience for the unseen dot; the tray remains usable when it is unavailable.
  }
}

function trayStatusDot(status: TaskStatus): string {
  if (status === "running" || status === "checking") return "is-live";
  if (status === "needs_attention" || status === "needs_permission" || status === "needs_input") return "is-attention";
  if (status === "ready_to_run") return "is-todo";
  if (status === "accepted") return "is-success";
  if (status === "abandoned") return "is-idle";
  return "is-ready";
}
