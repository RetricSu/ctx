import type { ReactElement } from "react";
import { DESK_LOCAL_SESSION_KEY, formatDeskRelativeTime, type DeskSession } from "../desk-sessions.js";

// The open Manager desk shows one compact session row above the conversation:
// each chip is a run, titled by its first user message. The selected chip is
// the send target; a parked run is resumed when the user sends to it.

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
        return (
          <button
            key={session.key}
            type="button"
            className={`desk-session-chip${selected ? " is-selected" : ""}${session.failed ? " is-failed" : ""}`}
            aria-pressed={selected}
            title={session.firstUserMessage ?? "Manager conversation"}
            onClick={() => props.onSelect(session.key)}
          >
            <span className="desk-session-dot" aria-hidden="true" />
            <span className="desk-session-chip-title">{session.firstUserMessage ?? "Conversation"}</span>
            <span className="desk-session-chip-time">{formatDeskRelativeTime(session.startedAt, Date.now())}</span>
          </button>
        );
      })}
    </div>
  );
}
