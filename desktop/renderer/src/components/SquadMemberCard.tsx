import { useState, type ReactElement } from "react";
import { ChevronDown, CircleCheck, CircleX, LoaderCircle, ShieldAlert } from "lucide-react";
import type { AgentRun, LiveAgentSession, TaskRunEvent, AbortToolCallInput } from "../../../shared/ipc.js";
import { hasLiveRun, isAgentRunInProgress } from "../../../shared/ipc.js";
import type { TaskTimelineItem } from "../task-timeline.js";
import { stripContinuityCandidates } from "../task-timeline.js";
import { friendlyErrorMessage, MarkdownMessage, modelAttributionTitle, PermissionPrompt, QuestionPrompt, ThreadMessage, ToolEvent } from "./Conversation.js";
import { AgentAvatarMark, type AgentMarkSource } from "./agent-glyphs.js";

interface SquadMemberCardProps {
  run: AgentRun;
  goal?: string | null;
  /** Live Agent definition when available; its own mark (photo or glyph) replaces the status icon. */
  memberMark?: AgentMarkSource | null;
  liveSessions: readonly LiveAgentSession[];
  timeline: TaskTimelineItem[];
  busyAction: string | null;
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
  onStop(): void;
  onAbortToolCall?: ((input: AbortToolCallInput) => void) | undefined;
}

export function SquadMemberCard(props: SquadMemberCardProps): ReactElement {
  const [open, setOpen] = useState(() => isAgentRunInProgress(props.run.status));
  const live = hasLiveRun(props.liveSessions, props.run.id) && isAgentRunInProgress(props.run.status);
  const pendingPermission = props.timeline.some((item) => item.kind === "run" && item.event.kind === "permission" && !props.repliedPermissionIds.has(item.event.request.requestId));
  const tone = live || pendingPermission ? "working" : props.run.status === "failed" || props.run.status === "needs_attention" ? "danger" : props.run.status === "completed" ? "success" : "muted";
  const StatusIcon = live ? LoaderCircle : props.run.status === "failed" ? CircleX : pendingPermission ? ShieldAlert : CircleCheck;
  const label = pendingPermission ? "Needs permission" : live ? "Working" : props.run.status === "completed" ? "Returned to leader" : props.run.status.replaceAll("_", " ");
  const memberAvatarTitle = modelAttributionTitle(props.run.runtimeTarget.model?.modelId);
  return (
    <article className={`squad-member-card is-${tone}${open ? " is-open" : ""}`}>
      <button type="button" className="squad-member-card-header" onClick={() => setOpen((current) => !current)} aria-expanded={open}>
        {props.memberMark
          ? <span className="squad-member-card-mark" title={memberAvatarTitle}><AgentAvatarMark agent={props.memberMark} glyphSize={15} /></span>
          : <span className={`run-status-icon is-${tone}`}><StatusIcon size={13} className={live ? "run-status-spin" : undefined} /></span>}
        <span className="squad-member-card-copy">
          <strong>{props.run.agent.name}</strong>
          <small className="squad-member-card-meta">{label}</small>
          {props.goal && !open ? <span className="squad-member-card-goal" title={props.goal}>{oneLineGoal(props.goal)}</span> : null}
        </span>
        <ChevronDown size={15} />
      </button>
      {open ? (
        <div className="squad-member-card-body">
          {props.goal ? <p className="squad-member-card-brief">{props.goal}</p> : null}
          {renderMemberTimeline(props)}
          {live ? <button className="button-quiet is-danger" type="button" disabled={props.busyAction !== null} onClick={props.onStop}>Stop</button> : null}
        </div>
      ) : pendingPermission ? <p className="squad-member-card-alert">Needs your permission. Open to review.</p> : null}
    </article>
  );
}

function oneLineGoal(goal: string): string {
  return goal.replaceAll(/\s+/g, " ").trim();
}

function renderMemberTimeline(props: SquadMemberCardProps): ReactElement[] {
  const rendered: ReactElement[] = [];
  let text = "";
  for (const item of props.timeline) {
    if (item.kind !== "run") continue;
    const event = item.event;
    if (event.kind === "text") {
      text += event.text;
      continue;
    }
    if (text.trim()) {
      const copy = stripContinuityCandidates(text).trim();
      if (copy) rendered.push(<MarkdownMessage key={`text-${item.id}`} text={copy} />);
      text = "";
    }
    if (event.kind === "tool") {
      rendered.push(
        <ToolEvent
          key={item.id}
          tool={event.tool}
          title={event.title}
          detail={event.detail ?? null}
          status={event.status}
          onAbort={props.onAbortToolCall ? () => {
            props.onAbortToolCall?.({
              taskId: event.taskId || props.run.taskId,
              runId: event.runId ?? props.run.id,
              callId: event.callId ?? undefined,
              sessionId: event.sessionId ?? undefined,
            });
          } : undefined}
        />,
      );
    }
    if (event.kind === "permission" && !props.repliedPermissionIds.has(event.request.requestId)) {
      rendered.push(
        <ThreadMessage role="system" icon="warning" key={`permission-${event.request.requestId}`}>
          <PermissionPrompt
            request={event.request}
            busy={props.busyAction === event.request.requestId}
            onAllow={() => props.onPermission(event, "once")}
            onReject={() => props.onPermission(event, "reject")}
          />
        </ThreadMessage>,
      );
    }
    if (event.kind === "question" && !props.repliedQuestionIds.has(event.request.requestId)) {
      rendered.push(
        <ThreadMessage role="system" key={`question-${event.request.requestId}`}>
          <QuestionPrompt
            request={event.request}
            busy={props.busyAction === event.request.requestId}
            onSubmit={(answers, reject) => props.onQuestion(event, answers, reject)}
          />
        </ThreadMessage>,
      );
    }
    if (event.kind === "error") {
      rendered.push(<p key={item.id}>{friendlyErrorMessage(event.message)}</p>);
    }
  }
  if (text.trim()) {
    const copy = stripContinuityCandidates(text).trim();
    if (copy) rendered.push(<MarkdownMessage key="text-tail" text={copy} />);
  }
  if (rendered.length === 0) return [<p key="empty" className="muted-answer">{isAgentRunInProgress(props.run.status) ? "Waiting for output…" : "No output."}</p>];
  return rendered;
}
