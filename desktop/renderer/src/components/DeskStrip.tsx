import type { ReactElement } from "react";
import { ChevronUp } from "lucide-react";
import { formatDeskRelativeTime } from "../desk-sessions.js";

// The Manager desk collapses into one quiet row fused above the composer:
// the latest exchange at a glance, the run state, and the affordance that
// expands the conversation panel. When the panel is open the strip is gone —
// the close control lives in the panel's own top bar.

interface DeskStripProps {
  /** A desk run is mid-turn (or a send is in flight) — show the shimmer instead of stale text. */
  working: boolean;
  /** The latest session ended failed/stopped — the dot turns warning. */
  failed: boolean;
  /** Short run-state word: Running, Idle, Stopped, Failed, Completed, New. */
  runState: string | null;
  text: string;
  at: string;
  onToggle(): void;
}

export function DeskStrip(props: DeskStripProps): ReactElement {
  return (
    <button
      type="button"
      className="desk-strip"
      aria-expanded={false}
      aria-label="Show Manager conversation"
      onClick={props.onToggle}
    >
      <span className={`desk-strip-dot${props.failed ? " is-failed" : ""}${props.working ? " is-live" : ""}`} aria-hidden="true" />
      <span className="desk-strip-who">Manager</span>
      {props.working ? (
        <span className="desk-strip-latest thinking-line">Manager is working…</span>
      ) : (
        <span className="desk-strip-latest">{props.text || "No exchanges yet"}</span>
      )}
      {!props.working && props.runState ? (
        <span className="desk-strip-state">{props.runState}</span>
      ) : null}
      {!props.working && props.at ? (
        <span className="desk-strip-time">{formatDeskRelativeTime(props.at, Date.now())}</span>
      ) : null}
      <ChevronUp size={13} className="desk-strip-chevron" aria-hidden="true" />
    </button>
  );
}
