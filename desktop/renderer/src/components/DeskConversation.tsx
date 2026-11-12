import { useMemo } from "react";
import type { CSSProperties, ReactElement, Ref } from "react";
import type { AgentDefinition, AgentRun, TaskRunEvent, AbortToolCallInput } from "../../../shared/ipc.js";
import { isAgentRunInProgress } from "../../../shared/ipc.js";
import {
  AssistantTextMessage,
  AgentSharedText,
  FollowupDelivered,
  friendlyErrorMessage,
  isCompletedRuntimeSwitchStatus,
  isVisibleRuntimeSwitchStatus,
  MarkdownMessage,
  PermissionPrompt,
  QuestionPrompt,
  RuntimeSwitchNotice,
  ThreadMessage,
  ToolEvent,
} from "./Conversation.js";
import { AgentSharedImage, MessageAttachmentList } from "./thread-attachments.js";
import {
  buildMessageTimings,
  shouldShowAgentWorkingHint,
  splitsAssistantText,
  stripContinuityCandidates,
  type MessageTiming,
  type TaskTimelineItem,
} from "../task-timeline.js";
import { DESK_LOCAL_SESSION_KEY, groupDeskSessions, type DeskSession } from "../desk-sessions.js";

// The Manager desk keeps one pseudo-task per project; each run is one
// conversation. The panel renders only the selected session's thread — past
// sessions are listed above as rows, not stacked inside the thread. Messages
// scroll; the current state is surfaced in the panel head, so running,
// stopped, failed, and completed conversations always read at a glance
// instead of hiding below the fold of a busy thread.

interface DeskConversationProps {
  /** Scroll container for the messages; the state divider stays below it. */
  threadRef?: Ref<HTMLDivElement> | undefined;
  timeline: TaskTimelineItem[];
  runs: AgentRun[];
  /** Run id of the session to render; DESK_LOCAL_SESSION_KEY for the optimistic tail. */
  sessionKey: string;
  /** Runs are still being fetched — show a loading line instead of a blank card. */
  loading?: boolean;
  agent?: AgentDefinition | null | undefined;
  agentName: string;
  agentColor: string | null;
  busyAction: string | null;
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
  onQuoteMessage(text: string): void;
  onOpenAgentDetails(runId?: string | null): void;
  onAbortToolCall?: ((input: AbortToolCallInput) => void) | undefined;
}

/** Compact state copy for the Manager panel head and thread divider. */
export function deskSessionStateNotice(session: DeskSession | null): { tone: "live" | "warning" | "muted"; label: string; detail: string } | null {
  const run = session?.run ?? null;
  if (!run) return null;
  const status = run.status;
  if (isAgentRunInProgress(status)) {
    if (status === "needs_permission" || status === "needs_input") {
      return { tone: "live", label: "Waiting", detail: "The Manager is waiting for your response." };
    }
    return { tone: "live", label: "Running", detail: "The Manager is working on this conversation." };
  }
  if (status === "idle") {
    return { tone: "muted", label: "Idle", detail: "Waiting for your next message — it continues this conversation." };
  }
  if (status === "stopped") {
    return { tone: "warning", label: "Stopped", detail: "You stopped the Manager. Your next message continues this conversation." };
  }
  if (status === "failed" || status === "stale" || status === "needs_attention") {
    return { tone: "warning", label: "Failed", detail: run.issue ? friendlyErrorMessage(run.issue) : "This conversation could not finish. Send a follow-up to retry." };
  }
  return { tone: "muted", label: "Completed", detail: "This conversation is finished. Your next message continues it here." };
}

export function DeskConversation(props: DeskConversationProps): ReactElement {
  const sessions = useMemo(() => groupDeskSessions(props.timeline, props.runs), [props.timeline, props.runs]);
  const session = sessions.find((candidate) => candidate.key === props.sessionKey) ?? null;
  const items = session?.items ?? [];
  const hasPastSessions = sessions.some((candidate) => candidate.key !== DESK_LOCAL_SESSION_KEY);
  const timings = buildMessageTimings(items, props.runs, {
    status: session?.run && isAgentRunInProgress(session.run.status) ? "running" : "ready_to_run",
    updatedAt: session?.run?.updatedAt ?? new Date().toISOString(),
  });

  const renderItems = (items: TaskTimelineItem[]): ReactElement[] => {
    const rendered: ReactElement[] = [];
    let textBuffer = "";
    let textKey = "";
    let textTimingKey = "";
    let textRunId: string | null = null;
    let toolBuffer: ReactElement[] = [];
    let toolStackKey = "";
    let toolStackRunId: string | null = null;
    const flushTools = () => {
      if (toolBuffer.length === 0) return;
      rendered.push(<div className="tool-event-stack" data-run-id={toolStackRunId || undefined} key={`tools-${toolStackKey}`}>{toolBuffer}</div>);
      toolBuffer = [];
      toolStackKey = "";
      toolStackRunId = null;
    };
    const flushText = () => {
      if (!textKey) return;
      const copyText = stripContinuityCandidates(textBuffer);
      if (!copyText.trim()) {
        textBuffer = "";
        textKey = "";
        textTimingKey = "";
        textRunId = null;
        return;
      }
      flushTools();
      const runId = textRunId;
      rendered.push(
        <AssistantTextMessage
          key={`text-${textKey}`}
          text={copyText}
          runId={runId}
          model={modelForRun(props.runs, runId)}
          agent={props.agent ?? null}
          timingStartedAt={timings.get(textTimingKey)?.startedAt ?? null}
          timingCompletedAt={timings.get(textTimingKey)?.completedAt ?? null}
          timingState={timings.get(textTimingKey)?.state ?? null}
          onQuote={props.onQuoteMessage}
          onOpenDetails={props.onOpenAgentDetails}
        />,
      );
      textBuffer = "";
      textKey = "";
      textTimingKey = "";
      textRunId = null;
    };
    // The runtime-switch handoff is a status notice, not a task-status chip: it
    // spells out what the desk is doing during the blank hand-off window and, on
    // a fresh switch, still carries the loading spinner until it completes.
    let lastRuntimeSwitchNoticeId: string | null = null;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]!;
      if (item.kind === "run" && item.event.kind === "status" && isVisibleRuntimeSwitchStatus(item.event.message)) {
        lastRuntimeSwitchNoticeId = item.id;
        break;
      }
    }
    for (const item of items) {
      if (item.kind === "local") {
        if (item.queued) continue;
        flushText();
        flushTools();
        rendered.push(
          <div className="user-message-group" key={item.id}>
            {item.attachments?.length ? <MessageAttachmentList attachments={item.attachments} /> : null}
            {item.text ? (
              <ThreadMessage role="user">
                <MarkdownMessage text={item.text} />
              </ThreadMessage>
            ) : null}
          </div>,
        );
        continue;
      }
      const event = item.event;
      if (event.kind === "status" && isVisibleRuntimeSwitchStatus(event.message)) {
        flushText();
        flushTools();
        rendered.push(
          <RuntimeSwitchNotice
            key={item.id}
            message={event.message}
            loading={item.id === lastRuntimeSwitchNoticeId && !isCompletedRuntimeSwitchStatus(event.message)}
          />,
        );
        continue;
      }
      if (event.kind === "text") {
        const eventRunId = event.runId ?? null;
        if (textKey && textRunId !== eventRunId) flushText();
        if (!textKey) {
          textKey = item.id;
          textRunId = eventRunId;
        }
        textTimingKey = item.id;
        textBuffer += event.text;
        continue;
      }
      if (!splitsAssistantText(event.kind)) continue;
      flushText();
      if (event.kind === "tool") {
        const eventRunId = event.runId ?? null;
        if (toolStackKey && toolStackRunId !== eventRunId) flushTools();
        if (!toolStackKey) {
          toolStackKey = item.id;
          toolStackRunId = eventRunId;
        }
        toolBuffer.push(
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
                taskId: event.taskId,
                runId: event.runId ?? undefined,
                callId: event.callId ?? undefined,
                sessionId: event.sessionId ?? undefined,
              });
            } : undefined}
          />,
        );
        continue;
      }
      flushTools();
      if (event.kind === "followup") {
        if (event.source === "initial" || event.status !== "sent") continue;
        if (event.source === "manager-supervisor") {
          rendered.push(
            <aside className="manager-supervisor-message" aria-label="Supervisor" data-run-id={event.runId || undefined} key={item.id}>
              <span className="chip">Supervisor</span>
              <div className="manager-supervisor-body">
                <MarkdownMessage text={event.message} />
              </div>
            </aside>,
          );
          continue;
        }
        rendered.push(
          <div className="user-message-group" data-run-id={event.runId || undefined} key={item.id}>
            {event.attachments?.length ? <MessageAttachmentList attachments={event.attachments} /> : null}
            <ThreadMessage role="user">
              {event.message ? <MarkdownMessage text={event.message} /> : null}
            </ThreadMessage>
            <FollowupDelivered />
          </div>,
        );
      }
      if (event.kind === "image") {
        rendered.push(
          <ThreadMessage role="assistant" runId={event.runId ?? null} model={modelForRun(props.runs, event.runId ?? null)} agent={props.agent ?? null} key={item.id}>
            <AgentSharedImage attachment={event.attachment} caption={event.caption} />
          </ThreadMessage>,
        );
      }
      if (event.kind === "text-preview") {
        rendered.push(
          <ThreadMessage role="assistant" runId={event.runId ?? null} model={modelForRun(props.runs, event.runId ?? null)} agent={props.agent ?? null} key={item.id}>
            <AgentSharedText name={event.name} content={event.content} caption={event.caption} truncated={event.truncated} />
          </ThreadMessage>,
        );
      }
      if (event.kind === "permission" && !props.repliedPermissionIds.has(event.request.requestId)) {
        rendered.push(
          <ThreadMessage role="system" icon="warning" runId={event.runId ?? null} key={`permission-${event.request.requestId}`}>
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
          <ThreadMessage role="system" runId={event.runId ?? null} key={`question-${event.request.requestId}`}>
            <QuestionPrompt
              request={event.request}
              busy={props.busyAction === event.request.requestId}
              onSubmit={(answers, reject) => props.onQuestion(event, answers, reject)}
            />
          </ThreadMessage>,
        );
      }
      if (event.kind === "error") {
        rendered.push(<ThreadMessage role="system" icon="warning" runId={event.runId ?? null} key={item.id}><p>{friendlyErrorMessage(event.message)}</p></ThreadMessage>);
      }
    }
    flushText();
    flushTools();
    return rendered;
  };

  const stateNotice = deskSessionStateNotice(session);

  return (
    <section
      className={props.agentColor ? "thread floor-desk-thread has-leader-accent" : "thread floor-desk-thread"}
      style={props.agentColor ? { "--thread-leader-accent": props.agentColor } as CSSProperties : undefined}
      aria-label="Manager desk"
    >
      <div className="floor-desk-scroll" ref={props.threadRef}>
        {props.loading && items.length === 0 ? (
          <p className="desk-loading-line" role="status">Loading the Manager conversations…</p>
        ) : items.length > 0 ? renderItems(items) : props.sessionKey === DESK_LOCAL_SESSION_KEY ? (
          <div className="desk-empty-state">
            {hasPastSessions ? (
              <>
                <strong>New conversation</strong>
                <span>The next message starts a fresh conversation with the Manager.</span>
              </>
            ) : (
              <>
                <strong>No conversations yet</strong>
                <span>Say hello to start the first conversation with the Manager.</span>
              </>
            )}
          </div>
        ) : null}
        {shouldShowAgentWorkingHint({
          timeline: items,
          taskStatus: session?.run && isAgentRunInProgress(session.run.status) ? "running" : "ready_to_run",
          busyAction: props.busyAction,
          runStatuses: session?.run ? [session.run.status] : [],
        }) ? (
          <ThreadMessage role="assistant" model={session?.run?.runtimeTarget.model?.modelId ?? null} agent={props.agent ?? null}>
            <p className="thinking-line">{props.agentName} is working…</p>
          </ThreadMessage>
        ) : null}
      </div>
      {/* The state copy lives in the panel head; the thread ends with a
          full-width quiet rule instead of another card-like block. */}
      {stateNotice ? <div className="desk-run-state-divider" aria-hidden="true" /> : null}
    </section>
  );
}

function modelForRun(runs: readonly AgentRun[], runId: string | null): string | null {
  if (!runId) return null;
  return runs.find((run) => run.id === runId)?.runtimeTarget.model?.modelId ?? null;
}

function toolEventTiming(item: Extract<TaskTimelineItem, { kind: "run" }>, status: string): MessageTiming {
  return {
    startedAt: item.createdAt,
    completedAt: status === "running" ? null : item.updatedAt,
    state: status === "running" ? "working" : status === "error" ? "stopped" : "completed",
  };
}
