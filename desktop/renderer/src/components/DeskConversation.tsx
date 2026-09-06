import { Fragment, useMemo, useState } from "react";
import type { CSSProperties, ReactElement, Ref } from "react";
import { ChevronRight } from "lucide-react";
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
import { formatDeskSessionMeta, groupDeskSessions } from "../desk-sessions.js";

// The Manager desk keeps one pseudo-task per project; follow-ups continue the
// same live run and session until it is stopped, crashed, or the app restarts.
// Past sessions render as collapsed cards so the thread stays short — only
// the latest session is always expanded.

interface DeskConversationProps {
  threadRef?: Ref<HTMLElement>;
  timeline: TaskTimelineItem[];
  runs: AgentRun[];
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
  const timings = buildMessageTimings(props.timeline, props.runs, {
    status: props.runs.some((run) => isAgentRunInProgress(run.status)) ? "running" : "ready_to_run",
    updatedAt: props.runs.at(-1)?.updatedAt ?? new Date().toISOString(),
  });
  const sessions = useMemo(() => groupDeskSessions(props.timeline, props.runs), [props.timeline, props.runs]);
  const [expandedSessions, setExpandedSessions] = useState<ReadonlySet<string>>(() => new Set());

  const toggleSession = (key: string) => {
    setExpandedSessions((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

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
      {sessions.map((session, index) => {
        const isCurrent = index === sessions.length - 1;
        if (isCurrent) return <Fragment key={session.key}>{renderItems(session.items)}</Fragment>;
        const expanded = expandedSessions.has(session.key);
        return (
          <div className={`desk-session${expanded ? " is-expanded" : ""}`} key={session.key}>
            <button
              type="button"
              className="desk-session-card"
              aria-expanded={expanded}
              onClick={() => toggleSession(session.key)}
            >
              <span className={`desk-session-dot${session.failed ? " is-failed" : ""}`} aria-hidden="true" />
              <span className="desk-session-title">{session.firstUserMessage ?? "No text message"}</span>
              <span className="desk-session-meta">{formatDeskSessionMeta(session, Date.now())}</span>
              <ChevronRight size={13} className="desk-session-chevron" aria-hidden="true" />
            </button>
            {expanded ? renderItems(session.items) : null}
          </div>
        );
      })}
      {shouldShowAgentWorkingHint({
        timeline: props.timeline,
        taskStatus: props.runs.some((run) => isAgentRunInProgress(run.status)) ? "running" : "ready_to_run",
        busyAction: props.busyAction,
        runStatuses: props.runs.map((run) => run.status),
      }) ? (
        <ThreadMessage role="assistant" agent={props.agent ?? null}>
          <p className="thinking-line">{props.agentName} is working…</p>
        </ThreadMessage>
      ) : null}
    </section>
  );
}
