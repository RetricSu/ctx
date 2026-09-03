import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  ArrowRightLeft,
  Ban,
  Bot,
  Check,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  Clipboard,
  Clock3,
  FolderOpen,
  History,
  Hourglass,
  KeyRound,
  LoaderCircle,
  MessageCircleQuestionMark,
  MessagesSquare,
  RotateCcw,
  ShieldAlert,
  SquareTerminal,
  TriangleAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type {
  AgentDefinition,
  AgentRun,
  AgentRunConversationInsight,
  AgentRunStatus,
  CheckResult,
  DeliveryReview,
  LiveAgentSession,
  RuntimeInventory,
  RuntimeTarget,
  TaskRecord,
  WorkflowDefinition,
  WorkflowRun,
} from "../../../shared/ipc.js";
import { hasLiveRun, hasLiveSideSession, isAgentRunInProgress } from "../../../shared/ipc.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import { ImpactCard, isTransportFailure } from "./Conversation.js";
import { RuntimeTargetPicker, useRuntimeModelCatalog } from "./RuntimeTargetPicker.js";

interface AgentControlPanelProps {
  task: TaskRecord;
  agent: AgentDefinition | null;
  agents: AgentDefinition[];
  workflows: WorkflowDefinition[];
  workflow: WorkflowRun | null;
  runs: AgentRun[];
  liveSessions: readonly LiveAgentSession[];
  deliveryReview: DeliveryReview | null;
  liveDeliveryCheck: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
  busy: boolean;
  deliveryAccepting: boolean;
  canResolveDelivery: boolean;
  runtimeInventory: RuntimeInventory | null;
  open: boolean;
  focusedRunId: string | null;
  runInsights?: Record<string, AgentRunConversationInsight>;
  onOpenChange(open: boolean): void;
  onStartSideChat(agentId: string, message: string, runtimeTarget: RuntimeTarget): void;
  onCreateHandoffTask(agentId: string, note: string, runtimeTarget: RuntimeTarget): void;
  onOpenSideChat(runId: string): void;
  onOpenRun(runId: string): void;
  onSelectLinkedTask(taskId: string): void;
  onStartWorkflow(workflowId: string): void;
  onGate(decision: "approve" | "reject" | "retry", targetStepId?: string): void;
  onRetry(runId: string): void;
  onStop(runId: string): void;
  onAbandon(): void;
  onVerifyImpact(claimId: string): void;
  onFinish(): void;
  onRerunReview(): void;
  onSendDeliveryFeedback(message: string): void;
}

export function AgentControlPanel(props: AgentControlPanelProps): ReactElement {
  const panelRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(panelRef);
  const availableAgents = props.agents.filter((agent) => agent.status === "active");
  const defaultSideAgent = availableAgents.find((agent) => agent.id !== props.task.ownerAgentId) ?? availableAgents[0] ?? null;
  const [actionAgentId, setActionAgentId] = useState(defaultSideAgent?.id ?? "");
  const [actionForm, setActionForm] = useState<null | "side" | "handoff">(null);
  const [sideChatMessage, setSideChatMessage] = useState("");
  const [actionNote, setActionNote] = useState("");
  const [actionRuntimeTarget, setActionRuntimeTarget] = useState<RuntimeTarget>(() => props.task.runtimeTarget ?? {
    runtimeId: "opencode",
    profileId: null,
    model: null,
    reasoningEffort: null,
  });
  const actionCatalog = useRuntimeModelCatalog(props.task.repoId, actionRuntimeTarget);
  const activeWorkflows = props.workflows.filter((workflow) => workflow.status === "active");
  const [actionWorkflowId, setActionWorkflowId] = useState(activeWorkflows[0]?.id ?? "");
  const activeWorkflow = activeWorkflows.find((workflow) => workflow.id === actionWorkflowId) ?? activeWorkflows[0] ?? null;
  const actionAgent = availableAgents.find((agent) => agent.id === actionAgentId) ?? availableAgents[0] ?? null;
  const ownerName = props.agent?.name ?? "The current Agent";
  const sideRuns = props.runs.filter((run) => run.lane === "side");
  const latestSideRun = sideRuns.at(-1) ?? null;
  const sideChatActive = hasLiveSideSession(props.liveSessions, props.task.id);
  const mainInactive = ["ready_to_run", "needs_attention", "delivery_review"].includes(props.task.status);
  const showLeaveTask = canAbandonTask(props.task.status);

  useEffect(() => {
    if (!availableAgents.some((agent) => agent.id === actionAgentId)) setActionAgentId(defaultSideAgent?.id ?? "");
  }, [actionAgentId, availableAgents, defaultSideAgent]);
  useEffect(() => {
    if (!activeWorkflows.some((workflow) => workflow.id === actionWorkflowId)) setActionWorkflowId(activeWorkflows[0]?.id ?? "");
  }, [actionWorkflowId, activeWorkflows]);
  useEffect(() => {
    if (!mainInactive) setActionForm(null);
  }, [mainInactive]);
  useEffect(() => {
    if (panelRef.current && panelRef.current.open !== props.open) panelRef.current.open = props.open;
  }, [props.open]);

  const status = props.deliveryAccepting
    ? { label: "Accepting delivery", tone: "working" as const }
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
          if (!sideChatMessage.trim()) return;
          props.onStartSideChat(actionAgent.id, sideChatMessage.trim(), actionRuntimeTarget);
          setSideChatMessage("");
          setActionForm(null);
          return;
        }
        props.onCreateHandoffTask(actionAgent.id, actionNote.trim(), actionRuntimeTarget);
        setActionNote("");
        setActionForm(null);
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
              onChange={(event) => setActionAgentId(event.target.value)}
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
            disabled={props.busy || actionCatalog.state !== "ready"}
            onChange={setActionRuntimeTarget}
          />
        </div>
      </div>
      <label className="agent-action-prompt">
        <small>{actionForm === "side" ? "Opening message" : "Handoff note"}{actionForm === "handoff" ? <em>Optional</em> : null}</small>
        {actionForm === "side" ? (
          <textarea
            rows={3}
            required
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
        disabled={props.busy || !mainInactive || sideChatActive || actionCatalog.state !== "ready" || (actionForm === "side" && !sideChatMessage.trim())}
      >
        {actionForm === "side" ? "Start side chat" : "Open new chat"}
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
      <summary aria-label={`${props.agent?.name ?? "Agent"} controls, ${status.label}`} title={`${props.agent?.name ?? "Agent"} · ${status.label}`}>
        <Bot size={18} />
        <span className={`agent-control-status-dot is-${status.tone}`} />
      </summary>
      <section className="agent-control-panel" aria-label="Agent controls">
        {mainInactive ? (
          <section className="agent-control-section">
            {availableAgents.length > 0 && actionAgent ? (
              <>
                <div className="agent-control-actions">
                  <div className="agent-action-option">
                    <button
                      className={`agent-action${actionForm === "side" ? " is-selected" : ""}`}
                      type="button"
                      aria-expanded={actionForm === "side"}
                      aria-controls="agent-action-side-form"
                      disabled={props.busy || sideChatActive}
                      onClick={() => setActionForm(actionForm === "side" ? null : "side")}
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
                      disabled={props.busy}
                      onClick={() => setActionForm(actionForm === "handoff" ? null : "handoff")}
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
                </div>
                {latestSideRun ? (
                  <button className="agent-control-chip is-side" type="button" onClick={() => props.onOpenSideChat(latestSideRun.id)}>
                    <MessagesSquare size={12} />
                    Side chat · {latestSideRun.status.replaceAll("_", " ")}
                  </button>
                ) : null}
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
              </>
            ) : <p className="agent-control-empty">No other active Agent is available.</p>}
            {!props.workflow && activeWorkflow ? (
              <div className="agent-control-playbook">
                <span className="agent-control-playbook-copy">
                  <small>Playbook</small>
                  {activeWorkflows.length > 1 ? (
                    <select aria-label="Playbook" value={activeWorkflow.id} onChange={(event) => setActionWorkflowId(event.target.value)}>
                      {activeWorkflows.map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}
                    </select>
                  ) : <strong>{activeWorkflow.name}</strong>}
                </span>
                <button className="button-secondary" type="button" aria-label={`Run ${activeWorkflow.name} playbook`} disabled={props.busy} onClick={() => props.onStartWorkflow(activeWorkflow.id)}>Run</button>
              </div>
            ) : null}
          </section>
        ) : null}

        {props.deliveryReview || props.deliveryAccepting || ["accepted", "abandoned", "delivery_review"].includes(props.task.status) ? (
          <DeliveryControl
            task={props.task}
            review={props.deliveryReview}
            liveDeliveryCheck={props.liveDeliveryCheck}
            busy={props.busy}
            acceptingDelivery={props.deliveryAccepting}
            canResolve={props.canResolveDelivery}
            onVerifyImpact={props.onVerifyImpact}
            onFinish={props.onFinish}
            onRerun={props.onRerunReview}
            onSendDeliveryFeedback={props.onSendDeliveryFeedback}
          />
        ) : null}

        <RunHistory
          open={props.open}
          workflow={props.workflow}
          runs={props.runs.filter((run) => run.lane !== "side")}
          liveSessions={props.liveSessions}
          reviewEndAt={props.deliveryReview?.createdAt ?? null}
          busy={props.busy}
          deliveryAccepting={props.deliveryAccepting}
          focusedRunId={props.focusedRunId}
          terminalTask={["accepted", "abandoned"].includes(props.task.status)}
          canAcceptDelivery={props.task.status === "delivery_review"}
          {...(props.runInsights ? { runInsights: props.runInsights } : {})}
          onGate={props.onGate}
          onRetry={props.onRetry}
          onStop={props.onStop}
          onOpenRun={props.onOpenRun}
        />
        {showLeaveTask ? (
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
      </section>
    </details>
  );
}

function DeliveryControl(props: {
  task: TaskRecord;
  review: DeliveryReview | null;
  liveDeliveryCheck: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
  busy: boolean;
  acceptingDelivery: boolean;
  canResolve: boolean;
  onVerifyImpact(claimId: string): void;
  onFinish(): void;
  onRerun(): void;
  onSendDeliveryFeedback(message: string): void;
}): ReactElement {
  if (props.task.status === "accepted") {
    return (
      <section className="agent-control-section delivery-control is-complete">
        <header><span className="agent-control-section-title"><strong><CircleCheck size={15} /> Task complete</strong><small>The worktree remains available locally.</small></span></header>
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
        {props.acceptingDelivery ? <DeliveryAcceptanceProgress /> : null}
      </section>
    );
  }
  const noChanges = props.review.changedFiles.length === 0 && props.review.impacts.length === 0;
  const heading = props.acceptingDelivery
    ? "Accepting delivery"
    : props.review.canAccept
    ? "Delivery ready"
    : props.review.impacts.length > 0 ? "Context review needed" : "Delivery blocked";
  const detail = props.acceptingDelivery
    ? "Running the final acceptance steps"
    : noChanges ? "No project changes" : `${props.review.changedFiles.length} files · ${props.review.impacts.length} Context impacts`;
  return (
    <section className={`agent-control-section delivery-control${props.acceptingDelivery ? " is-running" : ""}`}>
      <DeliveryControlHeader heading={heading} detail={detail} running={props.acceptingDelivery} />
      <DeliveryCheckBlock check={props.review.check} blockers={props.review.acceptBlockers} live={props.liveDeliveryCheck} busy={props.busy} acceptingDelivery={props.acceptingDelivery} onRerun={props.onRerun} onSendDeliveryFeedback={props.onSendDeliveryFeedback} />
      {props.review.ctxDiagnostics.some((diagnostic) => diagnostic.level === "error") ? (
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
            />
          ))}
        </div>
      ) : null}
      {!props.review.canAccept && props.review.acceptBlockers.length > 0 ? (
        <ul className="delivery-blockers">
          {props.review.acceptBlockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
        </ul>
      ) : null}
      <div className="agent-control-finish">
        <button className="button-primary" type="button" onClick={props.onFinish} disabled={props.busy || !props.canResolve || !props.review.canAccept}>{props.acceptingDelivery ? "Accepting delivery…" : "Accept delivery"}</button>
      </div>
    </section>
  );
}

function DeliveryControlHeader(props: { heading: string; detail: string; running: boolean }): ReactElement {
  return (
    <header className="delivery-control-header">
      <span className="agent-control-section-title">
        {props.running ? <small className="delivery-control-kicker"><span aria-hidden="true" />CI acceptance</small> : null}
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
  const failed = check.timedOut || check.exitCode !== 0;
  const label = check.timedOut ? "Check timed out" : check.exitCode === 0 ? "Check passed" : `Check failed · exit ${check.exitCode}`;
  const output = [check.stdout, check.stderr].filter(Boolean).join("\n").trim();
  const seconds = Math.round(check.durationMs / 100) / 10;
  return (
    <div className={`delivery-check${failed ? " is-failed" : ""}`}>
      <div className="delivery-check-head">
        <span className={`run-status-pill is-${failed ? "danger" : "success"}`}>{label}</span>
        <code title={check.command}>{check.command}</code>
        <small>{seconds}s</small>
      </div>
      {output ? (
        <details className="delivery-check-output">
          <summary>Check output</summary>
          <pre>{output}</pre>
        </details>
      ) : null}
    </div>
  );
}

function DeliveryAcceptanceProgress(): ReactElement {
  return (
    <div className="delivery-check delivery-check-ci is-pending" role="status">
      <div className="delivery-check-ci-header">
        <div className="delivery-check-ci-title">
          <span className="delivery-check-ci-icon is-working"><LoaderCircle size={14} className="run-status-spin" /></span>
          <span><strong>Acceptance check</strong><small>Starting in the task worktree</small></span>
        </div>
        <span className="delivery-check-elapsed is-starting"><small>Preparing</small></span>
      </div>
      <div className="delivery-check-progress" aria-hidden="true"><span /></div>
    </div>
  );
}

function DeliveryCheckBlock(props: {
  check: CheckResult;
  blockers: string[];
  live: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
  busy: boolean;
  acceptingDelivery: boolean;
  onRerun(): void;
  onSendDeliveryFeedback(message: string): void;
}): ReactElement {
  const [autoRelay, setAutoRelay] = useState(false);
  const [copied, setCopied] = useState(false);
  const relayedCheckRef = useRef<string | null>(null);
  const check = props.check;
  const command = props.live?.command ?? check.command;
  const running = props.live !== null;
  const failed = check.timedOut || check.exitCode !== 0;
  const feedback = deliveryCheckFeedback(check, props.blockers);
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
          <DeliveryCheckElapsed startedAt={props.live!.startedAt} />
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
    return <DeliveryAcceptanceProgress />;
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
        <div className="delivery-check-head">
          <span className="run-status-pill">{running ? "Running check" : "Runs on Accept"}</span>
          <code title={command}>{command}</code>
          {running ? <small>{formatCheckTimeout(props.live!.timeoutMs)}</small> : null}
          <button className="button-quiet delivery-check-rerun" type="button" disabled={props.busy} onClick={props.onRerun}>
            <RotateCcw size={12} />
            Re-run
          </button>
        </div>
        {running ? <LiveCheckOutput output={props.live!.output} /> : null}
      </div>
    );
  }
  const label = running ? "Running check" : check.timedOut ? "Check timed out" : check.exitCode === 0 ? "Check passed" : `Check failed · exit ${check.exitCode}`;
  const output = [check.stdout, check.stderr].filter(Boolean).join("\n").trim();
  const seconds = Math.round(check.durationMs / 100) / 10;
  return (
    <div className={`delivery-check${failed && !running ? " is-failed" : ""}`}>
      <div className="delivery-check-head">
        <span className={`run-status-pill${running ? "" : ` is-${failed ? "danger" : "success"}`}`}>{label}</span>
        <code title={command}>{command}</code>
        <small>{running ? formatCheckTimeout(props.live!.timeoutMs) : `${seconds}s`}</small>
        <button className="button-quiet delivery-check-rerun" type="button" disabled={props.busy} onClick={props.onRerun}>
          <RotateCcw size={12} />
          Re-run
        </button>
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

function deliveryCheckFeedback(check: CheckResult, blockers: string[]): string {
  const status = check.timedOut ? `timed out after ${Math.round(check.durationMs / 1_000)}s` : `exited with code ${check.exitCode}`;
  const output = [check.stdout, check.stderr].filter(Boolean).join("\n").trim() || "(no output)";
  return [
    "The delivery acceptance check failed. Please inspect the task worktree, fix the issue, commit the changes, and ask me to retry the check.",
    "",
    `Command: ${check.command}`,
    `Result: ${status}`,
    blockers.length > 0 ? `Blockers: ${blockers.join(" ")}` : "",
    "",
    "Check output:",
    "```text",
    output,
    "```",
  ].filter(Boolean).join("\n");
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
  workflow: WorkflowRun | null;
  runs: AgentRun[];
  liveSessions: readonly LiveAgentSession[];
  reviewEndAt: string | null;
  busy: boolean;
  deliveryAccepting: boolean;
  focusedRunId: string | null;
  terminalTask: boolean;
  canAcceptDelivery: boolean;
  runInsights?: Record<string, AgentRunConversationInsight>;
  onGate(decision: "approve" | "reject" | "retry", targetStepId?: string): void;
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

  const gate = props.workflow?.definitionSnapshot.steps[props.workflow.currentStepIndex];
  const retryTarget = props.workflow?.definitionSnapshot.steps.find((step) => step.kind === "agent" && step.purpose === "implement");
  const selectedRunIsLive = selectedRun ? liveRunIds.includes(selectedRun.id) : false;
  const heading = runSectionHeading(props.runs.length, selectedRun, selectedRunIsLive, props.workflow !== null);
  const selectedInsight = selectedRun ? insights[selectedRun.id] ?? null : null;
  const selectedPresentation = selectedRun ? runStatusPresentation(selectedRun.status) : null;
  const SelectedStatusIcon = selectedPresentation?.Icon;
  const selectedDuration = selectedRun ? runDurationText(selectedRun, props.reviewEndAt, now) : null;

  if (!props.workflow && props.runs.length === 0) return null;

  return (
    <section className="agent-control-section run-history">
      <header>
        <span className="agent-control-section-title">
          <strong><History size={13} /> {heading}</strong>
        </span>
        {props.workflow ? <span className={`workflow-status is-${props.workflow.status}`}>{props.workflow.status.replaceAll("_", " ")}</span> : null}
      </header>
      {props.workflow ? (
        <ol className="workflow-stages">
          {props.workflow.definitionSnapshot.steps.map((step, index) => {
            const run = [...props.runs].reverse().find((candidate) => candidate.workflowRunId === props.workflow?.id && candidate.stepId === step.id);
            const state = run?.status ?? (index < props.workflow!.currentStepIndex ? "completed" : index === props.workflow!.currentStepIndex ? props.workflow!.status : "pending");
            return <li key={step.id} className={`is-${state}`}><i>{state === "completed" ? <Check size={12} /> : state === "needs_attention" || state === "failed" || state === "stale" ? <ShieldAlert size={12} /> : <Clock3 size={12} />}</i><span><strong>{step.label}</strong><small>{run ? `${run.agent.name} · ${run.status}` : step.kind.replace("_", " ")}</small></span></li>;
          })}
        </ol>
      ) : null}
      {props.runs.length > 1 ? (
        <div className="agent-run-tabs">
          {props.runs.map((run) => {
            const presentation = runStatusPresentation(run.status);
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
          </div>
          <RunContextMeter insight={selectedInsight} live={selectedRunIsLive} />
          <dl className="run-inspector-facts">
            <div><dt>Model</dt><dd title={runTargetLabel(selectedRun)}>{runTargetLabel(selectedRun)}</dd></div>
            <div><dt>Access</dt><dd className="run-access-value">{selectedRun.effectiveAccessMode.replaceAll("_", " ")}</dd></div>
          </dl>
          {selectedRun.issue ? <p className="agent-form-issue">{selectedRun.issue}</p> : null}
          {!props.terminalTask && (isParkedRunStatus(selectedRun.status) || (props.workflow?.status === "needs_attention" && selectedRun.status === "completed")) ? <p className="run-failure-guidance">{failedRunGuidance(selectedRun.issue, props.canAcceptDelivery)}</p> : null}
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
            {!props.terminalTask && (isParkedRunStatus(selectedRun.status) || (props.workflow?.status === "needs_attention" && selectedRun.status === "completed")) ? <button className="button-secondary" type="button" disabled={props.busy} onClick={() => props.onRetry(selectedRun.id)}><RotateCcw size={14} />Retry run</button> : null}
            {!props.terminalTask && selectedRunIsLive ? <button className="button-quiet is-danger run-stop-button" type="button" title="Stop this run and release the Agent session" disabled={props.busy} onClick={() => props.onStop(selectedRun.id)}><CircleStop size={16} />Stop run</button> : null}
          </div>
        </div>
      ) : null}
      {props.workflow?.status === "waiting_human" && gate?.kind === "human_gate" ? (
        <div className="workflow-gate"><strong>{gate.label}</strong><p>{props.workflow.issue}</p><div><button className="button-primary" type="button" disabled={props.busy} onClick={() => props.onGate("approve")}>{gate.action === "accept_delivery" ? (props.deliveryAccepting ? "Accepting delivery…" : "Accept delivery") : "Approve gate"}</button>{retryTarget ? <button className="button-secondary" type="button" disabled={props.busy} onClick={() => props.onGate("retry", retryTarget.id)}>Return to {retryTarget.label}</button> : null}<button className="button-quiet" type="button" disabled={props.busy} onClick={() => props.onGate("reject")}>Needs attention</button></div></div>
      ) : null}
    </section>
  );
}

function runSectionHeading(
  runCount: number,
  selectedRun: AgentRun | null,
  selectedRunIsLive: boolean,
  hasWorkflow: boolean,
): string {
  if (hasWorkflow) return runCount > 0 ? `Playbook runs (${runCount})` : "Playbook runs";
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
  return (
    <div className={`run-context-meter is-${tone}${props.live ? " is-live" : ""}`} aria-label={props.live ? "Current run context" : "Run context"}>
      <span className="run-context-copy">
        <small>{props.live ? "Context now" : "Context"}</small>
        <strong>{contextDetail(props.insight)}</strong>
      </span>
      <div className="run-context-track" aria-hidden="true">
        <span className={`run-context-fill is-${tone}`} style={{ width: `${percent ?? 0}%` }} />
      </div>
    </div>
  );
}

function runTargetLabel(run: AgentRun): string {
  const runtime = run.runtimeTarget.runtimeId === "codex"
    ? "Codex"
    : run.runtimeTarget.runtimeId === "pi"
      ? "Pi"
      : run.runtimeTarget.runtimeId === "dsh"
        ? "DeepSeek Harness"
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

function runStatusPresentation(status: AgentRunStatus): { label: string; tone: RunStatusTone; spin: boolean; Icon: LucideIcon } {
  switch (status) {
    case "pending": return { label: "Pending", tone: "muted", spin: false, Icon: Hourglass };
    case "starting": return { label: "Starting", tone: "working", spin: true, Icon: LoaderCircle };
    case "running": return { label: "Working", tone: "working", spin: true, Icon: LoaderCircle };
    case "checking": return { label: "Checking", tone: "working", spin: true, Icon: LoaderCircle };
    case "needs_permission": return { label: "Needs permission", tone: "warning", spin: false, Icon: KeyRound };
    case "needs_input": return { label: "Waiting for input", tone: "warning", spin: false, Icon: MessageCircleQuestionMark };
    case "idle": return { label: "Idle", tone: "muted", spin: false, Icon: Clock3 };
    case "completed": return { label: "Completed", tone: "success", spin: false, Icon: CircleCheck };
    case "failed": return { label: "Failed", tone: "danger", spin: false, Icon: CircleX };
    case "stopped": return { label: "Stopped", tone: "muted", spin: false, Icon: CircleStop };
    case "stale": return { label: "Stale", tone: "warning", spin: false, Icon: TriangleAlert };
    case "needs_attention": return { label: "Needs attention", tone: "warning", spin: false, Icon: ShieldAlert };
  }
}

function runModelLabel(run: AgentRun): string {
  return run.runtimeTarget.model?.modelId ?? runTargetLabel(run);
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
