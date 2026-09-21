import { useState, type ReactElement } from "react";
import { ArrowUp, ChevronDown, CircleCheck, CircleX, LoaderCircle, ShieldAlert } from "lucide-react";
import type { AgentRun, LiveAgentSession, TaskRunEvent, AbortToolCallInput } from "../../../shared/ipc.js";
import { hasLiveRun, isAgentRunInProgress } from "../../../shared/ipc.js";
import { extractDirectLastReply } from "../direct-forward.js";
import type { TaskTimelineItem } from "../task-timeline.js";
import { stripContinuityCandidates } from "../task-timeline.js";
import { friendlyErrorMessage, MarkdownMessage, modelAttributionTitle, oneLineGoal, PermissionPrompt, QuestionPrompt, ThreadMessage, ToolEvent } from "./Conversation.js";
import { AgentAvatarMark, type AgentMarkSource } from "./agent-glyphs.js";

interface SquadMemberCardProps {
  run: AgentRun;
  goal?: string | null;
  /** Live Agent definition when available; its own mark (photo or glyph) replaces the status icon. */
  memberMark?: AgentMarkSource | null;
  /** Direct lane only: owner name when the owner invited this conversation; absent means the user did. */
  inviter?: string | null;
  /** Direct lane only: send a card follow-up into this direct conversation. */
  onFollowup?: ((message: string) => Promise<void> | void) | undefined;
  /** Direct lane only: owner name to display on the forward button. */
  ownerName?: string | null;
  /** Direct lane only: action to forward the latest completed reply to the owner. */
  onSendToOwner?: (() => Promise<void> | void) | undefined;
  /** Direct lane only: whether the latest reply snapshot has already been forwarded. */
  sentToOwner?: boolean;
  /** Open by default (e.g. for testing / fixtures). */
  defaultOpen?: boolean;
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
  const [open, setOpen] = useState(() => props.defaultOpen ?? isAgentRunInProgress(props.run.status));
  const isDirect = props.run.lane === "direct";
  const live = hasLiveRun(props.liveSessions, props.run.id) && isAgentRunInProgress(props.run.status);
  const isWorking = live || isAgentRunInProgress(props.run.status);
  const hasReply = isDirect && Boolean(extractDirectLastReply(props.timeline));
  const isSending = props.busyAction === "send-direct-forward";
  const ownerDisplay = props.ownerName?.trim() || "Owner";
  const forwardDisabled = !isDirect || !hasReply || isWorking || isSending || Boolean(props.sentToOwner);
  const forwardLabel = props.sentToOwner ? `Sent to ${ownerDisplay}` : `Send to ${ownerDisplay}`;
  const pendingPermission = props.timeline.some((item) => item.kind === "run" && item.event.kind === "permission" && !props.repliedPermissionIds.has(item.event.request.requestId));
  const tone = live || pendingPermission ? "working" : props.run.status === "failed" || props.run.status === "needs_attention" ? "danger" : props.run.status === "completed" || (isDirect && props.run.status === "idle") ? "success" : "muted";
  const StatusIcon = live ? LoaderCircle : props.run.status === "failed" ? CircleX : pendingPermission ? ShieldAlert : CircleCheck;
  const label = pendingPermission
    ? "Needs permission"
    : live
      ? "Working"
      : isDirect
        ? directCardLabel(props.run.status, props.inviter ?? null)
        : props.run.status === "completed"
          ? "Returned to leader"
          : props.run.status.replaceAll("_", " ");
  const memberAvatarTitle = modelAttributionTitle(props.run.runtimeTarget.model?.modelId);
  return (
    <article id={`squad-card-${props.run.id}`} data-run-id={props.run.id} className={`squad-member-card is-${tone}${open ? " is-open" : ""}`}>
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
          {isDirect && props.onFollowup ? <DirectFollowupRow agentName={props.run.agent.name} onSend={props.onFollowup} /> : null}
          {((isDirect && props.onSendToOwner) || live) ? (
            <div className="squad-member-card-actions">
              {isDirect && props.onSendToOwner ? (
                <button
                  type="button"
                  className="button-quiet squad-member-forward-button"
                  disabled={forwardDisabled}
                  onClick={() => void props.onSendToOwner?.()}
                >
                  {forwardLabel}
                </button>
              ) : null}
              {live ? <button className="button-quiet is-danger" type="button" disabled={props.busyAction !== null} onClick={props.onStop}>Stop</button> : null}
            </div>
          ) : null}
        </div>
      ) : pendingPermission ? <p className="squad-member-card-alert">Needs your permission. Open to review.</p> : null}
    </article>
  );
}

/** Header meta for a direct @ card: who invited it, then its working state. */
function directCardLabel(status: AgentRun["status"], inviter: string | null): string {
  if (status === "pending" || status === "starting") return inviter ? `Invited by ${inviter}` : "Invited";
  if (status === "idle" || status === "completed") return "Returned";
  return status.replaceAll("_", " ");
}

/** Flat follow-up row at the bottom of a direct card; queues while the Agent is working. */
function DirectFollowupRow(props: { agentName: string; onSend: (message: string) => Promise<void> | void }): ReactElement {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    const message = draft.trim();
    if (!message || sending) return;
    setSending(true);
    try {
      await props.onSend(message);
      setDraft("");
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      className="side-chat-composer is-flat squad-member-card-followup"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <textarea
        rows={1}
        maxLength={4_000}
        aria-label={`Message ${props.agentName}`}
        placeholder={`Message ${props.agentName}`}
        value={draft}
        disabled={sending}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }}
      />
      <button className="composer-submit" type="submit" disabled={sending || !draft.trim()} aria-label={`Send to ${props.agentName}`}><ArrowUp size={16} /></button>
    </form>
  );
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
    // Direct cards are a conversation: show the user's messages too.
    if (event.kind === "followup" && props.run.lane === "direct" && event.status !== "cancelled") {
      rendered.push(
        <ThreadMessage role="user" key={`followup-${item.id}`}>
          <MarkdownMessage text={event.message} />
          {event.status === "queued" ? <span className="squad-member-card-queued">Queued</span> : null}
        </ThreadMessage>,
      );
      continue;
    }
    if (event.kind === "tool") {
      rendered.push(
        <ToolEvent
          key={item.id}
          tool={event.tool}
          title={event.title}
          detail={event.detail ?? null}
          status={event.status}
          abortScope={event.abortScope}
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
