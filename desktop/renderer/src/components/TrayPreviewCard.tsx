import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { ExternalLink, Folder } from "lucide-react";
import type { TaskStatus, TrayPreview } from "../../../shared/ipc.js";
import { AgentAvatarMark } from "./agent-glyphs.js";

export function TrayPreviewCard(props: {
  preview: TrayPreview;
  onSelect(taskId: string): void;
  onOpen(): void;
}): ReactElement {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const { tasks, task, tier, messages, agent } = props.preview;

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
        <div className="tray-selector-top">
          <span className="tray-selector-project" title={task.projectName}>
            <Folder size={12} aria-hidden="true" />
            <span className="tray-selector-project-name">{task.projectName}</span>
          </span>
          <button
            className="icon-button compact tray-open"
            type="button"
            onClick={props.onOpen}
            aria-label={openLabel}
            title={openLabel}
          >
            <ExternalLink size={14} />
          </button>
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
          <div className={`tray-msg-row is-${message.role}`} key={message.id}>
            {message.role === "assistant" && agent ? (
              <span className="tray-msg-avatar" aria-hidden="true">
                <AgentAvatarMark agent={agent} glyphSize={14} />
              </span>
            ) : null}
            <p className={`tray-msg is-${message.role}`}>{message.text}</p>
          </div>
        ))}
      </div>
    </article>
  );
}

function trayStatusDot(status: TaskStatus): string {
  if (status === "running" || status === "checking") return "is-live";
  if (status === "needs_attention" || status === "needs_permission" || status === "needs_input") return "is-attention";
  if (status === "accepted") return "is-success";
  if (status === "abandoned") return "is-idle";
  return "is-ready";
}
