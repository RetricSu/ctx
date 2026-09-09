import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Bell, ChevronLeft, ExternalLink, Folder } from "lucide-react";
import { SEEN_REMINDERS_KEY } from "../../../shared/reminders.js";
import type { TaskStatus, TrayNotification, TrayPreview } from "../../../shared/ipc.js";
import { MarkdownMessage, ThreadMessage } from "./Conversation.js";

type TrayView = "task" | "notifications";

export function TrayPreviewCard(props: {
  preview: TrayPreview;
  onSelect(taskId: string): void;
  onOpen(): void;
  onOpenTask(taskId: string): void;
  /** Fixture-only initial state for checking the separate reminders view. */
  initialView?: TrayView;
}): ReactElement {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const { tasks, task, tier, messages, notifications, agent } = props.preview;
  const [view, setView] = useState<TrayView>(props.initialView ?? "task");
  const [seenNotificationIds, setSeenNotificationIds] = useState<string[]>(() => loadSeenNotificationIds());
  const notificationIds = notifications.map((notification) => notification.id);
  const notificationIdKey = notificationIds.join("\n");
  const unseenCount = notificationIds.filter((id) => !seenNotificationIds.includes(id)).length;

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [messages]);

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

  if (view === "notifications") {
    return (
      <article className="tray-card">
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
      </article>
    );
  }

  if (!tier || !task) {
    return (
      <article className="tray-card">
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
      </article>
    );
  }

  const openLabel = `Open ${task.title}`;

  return (
    <article className="tray-card">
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
      <div className="tray-chat" ref={scrollerRef}>
        {messages.length === 0 ? (
          <p className="tray-card-placeholder">No chat yet.</p>
        ) : messages.map((message) => (
          <ThreadMessage key={message.id} role={message.role} agent={message.role === "assistant" ? agent : null}>
            <MarkdownMessage text={message.text} />
          </ThreadMessage>
        ))}
      </div>
    </article>
  );
}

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
