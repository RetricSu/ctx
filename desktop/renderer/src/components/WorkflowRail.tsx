import { memo, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  ArrowRightLeft,
  Ban,
  Bot,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  Clipboard,
  Clock3,
  ExternalLink,
  Eye,
  FastForward,
  FolderOpen,
  GitFork,
  History,
  Hourglass,
  KeyRound,
  LoaderCircle,
  MessageCircleQuestionMark,
  MessagesSquare,
  RotateCcw,
  ShieldAlert,
  SquareTerminal,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type {
  AgentDefinition,
  AgentRun,
  AgentRunConversationInsight,
  AgentRunStatus,
  CheckResult,
  DeliveryImpactCard,
  DeliveryReview,
  LiveAgentSession,
  RuntimeInventory,
  RuntimeTarget,
  TaskRecord,
} from "../../../shared/ipc.js";
import { canDeleteTask, hasLiveRun, hasLiveSideSession, isAgentRunInProgress, SIDE_CHAT_DEFAULT_OPENING } from "../../../shared/ipc.js";
import { deliveryCheckFailed, deliveryCheckFeedback, isAcceptanceCheckIssue } from "../delivery-check.js";
import { splitAcceptanceCommand } from "../acceptance-check-preset.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import { sideChatRowPresentation, sideChatUiState } from "../side-chat-state.js";
import { ImpactCard, isTransportFailure, type HandoffProgressState } from "./Conversation.js";
import { RuntimeTargetPicker, useRuntimeModelCatalog } from "./RuntimeTargetPicker.js";

export type AgentControlTab = "delivery" | "runs" | "actions";

interface AgentControlPanelProps {
  initialTab?: AgentControlTab | undefined;
  initialActionForm?: "side" | "handoff" | "pair" | undefined;
  task: TaskRecord;
  agent: AgentDefinition | null;
  squadName?: string | null;
  agents: AgentDefinition[];
  runs: AgentRun[];
  liveSessions: readonly LiveAgentSession[];
  deliveryReview: DeliveryReview | null;
  liveDeliveryCheck: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
  deliveryCheckTimeoutMs: number;
  busy: boolean;
  deliveryAccepting: boolean;
  handoffProgress: HandoffProgressState | null;
  canResolveDelivery: boolean;
  runtimeInventory: RuntimeInventory | null;
  open: boolean;
  focusedRunId: string | null;
  runInsights?: Record<string, AgentRunConversationInsight>;
  onOpenChange(open: boolean): void;
  onStartSideChat(agentId: string, message: string, runtimeTarget: RuntimeTarget): void;
  onCreateHandoffTask(agentId: string, note: string, runtimeTarget: RuntimeTarget): void;
  onOpenSideChat(runId: string): void;
  onStartPairWatch?(agentId: string, message?: string): void;
  /** One-click forward of a past side chat to the main Agent (same path as the drawer footer). */
  onSendSideChatToMain?(runId: string): void;
  /** First user question per side run, keyed by run id; filled by the App from the recorded timeline. */
  sideChatSnippets?: Record<string, string | null>;
  onOpenRun(runId: string): void;
  onSelectLinkedTask(taskId: string): void;
  onRetry(runId: string): void;
  onStop(runId: string): void;
  onDelete?: (() => void) | undefined;
  deleteConfirming?: boolean | undefined;
  onAbandon(): void;
  onVerifyImpact(claimId: string): void;
  onRequestClaimUpdate(impact: DeliveryImpactCard): void;
  onFinish(): void;
  onSkipCheck(): void;
  onAcceptWithoutMerge?: (() => void) | undefined;
  openEscapeMenu?: boolean | undefined;
  escapeConfirming?: ("skip_check_merge" | "accept_without_merge" | "skip_check_accept") | undefined;
  /** True while an accept-without-check (skip) delivery is in flight. */
  deliverySkippingCheck: boolean;
  onSendDeliveryFeedback(message: string): void;
  onStopDeliveryCheck(): void;
}

export const AgentControlPanel = memo(function AgentControlPanel(props: AgentControlPanelProps): ReactElement {
  const panelRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(panelRef);
  const availableAgents = props.agents.filter((agent) => agent.status === "active");
  const defaultSideAgent = availableAgents.find((agent) => agent.id !== props.task.ownerAgentId) ?? availableAgents[0] ?? null;
  const [actionAgentId, setActionAgentId] = useState(defaultSideAgent?.id ?? "");
  const [actionForm, setActionForm] = useState<null | "side" | "handoff" | "pair">(props.initialActionForm ?? null);
  const [handoffConfirming, setHandoffConfirming] = useState(false);
  const [sideChatMessage, setSideChatMessage] = useState("");
  const [pairMessage, setPairMessage] = useState("");
  const [actionNote, setActionNote] = useState("");
  const actionAgent = availableAgents.find((agent) => agent.id === actionAgentId) ?? availableAgents[0] ?? null;
  const actionAgentDefaultTarget: RuntimeTarget = actionAgent?.runtimeDefaults ?? {
    runtimeId: "opencode",
    profileId: null,
    model: null,
    reasoningEffort: null,
  };
  const [actionRuntimeOverride, setActionRuntimeOverride] = useState<RuntimeTarget | null>(null);
  const actionRuntimeTarget = actionRuntimeOverride ?? actionAgentDefaultTarget;
  const isActionRuntimeOverridden = Boolean(actionRuntimeOverride);
  const actionCatalog = useRuntimeModelCatalog(props.task.repoId, actionRuntimeTarget);
  const ownerName = props.agent?.name ?? "The current Agent";
  const sideRuns = props.runs.filter((run) => run.lane === "side");
  const agentColorById = new Map(props.agents.map((agent) => [agent.id, agent.color]));
  const sideChatActive = hasLiveSideSession(props.liveSessions, props.task.id);
  const mainInactive = ["ready_to_run", "needs_attention", "delivery_review"].includes(props.task.status);
  const actionUnavailable = props.busy || !mainInactive || !actionAgent;
  const taskStarted = props.runs.some((run) => run.lane === "main") || props.task.agentSnapshot !== null || props.task.status !== "ready_to_run";
  const livePair = props.liveSessions.some((session) => session.lane === "pair" && session.taskId === props.task.id) || props.runs.some((run) => run.lane === "pair" && isAgentRunInProgress(run.status));
  const notTaskOwner = (candidate: AgentDefinition) => candidate.id !== props.task.ownerAgentId;
  const pairCandidates = availableAgents.filter(notTaskOwner);
  const pairUnavailable = !taskStarted || pairCandidates.length === 0 || livePair;
  const sideChatUnavailable = actionUnavailable || sideChatActive;
  const showLeaveTask = canAbandonTask(props.task.status);
  const showDeleteTask = canDeleteTask(props.task) && Boolean(props.onDelete);
  const hasLiveRuns = props.runs.some((run) => hasLiveRun(props.liveSessions, run.id) && isAgentRunInProgress(run.status));
  const defaultTab: AgentControlTab = (["delivery_review", "accepted", "abandoned"].includes(props.task.status))
    ? "delivery"
    : (props.runs.length > 0 ? "runs" : "actions");
  const [activeTab, setActiveTab] = useState<AgentControlTab | null>(props.initialTab ?? null);

  useEffect(() => {
    setActiveTab(props.initialTab ?? null);
  }, [props.task.id, props.task.status, props.initialTab]);

  const currentTab: AgentControlTab = activeTab ?? defaultTab;

  const tabs: Array<{ id: AgentControlTab; label: string; dot?: "attention" | "working" | "success" }> = [
    {
      id: "delivery" as const,
      label: "Delivery",
      ...(props.task.status === "delivery_review" ? { dot: "attention" as const } : props.task.status === "accepted" ? { dot: "success" as const } : {}),
    },
    {
      id: "runs" as const,
      label: "Runs",
      ...(hasLiveRuns ? { dot: "working" as const } : {}),
    },
    {
      id: "actions" as const,
      label: "Actions",
      ...(sideChatActive ? { dot: "working" as const } : {}),
    },
  ];

  useEffect(() => {
    if (!availableAgents.some((agent) => agent.id === actionAgentId)) {
      setActionAgentId(defaultSideAgent?.id ?? "");
      setActionRuntimeOverride(null);
    }
  }, [actionAgentId, availableAgents, defaultSideAgent]);
  useEffect(() => {
    if (!mainInactive && actionForm !== "pair") {
      setActionForm(null);
      setActionRuntimeOverride(null);
    }
  }, [mainInactive, actionForm]);
  useEffect(() => {
    if (actionForm !== "handoff") setHandoffConfirming(false);
  }, [actionForm]);
  useEffect(() => {
    if (panelRef.current && panelRef.current.open !== props.open) panelRef.current.open = props.open;
  }, [props.open]);

  const status = props.deliveryAccepting
    ? { label: "Accepting delivery", tone: "working" as const }
    : props.handoffProgress?.phase === "failed"
      ? { label: "Handoff stopped", tone: "attention" as const }
      : props.handoffProgress
        ? { label: "Handing off", tone: "working" as const }
    : taskStatusPresentation(props.task.status);
  const actionConfiguration = actionForm && actionAgent ? (
    <form
      id={`agent-action-${actionForm}-form`}
      className="agent-action-form"
      aria-label={actionForm === "side" ? "Configure side chat" : "Configure handoff"}
      onSubmit={(event) => {
        event.preventDefault();
        if (props.busy || !mainInactive || sideChatActive || actionCatalog.state !== "ready") return;
        if (actionForm === "side") {
          props.onStartSideChat(actionAgent.id, sideChatMessage.trim() || SIDE_CHAT_DEFAULT_OPENING, actionRuntimeTarget);
          setSideChatMessage("");
          setActionForm(null);
          setActionRuntimeOverride(null);
          return;
        }
        // Hand off starts a new task and hands over ownership, so it needs an
        // explicit confirm so a stray click on "Open new chat" can't misfire.
        if (!handoffConfirming) {
          setHandoffConfirming(true);
          return;
        }
        props.onCreateHandoffTask(actionAgent.id, actionNote.trim(), actionRuntimeTarget);
        setActionNote("");
        setActionForm(null);
        setHandoffConfirming(false);
        setActionRuntimeOverride(null);
      }}
    >
      <div className="agent-action-config-grid">
        <label className="agent-control-target-picker">
          <small>Chat with</small>
          <span className="agent-control-agent-select">
            <i style={{ background: actionAgent.color }} />
            <select
              aria-label="Agent role"
              value={actionAgent.id}
              disabled={props.busy}
              onChange={(event) => {
                setActionAgentId(event.target.value);
                setActionRuntimeOverride(null);
              }}
            >
              {availableAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}{agent.id === props.task.ownerAgentId ? " (responsible)" : ""}</option>)}
            </select>
          </span>
        </label>
        <div className="agent-control-runtime-picker">
          <small>Run with</small>
          <RuntimeTargetPicker
            runtimeInventory={props.runtimeInventory}
            runtimeTarget={actionRuntimeTarget}
            modelCatalog={actionCatalog.catalog}
            disabled={props.busy}
            modelState={actionCatalog.state === "idle" ? "loading" : actionCatalog.state}
            summaryMode={isActionRuntimeOverridden ? "custom" : "default"}
            menuHeader={isActionRuntimeOverridden ? (
              <button
                className="runtime-inherit-button"
                type="button"
                onClick={() => setActionRuntimeOverride(null)}
              >
                {actionAgent ? `Use ${actionAgent.name}'s default` : "Use Agent default"}
              </button>
            ) : (
              <div className="runtime-inherited-header">
                <div className="runtime-inherited-note">
                  {actionAgent ? `Using ${actionAgent.name}'s runtime default.` : "Using the Agent's runtime default."}
                </div>
                <button
                  className="runtime-inherit-button"
                  type="button"
                  onClick={() => setActionRuntimeOverride(actionRuntimeTarget)}
                >
                  {actionForm === "side" ? "Customize for this side chat" : "Customize for this handoff"}
                </button>
              </div>
            )}
            onChange={setActionRuntimeOverride}
          />
          {actionCatalog.state === "error" ? (
            <div className="agent-action-catalog-error" role="alert">
              <span>Couldn&apos;t load models for this runtime.</span>
              <button className="button-quiet" type="button" onClick={actionCatalog.retry}>Retry</button>
            </div>
          ) : null}
        </div>
      </div>
      <label className="agent-action-prompt">
        <small>{actionForm === "side" ? "Opening message" : "Handoff note"}<em>Optional</em></small>
        {actionForm === "side" ? (
          <textarea
            rows={3}
            maxLength={4000}
            placeholder={`What do you want to discuss with ${actionAgent.name}?`}
            value={sideChatMessage}
            onChange={(event) => setSideChatMessage(event.target.value)}
          />
        ) : (
          <textarea
            rows={3}
            maxLength={4000}
            placeholder={`Anything ${actionAgent.name} should know?`}
            value={actionNote}
            onChange={(event) => setActionNote(event.target.value)}
          />
        )}
      </label>
      {actionForm === "side" ? (
        <p className="agent-action-boundary"><ShieldAlert size={13} />Can inspect this task and its snapshot. Cannot edit the worktree or take ownership.</p>
      ) : null}
      <button
        className="button-primary"
        type="submit"
        disabled={props.busy || !mainInactive || sideChatActive || actionCatalog.state !== "ready"}
      >
        {actionForm === "side" ? "Start side chat" : handoffConfirming ? `Hand off to ${actionAgent.name}?` : "Open new chat"}
      </button>
      {actionForm === "handoff" && handoffConfirming ? (
        <div className="agent-action-confirm" role="alert">
          <p><strong>Start a new task for {actionAgent.name}?</strong> This hands off ownership and keeps the current task open. Click “Hand off to {actionAgent.name}?” again to confirm, or go back.</p>
          <div className="agent-action-confirm-actions">
            <button className="button-quiet" type="button" onClick={() => setHandoffConfirming(false)}>Go back</button>
          </div>
        </div>
      ) : null}
    </form>
  ) : null;

  const pairForm = actionForm === "pair" && actionAgent ? (
    <form
      id="agent-action-pair-form"
      className="agent-action-form"
      aria-label="Configure pair sidecar"
      onSubmit={(event) => {
        event.preventDefault();
        if (props.busy || pairUnavailable) return;
        props.onStartPairWatch?.(actionAgent.id, pairMessage.trim() || undefined);
        setPairMessage("");
        setActionForm(null);
      }}
    >
      <div className="agent-action-config-grid">
        <label className="agent-control-target-picker">
          <small>Pair with</small>
          <span className="agent-control-agent-select">
            <i style={{ background: actionAgent.color }} />
            <select
              aria-label="Agent role"
              value={actionAgent.id}
              disabled={props.busy}
              onChange={(event) => setActionAgentId(event.target.value)}
            >
              {pairCandidates.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
            </select>
          </span>
        </label>
      </div>
      <label className="agent-action-prompt">
        <small>Opening instruction<em>Optional</em></small>
        <textarea
          rows={3}
          maxLength={4000}
          placeholder="Anything they should watch for? (optional)"
          value={pairMessage}
          onChange={(event) => setPairMessage(event.target.value)}
        />
      </label>
      <p className="agent-action-boundary"><ShieldAlert size={13} />Read-only observer; talks to the Main Agent, not to you.</p>
      <button
        className="button-primary"
        type="submit"
        disabled={props.busy || pairUnavailable}
      >
        Start watching
      </button>
    </form>
  ) : null;

  return (
    <details
      className="agent-control"
      ref={panelRef}
      open={props.open}
      onToggle={(event) => props.onOpenChange(event.currentTarget.open)}
    >
      <summary aria-label={`${props.squadName ?? props.agent?.name ?? "Agent"} controls, ${status.label}`} title={`${props.squadName ? `${props.squadName} · ${props.agent?.name ?? "leader"}` : props.agent?.name ?? "Agent"} · ${status.label}`}>
        <Bot size={18} />
        <span className={`agent-control-status-dot is-${status.tone}`} />
      </summary>
      <section className="agent-control-panel" aria-label="Agent controls">
        {props.handoffProgress ? <HandoffPanelStatus progress={props.handoffProgress} /> : null}
        <div className="agent-control-tabs-bar">
          <div className="agent-control-tabs segmented" role="tablist" aria-label="Agent control sections">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={currentTab === tab.id}
                className={`agent-control-tab${currentTab === tab.id ? " is-active" : ""}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.dot ? <span className={`status-dot is-${tab.dot}`} /> : null}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="agent-control-tab-content" role="tabpanel" aria-label={`${currentTab} content`}>
          {currentTab === "delivery" ? (
            <DeliveryControl
              task={props.task}
              review={props.deliveryReview}
              liveDeliveryCheck={props.liveDeliveryCheck}
              checkTimeoutMs={props.deliveryCheckTimeoutMs}
              busy={props.busy}
              acceptingDelivery={props.deliveryAccepting}
              canResolve={props.canResolveDelivery}
              onVerifyImpact={props.onVerifyImpact}
              onRequestClaimUpdate={props.onRequestClaimUpdate}
              onFinish={props.onFinish}
              onSkipCheck={props.onSkipCheck}
              onAcceptWithoutMerge={props.onAcceptWithoutMerge}
              openEscapeMenu={props.openEscapeMenu}
              escapeConfirming={props.escapeConfirming}
              skipping={props.deliverySkippingCheck}
              onSendDeliveryFeedback={props.onSendDeliveryFeedback}
              onStop={props.onStopDeliveryCheck}
            />
          ) : null}

          {currentTab === "runs" ? (
            <>
              <RunHistory
                open={props.open}
                runs={props.runs.filter((run) => run.lane !== "side")}
                liveSessions={props.liveSessions}
                reviewEndAt={props.deliveryReview?.createdAt ?? null}
                busy={props.busy}
                focusedRunId={props.focusedRunId}
                terminalTask={["accepted", "abandoned"].includes(props.task.status)}
                canAcceptDelivery={props.task.status === "delivery_review"}
                {...(props.runInsights ? { runInsights: props.runInsights } : {})}
                onRetry={props.onRetry}
                onStop={props.onStop}
                onOpenRun={props.onOpenRun}
              />
              {sideRuns.length > 0 ? (
                <SideChatRunList
                  runs={sideRuns}
                  liveSessions={props.liveSessions}
                  agentColorById={agentColorById}
                  busy={props.busy}
                  onOpenSideChat={props.onOpenSideChat}
                  onStop={props.onStop}
                  {...(props.sideChatSnippets ? { snippets: props.sideChatSnippets } : {})}
                  {...(props.onSendSideChatToMain ? { onSendToMain: props.onSendSideChatToMain } : {})}
                />
              ) : null}
              {props.runs.length === 0 ? (
                <section className="agent-control-section">
                  <p className="agent-control-empty">No runs recorded for this task.</p>
                </section>
              ) : null}
            </>
          ) : null}

          {currentTab === "actions" ? (
            <>
              <section className="agent-control-section">
                <div className="agent-control-actions">
                  <div className="agent-action-option">
                    <button
                      className={`agent-action${actionForm === "side" ? " is-selected" : ""}`}
                      type="button"
                      aria-expanded={actionForm === "side"}
                      aria-controls="agent-action-side-form"
                      disabled={sideChatUnavailable}
                      onClick={() => {
                        setActionForm(actionForm === "side" ? null : "side");
                        setActionRuntimeOverride(null);
                      }}
                    >
                      <span className="agent-action-icon is-consult"><MessagesSquare size={15} /></span>
                      <span className="agent-action-copy">
                        <strong>Side chat</strong>
                        <small>Read-only advice; only what you send reaches {ownerName}.</small>
                      </span>
                      <ChevronRight className="agent-action-chevron" size={15} />
                    </button>
                    {actionForm === "side" ? actionConfiguration : null}
                  </div>
                  <div className="agent-action-option">
                    <button
                      className={`agent-action${actionForm === "handoff" ? " is-selected" : ""}`}
                      type="button"
                      aria-expanded={actionForm === "handoff"}
                      aria-controls="agent-action-handoff-form"
                      disabled={actionUnavailable || sideChatActive}
                      onClick={() => {
                        setActionForm(actionForm === "handoff" ? null : "handoff");
                        setActionRuntimeOverride(null);
                      }}
                    >
                      <span className="agent-action-icon is-handoff"><ArrowRightLeft size={15} /></span>
                      <span className="agent-action-copy">
                        <strong>Hand off</strong>
                        <small>Start a new task; this one stays open.</small>
                      </span>
                      <ChevronRight className="agent-action-chevron" size={15} />
                    </button>
                    {actionForm === "handoff" ? actionConfiguration : null}
                  </div>
                  <div className="agent-action-option">
                    <button
                      className={`agent-action${actionForm === "pair" ? " is-selected" : ""}`}
                      type="button"
                      aria-expanded={actionForm === "pair"}
                      aria-controls="agent-action-pair-form"
                      disabled={pairUnavailable}
                      onClick={() => setActionForm(actionForm === "pair" ? null : "pair")}
                    >
                      <span className="agent-action-icon is-pair"><Eye size={15} /></span>
                      <span className="agent-action-copy">
                        <strong>Pair coding</strong>
                        <small>Watch the main Agent and raise bounded questions. Read-only.</small>
                      </span>
                      <ChevronRight className="agent-action-chevron" size={15} />
                    </button>
                    {actionForm === "pair" ? pairForm : null}
                  </div>
                </div>
                {!actionAgent ? <p className="agent-control-empty">No other active Agent is available.</p> : null}
                {props.task.handedOffToTaskId ? (
                  <button className="agent-control-chip" type="button" onClick={() => props.onSelectLinkedTask(props.task.handedOffToTaskId!)}>
                    Handed off → open new chat
                  </button>
                ) : null}
                {props.task.handedOffFromTaskId ? (
                  <button className="agent-control-chip" type="button" onClick={() => props.onSelectLinkedTask(props.task.handedOffFromTaskId!)}>
                    Opened from a handoff
                  </button>
                ) : null}
              </section>
              {showDeleteTask ? (
                <section className="agent-control-section delete-task-control">
                  <header>
                    <span className="agent-control-section-title">
                      <strong>Delete this task</strong>
                      <small>Delete this unstarted todo. The worktree will be removed.</small>
                    </span>
                  </header>
                  <DeleteTaskControl busy={props.busy} confirming={props.deleteConfirming} onDelete={props.onDelete!} />
                </section>
              ) : showLeaveTask ? (
                <section className="agent-control-section abandon-control">
                  <header>
                    <span className="agent-control-section-title">
                      <strong>Leave this task</strong>
                      <small>Stop without delivering. The worktree stays as-is.</small>
                    </span>
                  </header>
                  <AbandonTaskControl busy={props.busy} onAbandon={props.onAbandon} />
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      </section>
    </details>
  );
});

function HandoffPanelStatus(props: { progress: HandoffProgressState }): ReactElement {
  const stopped = props.progress.phase === "failed";
  const complete = props.progress.phase === "completed";
  return (
    <div className={`agent-handoff-status${stopped ? " is-failed" : complete ? " is-complete" : ""}`} role="status" aria-live="polite">
      {stopped ? <CircleX size={14} /> : complete ? <CircleCheck size={14} /> : <LoaderCircle size={14} className="run-status-spin" />}
      <span><strong>{stopped ? "Handoff stopped" : complete ? "Handoff ready" : "Handing off this task"}</strong><small>{props.progress.message}</small></span>
    </div>
  );
}

function isRestatedBlocker(blocker: string, review: DeliveryReview): boolean {
  const checkFailed = deliveryCheckFailed(review.check);
  if (checkFailed && (isAcceptanceCheckIssue(blocker) || /acceptance check failed/i.test(blocker) || /check failed/i.test(blocker))) {
    return true;
  }
  const hasContextIssues =
    review.impacts.length > 0 ||
    review.ctxDiagnostics.some((diagnostic) => diagnostic.level === "error");
  if (hasContextIssues && (/ctx (error|impact)/i.test(blocker) || /context claim/i.test(blocker))) {
    return true;
  }
  return false;
}

function DeliveryControl(props: {
  task: TaskRecord;
  review: DeliveryReview | null;
  liveDeliveryCheck: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
  busy: boolean;
  acceptingDelivery: boolean;
  canResolve: boolean;
  onVerifyImpact(claimId: string): void;
  onRequestClaimUpdate(impact: DeliveryImpactCard): void;
  onFinish(): void;
  onSkipCheck(): void;
  onAcceptWithoutMerge?: (() => void) | undefined;
  openEscapeMenu?: boolean | undefined;
  escapeConfirming?: ("skip_check_merge" | "accept_without_merge" | "skip_check_accept") | undefined;
  skipping: boolean;
  checkTimeoutMs: number;
  onSendDeliveryFeedback(message: string): void;
  onStop(): void;
}): ReactElement {
  if (props.task.status === "accepted") {
    return (
      <section className="agent-control-section delivery-control is-complete">
        <header><span className="agent-control-section-title"><strong><CircleCheck size={15} /> Task complete</strong></span></header>
        {props.review ? <DeliveryCheckRecord check={props.review.check} /> : null}
      </section>
    );
  }
  if (props.task.status === "abandoned") {
    return <section className="agent-control-section delivery-control is-stopped"><header><span className="agent-control-section-title"><strong><ShieldAlert size={15} /> Task abandoned</strong><small>The worktree was left untouched.</small></span></header></section>;
  }
  if (!props.review) {
    return (
      <section className={`agent-control-section delivery-control${props.acceptingDelivery ? " is-running" : ""}`}>
        <DeliveryControlHeader
          heading={props.acceptingDelivery ? "Accepting delivery" : "Delivery review"}
          detail={props.acceptingDelivery ? "Running the final acceptance steps" : "Preparing a change and Context check…"}
          running={props.acceptingDelivery}
        />
        {props.acceptingDelivery ? <DeliveryAcceptanceProgress onStop={props.onStop} /> : null}
      </section>
    );
  }
  const checkFailed = deliveryCheckFailed(props.review.check);
  const hasDiagnosticErrors = props.review.ctxDiagnostics.some((diagnostic) => diagnostic.level === "error");
  const hasBlockingImpacts = props.review.impacts.some((impact) => impact.policy === "blocking");
  const contextBlocking = hasDiagnosticErrors || hasBlockingImpacts;
  const isBlocked = !props.review.canAccept || checkFailed;
  const noChanges = props.review.changedFiles.length === 0 && props.review.impacts.length === 0;
  const heading = props.acceptingDelivery
    ? "Accepting delivery"
    : isBlocked
    ? "Delivery blocked"
    : "Delivery ready";
  const detail = props.acceptingDelivery
    ? "Running the final acceptance steps"
    : contextBlocking
    ? "Context review first"
    : props.review.check.stopped
    ? "Acceptance check stopped"
    : props.review.check.timedOut
    ? "Acceptance check timed out"
    : checkFailed
    ? "Acceptance check failed"
    : noChanges
    ? "No project changes"
    : `${props.review.changedFiles.length} files · ${props.review.impacts.length} Context impacts`;
  const residualBlockers = props.review.acceptBlockers.filter((blocker) => !isRestatedBlocker(blocker, props.review!));
  const fullCommand = props.review.check.command.trim();
  const { checkCommand, mergeStrategy } = splitAcceptanceCommand(fullCommand);
  const hasCheck = Boolean(checkCommand.trim());
  const hasMerge = mergeStrategy !== "none";
  const primaryLabel = props.acceptingDelivery
    ? (hasMerge ? "Accepting & merging…" : "Accepting delivery…")
    : (hasMerge ? "Accept & merge" : "Accept delivery");

  return (
    <section className={`agent-control-section delivery-control${props.acceptingDelivery ? " is-running" : ""}`}>
      <DeliveryControlHeader heading={heading} detail={detail} running={props.acceptingDelivery} />
      {hasDiagnosticErrors ? (
        <p className="agent-control-warning"><TriangleAlert size={14} />ctx found an invalid Context claim. Ask the Agent to fix it.</p>
      ) : null}
      {props.review.impacts.length > 0 ? (
        <div className="agent-control-impacts">
          {props.review.impacts.map((impact) => (
            <ImpactCard
              key={impact.claimId}
              impact={impact}
              busy={props.busy}
              canResolve={props.canResolve}
              onConfirm={() => props.onVerifyImpact(impact.claimId)}
              onRequestUpdate={() => props.onRequestClaimUpdate(impact)}
            />
          ))}
        </div>
      ) : null}
      {props.review.impacts.length === 0 && !hasDiagnosticErrors ? (
        <div className="delivery-context-clear">
          <CircleCheck size={13} />
          <span>Context is clear</span>
        </div>
      ) : null}
      <DeliveryCheckBlock
        check={props.review.check}
        live={props.liveDeliveryCheck}
        busy={props.busy}
        acceptingDelivery={props.acceptingDelivery}
        skipping={props.skipping}
        checkTimeoutMs={props.checkTimeoutMs}
        onSendDeliveryFeedback={props.onSendDeliveryFeedback}
        onStop={props.onStop}
      />
      {!props.review.canAccept && residualBlockers.length > 0 ? (
        <ul className="delivery-blockers">
          {residualBlockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
        </ul>
      ) : null}
      {!hasMerge && props.task.placement !== "primary" && !props.acceptingDelivery ? (
        <p className="agent-control-warning"><TriangleAlert size={14} />Accepting keeps changes on the task branch. Configure merge in the project's Acceptance check to update the primary checkout.</p>
      ) : null}
      <div className="agent-control-finish">
        <button className="button-primary" type="button" onClick={props.onFinish} disabled={props.busy || !props.canResolve || !props.review.canAccept}>
          {primaryLabel}
        </button>
        {props.review.check.command.trim() && props.review.canAccept ? (
          <DeliveryEscapeHatch
            busy={props.busy}
            accepting={props.acceptingDelivery}
            canAccept={props.canResolve && props.review.canAccept}
            hasCheck={hasCheck}
            hasMerge={hasMerge}
            initialOpen={props.openEscapeMenu}
            initialConfirming={props.escapeConfirming}
            onSkipCheck={props.onSkipCheck}
            onAcceptWithoutMerge={props.onAcceptWithoutMerge ?? props.onSkipCheck}
          />
        ) : null}
      </div>
    </section>
  );
}

function DeliveryControlHeader(props: { heading: string; detail: string; running: boolean }): ReactElement {
  return (
    <header className="delivery-control-header">
      <span className="agent-control-section-title">
        {props.running ? <small className="delivery-control-kicker"><span aria-hidden="true" />Delivery gate</small> : null}
        <strong>{props.heading}</strong>
        <small>{props.detail}</small>
      </span>
      {props.running ? <span className="delivery-control-live"><span aria-hidden="true" />Live</span> : null}
    </header>
  );
}

function DeliveryCheckRecord(props: { check: CheckResult }): ReactElement | null {
  const check = props.check;
  if (!check.command || check.ran === false) return null;
  const skipped = Boolean(check.skipped);
  const failed = !skipped && (Boolean(check.stopped) || check.timedOut || check.exitCode !== 0);
  const label = skipped ? "Check skipped" : check.stopped ? "Check stopped" : check.timedOut ? "Check timed out" : check.exitCode === 0 ? "Check passed" : `Check failed · exit ${check.exitCode}`;
  const output = [check.stdout, check.stderr].filter(Boolean).join("\n").trim();
  const seconds = Math.round(check.durationMs / 100) / 10;
  const tone = failed ? "danger" : skipped ? "muted" : "success";
  return (
    <div className={`delivery-check${failed ? " is-failed" : ""}`}>
      <div className="delivery-check-head">
        <CheckStatusPill label={label} tone={tone} passed={!failed && !skipped && check.exitCode === 0} />
        <code title={check.command}>{check.command}</code>
        <small>{skipped ? "Not run" : `${seconds}s`}</small>
      </div>
      {skipped ? <p className="delivery-check-skipping">Accepted without running this check.</p> : null}
      {output && !skipped ? (
        <details className="delivery-check-output">
          <summary>Check output</summary>
          <pre>{output}</pre>
        </details>
      ) : null}
    </div>
  );
}

function DeliveryAcceptanceProgress(props: { onStop(): void }): ReactElement {
  return (
    <div className="delivery-check delivery-check-ci is-pending" role="status">
      <div className="delivery-check-ci-header">
        <div className="delivery-check-ci-title">
          <span className="delivery-check-ci-icon is-working"><LoaderCircle size={14} className="run-status-spin" /></span>
          <span><strong>Acceptance check</strong><small>Starting in the task worktree</small></span>
        </div>
        <div className="delivery-check-ci-meta">
          <span className="delivery-check-elapsed is-starting"><small>Preparing</small></span>
          <DeliveryCheckStopButton onStop={props.onStop} />
        </div>
      </div>
      <div className="delivery-check-progress" aria-hidden="true"><span /></div>
    </div>
  );
}

function DeliveryEscapeHatch(props: {
  busy: boolean;
  accepting: boolean;
  canAccept: boolean;
  hasCheck: boolean;
  hasMerge: boolean;
  initialOpen?: boolean | undefined;
  initialConfirming?: ("skip_check_merge" | "accept_without_merge" | "skip_check_accept") | undefined;
  onSkipCheck(): void;
  onAcceptWithoutMerge(): void;
}): ReactElement | null {
  const [confirming, setConfirming] = useState<"skip_check_merge" | "accept_without_merge" | "skip_check_accept" | null>(props.initialConfirming ?? null);
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!detailsRef.current) return;
    const handlePointerDown = (event: MouseEvent) => {
      const details = detailsRef.current;
      if (!details || !details.open) return;
      if (!details.contains(event.target as Node)) {
        details.open = false;
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  if (!props.hasCheck && !props.hasMerge) {
    return null;
  }

  if (confirming === "skip_check_merge") {
    return (
      <div className="delivery-skip">
        <span className="delivery-skip-confirm">
          <button
            className="button-quiet delivery-skip-link"
            type="button"
            disabled={props.busy || props.accepting || !props.canAccept}
            onClick={() => {
              setConfirming(null);
              props.onSkipCheck();
            }}
          >
            Merge without the check
          </button>
          <button className="button-quiet" type="button" disabled={props.busy || props.accepting} onClick={() => setConfirming(null)}>Keep</button>
          <small className="delivery-skip-note">Skips the check; branch will still be merged into primary.</small>
        </span>
      </div>
    );
  }

  if (confirming === "accept_without_merge") {
    return (
      <div className="delivery-skip">
        <span className="delivery-skip-confirm">
          <button
            className="button-quiet delivery-skip-link"
            type="button"
            disabled={props.busy || props.accepting || !props.canAccept}
            onClick={() => {
              setConfirming(null);
              props.onAcceptWithoutMerge();
            }}
          >
            Accept without merging
          </button>
          <button className="button-quiet" type="button" disabled={props.busy || props.accepting} onClick={() => setConfirming(null)}>Keep</button>
          <small className="delivery-skip-note">Marks task accepted without running merge. Task branch is kept separate.</small>
        </span>
      </div>
    );
  }

  if (confirming === "skip_check_accept") {
    return (
      <div className="delivery-skip">
        <span className="delivery-skip-confirm">
          <button
            className="button-quiet delivery-skip-link"
            type="button"
            disabled={props.busy || props.accepting || !props.canAccept}
            onClick={() => {
              setConfirming(null);
              props.onSkipCheck();
            }}
          >
            Accept without the check
          </button>
          <button className="button-quiet" type="button" disabled={props.busy || props.accepting} onClick={() => setConfirming(null)}>Keep</button>
          <small className="delivery-skip-note">Skips the check; delivery is accepted anyway.</small>
        </span>
      </div>
    );
  }

  // Case A: Both check and merge configured: show clear escape dropdown
  if (props.hasCheck && props.hasMerge) {
    return (
      <div className="delivery-skip">
        <details className="delivery-escape-menu" ref={detailsRef} open={props.initialOpen}>
          <summary
            className="button-quiet delivery-skip-link delivery-escape-trigger"
            title="Escape routes: skip checks or accept without merging"
            aria-label="Delivery escape options"
          >
            <FastForward size={12} aria-hidden="true" />
            <span>Skip options…</span>
            <ChevronDown size={11} aria-hidden="true" />
          </summary>
          <div className="menu-panel delivery-escape-panel" role="menu">
            <button
              className="menu-item delivery-escape-item"
              type="button"
              role="menuitem"
              disabled={props.busy || props.accepting || !props.canAccept}
              title="Skip the acceptance check and merge into primary checkout directly"
              onClick={() => {
                if (detailsRef.current) detailsRef.current.open = false;
                setConfirming("skip_check_merge");
              }}
            >
              <FastForward size={13} aria-hidden="true" />
              <div className="delivery-escape-item-text">
                <strong>Skip check &amp; merge</strong>
                <small>Bypass CI checks and run merge script directly</small>
              </div>
            </button>
            <button
              className="menu-item delivery-escape-item"
              type="button"
              role="menuitem"
              disabled={props.busy || props.accepting || !props.canAccept}
              title="Accept delivery and keep the branch separate without merging"
              onClick={() => {
                if (detailsRef.current) detailsRef.current.open = false;
                setConfirming("accept_without_merge");
              }}
            >
              <GitFork size={13} aria-hidden="true" />
              <div className="delivery-escape-item-text">
                <strong>Accept without merging</strong>
                <small>Keep task branch separate without merging</small>
              </div>
            </button>
          </div>
        </details>
      </div>
    );
  }

  // Case B: Merge configured, but NO pre-check command:
  // Shows ONLY "Accept without merging" (avoids misleading "Skip check")
  if (!props.hasCheck && props.hasMerge) {
    return (
      <div className="delivery-skip">
        <button
          className="button-quiet delivery-skip-link"
          type="button"
          title="Accept delivery and keep the branch separate without merging"
          disabled={props.busy || props.accepting || !props.canAccept}
          onClick={() => setConfirming("accept_without_merge")}
        >
          <GitFork size={12} aria-hidden="true" />
          Accept without merging
        </button>
      </div>
    );
  }

  // Case C: Pre-check configured, but NO merge:
  // Shows "Skip check & accept"
  return (
    <div className="delivery-skip">
      <button
        className="button-quiet delivery-skip-link"
        type="button"
        title="Accept delivery without running the acceptance check"
        disabled={props.busy || props.accepting || !props.canAccept}
        onClick={() => setConfirming("skip_check_accept")}
      >
        <FastForward size={12} aria-hidden="true" />
        Skip check &amp; accept
      </button>
    </div>
  );
}

const SkipCheckAccept = DeliveryEscapeHatch;

function DeliveryCheckStopButton(props: { onStop(): void }): ReactElement {
  return (
    <button
      className="button-quiet is-danger delivery-check-stop"
      type="button"
      aria-label="Stop acceptance check"
      title="Stop this check. Delivery stays unaccepted and the check fails."
      onClick={props.onStop}
    >
      <CircleStop size={14} />
      Stop
    </button>
  );
}

function DeliveryCheckBlock(props: {
  check: CheckResult;
  live: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
  busy: boolean;
  acceptingDelivery: boolean;
  skipping: boolean;
  checkTimeoutMs: number;
  onSendDeliveryFeedback(message: string): void;
  onStop(): void;
}): ReactElement {
  const [autoRelay, setAutoRelay] = useState(false);
  const [copied, setCopied] = useState(false);
  const relayedCheckRef = useRef<string | null>(null);
  const check = props.check;
  const command = props.live?.command ?? check.command;
  const running = props.live !== null;
  const failed = Boolean(check.stopped) || check.timedOut || check.exitCode !== 0;
  const feedback = deliveryCheckFeedback(check);
  const checkKey = `${check.completedAt}:${check.exitCode}:${check.timedOut}:${check.stderr.length}:${check.stdout.length}`;
  useEffect(() => {
    if (!failed || !autoRelay || props.live || relayedCheckRef.current === checkKey) return;
    relayedCheckRef.current = checkKey;
    props.onSendDeliveryFeedback(feedback);
  }, [autoRelay, checkKey, failed, feedback, props.live, props.onSendDeliveryFeedback]);

  const copyFeedback = async () => {
    try {
      await navigator.clipboard?.writeText(feedback);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      setCopied(false);
    }
  };
  if (running) {
    return (
      <div className="delivery-check delivery-check-ci is-pending" role="status">
        <div className="delivery-check-ci-header">
          <div className="delivery-check-ci-title">
            <span className="delivery-check-ci-icon is-working"><SquareTerminal size={14} /></span>
            <span><strong>Acceptance check</strong><small>{props.acceptingDelivery ? "Running in the task worktree" : "Running check"}</small></span>
          </div>
          <div className="delivery-check-ci-meta">
            <DeliveryCheckElapsed startedAt={props.live!.startedAt} />
            <DeliveryCheckStopButton onStop={props.onStop} />
          </div>
        </div>
        <div className="delivery-check-command">
          <span className="delivery-check-command-icon" aria-hidden="true"><SquareTerminal size={12} /></span>
          {command ? <code title={command}>{command}</code> : <span className="delivery-check-command-empty">No check configured · finalizing delivery</span>}
          <span className="delivery-check-timeout">{formatCheckTimeout(props.live!.timeoutMs)}</span>
        </div>
        <div className="delivery-check-progress" aria-hidden="true"><span /></div>
        <LiveCheckOutput output={props.live!.output} />
      </div>
    );
  }
  if (props.acceptingDelivery) {
    if (props.skipping) {
      // Skip-accept runs no check and cannot be stopped, so it must not wear
      // the check-running chrome (which offers a non-functional Stop).
      return (
        <div className="delivery-check is-pending" role="status">
          <div className="delivery-check-head">
            <span className="run-status-pill"><LoaderCircle size={12} className="run-status-spin" />Accepting delivery</span>
            <small>Check skipped</small>
          </div>
          <p className="delivery-check-skipping">Accepting without running the acceptance check…</p>
        </div>
      );
    }
    return <DeliveryAcceptanceProgress onStop={props.onStop} />;
  }
  if (!command) {
    return (
      <div className="delivery-check is-none">
        <CircleDashed size={13} />
        <small>No acceptance check configured</small>
      </div>
    );
  }
  if (check.ran === false) {
    return (
      <div className="delivery-check is-pending">
        <div className="delivery-check-command">
          <span className="delivery-check-command-icon" aria-hidden="true"><SquareTerminal size={12} /></span>
          <code title={command}>{command}</code>
          <span className="delivery-check-timeout">{formatCheckTimeout(props.checkTimeoutMs)}</span>
        </div>
      </div>
    );
  }
  const label = running ? "Running check" : check.skipped ? "Check skipped" : check.stopped ? "Check stopped" : check.timedOut ? "Check timed out" : check.exitCode === 0 ? "Check passed" : `Check failed · exit ${check.exitCode}`;
  const output = [check.stdout, check.stderr].filter(Boolean).join("\n").trim();
  const seconds = Math.round(check.durationMs / 100) / 10;
  const pillTone = failed && !running ? "danger" : check.skipped ? "muted" : "success";
  return (
    <div className={`delivery-check${failed && !running ? " is-failed" : ""}`}>
      <div className="delivery-check-head">
        <CheckStatusPill label={label} tone={pillTone} passed={!running && !check.skipped && !failed && check.exitCode === 0} />
        <code title={command}>{command}</code>
        <small>{running ? formatCheckTimeout(props.live!.timeoutMs) : check.skipped ? "Not run" : `${seconds}s`}</small>
      </div>
      {running ? <LiveCheckOutput output={props.live!.output} /> : output ? (
        <details className="delivery-check-output">
          <summary>Check output</summary>
          <pre>{output}</pre>
        </details>
      ) : null}
      {failed && !running ? (
        <div className="delivery-check-recovery">
          <div className="delivery-check-recovery-copy">
            <strong>Give the Agent the failure</strong>
            <small>It can inspect the worktree, fix the issue, commit, and retry this check.</small>
          </div>
          <label className="delivery-check-auto">
            <input type="checkbox" checked={autoRelay} onChange={(event) => setAutoRelay(event.target.checked)} disabled={props.busy} />
            <span>Auto-send next failure</span>
          </label>
          <div className="delivery-check-recovery-actions">
            <button className="button-secondary" type="button" onClick={() => props.onSendDeliveryFeedback(feedback)} disabled={props.busy}><MessagesSquare size={13} />Send to Agent</button>
            <button className="button-quiet" type="button" onClick={() => void copyFeedback()}><Clipboard size={13} />{copied ? "Copied" : "Copy feedback"}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CheckStatusPill(props: { label: string; tone: string; passed: boolean }): ReactElement {
  if (props.passed) {
    return (
      <span className="run-status-pill is-success" aria-label="Check passed" title="Check passed">
        <CircleCheck size={14} aria-hidden="true" />
        <span className="sr-only">Check passed</span>
      </span>
    );
  }
  return <span className={`run-status-pill is-${props.tone}`}>{props.label}</span>;
}

function LiveCheckOutput(props: { output: string }): ReactElement {
  const outputRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const element = outputRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [props.output]);
  return (
    <div className="delivery-check-live" role="log" aria-live="polite">
      <div className="delivery-check-live-heading"><small><span aria-hidden="true" />Live output</small><span>Auto-scrolling</span></div>
      <pre ref={outputRef}>{props.output || "Waiting for output…"}</pre>
    </div>
  );
}

function DeliveryCheckElapsed(props: { startedAt: number }): ReactElement {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [props.startedAt]);

  const elapsedMilliseconds = Math.max(0, now - props.startedAt);
  return (
    <time className="delivery-check-elapsed" dateTime={`PT${Math.floor(elapsedMilliseconds / 1_000)}S`} aria-live="off">
      <small>Running for</small>
      <strong>{formatElapsedDuration(elapsedMilliseconds)}</strong>
    </time>
  );
}

function formatElapsedDuration(milliseconds: number): string {
  const totalSeconds = Math.floor(milliseconds / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(minutes / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function formatCheckTimeout(timeoutMs: number): string {
  const seconds = timeoutMs / 1_000;
  return `${seconds}s timeout`;
}

function RunHistory(props: {
  open: boolean;
  runs: AgentRun[];
  liveSessions: readonly LiveAgentSession[];
  reviewEndAt: string | null;
  busy: boolean;
  focusedRunId: string | null;
  terminalTask: boolean;
  canAcceptDelivery: boolean;
  runInsights?: Record<string, AgentRunConversationInsight>;
  onRetry(runId: string): void;
  onStop(runId: string): void;
  onOpenRun(runId: string): void;
}): ReactElement | null {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [fetchedInsights, setFetchedInsights] = useState<Record<string, AgentRunConversationInsight>>({});
  const [now, setNow] = useState(() => Date.now());
  const selectedRun = props.runs.find((run) => run.id === selectedRunId) ?? props.runs.at(-1) ?? null;
  const insights = props.runInsights ?? fetchedInsights;
  const liveRunIds = props.runs.filter((run) => hasLiveRun(props.liveSessions, run.id) && isAgentRunInProgress(run.status)).map((run) => run.id);
  const runKey = props.runs.map((run) => run.id).join(",");

  useEffect(() => {
    const focusedRun = props.focusedRunId
      ? props.runs.find((run) => run.id === props.focusedRunId)
      : null;
    if (focusedRun) {
      setSelectedRunId(focusedRun.id);
      return;
    }
    if (selectedRun) setSelectedRunId(selectedRun.id);
  }, [props.focusedRunId, selectedRun?.id]);

  useEffect(() => {
    if (liveRunIds.length === 0) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [liveRunIds.join(",")]);

  useEffect(() => {
    if (props.runInsights || !props.open || props.runs.length === 0) return;
    const api = window.ctxDesktop;
    if (!api) return;
    let cancelled = false;
    const load = async () => {
      const entries = await Promise.all(props.runs.map(async (run) => {
        try {
          return [run.id, await api.inspectAgentRunConversation(run.id)] as const;
        } catch {
          return [run.id, null] as const;
        }
      }));
      if (cancelled) return;
      setFetchedInsights(Object.fromEntries(entries.filter((entry): entry is readonly [string, AgentRunConversationInsight] => entry[1] !== null)));
    };
    void load();
    const timer = liveRunIds.length > 0 ? window.setInterval(() => void load(), 2_500) : undefined;
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [props.open, props.runInsights, runKey, liveRunIds.join(",")]);

  const selectedRunIsLive = selectedRun ? liveRunIds.includes(selectedRun.id) : false;
  const heading = runSectionHeading(props.runs.length, selectedRun, selectedRunIsLive);
  const selectedInsight = selectedRun ? insights[selectedRun.id] ?? null : null;
  const selectedPresentation = selectedRun ? runStatusPresentation(selectedRun.status, selectedRun.lane) : null;
  const SelectedStatusIcon = selectedPresentation?.Icon;
  const selectedDuration = selectedRun ? runDurationText(selectedRun, props.reviewEndAt, now) : null;
  const selectedRunCanAcceptDelivery = props.canAcceptDelivery && selectedRun?.lane !== "member";

  if (props.runs.length === 0) return null;

  return (
    <section className="agent-control-section run-history">
      <header>
        <span className="agent-control-section-title">
          <strong><History size={13} /> {heading}</strong>
        </span>
      </header>
      {props.runs.length > 1 ? (
        <div className="agent-run-tabs">
          {props.runs.map((run) => {
            const presentation = runStatusPresentation(run.status, run.lane);
            const duration = runDurationText(run, props.reviewEndAt, now);
            const insight = insights[run.id];
            const { Icon } = presentation;
            const live = liveRunIds.includes(run.id);
            return (
              <button key={run.id} type="button" className={run.id === selectedRun?.id ? "is-selected" : ""} aria-pressed={run.id === selectedRun?.id} title={runHistoryTabTitle(run, presentation.label, duration, insight, live)} onClick={() => setSelectedRunId(run.id)}>
                <span className={`run-status-icon is-${presentation.tone}`}><Icon size={13} className={presentation.spin ? "run-status-spin" : undefined} /></span>
                <span className="run-card-copy">
                  <strong>{runModelLabel(run)}</strong>
                  <small><em className={`is-${presentation.tone}`}>{live ? "Live" : presentation.label}</em>{duration ? ` · ${duration}` : ""}{contextCaption(insight) ? ` · ${contextCaption(insight)}` : ""}</small>
                </span>
              </button>
            );
          })}
        </div>
      ) : props.runs.length === 0 ? <p className="agent-control-empty">Waiting for the first Agent run.</p> : null}
      {selectedRun && selectedPresentation && SelectedStatusIcon ? (
        <div className="run-inspector">
          <div className="run-inspector-meta">
            <span className={`run-status-pill is-${selectedPresentation.tone}`}><SelectedStatusIcon size={12} className={selectedPresentation.spin ? "run-status-spin" : undefined} />{selectedRunIsLive ? "Live" : selectedPresentation.label}</span>
            <small>{formatRunClock(selectedRun.startedAt)}{selectedDuration ? ` · ${selectedDuration}` : ""}</small>
            <RunContextMeter insight={selectedInsight} live={selectedRunIsLive} />
          </div>
          <dl className="run-inspector-facts">
            <div><dt>Model</dt><dd title={runTargetLabel(selectedRun)}>{runTargetLabel(selectedRun)}</dd></div>
            <div><dt>Access</dt><dd className="run-access-value">{selectedRun.effectiveAccessMode.replaceAll("_", " ")}</dd></div>
          </dl>
          {selectedRun.issue ? <p className="agent-form-issue">{selectedRun.issue}</p> : null}
          {!props.terminalTask && isParkedRunStatus(selectedRun.status) ? <p className="run-failure-guidance">{failedRunGuidance(selectedRun.issue, selectedRunCanAcceptDelivery)}</p> : null}
          <div className="run-inspector-actions">
            <button className="button-secondary run-open-conversation" type="button" onClick={() => props.onOpenRun(selectedRun.id)}><MessagesSquare size={14} />View in conversation</button>
            <button
              className="button-secondary"
              type="button"
              title={selectedInsight?.conversationPath ?? selectedInsight?.eventsPath ?? "Open the stored conversation for this run"}
              disabled={!window.ctxDesktop}
              onClick={() => void window.ctxDesktop?.revealAgentRunConversation(selectedRun.id)}
            >
              <FolderOpen size={14} />Open conversation data
            </button>
            {!props.terminalTask && selectedRun.lane !== "direct" && isParkedRunStatus(selectedRun.status) ? <button className="button-secondary" type="button" disabled={props.busy} onClick={() => props.onRetry(selectedRun.id)}><RotateCcw size={14} />Retry run</button> : null}
            {!props.terminalTask && selectedRunIsLive ? <button className="button-quiet is-danger run-stop-button" type="button" title="Stop this run and release the Agent session" disabled={props.busy} onClick={() => props.onStop(selectedRun.id)}><CircleStop size={16} />Stop run</button> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** Side chats live in the same history area as main runs: one place per task
 * that lists what this task has done. Each row carries its own state so the
 * rows never borrow the main-run inspector semantics (retry, delivery, …). */
function SideChatRunList(props: {
  runs: AgentRun[];
  liveSessions: readonly LiveAgentSession[];
  snippets?: Record<string, string | null>;
  agentColorById: Map<string, string>;
  busy: boolean;
  onOpenSideChat(runId: string): void;
  onStop(runId: string): void;
  onSendToMain?(runId: string): void;
}): ReactElement {
  return (
    <section className="agent-control-section run-history side-chat-history" aria-label="Side chats">
      <header>
        <span className="agent-control-section-title">
          <strong><MessagesSquare size={13} /> Side chats ({props.runs.length})</strong>
          <small>Read-only advice; only what you forward reaches the main Agent.</small>
        </span>
      </header>
      <div className="side-chat-history-list">
        {props.runs.map((run) => {
          const live = hasLiveRun(props.liveSessions, run.id);
          const ui = sideChatUiState(run.status, live);
          const presentation = sideChatRowPresentation(run.status, live);
          const sent = run.status === "completed";
          const snippet = props.snippets?.[run.id] ?? null;
          const color = props.agentColorById.get(run.agent.agentId) ?? "#8a8f98";
          const openLabel = run.status === "stale" ? "View" : "Open";
          const sendToMain = props.onSendToMain;
          return (
            <div className="side-chat-history-row" key={run.id}>
              <div className="side-chat-history-copy">
                <span className="side-chat-history-head">
                  <i style={{ background: color }} aria-hidden="true" />
                  <strong>{run.agent.name}</strong>
                  <small>{formatRunClock(run.startedAt)}</small>
                </span>
                <small className="side-chat-history-snippet">{snippet || "—"}</small>
              </div>
              <span className="side-chat-history-status">{presentation.label}</span>
              <span className="side-chat-history-actions">
                <button className="button-quiet" type="button" disabled={props.busy} onClick={() => props.onOpenSideChat(run.id)}>{openLabel}</button>
                {ui.canEnd ? (
                  <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={() => props.onStop(run.id)}>End</button>
                ) : null}
                {!sent && run.status !== "stale" && ui.canSendToMain && sendToMain ? (
                  <button className="button-quiet" type="button" disabled={props.busy} onClick={() => sendToMain(run.id)}>Send to main</button>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function runSectionHeading(  runCount: number,
  selectedRun: AgentRun | null,
  selectedRunIsLive: boolean,
): string {
  if (selectedRunIsLive && selectedRun) return "Current run";
  if (runCount > 1) return `Runs (${runCount})`;
  if (selectedRun && isParkedRunStatus(selectedRun.status)) return "Run needs attention";
  return "Run details";
}

function RunContextMeter(props: { insight: AgentRunConversationInsight | null; live: boolean }): ReactElement {
  const used = props.insight?.usedTokens ?? null;
  const windowTokens = props.insight?.windowTokens ?? null;
  const percent = used !== null && windowTokens && windowTokens > 0 ? Math.min(100, Math.round((used / windowTokens) * 100)) : null;
  const tone = percent === null ? "unknown" : percent >= 92 ? "critical" : percent >= 80 ? "high" : "ok";
  const detail = contextDetail(props.insight);
  return (
    <span
      className={`run-context-meter is-${tone}${props.live ? " is-live" : ""}`}
      role="img"
      aria-label={`${props.live ? "Current run context" : "Run context"}: ${detail}`}
      title={detail}
    >
      <svg className="run-context-ring" viewBox="0 0 24 24" aria-hidden="true">
        <circle className="run-context-ring-track" cx="12" cy="12" r="9" pathLength="100" />
        <circle
          className={`run-context-ring-fill is-${tone}`}
          cx="12"
          cy="12"
          r="9"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={percent === null ? 100 : 100 - percent}
        />
      </svg>
      <span className="run-context-ring-label" aria-hidden="true">{percent === null ? "—" : `${percent}%`}</span>
    </span>
  );
}

function runTargetLabel(run: AgentRun): string {
  const runtime = run.runtimeTarget.runtimeId === "codex"
    ? "Codex"
    : run.runtimeTarget.runtimeId === "pi"
      ? "Pi"
      : run.runtimeTarget.runtimeId === "omp"
        ? "Oh My Pi"
        : run.runtimeTarget.runtimeId === "dsh"
          ? "DeepSeek Harness"
          : run.runtimeTarget.runtimeId === "agy"
            ? "Antigravity"
            : "OpenCode";
  const model = run.runtimeTarget.model?.modelId;
  const reasoning = run.runtimeTarget.reasoningEffort ? `${run.runtimeTarget.reasoningEffort} reasoning` : null;
  return [runtime, model, reasoning].filter(Boolean).join(" · ");
}

function taskStatusPresentation(status: TaskRecord["status"]): { label: string; tone: "idle" | "working" | "attention" | "complete" } {
  if (["running", "checking"].includes(status)) return { label: status === "checking" ? "Checking" : "Working", tone: "working" };
  if (["needs_permission", "needs_input", "needs_attention", "delivery_review"].includes(status)) return { label: status === "delivery_review" ? "Ready to finish" : status === "needs_input" ? "Waiting for your answer" : "Needs attention", tone: "attention" };
  if (["accepted", "abandoned"].includes(status)) return { label: status === "accepted" ? "Finished" : "Abandoned", tone: "complete" };
  return { label: "Ready", tone: "idle" };
}

type RunStatusTone = "working" | "success" | "danger" | "warning" | "muted";

function runStatusPresentation(status: AgentRunStatus, lane: AgentRun["lane"] = "main"): { label: string; tone: RunStatusTone; spin: boolean; Icon: LucideIcon } {
  switch (status) {
    case "pending": return { label: "Pending", tone: "muted", spin: false, Icon: Hourglass };
    case "starting": return { label: "Starting", tone: "working", spin: true, Icon: LoaderCircle };
    case "running": return { label: "Working", tone: "working", spin: true, Icon: LoaderCircle };
    case "checking": return { label: "Checking", tone: "working", spin: true, Icon: LoaderCircle };
    case "needs_permission": return { label: "Needs permission", tone: "warning", spin: false, Icon: KeyRound };
    case "needs_input": return { label: "Waiting for input", tone: "warning", spin: false, Icon: MessageCircleQuestionMark };
    case "idle": return { label: "Idle", tone: "muted", spin: false, Icon: Clock3 };
    case "completed": return { label: lane === "member" ? "Returned to leader" : "Completed", tone: "success", spin: false, Icon: CircleCheck };
    case "failed": return { label: "Failed", tone: "danger", spin: false, Icon: CircleX };
    case "stopped": return { label: "Stopped", tone: "muted", spin: false, Icon: CircleStop };
    case "stale": return { label: "Stale", tone: "warning", spin: false, Icon: TriangleAlert };
    case "needs_attention": return { label: "Needs attention", tone: "warning", spin: false, Icon: ShieldAlert };
  }
}

function runModelLabel(run: AgentRun): string {
  const model = run.runtimeTarget.model?.modelId ?? runTargetLabel(run);
  return run.lane === "member" ? `${run.agent.name} · member` : model;
}

function runHistoryTabTitle(
  run: AgentRun,
  status: string,
  duration: string | null,
  insight: AgentRunConversationInsight | undefined,
  live: boolean,
): string {
  return [runModelLabel(run), live ? "live" : status, duration, contextCaption(insight)].filter(Boolean).join(" · ");
}

function runDurationText(run: AgentRun, reviewEndAt: string | null, now = Date.now()): string | null {
  if (!run.startedAt) return null;
  const boundedEnd = run.completedAt ?? (["idle", "checking"].includes(run.status) ? reviewEndAt : null);
  const end = boundedEnd ? Date.parse(boundedEnd) : now;
  const seconds = Math.max(0, Math.round((end - Date.parse(run.startedAt)) / 1_000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}m${remainder ? ` ${remainder}s` : ""}` : `${remainder}s`;
}

function formatRunClock(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function contextCaption(insight: AgentRunConversationInsight | null | undefined): string | null {
  if (!insight) return null;
  if (insight.usedTokens !== null && insight.windowTokens && insight.windowTokens > 0) {
    return `${Math.min(100, Math.round((insight.usedTokens / insight.windowTokens) * 100))}%`;
  }
  if (insight.usedTokens !== null) return formatTokenCount(insight.usedTokens);
  return null;
}

function contextDetail(insight: AgentRunConversationInsight | null): string {
  if (!insight || insight.usedTokens === null) return "Not reported";
  if (insight.windowTokens && insight.windowTokens > 0) {
    const percent = Math.min(100, Math.round((insight.usedTokens / insight.windowTokens) * 100));
    return `${formatTokenCount(insight.usedTokens)} / ${formatTokenCount(insight.windowTokens)} · ${percent}%`;
  }
  return formatTokenCount(insight.usedTokens);
}

function formatTokenCount(tokens: number): string {
  if (tokens < 1_000) return String(Math.round(tokens));
  if (tokens < 10_000) return `${Math.round(tokens / 100) / 10}k`;
  return `${Math.round(tokens / 1_000)}k`;
}

function canAbandonTask(status: TaskRecord["status"]): boolean {
  return status !== "accepted" && status !== "abandoned";
}

function isParkedRunStatus(status: AgentRunStatus): boolean {
  return ["failed", "stopped", "stale", "needs_attention"].includes(status);
}

function failedRunGuidance(issue: string | null, canAcceptDelivery = false): string {
  if (issue && isTransportFailure(issue)) {
    return canAcceptDelivery
      ? "This looks like a provider or channel failure. You can still accept delivery if the work is done, or retry, switch the model, or abandon."
      : "This looks like a provider or channel failure. Retry, switch the model in the composer, or abandon the task.";
  }
  return canAcceptDelivery
    ? "This run failed. You can still accept delivery if the work is done, or send a follow-up, retry, or abandon."
    : "This run failed. Send a follow-up, retry, or abandon the task.";
}

export function DeleteTaskControl(props: {
  busy: boolean;
  confirming?: boolean | undefined;
  onDelete(): void;
}): ReactElement {
  const [internalConfirming, setInternalConfirming] = useState(false);
  const confirming = props.confirming ?? internalConfirming;
  if (!confirming) {
    return (
      <button
        className="button-quiet is-danger run-abandon-button"
        type="button"
        title="Delete this unstarted todo task"
        disabled={props.busy}
        onClick={() => setInternalConfirming(true)}
      >
        <Trash2 size={14} />
        Delete task
      </button>
    );
  }
  return (
    <div className="abandon-confirm">
      <p>Delete this unstarted todo task. The worktree will be removed.</p>
      <div>
        <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={props.onDelete}>Confirm delete</button>
        <button className="button-quiet" type="button" disabled={props.busy} onClick={() => setInternalConfirming(false)}>Keep task</button>
      </div>
    </div>
  );
}

function AbandonTaskControl(props: { busy: boolean; onAbandon(): void }): ReactElement {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button
        className="button-quiet is-danger run-abandon-button"
        type="button"
        title="Stop this task without delivering"
        disabled={props.busy}
        onClick={() => setConfirming(true)}
      >
        <Ban size={14} />
        Abandon task
      </button>
    );
  }
  return (
    <div className="abandon-confirm">
      <p>Stop this task without delivering. The worktree stays as-is. You cannot restart it.</p>
      <div>
        <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={props.onAbandon}>Confirm abandon</button>
        <button className="button-quiet" type="button" disabled={props.busy} onClick={() => setConfirming(false)}>Keep task</button>
      </div>
    </div>
  );
}
