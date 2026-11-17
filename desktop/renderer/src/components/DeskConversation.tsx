import { MarkdownTaskContext } from "./MarkdownResources.js";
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

// Past runtime runs remain in one activity record. They are implementation
// history, not separate assistants or conversations the user must manage.

interface DeskConversationProps {
  /** Scroll container for the complete activity record. */
  threadRef?: Ref<HTMLDivElement> | undefined;
  timeline: TaskTimelineItem[];
  runs: AgentRun[];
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

export function DeskConversation(props: DeskConversationProps): ReactElement {
  const run = props.runs.at(-1) ?? null;
  const items = props.timeline;
  const timings = buildMessageTimings(items, props.runs, {
    status: run && isAgentRunInProgress(run.status) ? "running" : "ready_to_run",
    updatedAt: run?.updatedAt ?? new Date().toISOString(),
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
      rendered.push(<details className="manager-activity-tools" data-run-id={toolStackRunId || undefined} key={`tools-${toolStackKey}`}>
        <summary>{toolBuffer.length} {toolBuffer.length === 1 ? "action" : "actions"}</summary>
        <div className="tool-event-stack">{toolBuffer}</div>
      </details>);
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
                <span className="manager-activity-speaker">You</span>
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
              <span className="manager-activity-speaker">You</span>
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
          <div className="manager-response-needed" data-manager-request key={`permission-${event.request.requestId}`}>
            <ThreadMessage role="system" icon="warning" runId={event.runId ?? null}>
              <PermissionPrompt
                request={event.request}
                busy={props.busyAction === event.request.requestId}
                onAllow={() => props.onPermission(event, "once")}
                onReject={() => props.onPermission(event, "reject")}
              />
            </ThreadMessage>
          </div>,
        );
      }
      if (event.kind === "question" && !props.repliedQuestionIds.has(event.request.requestId)) {
        rendered.push(
          <div className="manager-response-needed" data-manager-request key={`question-${event.request.requestId}`}>
            <ThreadMessage role="system" runId={event.runId ?? null}>
              <QuestionPrompt
                request={event.request}
                busy={props.busyAction === event.request.requestId}
                onSubmit={(answers, reject) => props.onQuestion(event, answers, reject)}
              />
            </ThreadMessage>
          </div>,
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

  return (
    <MarkdownTaskContext value={run?.taskId ?? null}>
    <section
      className={props.agentColor ? "thread floor-desk-thread has-leader-accent" : "thread floor-desk-thread"}
      style={props.agentColor ? { "--thread-leader-accent": props.agentColor } as CSSProperties : undefined}
      aria-label="Manager activity record"
    >
      <div className="floor-desk-scroll" ref={props.threadRef}>
        {props.loading && items.length === 0 ? (
          <p className="desk-loading-line" role="status">Loading Manager activity…</p>
        ) : items.length > 0 ? renderItems(items) : (
          <div className="desk-empty-state">
            <strong>Your assistant is ready</strong>
            <span>Speak or type an instruction. Your activity will stay here.</span>
          </div>
        )}
        {shouldShowAgentWorkingHint({
          timeline: items,
          taskStatus: run && isAgentRunInProgress(run.status) ? "running" : "ready_to_run",
          busyAction: props.busyAction,
          runStatuses: run ? [run.status] : [],
        }) ? (
          <ThreadMessage role="assistant" model={run?.runtimeTarget.model?.modelId ?? null} agent={props.agent ?? null}>
            <p className="thinking-line">{props.agentName} is working…</p>
          </ThreadMessage>
        ) : null}
      </div>
    </section>
    </MarkdownTaskContext>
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
