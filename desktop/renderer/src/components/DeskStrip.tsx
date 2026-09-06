import type { ReactElement } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { formatDeskRelativeTime } from "../desk-sessions.js";

// The Manager desk collapses into one quiet row fused above the composer:
// the latest exchange at a glance, and the toggle for the full history panel.

interface DeskStripProps {
  open: boolean;
  /** A desk run is mid-turn (or a send is in flight) — show the shimmer instead of stale text. */
  working: boolean;
  failed: boolean;
  text: string;
  at: string;
  onToggle(): void;
}

export function DeskStrip(props: DeskStripProps): ReactElement {
  return (
    <button
      type="button"
      className={`desk-strip${props.open ? " is-open" : ""}`}
      aria-expanded={props.open}
      aria-label={props.open ? "Hide Manager conversation" : "Show Manager conversation"}
      onClick={props.onToggle}
    >
      <span className={`desk-strip-dot${props.failed ? " is-failed" : ""}${props.working ? " is-live" : ""}`} aria-hidden="true" />
      <span className="desk-strip-who">Manager</span>
      {props.working ? (
        <span className="desk-strip-latest thinking-line">Manager is working…</span>
      ) : (
        <span className="desk-strip-latest">{props.text || "No exchanges yet"}</span>
      )}
      {!props.working && props.at ? (
        <span className="desk-strip-time">{formatDeskRelativeTime(props.at, Date.now())}</span>
      ) : null}
      {props.open
        ? <ChevronDown size={13} className="desk-strip-chevron" aria-hidden="true" />
        : <ChevronUp size={13} className="desk-strip-chevron" aria-hidden="true" />}
    </button>
  );
}
