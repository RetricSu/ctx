import type { ReactElement } from "react";
import type { DeskExchangeSummary } from "../desk-sessions.js";

interface DeskStripProps {
  working: boolean;
  loading: boolean;
  exchange: DeskExchangeSummary | null;
}

export function DeskStrip(props: DeskStripProps): ReactElement {
  return (
    <div className="manager-overview">
      {props.loading ? <p className="manager-overview-heading" role="status">Getting things ready…</p>
        : props.exchange?.text ? <>
          <span className="manager-overview-label">{props.exchange.source === "user" ? "Your request" : "Latest update"}</span>
          <p className="manager-overview-reply">{props.exchange.text}</p>
        </> : <>
          <p className="manager-overview-heading">What can I take care of?</p>
          <p className="manager-overview-hint">Give me a direction. I’ll help move things along.</p>
        </>}
      {props.working ? <p className="manager-overview-hint" role="status">Working on your request. You can add more below.</p> : null}
    </div>
  );
}
