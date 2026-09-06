import type { ReactElement } from "react";
import { isAgentRunInProgress } from "../../../shared/ipc.js";
import {
  DESK_LOCAL_SESSION_KEY,
  deskRunStatusLabel,
  formatDeskRelativeTime,
  type DeskSession,
} from "../desk-sessions.js";

// The open Manager desk keeps one conversation selected at a time. Past
// sessions are listed above the thread as compact rows — newest first — with
// a status dot and their first message, so history reads as a ledger rather
// than a strip of chips. The selected row is the send target.

interface DeskSessionsProps {
  sessions: DeskSession[];
  selectedKey: string;
  onSelect(key: string): void;
}

export function DeskSessions(props: DeskSessionsProps): ReactElement {
  const sessions = [...props.sessions].reverse().filter((session) => session.key !== DESK_LOCAL_SESSION_KEY);
  return (
    <div className="desk-session-list" aria-label="Manager conversations">
      {sessions.map((session) => {
        const selected = session.key === props.selectedKey;
        const live = Boolean(session.status && isAgentRunInProgress(session.status));
        return (
          <button
            key={session.key}
            type="button"
            className={`desk-session-row${selected ? " is-selected" : ""}${session.failed ? " is-failed" : ""}${live ? " is-live" : ""}`}
            aria-pressed={selected}
            title={session.firstUserMessage ?? "Manager conversation"}
            onClick={() => props.onSelect(session.key)}
          >
            <span className="desk-session-dot" aria-hidden="true" />
            <span className="desk-session-row-title">{session.firstUserMessage ?? "Conversation"}</span>
            <span className="desk-session-state">{deskRunStatusLabel(session.status)}</span>
            <span className="desk-session-time">{formatDeskRelativeTime(session.startedAt, Date.now())}</span>
          </button>
        );
      })}
    </div>
  );
}
