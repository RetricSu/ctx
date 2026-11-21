import { activityReplyId, runActivity, type RunActivity as RunActivityState } from "../run-activity.js";
import { RunActivity } from "./RunActivity.js";
import { MarkdownTaskContext } from "./MarkdownResources.js";
import { memo, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import { Check, LoaderCircle, MessagesSquare, Volume2, VolumeX } from "lucide-react";
import type {
  AbortToolCallInput,
  AgentDefinition,
  AgentRun,
  CandidateRecord,
  HandoffArtifact,
  ImageAttachmentMetadata,
  LiveAgentSession,
  MemoryInterview,
  SourceInventory,
  SquadAssignment,
  TaskRecord,
  TaskRunEvent,
  TaskStartMode,
} from "../../../shared/ipc.js";
import { hasLiveRun, isAgentRunInProgress } from "../../../shared/ipc.js";
import { runtimeDisplayName } from "../../../shared/runtime-labels.js";
import { currentMemoryQuestion, taskRuntimeTarget, type MemoryStage } from "../composer-mode.js";
import type { SpeechPlaybackStatus } from "../hooks/useSpeechPlayback.js";
import { sideChatForwardTarget, type SideChatTransfer } from "../side-chat-state.js";
import { directForwardTarget, extractDirectLastReply, isDirectReplySent } from "../direct-forward.js";
import {
  buildMessageTimings,
  shouldShowAgentWorkingHint,
  shouldShowTaskHistoryLoading,
  splitsAssistantText,
  stripContinuityCandidates,
  extractPairNails,
  type MessageTiming,
  type TaskTimelineItem,
} from "../task-timeline.js";
import { SquadMemberCard } from "./SquadMemberCard.js";
import {
  AssistantTextMessage,
  CandidateCard,
  FollowupDelivered,
  ManagerInterventionNotice,
  friendlyErrorMessage,
  HandoffProgress,
  type HandoffProgressState,
  HandoffSummary,
  isCompletedRuntimeSwitchStatus,
  isReconnectStatus,
  isVisibleRuntimeSwitchStatus,
  MarkdownMessage,
  PermissionPrompt,
  QuestionPrompt,
  ReconnectNotice,
  RuntimeSwitchNotice,
  shouldShowReconnectNotice,
  SquadAssignmentResult,
  TaskStartNotice,
  AgentSharedText,
  ThreadMessage,
  ToolEvent,
  parseSquadAssignmentResult,
} from "./Conversation.js";
import { AgentSharedImage, MessageAttachmentList } from "./thread-attachments.js";
import { TodoInitialMessage } from "./TodoInitialMessage.js";

export const TaskThread = memo(function TaskThread(props: {
  task: TaskRecord;
  projectKickoff: boolean;
  timeline: TaskTimelineItem[];
  /** Persisted run history is still being restored for the selected task. */
  historyLoading?: boolean;
  optimisticInitialAttachments?: ImageAttachmentMetadata[];
  sideChatTransfer: SideChatTransfer | null;
  handoffTransfer: HandoffProgressState | null;
  handoff: HandoffArtifact | null;
  sourceInventory: SourceInventory | null;
  memoryInterview: MemoryInterview | null;
  memoryStage: MemoryStage;
  kickoffVoiceEnabled: boolean;
  speechPlaybackStatus: SpeechPlaybackStatus;
  candidates: CandidateRecord[];
  repliedPermissionIds: Set<string>;
  repliedQuestionIds: Set<string>;
  busyAction: string | null;
  canStartTask: boolean;
  agentName: string;
  agent?: AgentDefinition | null;
  agents: AgentDefinition[];
  agentColor?: string | null;
  agentRuns: AgentRun[];
  memberRuns?: AgentRun[];
  memberTimeline?: TaskTimelineItem[];
  directRuns?: AgentRun[];
  pairRuns?: AgentRun[];
  onDirectFollowup?: ((runId: string, message: string) => Promise<void>) | undefined;
  onSendDirectToOwner?: ((runId: string) => Promise<void> | void) | undefined;
  assignments?: SquadAssignment[];
  liveSessions?: readonly LiveAgentSession[];
  onStopMember?(runId: string): void;
  onStartInterview(): void;
  onSkipQuestion(): void;
  onFinishInterview(): void;
  onToggleKickoffVoice(): void;
  onCandidateDecision(id: string, decision: "protect" | "task" | "ignore"): void;
  onStartTask(): void;
  onPermission(event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject"): void;
  onQuestion(event: Extract<TaskRunEvent, { kind: "question" }>, answers: Record<string, string[]>, reject?: boolean): void;
  onQuoteMessage(text: string): void;
  onOpenAgentDetails(runId?: string | null): void;
  onDeleteTask?: (() => void) | undefined;
  onEditInitialMessage?: ((message: string) => Promise<void>) | undefined;
  onEditingInitialMessageChange?(editing: boolean): void;
  onUpdateSchedule?: ((startMode: TaskStartMode, scheduledAt?: string) => Promise<void>) | undefined;
  /** Recorded side-chat summaries the user forwarded; drives the source marker on matching user messages. */
  sideChatForwards: ReadonlyArray<{ runId: string; agentName: string; summary: string }>;
  onOpenSideChatRun(runId: string): void;
  onAbortToolCall?: ((input: AbortToolCallInput) => void) | undefined;
}): ReactElement {
  const [editingInitialMessage, setEditingInitialMessage] = useState(false);
  const currentQuestion = currentMemoryQuestion(props.memoryInterview);
  const answeredTurns = props.memoryInterview?.turns.filter((turn) => turn.answer !== null) ?? [];
  const currentTopicId = currentQuestion?.topicId ?? null;
  const runtimeName = runtimeDisplayName(taskRuntimeTarget(props.task)?.runtimeId);
  const initialEvents = props.timeline.flatMap((item) => (
    item.kind === "run" && item.event.kind === "followup" && item.event.source === "initial"
      ? [item.event]
      : []
  ));
  const initialMessage = props.task.initialMessage
    ?? initialEvents[0]?.message
    ?? props.task.title;
  const persistedInitialAttachments = initialEvents.flatMap((event) => event.attachments ?? []);
  const initialAttachments = persistedInitialAttachments.length > 0
    ? persistedInitialAttachments
    : (props.task.pendingInitialAttachments ?? props.optimisticInitialAttachments ?? []);
  const showAgentWorkingHint = shouldShowAgentWorkingHint({
    timeline: props.timeline,
    taskStatus: props.task.status,
    busyAction: props.busyAction,
    runStatuses: props.agentRuns.map((run) => run.status),
    projectKickoff: props.projectKickoff,
    memoryStage: props.memoryStage,
  });
  const showHistoryLoading = shouldShowTaskHistoryLoading({
    historyLoading: props.historyLoading,
    task: props.task,
    timelineLength: props.timeline.length,
  });

  const activity = !props.projectKickoff && props.memoryStage === "idle"
    ? runActivity(props.agentRuns, props.timeline, ["create-task", "run-task"].includes(props.busyAction ?? "")) : null;
  const replyId = activity ? activityReplyId(props.agentRuns, props.timeline) : null;

  return (
    <MarkdownTaskContext value={props.task.id}>
    <section
      className={props.agentColor ? "thread has-leader-accent" : "thread"}
      style={props.agentColor ? { "--thread-leader-accent": props.agentColor } as CSSProperties : undefined}
      aria-label={props.projectKickoff ? "Project kickoff" : `Task ${props.task.title}`}
    >
      {!props.projectKickoff ? (
        <div className="user-message-group">
          {initialAttachments.length > 0 ? <MessageAttachmentList attachments={initialAttachments} /> : null}
          {props.onEditInitialMessage && props.task.status === "ready_to_run" && props.task.agentSnapshot === null ? (
            <TodoInitialMessage
              key={props.task.id}
              message={initialMessage}
              disabled={props.busyAction !== null || showHistoryLoading}
              onSave={props.onEditInitialMessage}
              onEditingChange={(editing) => {
                setEditingInitialMessage(editing);
                props.onEditingInitialMessageChange?.(editing);
              }}
            />
          ) : (
            <ThreadMessage role="user"><MarkdownMessage text={initialMessage} /></ThreadMessage>
          )}
        </div>
      ) : null}

      {!props.projectKickoff && props.task.handedOffFromTaskId && props.handoff ? (
        <ThreadMessage role="system">
          <HandoffSummary handoff={props.handoff} />
        </ThreadMessage>
      ) : null}

      {props.task.issue && props.task.status !== "abandoned" && props.task.status !== "accepted" ? (
        <ThreadMessage role="system" icon="warning"><p>{friendlyErrorMessage(props.task.issue)}</p></ThreadMessage>
      ) : null}

      {props.memoryStage === "discovering" ? (
        <ThreadMessage role="system"><p className="thinking-line">Finding high-signal project documents…</p></ThreadMessage>
      ) : null}

      {props.memoryStage !== "idle" && props.sourceInventory ? (
        <ThreadMessage role="system">
          <p>I found {props.sourceInventory.sources.length} bounded project source excerpt{props.sourceInventory.sources.length === 1 ? "" : "s"}, including only selected manifests and key entrypoints, plus a shallow directory outline.</p>
          <details className="source-preview">
            <summary>Review exactly what will be sent</summary>
            {props.sourceInventory.overview ? <pre>{props.sourceInventory.overview.entries.join("\n") || "(empty project)"}</pre> : null}
            {props.sourceInventory.sources.map((source) => (
              <details key={source.path}>
                <summary>{source.path}<small>{source.kind}</small></summary>
                <pre>{source.excerpt || "(empty source)"}</pre>
              </details>
            ))}
          </details>
          {props.memoryStage === "preview" ? (
            <div className="message-actions">
              <button className="button-primary" type="button" onClick={props.onStartInterview} disabled={props.busyAction !== null}>Begin kickoff</button>
              <button className="button-secondary" type="button" onClick={props.onStartTask} disabled={props.busyAction !== null}>{props.projectKickoff ? "Cancel" : "Skip and start"}</button>
            </div>
          ) : null}
        </ThreadMessage>
      ) : null}

      {props.memoryStage === "planning" ? (
        <ThreadMessage role="assistant"><p className="thinking-line">Preparing a short kickoff outline and the first question…</p></ThreadMessage>
      ) : null}

      {props.memoryInterview ? (
        <ThreadMessage role="assistant" copyText={props.memoryInterview.opening} onQuote={props.onQuoteMessage}>
          <p>{props.memoryInterview.opening}</p>
          <div className="kickoff-outline" aria-label="Project kickoff agenda">
            <div className="kickoff-outline-heading">
              <strong>Kickoff outline</strong>
              <span>Adaptive · max {props.memoryInterview.maxTurns} turns</span>
            </div>
            <ol>
              {props.memoryInterview.outline.map((item) => {
                const covered = answeredTurns.some((turn) => turn.topicId === item.id);
                const active = item.id === currentTopicId;
                return (
                  <li className={active ? "is-active" : covered ? "is-covered" : ""} key={item.id}>
                    <span className="kickoff-topic-state">{covered && !active ? <Check size={13} /> : null}</span>
                    <span><strong>{item.title}</strong><small>{item.uncertainty}</small></span>
                  </li>
                );
              })}
            </ol>
          </div>
        </ThreadMessage>
      ) : null}

      {answeredTurns.map((turn) => (
        <div className="question-pair" key={turn.id}>
          <ThreadMessage role="assistant" copyText={[turn.question, turn.why].filter(Boolean).join("\n\n")} onQuote={props.onQuoteMessage}><p>{turn.question}</p>{turn.why ? <small>{turn.why}</small> : null}</ThreadMessage>
          <ThreadMessage role="user"><p className={!turn.answer ? "muted-answer" : ""}>{turn.answer || "Skipped"}</p></ThreadMessage>
        </div>
      ))}

      {props.memoryStage === "asking" && currentQuestion ? (
        <div className="kickoff-current-question" data-kickoff-question={currentQuestion.id}>
          <ThreadMessage role="assistant" copyText={[currentQuestion.question, currentQuestion.why].filter(Boolean).join("\n\n")} onQuote={props.onQuoteMessage}>
            <span className="question-progress">{currentQuestion.kind === "follow_up" ? "Follow-up" : "Question"} {answeredTurns.length + 1} · one at a time</span>
            <p>{currentQuestion.question}</p>
            {currentQuestion.why ? <small>{currentQuestion.why}</small> : null}
            <div className="question-actions">
              <button
                className={`button-quiet voice-meeting-toggle${props.kickoffVoiceEnabled ? " is-active" : ""}`}
                type="button"
                onClick={props.onToggleKickoffVoice}
                disabled={props.speechPlaybackStatus === "unavailable"}
              >
                {props.speechPlaybackStatus === "preparing"
                  ? <LoaderCircle className="voice-spinner" size={15} />
                  : props.kickoffVoiceEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                {props.speechPlaybackStatus === "preparing"
                  ? "Preparing local voice…"
                  : props.kickoffVoiceEnabled ? "Voice on" : "Read questions aloud"}
              </button>
              <button className="button-quiet" type="button" onClick={props.onSkipQuestion}>Skip question</button>
              <button className="button-quiet" type="button" onClick={props.onFinishInterview}>Wrap up now</button>
            </div>
          </ThreadMessage>
        </div>
      ) : null}

      {props.memoryStage === "thinking" ? (
        <ThreadMessage role="assistant"><p className="thinking-line">Checking whether your answer needs a follow-up…</p></ThreadMessage>
      ) : null}

      {props.memoryStage === "synthesizing" ? (
        <ThreadMessage role="system"><p className="thinking-line">Turning the reviewed evidence into Context suggestions…</p></ThreadMessage>
      ) : null}

      {props.candidates.length > 0 ? (
        <ThreadMessage role="system">
          <p>These are suggestions, not project truth. Remember only the decisions future tasks should inherit.</p>
          <div className="inline-card-stack">
            {props.candidates.map((candidate) => (
              <CandidateCard
                key={candidate.id}
                candidate={candidate}
                busy={props.busyAction === candidate.id}
                mutable={props.projectKickoff || props.canStartTask}
                allowTaskDecision={!props.projectKickoff}
                onDecision={(decision) => props.onCandidateDecision(candidate.id, decision)}
              />
            ))}
          </div>
          {props.canStartTask && !props.projectKickoff ? (
            <div className="message-actions"><button className="button-primary" type="button" onClick={props.onStartTask} disabled={props.busyAction !== null || editingInitialMessage}>{props.busyAction === "run-task" ? "Starting…" : `Start ${runtimeName}`}</button></div>
          ) : null}
        </ThreadMessage>
      ) : props.memoryStage === "candidates" ? (
        <ThreadMessage role="system" icon="success">
          <p>No durable Context claim was suggested. That is a valid result.</p>
          {props.projectKickoff
            ? <div className="message-actions"><button className="button-secondary" type="button" onClick={props.onStartTask}>Back to project</button></div>
            : <div className="message-actions"><button className="button-primary" type="button" onClick={props.onStartTask} disabled={props.busyAction !== null || editingInitialMessage}>{props.busyAction === "run-task" ? "Starting…" : `Start ${runtimeName}`}</button></div>}
        </ThreadMessage>
      ) : props.task.status === "ready_to_run" && props.canStartTask && props.memoryStage === "idle" && props.candidates.length === 0 && !showHistoryLoading && !showAgentWorkingHint ? (
        <TaskStartNotice
          startMode={props.task.startMode}
          scheduledAt={props.task.scheduledAt}
          runtimeName={runtimeName}
          busy={props.busyAction === "run-task"}
          disabled={props.busyAction !== null || editingInitialMessage}
          onStartTask={props.onStartTask}
          onDeleteTask={props.onDeleteTask}
          onUpdateSchedule={props.onUpdateSchedule}
        />
      ) : null}

      {showHistoryLoading ? (
        <p className="thread-history-loading" role="status">
          <LoaderCircle className="spin" size={14} aria-hidden="true" />
          Loading conversation history…
        </p>
      ) : null}

      {renderTimeline(props, activity, replyId)}

      {props.handoffTransfer ? <HandoffProgress progress={props.handoffTransfer} onOpenControls={props.onOpenAgentDetails} /> : null}

      {props.sideChatTransfer ? (
        <RuntimeSwitchNotice
          loading
          message={props.sideChatTransfer.phase === "summarizing"
            ? "Summarizing the side chat for the main Agent…"
            : "Sending the side chat summary to the main Agent…"}
        />
      ) : null}

      {activity && !replyId ? (
        <ThreadMessage role="assistant" agent={speakingAgent(props.agentRuns, props.agents, props.agentRuns.at(-1)?.id ?? null) ?? props.agent ?? null}>
          <RunActivity runs={props.agentRuns} timeline={props.timeline} sending={["create-task", "run-task"].includes(props.busyAction ?? "")} />
        </ThreadMessage>
      ) : null}
    </section>
    </MarkdownTaskContext>
  );
});

function renderTimeline(props: Parameters<typeof TaskThread>[0], activity: RunActivityState | null, replyId: string | null): ReactElement[] {
  const rendered: ReactElement[] = [];
  // Member assignments and direct @ conversations both render as cards anchored
  // right after their parent message (creation time), never as a second waterfall.
  const cardRuns = [...(props.memberRuns ?? []), ...(props.directRuns ?? []), ...(props.pairRuns ?? [])]
    .sort((left, right) => (left.startedAt ?? left.updatedAt).localeCompare(right.startedAt ?? right.updatedAt) || left.id.localeCompare(right.id));
  let nextMember = 0;
  const flushMembers = (before: string | null) => {
    while (nextMember < cardRuns.length) {
      const run = cardRuns[nextMember]!;
      const started = run.startedAt ?? run.updatedAt;
      if (before && started > before) break;
      const isDirect = run.lane === "direct";
      const isPair = run.lane === "pair";
      const cardTimeline = (props.memberTimeline ?? []).filter((item) => item.kind === "run" && item.event.runId === run.id);
      const pairNails = isPair ? extractPairNails(run, cardTimeline, props.timeline, hasLiveRun(props.liveSessions ?? [], run.id), props.agentRuns.find((r) => r.lane === "main")?.status) : undefined;
      const isMainAnswering = isPair && ((props.liveSessions ?? []).some((s) => s.lane === "main") || props.agentRuns.some((r) => r.lane === "main" && isAgentRunInProgress(r.status))) && (pairNails?.some((n) => n.state === "Asked") ?? false);
      const isMainNeedsPermission = isPair && (pairNails?.some((n) => n.state === "Held") ?? false);
      const ownerId = props.task.owner?.type === "agent" ? props.task.owner.id : null;
      const ownerName = ownerId ? props.agents.find((a) => a.id === ownerId)?.name ?? props.agentName : props.agentName;
      const directReply = isDirect ? extractDirectLastReply(cardTimeline) : null;
      const sentToOwner = isDirect && directReply ? isDirectReplySent(run.agent.name, directReply, props.timeline) : false;
      rendered.push(
        <SquadMemberCard
          key={run.id}
          run={run}
          goal={(props.assignments ?? []).find((item) => item.memberRunId === run.id)?.goal ?? null}
          memberMark={props.agents.find((agent) => agent.id === run.agent.agentId) ?? null}
          {...(isDirect ? {
            inviter: run.invitedBy ?? null,
            ownerName: props.agentName,
            ...(props.onDirectFollowup ? { onFollowup: (message: string) => props.onDirectFollowup!(run.id, message) } : {}),
            ...(props.onSendDirectToOwner ? { onSendToOwner: () => props.onSendDirectToOwner!(run.id) } : {}),
            sentToOwner,
          } : {})}
          {...(isPair ? {
            ownerName,
            isMainAnswering,
            isMainNeedsPermission,
            ...(pairNails ? { pairNails } : {}),
          } : {})}
          liveSessions={props.liveSessions ?? []}
          timeline={cardTimeline}
          busyAction={props.busyAction}
          repliedPermissionIds={props.repliedPermissionIds}
          repliedQuestionIds={props.repliedQuestionIds}
          onPermission={props.onPermission}
          onQuestion={props.onQuestion}
          onStop={() => props.onStopMember?.(run.id)}
          {...(props.onAbortToolCall ? { onAbortToolCall: props.onAbortToolCall } : {})}
        />,
      );
      nextMember += 1;
    }
  };
  let lastSwitchNoticeId: string | null = null;
  let lastReconnectNoticeId: string | null = null;
  // One backwards scan replaces two cloned/reversed full timelines per token.
  for (let index = props.timeline.length - 1; index >= 0; index -= 1) {
    const item = props.timeline[index]!;
    if (item.kind !== "run" || item.event.kind !== "status") continue;
    if (lastSwitchNoticeId === null && isCompletedRuntimeSwitchStatus(item.event.message)) lastSwitchNoticeId = item.id;
    if (lastReconnectNoticeId === null && isReconnectStatus(item.event.message)) lastReconnectNoticeId = item.id;
    if (lastSwitchNoticeId !== null && lastReconnectNoticeId !== null) break;
  }
  const timings = buildMessageTimings(props.timeline, props.agentRuns, props.task);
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
    if (!textBuffer.trim()) {
      textBuffer = "";
      textKey = "";
      textTimingKey = "";
      textRunId = null;
      return;
    }
    const copyText = stripContinuityCandidates(textBuffer).trim();
    if (!copyText) { textBuffer = ""; textKey = ""; textTimingKey = ""; textRunId = null; return; }
    flushTools();
    const runId = textRunId;
    rendered.push(
      <AssistantTextMessage
        key={`text-${textKey}`}
        text={copyText}
        activity={textTimingKey === replyId ? activity : null}
        runId={runId}
        model={speakingModel(props.agentRuns, runId)}
        agent={speakingAgent(props.agentRuns, props.agents, runId) ?? props.agent ?? null}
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

  const renderSideSource = (text: string | null): ReactElement | null => {
    if (!text || (!text.startsWith("Side chat from ") && !text.startsWith("Direct conversation "))) return null;
    const target = sideChatForwardTarget(text, props.sideChatForwards);
    if (target) {
      return (
        <button
          type="button"
          className="chip is-live side-chat-source"
          title={`Open the side chat with ${target.agentName}`}
          onClick={() => props.onOpenSideChatRun(target.runId)}
        >
          <MessagesSquare size={11} />
          From {target.agentName}
        </button>
      );
    }
    const directTarget = directForwardTarget(text, props.directRuns);
    if (directTarget) {
      return (
        <button
          type="button"
          className="chip is-live side-chat-source direct-forward-source"
          title={`Scroll to conversation with ${directTarget.agentName}`}
          onClick={() => {
            if (directTarget.runId) {
              const el = document.getElementById(`squad-card-${directTarget.runId}`);
              el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }
          }}
        >
          <MessagesSquare size={11} />
          From {directTarget.agentName}
        </button>
      );
    }
    return null;
  };

  const insertDueMembers = (before: string | null) => {
    const run = cardRuns[nextMember];
    if (!run) return;
    const started = run.startedAt ?? run.updatedAt;
    if (before && started > before) return;
    flushText();
    flushTools();
    flushMembers(before);
  };

  let inPairAnswerTurn = false;
  for (let itemIndex = 0; itemIndex < props.timeline.length; itemIndex++) {
    const item = props.timeline[itemIndex]!;
    insertDueMembers(item.createdAt);
    if (item.kind === "local") {
      if (item.queued) continue;
      inPairAnswerTurn = false;
      flushText();
      flushTools();
      rendered.push(
        <div className="user-message-group" key={item.id}>
          {item.attachments?.length ? <MessageAttachmentList attachments={item.attachments} /> : null}
          {item.text ? (
            <>
              <ThreadMessage role="user">
                <MarkdownMessage text={item.text} />
              </ThreadMessage>
              {renderSideSource(item.text)}
            </>
          ) : null}
        </div>,
      );
      continue;
    }
    const event = item.event;
    if (event.kind === "status" && (isVisibleRuntimeSwitchStatus(event.message) || isReconnectStatus(event.message))) {
      flushText();
      flushTools();
      if (isReconnectStatus(event.message)) {
        if (item.id !== lastReconnectNoticeId) continue;
        const reconnectRun = event.runId
          ? props.agentRuns.find((run) => run.id === event.runId) ?? null
          : null;
        if (!shouldShowReconnectNotice({
          run: reconnectRun,
          timeline: props.timeline,
          itemIndex,
          runId: event.runId ?? null,
        })) {
          continue;
        }
        rendered.push(
          <ReconnectNotice
            key={item.id}
            message={event.message}
            occurredAt={item.createdAt}
            runId={event.runId ?? null}
            runtimeTarget={reconnectRun?.runtimeTarget ?? null}
          />,
        );
        continue;
      }
      rendered.push(
        <RuntimeSwitchNotice
          key={item.id}
          message={event.message}
          brief={item.id === lastSwitchNoticeId ? runtimeSwitchBrief(props.handoff) : null}
        />,
      );
      continue;
    }
    if (event.kind === "followup" && event.source === "pair-question") {
      flushText();
      flushTools();
      inPairAnswerTurn = true;
      continue;
    }
    if (event.kind === "followup" && event.source !== "pair-question") {
      inPairAnswerTurn = false;
    }
    if (event.kind === "idle" || (event.kind === "status" && event.status === "delivery_review")) {
      inPairAnswerTurn = false;
    }
    if (event.kind === "text") {
      if (inPairAnswerTurn) continue;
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
              taskId: props.task.id,
              runId: event.runId ?? undefined,
              callId: event.callId ?? undefined,
              sessionId: event.sessionId ?? undefined,
            });
          } : undefined}
        />,
      );
      continue;
    }
    if (event.kind === "permission-replied") {
      const eventRunId = event.runId ?? null;
      if (toolStackKey && toolStackRunId !== eventRunId) flushTools();
      if (!toolStackKey) {
        toolStackKey = `reply-${event.requestId}`;
        toolStackRunId = eventRunId;
      }
      toolBuffer.push(
        <ToolEvent
          key={`reply-${event.requestId}`}
          tool="permission"
          title={event.reply === "once" ? "Allowed once" : event.reply === "cancelled" ? "Approval cancelled" : "Rejected"}
          detail={event.requestId}
          status="completed"
        />,
      );
      continue;
    }
    flushTools();
    if (event.kind === "followup") {
      // Queued follow-ups live above the composer (Codex-style strip) until they are
      // sent; discarded ones leave no trace in the thread at all.
      if (event.source === "manager-intervention") {
        if (event.status !== "sent") continue;
        rendered.push(
          <ManagerInterventionNotice
            key={item.id}
            message={event.message}
            reason={event.reason ?? null}
          />,
        );
        continue;
      }
      if (event.source === "manager-supervisor") {
        if (event.status !== "sent") continue;
        rendered.push(
          <aside className="manager-supervisor-message" aria-label="Supervisor" key={item.id}>
            <span className="chip">Supervisor</span>
            <div className="manager-supervisor-body">
              <MarkdownMessage text={event.message} />
            </div>
          </aside>,
        );
        continue;
      }
      if (event.source === "squad-assignment") {
        if (event.status !== "sent") continue;
        rendered.push(
          <SquadAssignmentResult
            key={item.id}
            message={event.message}
            member={squadAssignmentMember(props.assignments, props.agents, event.message)}
            model={squadAssignmentModel(props.assignments, props.agents, props.memberRuns, event.message)}
          />,
        );
        continue;
      }
      if (event.source === "initial" || event.status !== "sent") continue;
      rendered.push(
        <div className="user-message-group" data-run-id={event.runId || undefined} key={item.id}>
          {event.attachments?.length ? <MessageAttachmentList attachments={event.attachments} /> : null}
          <ThreadMessage role="user">
            {event.message ? <MarkdownMessage text={event.message} /> : null}
          </ThreadMessage>
          {event.mentions?.length ? (
            <span className="mention-chips" aria-label="Mentioned Agents">
              {event.mentions.map((mention) => <span className="chip" key={mention.agentId}>@{mention.name}</span>)}
            </span>
          ) : null}
          <FollowupDelivered />
          {renderSideSource(event.message)}
        </div>,
      );
    }
    if (event.kind === "image") {
      rendered.push(
        <ThreadMessage role="assistant" runId={event.runId ?? null} model={speakingModel(props.agentRuns, event.runId ?? null)} agent={speakingAgent(props.agentRuns, props.agents, event.runId ?? null) ?? props.agent ?? null} key={item.id}>
          <AgentSharedImage attachment={event.attachment} caption={event.caption} />
        </ThreadMessage>,
      );
    }
    if (event.kind === "text-preview") {
      rendered.push(
        <ThreadMessage role="assistant" runId={event.runId ?? null} model={speakingModel(props.agentRuns, event.runId ?? null)} agent={speakingAgent(props.agentRuns, props.agents, event.runId ?? null) ?? props.agent ?? null} key={item.id}>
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
  insertDueMembers(null);
  return rendered;
}

/** Resolves the speaking Agent of a run event so its avatar mark can be shown; null when unknown. */
function speakingAgent(
  runs: readonly AgentRun[],
  agents: readonly AgentDefinition[],
  runId: string | null,
): AgentDefinition | null {
  if (!runId) return null;
  const run = runs.find((candidate) => candidate.id === runId);
  if (!run) return null;
  return agents.find((agent) => agent.id === run.agent.agentId) ?? null;
}

/** Resolves the model recorded on the run that produced a timeline message. */
function speakingModel(runs: readonly AgentRun[], runId: string | null): string | null {
  if (!runId) return null;
  return runs.find((run) => run.id === runId)?.runtimeTarget.model?.modelId ?? null;
}

/**
 * Resolves the member Agent behind a squad assignment result so its own mark
 * (photo or glyph) can be shown. The followup message only carries the member
 * name, so it is cross-checked against the assignment's toAgentId, then falls
 * back to the live Agent list by name; AgentSnapshot never carries an avatar.
 */
function squadAssignmentMember(
  assignments: readonly SquadAssignment[] | undefined,
  agents: readonly AgentDefinition[],
  message: string,
): AgentDefinition | null {
  const memberName = parseSquadAssignmentResult(message)?.memberName;
  if (!memberName) return null;
  const assignment = assignments?.find((item) => (
    agents.some((agent) => agent.id === item.toAgentId && agent.name === memberName)
  ));
  return assignment
    ? agents.find((agent) => agent.id === assignment.toAgentId) ?? null
    : agents.find((agent) => agent.name === memberName) ?? null;
}

/** Resolves the member run model for the returned assignment card avatar. */
function squadAssignmentModel(
  assignments: readonly SquadAssignment[] | undefined,
  agents: readonly AgentDefinition[],
  memberRuns: readonly AgentRun[] | undefined,
  message: string,
): string | null {
  const member = squadAssignmentMember(assignments, agents, message);
  if (!member) return null;
  const memberRunId = assignments?.find((assignment) => assignment.toAgentId === member.id)?.memberRunId;
  return memberRunId ? speakingModel(memberRuns ?? [], memberRunId) : null;
}


function runtimeSwitchBrief(handoff: HandoffArtifact | null): string | null {
  const brief = handoff?.summaryDocument?.trim() || null;
  if (!brief || !handoff?.successCriteria.includes("Continue this task after switching Agent runtimes.")) return null;
  return brief;
}

function toolEventTiming(item: Extract<TaskTimelineItem, { kind: "run" }>, status: string): MessageTiming {
  return {
    startedAt: item.createdAt,
    completedAt: status === "running" ? null : item.updatedAt,
    state: status === "running" ? "working" : status === "error" ? "stopped" : "completed",
  };
}
