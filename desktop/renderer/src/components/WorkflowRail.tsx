import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  ArrowRightLeft,
  Ban,
  Bot,
  Check,
  ChevronRight,
  CircleCheck,
  CircleStop,
  CircleX,
  Clock3,
  History,
  Hourglass,
  KeyRound,
  LoaderCircle,
  MessageCircleQuestionMark,
  MessagesSquare,
  RotateCcw,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type {
  AgentDefinition,
  AgentRun,
  AgentRunStatus,
  DeliveryReview,
  RuntimeInventory,
  RuntimeTarget,
  TaskRecord,
  WorkflowDefinition,
  WorkflowRun,
} from "../../../shared/ipc.js";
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
  deliveryReview: DeliveryReview | null;
  busy: boolean;
  canResolveDelivery: boolean;
  runtimeInventory: RuntimeInventory | null;
  open: boolean;
  onOpenChange(open: boolean): void;
  onStartSideReview(agentId: string, question: string, runtimeTarget: RuntimeTarget): void;
  onCreateHandoffTask(agentId: string, note: string, runtimeTarget: RuntimeTarget): void;
  onOpenSideReview(runId: string): void;
  onSelectLinkedTask(taskId: string): void;
  onStartWorkflow(workflowId: string): void;
  onGate(decision: "approve" | "reject" | "retry", targetStepId?: string): void;
  onRetry(runId: string): void;
  onStop(runId: string): void;
  onAbandon(): void;
  onVerifyImpact(claimId: string): void;
  onFinish(): void;
}

export function AgentControlPanel(props: AgentControlPanelProps): ReactElement {
  const panelRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(panelRef);
  const availableAgents = props.agents.filter((agent) => agent.status === "active" && agent.id !== props.task.ownerAgentId);
  const [actionAgentId, setActionAgentId] = useState(availableAgents[0]?.id ?? "");
  const [actionForm, setActionForm] = useState<null | "side" | "handoff">(null);
  const [actionQuestion, setActionQuestion] = useState("");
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
  const latestMainRun = props.runs.filter((run) => run.lane !== "side").at(-1) ?? null;
  const mainInactive = ["ready_to_run", "needs_attention", "delivery_review"].includes(props.task.status);
  const failedExit = latestMainRun != null && isParkedRunStatus(latestMainRun.status);
  const showLeaveTask = canAbandonTask(props.task.status)
    && props.task.status !== "delivery_review"
    && !failedExit;

  useEffect(() => {
    if (!availableAgents.some((agent) => agent.id === actionAgentId)) setActionAgentId(availableAgents[0]?.id ?? "");
  }, [actionAgentId, availableAgents]);
  useEffect(() => {
    if (!activeWorkflows.some((workflow) => workflow.id === actionWorkflowId)) setActionWorkflowId(activeWorkflows[0]?.id ?? "");
  }, [actionWorkflowId, activeWorkflows]);
  useEffect(() => {
    if (!mainInactive) setActionForm(null);
  }, [mainInactive]);
  useEffect(() => {
    if (panelRef.current && panelRef.current.open !== props.open) panelRef.current.open = props.open;
  }, [props.open]);

  const status = taskStatusPresentation(props.task.status);
  const actionUnavailableCopy = props.task.status === "accepted"
    ? "This task is complete. Start a new task to involve another Agent."
    : props.task.status === "abandoned"
      ? "This task is abandoned. Start a new task to involve another Agent."
      : !mainInactive
        ? "Agent actions become available when the current run is idle."
        : null;
  const actionConfiguration = actionForm && actionAgent ? (
    <form
      id={`agent-action-${actionForm}-form`}
      className="agent-action-form"
      aria-label={actionForm === "side" ? "Configure side review" : "Configure handoff"}
      onSubmit={(event) => {
        event.preventDefault();
        if (props.busy || !mainInactive || actionCatalog.state !== "ready") return;
        if (actionForm === "side") {
          if (!actionQuestion.trim()) return;
          props.onStartSideReview(actionAgent.id, actionQuestion.trim(), actionRuntimeTarget);
          setActionQuestion("");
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
          <small>Agent role</small>
          <span className="agent-control-agent-select">
            <i style={{ background: actionAgent.color }} />
            <select
              aria-label="Agent role"
              value={actionAgent.id}
              disabled={props.busy}
              onChange={(event) => setActionAgentId(event.target.value)}
            >
              {availableAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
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
        <small>{actionForm === "side" ? "Review focus" : "Handoff note"}{actionForm === "handoff" ? <em>Optional</em> : null}</small>
        {actionForm === "side" ? (
          <textarea
            rows={3}
            required
            maxLength={4000}
            placeholder={`What should ${actionAgent.name} review?`}
            value={actionQuestion}
            onChange={(event) => setActionQuestion(event.target.value)}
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
      <button
        className="button-primary"
        type="submit"
        disabled={props.busy || !mainInactive || actionCatalog.state !== "ready" || (actionForm === "side" && !actionQuestion.trim())}
      >
        {actionForm === "side" ? "Start side review" : "Open new chat"}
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
        <header className="agent-control-heading">
          <span className="agent-control-avatar" style={{ background: props.agent?.color ?? "#5b6ee1" }}><Bot size={17} /></span>
          <span><small>Responsible Agent</small><strong>{props.agent?.name ?? props.task.ownerAgentId}</strong></span>
          <span className={`agent-control-status is-${status.tone}`}>{status.label}</span>
        </header>

        <section className="agent-control-section">
          <header>
            <span className="agent-control-section-title">
              <strong>Agent actions</strong>
              <small>Choose an action, then set the Agent and model</small>
            </span>
          </header>
          {availableAgents.length > 0 && actionAgent ? (
            <>
              <div className="agent-control-actions">
                <div className="agent-action-option">
                  <button
                    className={`agent-action${actionForm === "side" ? " is-selected" : ""}`}
                    type="button"
                    title="Get a read-only second opinion"
                    aria-expanded={actionForm === "side"}
                    aria-controls="agent-action-side-form"
                    disabled={props.busy || !mainInactive}
                    onClick={() => setActionForm(actionForm === "side" ? null : "side")}
                  >
                    <span className="agent-action-icon is-consult"><MessagesSquare size={15} /></span>
                    <span className="agent-action-copy">
                      <strong>Side review</strong>
                      <small>Get a read-only second opinion. {ownerName} stays responsible.</small>
                    </span>
                    <ChevronRight className="agent-action-chevron" size={15} />
                  </button>
                  {actionForm === "side" ? actionConfiguration : null}
                </div>
                <div className="agent-action-option">
                  <button
                    className={`agent-action${actionForm === "handoff" ? " is-selected" : ""}`}
                    type="button"
                    title="Open a new task chat from this work"
                    aria-expanded={actionForm === "handoff"}
                    aria-controls="agent-action-handoff-form"
                    disabled={props.busy || !mainInactive}
                    onClick={() => setActionForm(actionForm === "handoff" ? null : "handoff")}
                  >
                    <span className="agent-action-icon is-handoff"><ArrowRightLeft size={15} /></span>
                    <span className="agent-action-copy">
                      <strong>Hand off</strong>
                      <small>Opens a new task. This one stays open until you retry or abandon it.</small>
                    </span>
                    <ChevronRight className="agent-action-chevron" size={15} />
                  </button>
                  {actionForm === "handoff" ? actionConfiguration : null}
                </div>
              </div>
              {actionUnavailableCopy ? <p className="agent-action-availability">{actionUnavailableCopy}</p> : null}
              {latestSideRun ? (
                <button className="agent-control-chip is-review" type="button" onClick={() => props.onOpenSideReview(latestSideRun.id)}>
                  <MessagesSquare size={12} />
                  Side review · {latestSideRun.status.replaceAll("_", " ")}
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
                <small>Optional playbook</small>
                {activeWorkflows.length > 1 ? (
                  <select aria-label="Playbook" value={activeWorkflow.id} onChange={(event) => setActionWorkflowId(event.target.value)}>
                    {activeWorkflows.map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}
                  </select>
                ) : <strong>{activeWorkflow.name}</strong>}
                <em>Runs a repeatable sequence with review gates.</em>
              </span>
              <button className="button-secondary" type="button" disabled={props.busy || !["ready_to_run", "needs_attention", "delivery_review"].includes(props.task.status)} onClick={() => props.onStartWorkflow(activeWorkflow.id)}>Run playbook</button>
            </div>
          ) : null}
        </section>

        {props.deliveryReview || ["accepted", "abandoned"].includes(props.task.status) ? (
          <DeliveryControl
            task={props.task}
            review={props.deliveryReview}
            busy={props.busy}
            canResolve={props.canResolveDelivery}
            onVerifyImpact={props.onVerifyImpact}
            onFinish={props.onFinish}
            onAbandon={props.onAbandon}
          />
        ) : null}

        <RunHistory
          workflow={props.workflow}
          runs={props.runs.filter((run) => run.lane !== "side")}
          reviewEndAt={props.deliveryReview?.createdAt ?? null}
          busy={props.busy}
          terminalTask={["accepted", "abandoned"].includes(props.task.status)}
          canAcceptDelivery={props.task.status === "delivery_review"}
          onGate={props.onGate}
          onRetry={props.onRetry}
          onStop={props.onStop}
          onAbandon={props.onAbandon}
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
  busy: boolean;
  canResolve: boolean;
  onVerifyImpact(claimId: string): void;
  onFinish(): void;
  onAbandon(): void;
}): ReactElement {
  if (props.task.status === "accepted") {
    return <section className="agent-control-section delivery-control is-complete"><header><span className="agent-control-section-title"><strong><CircleCheck size={15} /> Task complete</strong><small>The worktree remains available locally.</small></span></header></section>;
  }
  if (props.task.status === "abandoned") {
    return <section className="agent-control-section delivery-control is-stopped"><header><span className="agent-control-section-title"><strong><ShieldAlert size={15} /> Task abandoned</strong><small>The worktree was left untouched.</small></span></header></section>;
  }
  if (!props.review) {
    return (
      <section className="agent-control-section delivery-control">
        <header><span className="agent-control-section-title"><strong>Delivery review</strong><small>Preparing a change and Context check…</small></span></header>
        <AbandonTaskControl busy={props.busy} onAbandon={props.onAbandon} />
      </section>
    );
  }
  const noChanges = props.review.changedFiles.length === 0 && props.review.impacts.length === 0;
  return (
    <section className="agent-control-section delivery-control">
      <header>
        <span className="agent-control-section-title">
          <strong>{props.review.impacts.length > 0 ? "Context review needed" : "Delivery ready"}</strong>
          <small>{noChanges ? "No project changes" : `${props.review.changedFiles.length} files · ${props.review.impacts.length} Context impacts`}</small>
        </span>
      </header>
      <p className="delivery-control-explainer">Review the summary, then accept to mark the task complete and release the Agent session.</p>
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
      <div className="agent-control-finish">
        <button className="button-primary" type="button" onClick={props.onFinish} disabled={props.busy || !props.canResolve || !props.review.canAccept}>Accept delivery</button>
        <small>{props.review.canAccept ? "This is the final human confirmation." : "Resolve blocking Context impacts or send a follow-up first."}</small>
      </div>
      <AbandonTaskControl busy={props.busy} onAbandon={props.onAbandon} />
    </section>
  );
}

function RunHistory(props: {
  workflow: WorkflowRun | null;
  runs: AgentRun[];
  reviewEndAt: string | null;
  busy: boolean;
  terminalTask: boolean;
  canAcceptDelivery: boolean;
  onGate(decision: "approve" | "reject" | "retry", targetStepId?: string): void;
  onRetry(runId: string): void;
  onStop(runId: string): void;
  onAbandon(): void;
}): ReactElement {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const selectedRun = props.runs.find((run) => run.id === selectedRunId) ?? props.runs.at(-1) ?? null;

  useEffect(() => {
    if (!selectedRun) return;
    setSelectedRunId(selectedRun.id);
  }, [selectedRun?.id]);

  const gate = props.workflow?.definitionSnapshot.steps[props.workflow.currentStepIndex];
  const retryTarget = props.workflow?.definitionSnapshot.steps.find((step) => step.kind === "agent" && step.purpose === "implement");

  return (
    <section className="agent-control-section run-history">
      <header>
        <span className="agent-control-section-title">
          <strong><History size={13} /> Run history</strong>
          <small>{props.runs.length > 0 ? `${props.runs.length} attempt${props.runs.length === 1 ? "" : "s"} · select one to inspect` : "Each Agent attempt appears here"}</small>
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
      {props.runs.length > 0 ? (
        <div className="agent-run-tabs">
          {props.runs.map((run) => {
            const presentation = runStatusPresentation(run.status);
            const duration = runDurationText(run, props.reviewEndAt);
            const { Icon } = presentation;
            return (
              <button key={run.id} type="button" className={run.id === selectedRun?.id ? "is-selected" : ""} title={`${run.agent.name} · attempt ${run.attempt} · ${presentation.label}`} onClick={() => setSelectedRunId(run.id)}>
                <span className={`run-status-icon is-${presentation.tone}`}><Icon size={13} className={presentation.spin ? "run-status-spin" : undefined} /></span>
                <span className="run-card-copy">
                  <strong>{run.agent.name}</strong>
                  <small>{runPurposeLabel(run.purpose)} · <em className={`is-${presentation.tone}`}>{presentation.label}</em>{duration ? ` · ${duration}` : ""}</small>
                </span>
              </button>
            );
          })}
        </div>
      ) : <p className="agent-control-empty">No Agent runs yet.</p>}
      {selectedRun ? (
        <div className="run-inspector">
          {(() => {
            const presentation = runStatusPresentation(selectedRun.status);
            const duration = runDurationText(selectedRun, props.reviewEndAt);
            const { Icon } = presentation;
            return (
              <div className="run-inspector-meta">
                <span className={`run-status-pill is-${presentation.tone}`}><Icon size={12} className={presentation.spin ? "run-status-spin" : undefined} />{presentation.label}</span>
                <small>attempt {selectedRun.attempt} · {runPurposeLabel(selectedRun.purpose)}{duration ? ` · ${duration}` : ""}</small>
              </div>
            );
          })()}
          {selectedRun.issue ? <p className="agent-form-issue">{selectedRun.issue}</p> : null}
          {!props.terminalTask && (isParkedRunStatus(selectedRun.status) || (props.workflow?.status === "needs_attention" && selectedRun.status === "completed")) ? <p className="run-failure-guidance">{failedRunGuidance(selectedRun.issue, props.canAcceptDelivery)}</p> : null}
          <div className="run-inspector-actions">
            {!props.terminalTask && (isParkedRunStatus(selectedRun.status) || (props.workflow?.status === "needs_attention" && selectedRun.status === "completed")) ? <button className="button-secondary" type="button" disabled={props.busy} onClick={() => props.onRetry(selectedRun.id)}><RotateCcw size={14} />Retry run</button> : null}
            {!props.terminalTask && isParkedRunStatus(selectedRun.status) ? <AbandonTaskControl key={selectedRun.id} busy={props.busy} onAbandon={props.onAbandon} /> : null}
            {!props.terminalTask && ["pending", "starting", "running", "needs_permission", "needs_input", "idle", "checking"].includes(selectedRun.status) ? <button className="button-quiet is-danger run-stop-button" type="button" title="Stop this attempt and release the Agent session" disabled={props.busy} onClick={() => props.onStop(selectedRun.id)}><CircleStop size={16} />Stop run</button> : null}
          </div>
        </div>
      ) : null}
      {props.workflow?.status === "waiting_human" && gate?.kind === "human_gate" ? (
        <div className="workflow-gate"><strong>{gate.label}</strong><p>{props.workflow.issue}</p><div><button className="button-primary" type="button" disabled={props.busy} onClick={() => props.onGate("approve")}>{gate.action === "accept_delivery" ? "Accept delivery" : "Approve gate"}</button>{retryTarget ? <button className="button-secondary" type="button" disabled={props.busy} onClick={() => props.onGate("retry", retryTarget.id)}>Return to {retryTarget.label}</button> : null}<button className="button-quiet" type="button" disabled={props.busy} onClick={() => props.onGate("reject")}>Needs attention</button></div></div>
      ) : null}
    </section>
  );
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

function runPurposeLabel(purpose: AgentRun["purpose"]): string {
  if (purpose === "custom") return "Ad hoc";
  return purpose.charAt(0).toUpperCase() + purpose.slice(1);
}

function runDurationText(run: AgentRun, reviewEndAt: string | null): string | null {
  if (!run.startedAt) return null;
  const boundedEnd = run.completedAt ?? (["idle", "checking"].includes(run.status) ? reviewEndAt : null);
  const end = boundedEnd ? Date.parse(boundedEnd) : Date.now();
  const seconds = Math.max(0, Math.round((end - Date.parse(run.startedAt)) / 1_000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}m${remainder ? ` ${remainder}s` : ""}` : `${remainder}s`;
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
    ? "This attempt failed. You can still accept delivery if the work is done, or send a follow-up, retry, or abandon."
    : "This attempt failed. Send a follow-up, retry, or abandon the task.";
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
