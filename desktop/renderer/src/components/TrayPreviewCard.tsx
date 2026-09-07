import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { TaskStatus, TrayPreview } from "../../../shared/ipc.js";

export function TrayPreviewCard(props: {
  preview: TrayPreview;
  onOpen(): void;
}): ReactElement {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const task = props.preview.task;
  const live = props.preview.live;

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [props.preview.messages]);

  if (!task) {
    return (
      <article className="tray-card">
        <header className="tray-card-header">
          <span className="status-dot is-idle" aria-hidden="true" />
          <h1 className="tray-card-title">Ctx</h1>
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

  const statusLabel = trayStatusLabel(task.status, live);
  const openLabel = `Open ${task.title}`;

  return (
    <article className="tray-card">
      <header className="tray-card-header">
        <span className={`status-dot ${trayStatusDot(task.status, live)}`} aria-hidden="true" />
        <h1 className="tray-card-title" title={task.title}>{task.title}</h1>
        {live ? <span className="chip is-live">Live</span> : <span className="tray-card-status">{statusLabel}</span>}
      </header>
      <div className="tray-card-messages" ref={scrollerRef}>
        {props.preview.messages.length === 0 ? (
          <p className="tray-card-placeholder">No chat yet.</p>
        ) : props.preview.messages.map((message) => (
          <p className={`tray-msg is-${message.role}`} key={message.id}>{message.text}</p>
        ))}
      </div>
      <footer className="tray-card-footer">
        <button className="button-primary" type="button" onClick={props.onOpen} aria-label={openLabel}>
          Open in Ctx
        </button>
      </footer>
    </article>
  );
}

function trayStatusDot(status: TaskStatus, live: boolean): string {
  if (live || status === "running" || status === "checking") return "is-live";
  if (status === "needs_attention" || status === "needs_permission" || status === "needs_input") return "is-attention";
  if (status === "accepted") return "is-success";
  if (status === "abandoned") return "is-idle";
  return "is-ready";
}

function trayStatusLabel(status: TaskStatus, live: boolean): string {
  if (live || status === "running" || status === "checking") return "Live";
  if (status === "needs_permission") return "Waiting for permission";
  if (status === "needs_input") return "Waiting for an answer";
  if (status === "delivery_review") return "Ready for review";
  if (status === "needs_attention") return "Needs attention";
  if (status === "accepted") return "Accepted";
  if (status === "abandoned") return "Abandoned";
  if (status === "ready_to_run") return "Queued";
  return "Idle";
}
