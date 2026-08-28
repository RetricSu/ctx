import type { ReactElement, ReactNode } from "react";
import {
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  FileCode2,
  Globe2,
  LoaderCircle,
  Search,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import type { CandidateRecord, DeliveryImpactCard, TaskPermissionRequest } from "../../../shared/ipc.js";

export function ThreadMessage(props: {
  role?: "user" | "assistant" | "system";
  icon?: "ctx" | "success" | "warning";
  children: ReactNode;
}): ReactElement {
  return (
    <article className={`thread-message role-${props.role ?? "assistant"}`}>
      {props.role !== "user" ? (
        <div className={`message-avatar avatar-${props.icon ?? "ctx"}`}>
          {props.icon === "success" ? <Check size={15} /> : props.icon === "warning" ? <TriangleAlert size={15} /> : <Sparkles size={15} />}
        </div>
      ) : null}
      <div className="message-body">{props.children}</div>
    </article>
  );
}

export function ToolEvent(props: {
  tool: string;
  title?: string | null;
  detail?: string | null;
  status?: string;
}): ReactElement {
  const presentation = toolPresentation(props.tool, props.title);
  const detail = props.detail?.trim() || props.title?.trim() || props.tool;
  const status = toolStatus(props.status);
  return (
    <details className={`tool-event status-${props.status ?? "pending"}`}>
      <summary>
        <span className="tool-event-icon">{presentation.icon}</span>
        <strong>{presentation.label}</strong>
        {presentation.subject ? <code title={props.title ?? undefined}>{presentation.subject}</code> : null}
        <small>{status.icon}{status.label}</small>
        <ChevronRight className="tool-event-chevron" size={14} />
      </summary>
      <pre>{detail}</pre>
    </details>
  );
}

function toolPresentation(tool: string, title?: string | null): { label: string; subject: string; icon: ReactElement } {
  const normalized = tool.toLowerCase().replaceAll(/[^a-z]/g, "");
  const subject = compactToolTitle(title);
  if (/bash|shell|command|terminal/.test(normalized)) return { label: "Command", subject, icon: <SquareTerminal size={14} /> };
  if (/read|file/.test(normalized) && !/edit|write|change/.test(normalized)) return { label: "Read", subject, icon: <FileCode2 size={14} /> };
  if (/edit|write|patch|change/.test(normalized)) return { label: "Changed files", subject, icon: <FileCode2 size={14} /> };
  if (/grep|glob|search|find/.test(normalized)) return { label: "Search", subject, icon: <Search size={14} /> };
  if (/web|fetch|browser/.test(normalized)) return { label: "Web", subject, icon: <Globe2 size={14} /> };
  return { label: titleCaseTool(tool), subject, icon: <Wrench size={14} /> };
}

function compactToolTitle(value?: string | null): string {
  if (!value) return "";
  const compact = value.replaceAll(/\s+/g, " ").trim();
  return compact.length > 120 ? `${compact.slice(0, 119)}…` : compact;
}

function titleCaseTool(value: string): string {
  return value.replaceAll(/[_-]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function toolStatus(status?: string): { label: string; icon: ReactElement } {
  if (status === "completed") return { label: "Done", icon: <CircleCheck size={13} /> };
  if (status === "error") return { label: "Failed", icon: <CircleAlert size={13} /> };
  if (status === "running") return { label: "Running", icon: <LoaderCircle className="tool-event-spinner" size={13} /> };
  return { label: "Queued", icon: <Clock3 size={13} /> };
}

export function PermissionPrompt(props: {
  request: TaskPermissionRequest;
  busy: boolean;
  onAllow(): void;
  onReject(): void;
}): ReactElement {
  return (
    <div className="inline-card permission-prompt">
      <div className="inline-card-heading">
        <TriangleAlert size={18} />
        <div><strong>Permission requested</strong><small>{props.request.action}</small></div>
      </div>
      <code>{props.request.resources.join(" · ") || "OpenCode requested permission"}</code>
      <div className="inline-actions">
        <button className="button-primary" type="button" onClick={props.onAllow} disabled={props.busy}>Allow once</button>
        <button className="button-secondary" type="button" onClick={props.onReject} disabled={props.busy}>Reject</button>
      </div>
    </div>
  );
}

export function CandidateCard(props: {
  candidate: CandidateRecord;
  busy: boolean;
  mutable: boolean;
  allowTaskDecision?: boolean;
  onDecision(decision: "protect" | "task" | "ignore"): void;
}): ReactElement {
  const decision = props.candidate.decision;
  return (
    <div className={`inline-card candidate-card decision-${decision}`}>
      <div className="inline-card-heading">
        <ShieldCheck size={18} />
        <div>
          <strong>{props.candidate.claim}</strong>
          <small>{props.candidate.evidence.path}:{props.candidate.evidence.lineStart}-{props.candidate.evidence.lineEnd}</small>
        </div>
      </div>
      {props.candidate.why ? <p>{props.candidate.why}</p> : null}
      <blockquote>{props.candidate.evidence.quote}</blockquote>
      <p className="candidate-risk"><span>Risk</span>{props.candidate.risk}</p>
      {decision === "pending" ? (
        <div className="inline-actions">
          <button className="button-primary" type="button" onClick={() => props.onDecision("protect")} disabled={props.busy || !props.mutable}>Protect claim</button>
          {props.allowTaskDecision !== false ? (
            <button className="button-secondary" type="button" onClick={() => props.onDecision("task")} disabled={props.busy || !props.mutable}>This task only</button>
          ) : null}
          <button className="button-quiet" type="button" onClick={() => props.onDecision("ignore")} disabled={props.busy}>Ignore</button>
        </div>
      ) : (
        <div className="decision-label"><Check size={15} />{decision === "protected" ? "Protected across tasks" : decision === "task_only" ? "Using for this task" : "Ignored"}</div>
      )}
    </div>
  );
}

export function ImpactCard(props: {
  impact: DeliveryImpactCard;
  busy: boolean;
  canResolve: boolean;
  onConfirm(): void;
}): ReactElement {
  return (
    <div className={`inline-card impact-card policy-${props.impact.policy}`}>
      <div className="inline-card-heading">
        <ShieldCheck size={18} />
        <div><strong>{props.impact.claim ?? "Missing Context claim"}</strong><small>{props.impact.policy} · {props.impact.claimId}</small></div>
      </div>
      {props.impact.why ? <p>{props.impact.why}</p> : null}
      <p className="impact-reason">{props.impact.causes.map((cause) => cause.reason).join(" · ")}</p>
      <div className="inline-actions">
        <button className="button-primary" type="button" onClick={props.onConfirm} disabled={props.busy || !props.canResolve}>Confirm still true</button>
      </div>
    </div>
  );
}
