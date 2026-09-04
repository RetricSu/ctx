import type { ReactElement } from "react";
import { MessagesSquare, TriangleAlert, X } from "lucide-react";
import type { AcceptanceFailureNotice } from "../delivery-check.js";

interface AcceptanceFailureToastProps {
  notice: AcceptanceFailureNotice;
  busy: boolean;
  onOpen(): void;
  onSend(): void;
  onDismiss(): void;
}

export function AcceptanceFailureToast(props: AcceptanceFailureToastProps): ReactElement {
  return (
    <div className="toast toast-acceptance" role="alert">
      <div className="toast-acceptance-head">
        <span className="toast-acceptance-icon" aria-hidden="true"><TriangleAlert size={15} /></span>
        <div className="toast-acceptance-copy">
          <strong>{props.notice.headline}</strong>
          <span title={props.notice.taskTitle}>{props.notice.taskTitle}</span>
          <small>{props.notice.detail}</small>
        </div>
        <button className="icon-button compact" type="button" onClick={props.onDismiss} aria-label="Dismiss">
          <X size={15} />
        </button>
      </div>
      <div className="toast-acceptance-actions">
        <button className="button-secondary" type="button" onClick={props.onOpen}>Open task</button>
        <button className="button-primary" type="button" disabled={props.busy} onClick={props.onSend}>
          <MessagesSquare size={13} />
          Send to Agent
        </button>
      </div>
    </div>
  );
}
