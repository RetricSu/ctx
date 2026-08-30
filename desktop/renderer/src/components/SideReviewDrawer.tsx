import type { ReactElement } from "react";
import { ArrowRight, LoaderCircle, X } from "lucide-react";
import type { AgentDefinition, AgentRun, TaskRunEvent } from "../../../shared/ipc.js";
import {
  AnalysisMessage,
  isAnalysisMessage,
  MarkdownMessage,
  PermissionPrompt,
  QuestionPrompt,
  ThreadMessage,
  ToolEvent,
} from "./Conversation.js";
import { splitsAssistantText, stripContinuityCandidates, type TaskTimelineItem } from "../task-timeline.js";

interface SideReviewDrawerProps {
  run: AgentRun;
  agent: AgentDefinition | null;
  timeline: TaskTimelineItem[];
  busy: boolean;
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  onClose(): void;
  onSendToMain(): void;
  onStop(): void;
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
}

export function SideReviewDrawer(props: SideReviewDrawerProps): ReactElement {
  const working = ["pending", "starting", "running", "needs_permission", "needs_input"].includes(props.run.status);
  const canSend = ["completed", "idle"].includes(props.run.status);
  return (
    <aside className="side-review-drawer" aria-label="Side review">
      <header>
        <span>
          <small>Side review</small>
          <strong>{props.agent?.name ?? props.run.agent.name}</strong>
        </span>
        <button className="icon-button" type="button" onClick={props.onClose} aria-label="Close side review"><X size={16} /></button>
      </header>
      <div className="side-review-thread">
        {renderSideTimeline(props)}
        {working ? <ThreadMessage role="assistant"><p className="thinking-line">{props.agent?.name ?? props.run.agent.name} is reviewing</p></ThreadMessage> : null}
      </div>
      <footer>
        {working ? (
          <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={props.onStop}>Stop review</button>
        ) : null}
        <button className="button-primary" type="button" disabled={props.busy || !canSend} onClick={props.onSendToMain}>
          {canSend ? <><ArrowRight size={14} />Send to main agent</> : <><LoaderCircle size={14} className="run-status-spin" />Waiting for the review</>}
        </button>
      </footer>
    </aside>
  );
}

function renderSideTimeline(props: SideReviewDrawerProps): ReactElement[] {
  const rendered: ReactElement[] = [];
  let textBuffer = "";
  let textKey = "";
  let toolBuffer: ReactElement[] = [];
  let toolStackKey = "";
  const flushText = () => {
    if (!textBuffer.trim()) return;
    const copyText = stripContinuityCandidates(textBuffer).trim();
    if (!copyText) { textBuffer = ""; textKey = ""; return; }
    rendered.push(
      <ThreadMessage role="assistant" key={`text-${textKey}`} copyText={copyText}>
        {isAnalysisMessage(copyText) ? <AnalysisMessage text={copyText} /> : <MarkdownMessage text={copyText} />}
      </ThreadMessage>,
    );
    textBuffer = "";
    textKey = "";
  };
  const flushTools = () => {
    if (toolBuffer.length === 0) return;
    rendered.push(<div className="tool-event-stack" key={`tools-${toolStackKey}`}>{toolBuffer}</div>);
    toolBuffer = [];
    toolStackKey = "";
  };
  for (const item of props.timeline) {
    if (item.kind === "local") {
      flushText();
      flushTools();
      rendered.push(<ThreadMessage role="user" key={item.id}><p>{item.text}</p></ThreadMessage>);
      continue;
    }
    const event = item.event;
    if (event.kind === "text") {
      if (!textKey) {
        flushTools();
        textKey = item.id;
      }
      textBuffer += event.text;
      continue;
    }
    if (!splitsAssistantText(event.kind)) continue;
    flushText();
    if (event.kind === "tool") {
      if (!toolStackKey) toolStackKey = item.id;
      toolBuffer.push(<ToolEvent key={item.id} tool={event.tool} title={event.title} detail={event.detail ?? null} status={event.status} />);
      continue;
    }
    flushTools();
    if (event.kind === "followup" && event.source !== "initial") {
      rendered.push(<ThreadMessage role="user" key={item.id}>{event.message ? <p>{event.message}</p> : null}</ThreadMessage>);
    }
    if (event.kind === "permission" && !props.repliedPermissionIds.has(event.request.requestId)) {
      rendered.push(
        <ThreadMessage role="system" icon="warning" key={`permission-${event.request.requestId}`}>
          <PermissionPrompt
            request={event.request}
            busy={props.busy}
            onAllow={() => props.onPermission(event, "once")}
            onReject={() => props.onPermission(event, "reject")}
          />
        </ThreadMessage>,
      );
    }
    if (event.kind === "question" && !props.repliedQuestionIds.has(event.request.requestId)) {
      rendered.push(
        <ThreadMessage role="system" icon="warning" key={`question-${event.request.requestId}`}>
          <QuestionPrompt
            request={event.request}
            busy={props.busy}
            onSubmit={(answers, reject) => props.onQuestion(event, answers, reject)}
          />
        </ThreadMessage>,
      );
    }
    if (event.kind === "error") {
      rendered.push(<ThreadMessage role="system" icon="warning" key={item.id}><p>{event.message}</p></ThreadMessage>);
    }
  }
  flushText();
  flushTools();
  return rendered;
}
