import React, { useEffect, useRef, useState, type FocusEvent, type ReactElement, type ReactNode } from "react";
import { Bell, CircleCheck, Info, MessageCircleQuestion, TriangleAlert, X } from "lucide-react";

export type NotificationTone = "neutral" | "info" | "warning" | "danger" | "success";

export const DEFAULT_TOAST_DURATION_MS = 5000;

export function resolveToastDuration(options: {
  actions?: ReactNode;
  duration?: number | null | undefined;
}): number {
  if (options.duration !== undefined) {
    return Math.max(0, options.duration ?? 0);
  }
  return options.actions ? 0 : DEFAULT_TOAST_DURATION_MS;
}

export function calculateToastRemainingMs(
  remainingMs: number,
  duration: number,
  isResuming = false,
): number {
  if (duration <= 0) return 0;
  if (!isResuming) return Math.min(remainingMs, duration);
  const minGracePeriod = Math.min(duration, 1000);
  return Math.min(duration, Math.max(remainingMs, minGracePeriod));
}

export interface NotificationToastProps {
  tone?: NotificationTone | undefined;
  label?: string | undefined;
  title?: string | undefined;
  message: string;
  icon?: "question" | undefined;
  actions?: ReactNode;
  duration?: number | null | undefined;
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

  const duration = resolveToastDuration(props);

  const onDismissRef = useRef(props.onDismiss);
  onDismissRef.current = props.onDismiss;

  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isHidden, setIsHidden] = useState(() => typeof document !== "undefined" && document.hidden);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibility = () => {
      setIsHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const isPaused = isHovered || isFocused || isHidden;

  const remainingMsRef = useRef(duration);
  const startTimeRef = useRef<number | null>(null);
  const isResumingRef = useRef(false);

  const identity = `${props.label ?? ""}\0${props.title ?? ""}\0${props.message}\0${duration}`;

  useEffect(() => {
    remainingMsRef.current = duration;
    startTimeRef.current = null;
    isResumingRef.current = false;
  }, [identity, duration]);

  useEffect(() => {
    if (duration <= 0 || isPaused) {
      return;
    }

    if (remainingMsRef.current <= 0) {
      return;
    }

    const currentRemaining = calculateToastRemainingMs(
      remainingMsRef.current,
      duration,
      isResumingRef.current,
    );
    startTimeRef.current = Date.now();

    const timer = setTimeout(() => {
      remainingMsRef.current = 0;
      startTimeRef.current = null;
      onDismissRef.current();
    }, currentRemaining);

    return () => {
      clearTimeout(timer);
      if (startTimeRef.current !== null) {
        const elapsed = Date.now() - startTimeRef.current;
        remainingMsRef.current = Math.max(0, currentRemaining - elapsed);
        startTimeRef.current = null;
        isResumingRef.current = true;
      }
    };
  }, [duration, isPaused, identity]);

  const handleBlur = (e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsFocused(false);
    }
  };

  return (
    <section
      className={`notification-toast is-${tone}${expanded ? " is-expanded" : ""}`}
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={handleBlur}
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
