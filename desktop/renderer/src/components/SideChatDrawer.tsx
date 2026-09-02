import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactElement, UIEvent } from "react";
import {
  ArrowRight,
  CircleCheck,
  CircleStop,
  Clock3,
  LoaderCircle,
  MessageCircleQuestionMark,
  Send,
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

interface SideChatDrawerProps {
  run: AgentRun;
  live: boolean;
  agent: AgentDefinition | null;
  timeline: TaskTimelineItem[];
  busy: boolean;
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  onClose(): void;
  onFollowup(message: string): Promise<boolean>;
  onSendToMain(): void;
  onStop(): void;
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
}

interface SideChatLaunchingDrawerProps {
  agentName: string;
  message: string;
  onClose(): void;
}

export function SideChatLaunchingDrawer(props: SideChatLaunchingDrawerProps): ReactElement {
  return (
    <aside className="side-chat-drawer" aria-label="Side chat">
      <header>
        <span className="side-chat-title">
          <small>Side chat</small>
          <strong>{props.agentName}</strong>
        </span>
        <span className="side-chat-status is-working">
          <LoaderCircle size={12} className="run-status-spin" />
          Starting
        </span>
        <button className="icon-button" type="button" onClick={props.onClose} aria-label="Close side chat"><X size={16} /></button>
      </header>
      <div className="side-chat-thread">
        <ThreadMessage role="user"><p>{props.message}</p></ThreadMessage>
        <div className="side-chat-progress" role="status">
          <LoaderCircle size={14} className="run-status-spin" />
          <span>Starting {props.agentName}</span>
        </div>
      </div>
      <footer>
        <span>Read-only. Preparing an isolated chat against the current snapshot.</span>
      </footer>
    </aside>
  );
}

export function SideChatDrawer(props: SideChatDrawerProps): ReactElement {
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);
  // While stuck, the tail of the conversation follows new content. Scrolling
  // up releases the stick so reading earlier messages is not yanked back down.
  const stickToBottomRef = useRef(true);
  const working = props.live && ["pending", "starting", "running", "needs_permission", "needs_input"].includes(props.run.status);
  const canReply = props.live && props.run.status === "idle";
  // A side chat whose session is gone (app restart, ended chat, failed run)
  // can still be continued: the next message resumes it against the current
  // snapshot, rejoining the persisted provider session when possible.
  const canResume = !props.live && ["idle", "needs_attention", "stopped", "failed"].includes(props.run.status);
  const canCompose = canReply || canResume;
  const canSend = props.run.status === "completed" || canCompose;
  const agentName = props.agent?.name ?? props.run.agent.name;
  const status = sideChatStatus(props.run.status);
  const { Icon } = status;
  const sendFollowup = async (event: FormEvent) => {
    event.preventDefault();
    const next = message.trim();
    if (!next || !canCompose || props.busy || sending) return;
    stickToBottomRef.current = true;
    setSending(true);
    try {
      if (await props.onFollowup(next)) setMessage("");
    } finally {
      setSending(false);
    }
  };
  // Keep the newest message fully visible: streaming appends timeline items
  // without this, a long reply grows past the fold and its tail stays hidden.
  useEffect(() => {
    const scroller = threadRef.current;
    if (!scroller || !stickToBottomRef.current) return;
    requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
  }, [props.timeline, working]);
  const trackThreadStick = (event: UIEvent<HTMLDivElement>) => {
    const scroller = event.currentTarget;
    stickToBottomRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  };
  return (
    <aside className="side-chat-drawer" aria-label="Side chat">
      <header>
        <span className="side-chat-title">
          <small>Side chat</small>
          <strong>{agentName}</strong>
        </span>
        <span className={`side-chat-status is-${status.tone}`}>
          <Icon size={12} className={status.spin ? "run-status-spin" : undefined} />
          {status.label}
        </span>
        <button className="icon-button" type="button" onClick={props.onClose} aria-label="Close side chat"><X size={16} /></button>
      </header>
      <div className="side-chat-thread" ref={threadRef} onScroll={trackThreadStick}>
        {renderSideTimeline(props)}
        {working ? (
          <div className="side-chat-progress" role="status">
            <LoaderCircle size={14} className="run-status-spin" />
            <span>{agentName} is responding</span>
          </div>
        ) : null}
      </div>
      <footer>
        {canCompose ? (
          <form className="side-chat-composer" onSubmit={sendFollowup}>
            <textarea
              rows={2}
              maxLength={4_000}
              aria-label={`Message ${agentName}`}
              placeholder={`Message ${agentName}`}
              value={message}
              disabled={props.busy || sending}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
            />
            <button className="icon-button" type="submit" disabled={props.busy || sending || !message.trim()} aria-label="Send side chat message"><Send size={15} /></button>
          </form>
        ) : null}
        <span>Read-only. The main Agent sees only the summary you send.</span>
        {canResume ? <span>Session ended. Your next message resumes the chat against the current snapshot.</span> : null}
        {props.run.status === "stale" ? <span>This chat inspected an older snapshot. Start a new side chat to continue.</span> : null}
        <div className="side-chat-actions">
          {working || canReply ? (
            <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={props.onStop}>End chat</button>
          ) : null}
          <button className="button-primary" type="button" disabled={props.busy || !canSend} onClick={props.onSendToMain}>
            {working ? <><LoaderCircle size={14} className="run-status-spin" />Waiting for reply</> : <><ArrowRight size={14} />Send to main</>}
          </button>
        </div>
      </footer>
    </aside>
  );
}

type SideChatTone = "working" | "success" | "danger" | "warning" | "muted";

function sideChatStatus(status: AgentRun["status"]): { label: string; tone: SideChatTone; spin: boolean; Icon: LucideIcon } {
  switch (status) {
    case "pending": return { label: "Pending", tone: "muted", spin: false, Icon: Clock3 };
    case "starting": return { label: "Starting", tone: "working", spin: true, Icon: LoaderCircle };
    case "running": return { label: "Responding", tone: "working", spin: true, Icon: LoaderCircle };
    case "checking": return { label: "Checking", tone: "working", spin: true, Icon: LoaderCircle };
    case "needs_permission": return { label: "Needs permission", tone: "warning", spin: false, Icon: ShieldAlert };
    case "needs_input": return { label: "Needs input", tone: "warning", spin: false, Icon: MessageCircleQuestionMark };
    case "idle": return { label: "Ready", tone: "muted", spin: false, Icon: Clock3 };
    case "completed": return { label: "Completed", tone: "success", spin: false, Icon: CircleCheck };
    case "failed": return { label: "Failed", tone: "danger", spin: false, Icon: TriangleAlert };
    case "stopped": return { label: "Stopped", tone: "muted", spin: false, Icon: CircleStop };
    case "stale": return { label: "Stale", tone: "warning", spin: false, Icon: TriangleAlert };
    case "needs_attention": return { label: "Needs attention", tone: "warning", spin: false, Icon: ShieldAlert };
  }
}

function renderSideTimeline(props: SideChatDrawerProps): ReactElement[] {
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
    if (event.kind === "side-chat-summary" || event.kind === "side-review-report") {
      const summary = event.kind === "side-chat-summary" ? event.summary : event.report;
      rendered.push(
        <ThreadMessage role="assistant" key={item.id} copyText={summary}>
          <div className="side-chat-summary">
            <small>Shared summary</small>
            <MarkdownMessage text={summary} />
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
