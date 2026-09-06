import { useMemo } from "react";
import type { CSSProperties, ReactElement, Ref } from "react";
import type { AgentDefinition, AgentRun, TaskRunEvent } from "../../../shared/ipc.js";
import { isAgentRunInProgress } from "../../../shared/ipc.js";
import {
  AnalysisMessage,
  AgentSharedText,
  FollowupDelivered,
  friendlyErrorMessage,
  isAnalysisMessage,
  MarkdownMessage,
  PermissionPrompt,
  QuestionPrompt,
  ThreadMessage,
  ToolEvent,
} from "./Conversation.js";
import { AgentSharedImage, MessageAttachmentList } from "./thread-attachments.js";
import {
  buildMessageTimings,
  shouldShowAgentWorkingHint,
  splitsAssistantText,
  stripContinuityCandidates,
  type TaskTimelineItem,
} from "../task-timeline.js";
import { DESK_LOCAL_SESSION_KEY, groupDeskSessions } from "../desk-sessions.js";

// The Manager desk keeps one pseudo-task per project; each run is one
// conversation. The panel renders only the selected session's thread — past
// sessions are listed as chips above, not stacked inside the thread.

interface DeskConversationProps {
  threadRef?: Ref<HTMLElement>;
  timeline: TaskTimelineItem[];
  runs: AgentRun[];
  /** Run id of the session to render; DESK_LOCAL_SESSION_KEY for the optimistic tail. */
  sessionKey: string;
  agent?: AgentDefinition | null;
  agentName: string;
  agentColor: string | null;
  busyAction: string | null;
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
  onQuoteMessage(text: string): void;
  onOpenAgentDetails(runId?: string | null): void;
}

export function DeskConversation(props: DeskConversationProps): ReactElement {
  const sessions = useMemo(() => groupDeskSessions(props.timeline, props.runs), [props.timeline, props.runs]);
  const session = sessions.find((candidate) => candidate.key === props.sessionKey) ?? null;
  const items = session?.items ?? [];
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
    const flushText = () => {
      if (!textKey) return;
      const copyText = stripContinuityCandidates(textBuffer);
      const runId = textRunId;
      rendered.push(
        <ThreadMessage
          role="assistant"
          key={`text-${textKey}`}
          copyText={copyText}
          timing={timings.get(textTimingKey) ?? null}
          runId={runId}
          agent={props.agent ?? null}
          onQuote={props.onQuoteMessage}
          onOpenDetails={() => props.onOpenAgentDetails(runId)}
        >
          {isAnalysisMessage(copyText)
            ? <AnalysisMessage text={copyText} />
            : <MarkdownMessage text={copyText} />}
        </ThreadMessage>,
      );
      textBuffer = "";
      textKey = "";
      textTimingKey = "";
      textRunId = null;
    };
    const flushTools = () => {
      if (toolBuffer.length === 0) return;
      rendered.push(<div className="tool-event-stack" data-run-id={toolStackRunId || undefined} key={`tools-${toolStackKey}`}>{toolBuffer}</div>);
      toolBuffer = [];
      toolStackKey = "";
      toolStackRunId = null;
    };
    for (const item of items) {
      if (item.kind === "local") {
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
      if (event.kind === "text") {
        const eventRunId = event.runId ?? null;
        if (textKey && textRunId !== eventRunId) flushText();
        if (!textKey) {
          flushTools();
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
          />,
        );
        continue;
      }
      flushTools();
      if (event.kind === "followup") {
        if (event.source === "initial" || event.status !== "sent") continue;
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
          <ThreadMessage role="assistant" runId={event.runId ?? null} agent={props.agent ?? null} key={item.id}>
            <AgentSharedImage attachment={event.attachment} caption={event.caption} />
          </ThreadMessage>,
        );
      }
      if (event.kind === "text-preview") {
        rendered.push(
          <ThreadMessage role="assistant" runId={event.runId ?? null} agent={props.agent ?? null} key={item.id}>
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

  return (
    <section
      ref={props.threadRef}
      className={props.agentColor ? "thread floor-desk-thread has-leader-accent" : "thread floor-desk-thread"}
      style={props.agentColor ? { "--thread-leader-accent": props.agentColor } as CSSProperties : undefined}
      aria-label="Manager desk"
    >
      {items.length > 0 ? renderItems(items) : props.sessionKey === DESK_LOCAL_SESSION_KEY ? (
        <p className="desk-empty-state">The next message starts a new conversation.</p>
      ) : null}
      {shouldShowAgentWorkingHint({
        timeline: items,
        taskStatus: session?.run && isAgentRunInProgress(session.run.status) ? "running" : "ready_to_run",
        busyAction: props.busyAction,
        runStatuses: session?.run ? [session.run.status] : [],
      }) ? (
        <ThreadMessage role="assistant" agent={props.agent ?? null}>
          <p className="thinking-line">{props.agentName} is working…</p>
        </ThreadMessage>
      ) : null}
    </section>
  );
}
