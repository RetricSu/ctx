import { useState, type ReactElement } from "react";
import { ArrowUp, ChevronDown, CircleCheck, CircleX, LoaderCircle, ShieldAlert } from "lucide-react";
import type { AgentRun, LiveAgentSession, TaskRunEvent, AbortToolCallInput } from "../../../shared/ipc.js";
import { hasLiveRun, isAgentRunInProgress } from "../../../shared/ipc.js";
import { extractDirectLastReply } from "../direct-forward.js";
import type { MessageTiming, PairNail, TaskTimelineItem } from "../task-timeline.js";
import { stripContinuityCandidates } from "../task-timeline.js";
import { friendlyErrorMessage, MarkdownMessage, modelAttributionTitle, oneLineGoal, PermissionPrompt, QuestionPrompt, ThreadMessage, ToolEvent } from "./Conversation.js";
import { AgentAvatarMark, type AgentMarkSource } from "./agent-glyphs.js";

const PAIR_DOCKED_STATUSES = new Set<AgentRun["status"]>(["stopped", "stale", "failed", "completed"]);

interface SquadMemberCardProps {
  run: AgentRun;
  goal?: string | null;
  /** Live Agent definition when available; its own mark (photo or glyph) replaces the status icon. */
  memberMark?: AgentMarkSource | null;
  /** Direct lane only: owner name when the owner invited this conversation; absent means the user did. */
  inviter?: string | null;
  /** Direct lane only: send a card follow-up into this direct conversation. */
  onFollowup?: ((message: string) => Promise<void> | void) | undefined;
  /** Pair: Discussing with {owner}. Direct: forward button label. */
  ownerName?: string | null;
  /** Pair lane only: main agent is answering the question */
  isMainAnswering?: boolean;
  /** Pair lane only: question is blocked on permission */
  isMainNeedsPermission?: boolean;
  /** Pair lane only: extracted nails */
  pairNails?: PairNail[];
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
  const isDirect = props.run.lane === "direct";
  const isPair = props.run.lane === "pair";
  // Pair sits idle between work turns with a live session. Do not treat that as Docked.
  const live = isPair
    ? hasLiveRun(props.liveSessions, props.run.id) && !PAIR_DOCKED_STATUSES.has(props.run.status)
    : hasLiveRun(props.liveSessions, props.run.id) && isAgentRunInProgress(props.run.status);
  const [open, setOpen] = useState(() => props.defaultOpen ?? (isPair ? live : isAgentRunInProgress(props.run.status)));
  const isWorking = live || isAgentRunInProgress(props.run.status);
  const hasReply = isDirect && Boolean(extractDirectLastReply(props.timeline));
  const isSending = props.busyAction === "send-direct-forward";
  const ownerDisplay = props.ownerName?.trim() || "Owner";
  const forwardDisabled = !isDirect || !hasReply || isWorking || isSending || Boolean(props.sentToOwner);
  const forwardLabel = props.sentToOwner ? `Sent to ${ownerDisplay}` : `Send to ${ownerDisplay}`;
  const pendingPermission = props.timeline.some((item) => item.kind === "run" && item.event.kind === "permission" && !props.repliedPermissionIds.has(item.event.request.requestId));
  const tone = isPair
    ? (!live
      ? "muted"
      : props.isMainNeedsPermission
        ? "danger"
        : "working")
    : (live || pendingPermission ? "working" : props.run.status === "failed" || props.run.status === "needs_attention" ? "danger" : props.run.status === "completed" || (isDirect && props.run.status === "idle") ? "success" : "muted");
  const StatusIcon = isPair
    ? (tone === "working" ? LoaderCircle : tone === "danger" ? ShieldAlert : CircleCheck)
    : (live ? LoaderCircle : props.run.status === "failed" ? CircleX : pendingPermission ? ShieldAlert : CircleCheck);
  const label = isPair
    ? (!live
      ? "Docked"
      : props.isMainNeedsPermission
        ? "Needs you"
        : props.isMainAnswering
          ? `Discussing with ${props.ownerName ?? "owner"}`
          : "Watching")
    : (pendingPermission
      ? "Needs permission"
      : live
        ? "Working"
        : isDirect
          ? directCardLabel(props.run.status, props.inviter ?? null)
          : props.run.status === "completed"
            ? "Returned to leader"
            : props.run.status.replaceAll("_", " "));
  const memberAvatarTitle = modelAttributionTitle(props.run.runtimeTarget.model?.modelId);
  const hasPairAlert = isPair && (props.pairNails?.some((n) => n.state === "Asked" || n.state === "Answered") ?? false);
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
          {isPair ? (
            <>
              <p className="squad-member-card-brief">Read-only observer; talks to the Main Agent, not to you.</p>
              <div className="pair-nails-list">
                {(props.pairNails ?? []).length === 0 ? (
                  <p className="muted-answer">{live ? "Watching for questions…" : "No questions asked."}</p>
                ) : (
                  (props.pairNails ?? []).map((nail) => (
                    <div key={nail.id} className={`pair-nail is-${nail.state.toLowerCase()}`}>
                      <div className="pair-nail-header">
                        <span className={`pair-nail-pill is-${nail.state.toLowerCase()}`}>{nail.state}</span>
                        <span className="pair-nail-question">{nail.question}</span>
                      </div>
                      {nail.answer ? (
                        <div className="pair-nail-answer">
                          <MarkdownMessage text={nail.answer} />
                        </div>
                      ) : nail.state === "Held" ? (
                        <p className="pair-nail-answer is-muted">Waiting for your input on the main timeline.</p>
                      ) : nail.state === "Dropped" ? (
                        <p className="pair-nail-answer is-muted">Dropped before delivery.</p>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
              {renderPairNotes(props)}
              {live ? <button className="button-quiet is-danger" type="button" disabled={props.busyAction !== null} onClick={props.onStop}>End pairing</button> : null}
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      ) : isPair ? (
        hasPairAlert ? <p className="squad-member-card-alert">New question — open to read.</p> : null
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

/** The watcher's own notes. Nails carry delivered questions; notes keep the
 *  model's narration visible instead of leaving the card silent when the model
 *  decides not to raise a question. */
function renderPairNotes(props: SquadMemberCardProps): ReactElement | null {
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
      if (copy) rendered.push(<MarkdownMessage key={`pair-note-${item.id}`} text={copy} />);
      text = "";
    }
    if (event.kind === "error") {
      rendered.push(<p key={item.id}>{friendlyErrorMessage(event.message)}</p>);
    }
  }
  if (text.trim()) {
    const copy = stripContinuityCandidates(text).trim();
    if (copy) rendered.push(<MarkdownMessage key="pair-note-tail" text={copy} />);
  }
  return rendered.length === 0 ? null : <div className="pair-notes">{rendered}</div>;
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
          timing={toolEventTiming(item, event.status)}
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

function toolEventTiming(item: Extract<TaskTimelineItem, { kind: "run" }>, status: string): MessageTiming {
  return {
    startedAt: item.createdAt,
    completedAt: status === "running" ? null : item.updatedAt,
    state: status === "running" ? "working" : status === "error" ? "stopped" : "completed",
  };
}
