import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { TaskStatus, TrayPreview, TrayPreviewTier } from "../../../shared/ipc.js";

export function TrayPreviewCard(props: {
  preview: TrayPreview;
  onSelect(taskId: string): void;
  onOpen(): void;
}): ReactElement {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const { tasks, task, tier, messages, live } = props.preview;

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [messages]);

  if (!tier || !task) {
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

  const openLabel = `Open ${task.title}`;

  return (
    <article className="tray-card">
      <header className="tray-selector">
        <span className="tray-selector-tier">{live ? "Live" : trayTierLabel(tier)}</span>
        <div className="tray-selector-scroll" role="group" aria-label="Tasks">
          {tasks.map((item) => {
            const selected = item.id === task.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`tray-selector-item${selected ? " is-selected" : ""}`}
                aria-pressed={selected}
                title={item.title}
                onClick={() => props.onSelect(item.id)}
              >
                <span className={`status-dot ${trayStatusDot(item.status)}`} aria-hidden="true" />
                <span className="tray-selector-title">{item.title}</span>
              </button>
            );
          })}
        </div>
        <button className="button-quiet tray-open" type="button" onClick={props.onOpen} aria-label={openLabel}>
          Open in Ctx
        </button>
      </header>
      <div className="tray-chat" ref={scrollerRef}>
        {messages.length === 0 ? (
          <p className="tray-card-placeholder">No chat yet.</p>
        ) : messages.map((message) => (
          <p className={`tray-msg is-${message.role}`} key={message.id}>{message.text}</p>
        ))}
      </div>
    </article>
  );
}

function trayTierLabel(tier: TrayPreviewTier): string {
  if (tier === "running") return "Running";
  if (tier === "todo") return "Queued";
  return "Done";
}

function trayStatusDot(status: TaskStatus): string {
  if (status === "running" || status === "checking") return "is-live";
  if (status === "needs_attention" || status === "needs_permission" || status === "needs_input") return "is-attention";
  if (status === "accepted") return "is-success";
  if (status === "abandoned") return "is-idle";
  return "is-ready";
}
