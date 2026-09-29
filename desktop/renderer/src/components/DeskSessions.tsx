import { useRef } from "react";
import type { ReactElement } from "react";
import { ChevronDown } from "lucide-react";
import { isAgentRunInProgress } from "../../../shared/ipc.js";
import {
  DESK_LOCAL_SESSION_KEY,
  deskRunStatusLabel,
  formatDeskRelativeTime,
  type DeskSession,
} from "../desk-sessions.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";

// The open Manager desk keeps one conversation selected at a time. Past
// sessions are picked from one compact line above the thread; the menu keeps
// the status and first-message detail without letting history consume the
// panel's vertical budget.

interface DeskSessionsProps {
  sessions: DeskSession[];
  selectedKey: string;
  supervisorTargetRunId?: string | null | undefined;
  onSelect(key: string): void;
}

export function DeskSessions(props: DeskSessionsProps): ReactElement {
  const sessions = [...props.sessions].reverse().filter((session) => session.key !== DESK_LOCAL_SESSION_KEY);
  const menuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(menuRef);
  const nowMs = Date.now();
  const selected = sessions.find((session) => session.key === props.selectedKey) ?? null;
  const selectedLabel = selected?.firstUserMessage ?? (props.selectedKey === DESK_LOCAL_SESSION_KEY ? "New conversation" : "Select a conversation");
  // The state dot mirrors the collapsed strip: live/working is accent, failed or
  // stopped is warning, everything else (idle, completed) is quiet muted.
  const selectedDotClass = selected
    ? selected.status && isAgentRunInProgress(selected.status)
      ? "is-live"
      : selected.failed
        ? "is-attention"
        : "is-idle"
    : null;

  if (sessions.length === 0) return <></>;

  return (
    <details className="desk-session-picker" ref={menuRef}>
      <summary aria-label="Manager conversation history" title={selected?.firstUserMessage ?? selectedLabel}>
        {selectedDotClass ? <span className={`status-dot ${selectedDotClass}`} aria-hidden="true" /> : null}
        <span className="desk-session-picker-label">{selectedLabel}</span>
        {selected ? (
          <>
            {props.supervisorTargetRunId && selected.runId === props.supervisorTargetRunId ? (
              <span className="desk-session-supervisor-badge" title="Supervisor hook attached to this conversation">Supervisor</span>
            ) : null}
            <span className={`desk-session-picker-state${selected.failed ? " is-failed" : ""}${selected.status && isAgentRunInProgress(selected.status) ? " is-live" : ""}`}>
              {deskRunStatusLabel(selected.status)}
            </span>
            <span className="desk-session-picker-time">{formatDeskRelativeTime(selected.startedAt, nowMs)}</span>
          </>
        ) : null}
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <div className="desk-session-list" aria-label="Manager conversations">
        {sessions.map((session) => {
          const isSelected = session.key === props.selectedKey;
          const live = Boolean(session.status && isAgentRunInProgress(session.status));
          return (
            <button
              key={session.key}
              type="button"
              className={`desk-session-row${isSelected ? " is-selected" : ""}${session.failed ? " is-failed" : ""}${live ? " is-live" : ""}`}
              aria-pressed={isSelected}
              title={session.firstUserMessage ?? "Manager conversation"}
              onClick={() => {
                props.onSelect(session.key);
                if (menuRef.current) menuRef.current.open = false;
              }}
            >
              <span className="desk-session-dot" aria-hidden="true" />
              <span className="desk-session-row-title">{session.firstUserMessage ?? "Conversation"}</span>
              {props.supervisorTargetRunId && session.runId === props.supervisorTargetRunId ? (
                <span className="desk-session-supervisor-badge" title="Supervisor hook attached">Supervisor</span>
              ) : null}
              <span className="desk-session-state">{deskRunStatusLabel(session.status)}</span>
              <span className="desk-session-time">{formatDeskRelativeTime(session.startedAt, nowMs)}</span>
            </button>
          );
        })}
      </div>
    </details>
  );
}
