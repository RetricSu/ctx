import type { ReactElement } from "react";
import {
  ArrowRight,
  CircleCheck,
  CircleStop,
  Clock3,
  LoaderCircle,
  MessageCircleQuestionMark,
  ShieldAlert,
  TriangleAlert,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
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
  const reviewerName = props.agent?.name ?? props.run.agent.name;
  const status = sideReviewStatus(props.run.status);
  const { Icon } = status;
  return (
    <aside className="side-review-drawer" aria-label="Side review">
      <header>
        <span className="side-review-title">
          <small>Side review</small>
          <strong>{reviewerName}</strong>
        </span>
        <span className={`side-review-status is-${status.tone}`}>
          <Icon size={12} className={status.spin ? "run-status-spin" : undefined} />
          {status.label}
        </span>
        <button className="icon-button" type="button" onClick={props.onClose} aria-label="Close side review"><X size={16} /></button>
      </header>
      <div className="side-review-thread">
        {renderSideTimeline(props)}
        {working ? (
          <div className="side-review-progress" role="status">
            <LoaderCircle size={14} className="run-status-spin" />
            <span>{reviewerName} is reviewing</span>
          </div>
        ) : null}
      </div>
      <footer>
        <span>{working ? "Review running in a side lane" : canSend ? "Ready to send findings back" : "Review is not ready to send"}</span>
        <div>
          {working ? (
            <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={props.onStop}>Stop review</button>
          ) : null}
          <button className="button-primary" type="button" disabled={props.busy || !canSend} onClick={props.onSendToMain}>
            {canSend ? <><ArrowRight size={14} />Send to main agent</> : <><LoaderCircle size={14} className="run-status-spin" />Waiting for the review</>}
          </button>
        </div>
      </footer>
    </aside>
  );
}

type SideReviewTone = "working" | "success" | "danger" | "warning" | "muted";

function sideReviewStatus(status: AgentRun["status"]): { label: string; tone: SideReviewTone; spin: boolean; Icon: LucideIcon } {
  switch (status) {
    case "pending": return { label: "Pending", tone: "muted", spin: false, Icon: Clock3 };
    case "starting": return { label: "Starting", tone: "working", spin: true, Icon: LoaderCircle };
    case "running": return { label: "Reviewing", tone: "working", spin: true, Icon: LoaderCircle };
    case "checking": return { label: "Checking", tone: "working", spin: true, Icon: LoaderCircle };
    case "needs_permission": return { label: "Needs permission", tone: "warning", spin: false, Icon: ShieldAlert };
    case "needs_input": return { label: "Needs input", tone: "warning", spin: false, Icon: MessageCircleQuestionMark };
    case "idle": return { label: "Idle", tone: "muted", spin: false, Icon: Clock3 };
    case "completed": return { label: "Completed", tone: "success", spin: false, Icon: CircleCheck };
    case "failed": return { label: "Failed", tone: "danger", spin: false, Icon: TriangleAlert };
    case "stopped": return { label: "Stopped", tone: "muted", spin: false, Icon: CircleStop };
    case "stale": return { label: "Stale", tone: "warning", spin: false, Icon: TriangleAlert };
    case "needs_attention": return { label: "Needs attention", tone: "warning", spin: false, Icon: ShieldAlert };
  }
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
    if (event.kind === "side-review-report") {
      rendered.push(
        <ThreadMessage role="assistant" key={item.id} copyText={event.report}>
          <div className="side-review-report">
            <small>Review report</small>
            <MarkdownMessage text={event.report} />
          </div>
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
