import type { ReactElement, ReactNode } from "react";
import { Bell, CircleCheck, Info, MessageCircleQuestion, TriangleAlert, X } from "lucide-react";

export type NotificationTone = "neutral" | "info" | "warning" | "danger" | "success";

interface NotificationToastProps {
  tone?: NotificationTone;
  label?: string;
  title?: string;
  message: string;
  icon?: "question";
  actions?: ReactNode;
  onDismiss(): void;
}

export function NotificationToast(props: NotificationToastProps): ReactElement {
  const tone = props.tone ?? "neutral";
  const Icon = props.icon === "question"
    ? MessageCircleQuestion
    : tone === "danger" || tone === "warning"
      ? TriangleAlert
      : tone === "success"
        ? CircleCheck
        : tone === "info"
          ? Info
          : Bell;
  const expanded = Boolean(props.label || props.title || props.actions);

  return (
    <section
      className={`notification-toast is-${tone}${expanded ? " is-expanded" : ""}`}
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
    >
      <span className="notification-toast-icon" aria-hidden="true"><Icon size={15} /></span>
      <div className="notification-toast-copy">
        {props.label ? <strong>{props.label}</strong> : null}
        {props.title ? <span title={props.title}>{props.title}</span> : null}
        <small>{props.message}</small>
      </div>
      <button className="icon-button compact notification-dismiss" type="button" onClick={props.onDismiss} aria-label="Dismiss notification">
        <X size={15} />
      </button>
      {props.actions ? <div className="notification-toast-actions">{props.actions}</div> : null}
    </section>
  );
}

interface NotificationListItemProps {
  title: string;
  detail: string;
  tone?: NotificationTone;
  disabled?: boolean;
  onClick(): void;
}

export function NotificationListItem(props: NotificationListItemProps): ReactElement {
  const tone = props.tone ?? "warning";
  return (
    <button
      className="notification-list-item"
      type="button"
      disabled={props.disabled}
      title={`${props.title}: ${props.detail}`}
      onClick={props.onClick}
    >
      <span className={`status-dot ${toneDotClass(tone)}`} aria-hidden="true" />
      <span className="notification-list-copy">
        <strong>{props.title}</strong>
        <small>{props.detail}</small>
      </span>
    </button>
  );
}

function toneDotClass(tone: NotificationTone): string {
  if (tone === "danger") return "is-danger";
  if (tone === "success") return "is-success";
  if (tone === "info") return "is-live";
  if (tone === "neutral") return "is-idle";
  return "is-attention";
}
