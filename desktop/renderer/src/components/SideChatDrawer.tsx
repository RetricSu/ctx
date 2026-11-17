import { MarkdownTaskContext } from "./MarkdownResources.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactElement, UIEvent } from "react";
import {
  ArrowRight,
  ArrowUp,
  X,
} from "lucide-react";
import type { AgentDefinition, AgentRun, TaskRunEvent, AbortToolCallInput } from "../../../shared/ipc.js";
import { SIDE_CHAT_DEFAULT_FOLLOWUP } from "../../../shared/ipc.js";
import {
  AnalysisMessage,
  friendlyErrorMessage,
  isAnalysisMessage,
  MarkdownMessage,
  PermissionPrompt,
  QuestionPrompt,
  ThreadMessage,
  ToolEvent,
} from "./Conversation.js";
import { splitsAssistantText, stripContinuityCandidates, type MessageTiming, type TaskTimelineItem } from "../task-timeline.js";
import { sideChatRowPresentation } from "../side-chat-state.js";
import { sideChatFooterHint, sideChatUiState } from "../side-chat-state.js";
export { sideChatFooterHint, sideChatRowPresentation, sideChatUiState } from "../side-chat-state.js";

interface SideChatDrawerProps {
  run: AgentRun;
  live: boolean;
  agent: AgentDefinition | null;
  timeline: TaskTimelineItem[];
  busy: boolean;
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  draft?: string;
  onDraftChange?(value: string): void;
  onClose(): void;
  onFollowup(message: string): Promise<boolean>;
  onSendToMain(): void;
  onStop(): void;
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
  onAbortToolCall?: ((input: AbortToolCallInput) => void) | undefined;
}

interface SideChatLaunchingDrawerProps {
  agentName: string;
  agent?: AgentDefinition | null;
  message: string;
  onClose(): void;
}

export function SideChatLaunchingDrawer(props: SideChatLaunchingDrawerProps): ReactElement {
  useCloseOnEscape(props.onClose);
  const presentation = sideChatRowPresentation("starting", true);
  return (
    <aside className="side-chat-drawer" aria-label="Side chat">
      <SideChatHeader agentName={props.agentName} presentation={presentation} onClose={props.onClose} />
      <div className="side-chat-thread">
        <ThreadMessage role="user"><p>{props.message}</p></ThreadMessage>
        <ThreadMessage role="assistant" agent={props.agent ?? null}>
          <p className="thinking-line" role="status">Starting {props.agentName}</p>
        </ThreadMessage>
      </div>
      <footer>
        <span>Read-only. Preparing an isolated chat against the current snapshot.</span>
      </footer>
    </aside>
  );
}

export function SideChatDrawer(props: SideChatDrawerProps): ReactElement {
  const [internalDraft, setInternalDraft] = useState("");
  const [sending, setSending] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  // While stuck, the tail of the conversation follows new content. Scrolling
  // up releases the stick so reading earlier messages is not yanked back down.
  const stickToBottomRef = useRef(true);
  const ui = sideChatUiState(props.run.status, props.live);
  const message = props.draft ?? internalDraft;
  const setMessage = props.onDraftChange ?? setInternalDraft;
  const agentName = props.agent?.name ?? props.run.agent.name;
  const presentation = sideChatRowPresentation(props.run.status, props.live);

  const handleQuote = (text: string) => {
    const quoted = text.split(/\r?\n/).map((line) => `> ${line}`).join("\n");
    setMessage(message.trim() ? `${message.trimEnd()}\n\n${quoted}\n\n` : `${quoted}\n\n`);
    composerRef.current?.focus();
  };

  const sendFollowup = async (event: FormEvent) => {
    event.preventDefault();
    const next = message.trim() || SIDE_CHAT_DEFAULT_FOLLOWUP;
    if (!ui.canCompose || props.busy || sending) return;
    stickToBottomRef.current = true;
    setMessage("");
    setSending(true);
    try {
      if (!await props.onFollowup(next)) setMessage(message);
    } finally {
      setSending(false);
    }
  };
  useCloseOnEscape(props.onClose);
  // Keep the newest message fully visible: streaming appends timeline items
  // without this, a long reply grows past the fold and its tail stays hidden.
  useEffect(() => {
    const scroller = threadRef.current;
    if (!scroller || !stickToBottomRef.current) return;
    requestAnimationFrame(() => scroller.scrollTo({ top: scroller.scrollHeight }));
  }, [props.timeline, ui.working]);
  useEffect(() => {
    if (!ui.canCompose) return;
    composerRef.current?.focus();
  }, [ui.canCompose, props.run.id]);
  useLayoutEffect(() => {
    const field = composerRef.current;
    if (!field) return;
    field.style.height = "0px";
    field.style.height = `${Math.min(Math.max(field.scrollHeight, 44), 120)}px`;
  }, [message, ui.canCompose]);
  const trackThreadStick = (event: UIEvent<HTMLDivElement>) => {
    const scroller = event.currentTarget;
    stickToBottomRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  };
  return (
    <MarkdownTaskContext value={props.run.taskId}>
    <aside className="side-chat-drawer" aria-label="Side chat">
      <SideChatHeader agentName={agentName} presentation={presentation} onClose={props.onClose} />
      <div className="side-chat-thread" ref={threadRef} onScroll={trackThreadStick}>
        {renderSideTimeline(props, handleQuote)}
        {ui.working ? (
          <ThreadMessage role="assistant" model={props.run.runtimeTarget.model?.modelId ?? null} agent={props.agent ?? null}>
            <p className="thinking-line" role="status">{agentName} is working</p>
          </ThreadMessage>
        ) : null}
      </div>
      <footer>
        {ui.canCompose ? (
          <form className="side-chat-composer" onSubmit={sendFollowup}>
            <textarea
              ref={composerRef}
              rows={2}
              maxLength={4_000}
              aria-label={`Message ${agentName}`}
              placeholder={ui.working ? `Queue a follow-up for ${agentName}` : `Message ${agentName}`}
              value={message}
              disabled={props.busy || sending}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
            />
            <button className="composer-submit" type="submit" disabled={props.busy || sending} aria-label="Send side chat message"><ArrowUp size={16} /></button>
          </form>
        ) : null}
        <span>{sideChatFooterHint(props.run.status, ui.canResume)}</span>
        {ui.canEnd || ui.canSendToMain || ui.working ? (
          <div className="side-chat-actions">
            {ui.canEnd ? (
              <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={props.onStop}>End chat</button>
            ) : null}
            <button className="button-primary" type="button" disabled={props.busy || !ui.canSendToMain} onClick={props.onSendToMain}>
              <ArrowRight size={14} />Send to main
            </button>
          </div>
        ) : null}
      </footer>
    </aside>
    </MarkdownTaskContext>
  );
}

function SideChatHeader(props: {
  agentName: string;
  presentation: { label: string; tone: "working" | "success" | "warning" | "muted" };
  onClose(): void;
}): ReactElement {
  const dotClass = props.presentation.tone === "warning"
    ? "is-attention"
    : props.presentation.tone === "muted"
      ? "is-idle"
      : `is-${props.presentation.tone}`;
  return (
    <header>
      <span className="side-chat-title">
        <small>Side chat</small>
        <strong>{props.agentName}</strong>
      </span>
      <span className="side-chat-header-status">
        <span className={`status-dot ${dotClass}`} aria-hidden="true" />
        <span>{props.presentation.label}</span>
      </span>
      <button className="icon-button" type="button" onClick={props.onClose} aria-label="Close side chat"><X size={16} /></button>
    </header>
  );
}

function useCloseOnEscape(onClose: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
}

function toolEventTiming(item: Extract<TaskTimelineItem, { kind: "run" }>, status: string): MessageTiming {
  return {
    startedAt: item.createdAt,
    completedAt: status === "running" ? null : item.updatedAt,
    state: status === "running" ? "working" : status === "error" ? "stopped" : "completed",
  };
}

function renderSideTimeline(props: SideChatDrawerProps, onQuote: (text: string) => void): ReactElement[] {
  const rendered: ReactElement[] = [];
  let textBuffer = "";
  let textKey = "";
  let toolBuffer: ReactElement[] = [];
  let toolStackKey = "";
  const flushTools = () => {
    if (toolBuffer.length === 0) return;
    rendered.push(<div className="tool-event-stack" key={`tools-${toolStackKey}`}>{toolBuffer}</div>);
    toolBuffer = [];
    toolStackKey = "";
  };
  const flushText = () => {
    if (!textBuffer.trim()) return;
    const copyText = stripContinuityCandidates(textBuffer).trim();
    if (!copyText) { textBuffer = ""; textKey = ""; return; }
    flushTools();
    rendered.push(
      <ThreadMessage
        role="assistant"
        key={`text-${textKey}`}
        copyText={copyText}
        model={props.run.runtimeTarget.model?.modelId ?? null}
        agent={props.agent ?? null}
        onQuote={onQuote}
      >
        {isAnalysisMessage(copyText) ? <AnalysisMessage text={copyText} /> : <MarkdownMessage text={copyText} />}
      </ThreadMessage>,
    );
    textBuffer = "";
    textKey = "";
  };
  for (const item of props.timeline) {
    if (item.kind === "local") {
      flushText();
      flushTools();
      rendered.push(<ThreadMessage role="user" key={item.id}><MarkdownMessage text={item.text} /></ThreadMessage>);
      continue;
    }
    const event = item.event;
    if (event.kind === "text") {
      if (!textKey) {
        textKey = item.id;
      }
      textBuffer += event.text;
      continue;
    }
    if (!splitsAssistantText(event.kind)) continue;
    flushText();
    if (event.kind === "tool") {
      if (!toolStackKey) toolStackKey = item.id;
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
              taskId: event.taskId || props.run.taskId,
              runId: event.runId ?? props.run.id,
              callId: event.callId ?? undefined,
              sessionId: event.sessionId ?? undefined,
            });
          } : undefined}
        />,
      );
      continue;
    }
    flushTools();
    if (event.kind === "followup" && event.status !== "cancelled") {
      rendered.push(
        <ThreadMessage role="user" key={item.id}>
          {event.message ? <MarkdownMessage text={event.message} /> : null}
          {event.status === "queued" ? <small className="side-chat-queued">Queued</small> : null}
        </ThreadMessage>,
      );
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
        <ThreadMessage role="system" key={`question-${event.request.requestId}`}>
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
        <ThreadMessage
          role="assistant"
          key={item.id}
          copyText={summary}
          model={props.run.runtimeTarget.model?.modelId ?? null}
          agent={props.agent ?? null}
          onQuote={onQuote}
        >
          <div className="side-chat-summary">
            <small>Shared summary</small>
            <MarkdownMessage text={summary} />
          </div>
        </ThreadMessage>,
      );
    }
    if (event.kind === "error") {
      rendered.push(<ThreadMessage role="system" icon="warning" key={item.id}><p>{friendlyErrorMessage(event.message)}</p></ThreadMessage>);
    }
  }
  flushText();
  flushTools();
  return rendered;
}
