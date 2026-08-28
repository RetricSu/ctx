import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Bot, Check, CircleCheck, Clock3, RotateCcw, ShieldAlert, TriangleAlert } from "lucide-react";
import type {
  AgentDefinition,
  AgentRun,
  DeliveryReview,
  RunEventRecord,
  TaskRecord,
  WorkflowDefinition,
  WorkflowRun,
} from "../../../shared/ipc.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";
import { ImpactCard } from "./Conversation.js";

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
  open: boolean;
  onOpenChange(open: boolean): void;
  onAgentAction(agentId: string, action: "consult" | "handoff"): void;
  onStartWorkflow(workflowId: string): void;
  onGate(decision: "approve" | "reject" | "retry", targetStepId?: string): void;
  onRetry(runId: string): void;
  onStop(runId: string): void;
  onVerifyImpact(claimId: string): void;
  onFinish(): void;
}

export function AgentControlPanel(props: AgentControlPanelProps): ReactElement {
  const panelRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(panelRef);
  const availableAgents = props.agents.filter((agent) => agent.status === "active" && agent.id !== props.task.ownerAgentId);
  const [actionAgentId, setActionAgentId] = useState(availableAgents[0]?.id ?? "");
  const activeWorkflows = props.workflows.filter((workflow) => workflow.status === "active");
  const [actionWorkflowId, setActionWorkflowId] = useState(activeWorkflows[0]?.id ?? "");
  const activeWorkflow = activeWorkflows.find((workflow) => workflow.id === actionWorkflowId) ?? activeWorkflows[0] ?? null;

  useEffect(() => {
    if (!availableAgents.some((agent) => agent.id === actionAgentId)) setActionAgentId(availableAgents[0]?.id ?? "");
  }, [actionAgentId, availableAgents]);
  useEffect(() => {
    if (!activeWorkflows.some((workflow) => workflow.id === actionWorkflowId)) setActionWorkflowId(activeWorkflows[0]?.id ?? "");
  }, [actionWorkflowId, activeWorkflows]);
  useEffect(() => {
    if (panelRef.current && panelRef.current.open !== props.open) panelRef.current.open = props.open;
  }, [props.open]);

  const status = taskStatusPresentation(props.task.status);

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
          <header><strong>Actions</strong></header>
          {availableAgents.length > 0 ? (
            <div className="agent-control-target">
              <select aria-label="Agent for consultation or handoff" value={availableAgents.some((agent) => agent.id === actionAgentId) ? actionAgentId : availableAgents[0]?.id} onChange={(event) => setActionAgentId(event.target.value)}>
                {availableAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
              </select>
              <button className="button-secondary" type="button" disabled={!actionAgentId || props.busy} onClick={() => props.onAgentAction(actionAgentId, "consult")}>Ask</button>
              <button className="button-secondary" type="button" disabled={!actionAgentId || props.busy} onClick={() => props.onAgentAction(actionAgentId, "handoff")}>Hand off</button>
            </div>
          ) : <p className="agent-control-empty">No other active Agent is available.</p>}
          {!props.workflow && activeWorkflow ? (
            <div className="agent-control-playbook">
              {activeWorkflows.length > 1 ? (
                <select aria-label="Playbook" value={activeWorkflow.id} onChange={(event) => setActionWorkflowId(event.target.value)}>
                  {activeWorkflows.map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}
                </select>
              ) : <span><small>Playbook</small><strong>{activeWorkflow.name}</strong></span>}
              <button className="button-secondary" type="button" disabled={props.busy || !["ready_to_run", "needs_attention", "delivery_review"].includes(props.task.status)} onClick={() => props.onStartWorkflow(activeWorkflow.id)}>Start</button>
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
          />
        ) : null}

        <RunHistory
          workflow={props.workflow}
          runs={props.runs}
          reviewEndAt={props.deliveryReview?.createdAt ?? null}
          busy={props.busy}
          onGate={props.onGate}
          onRetry={props.onRetry}
          onStop={props.onStop}
        />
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
}): ReactElement {
  if (props.task.status === "accepted") {
    return <section className="agent-control-section delivery-control is-complete"><header><strong><CircleCheck size={15} /> Task finished</strong><small>The worktree remains available locally.</small></header></section>;
  }
  if (props.task.status === "abandoned") {
    return <section className="agent-control-section delivery-control is-stopped"><header><strong><ShieldAlert size={15} /> Task stopped</strong><small>The worktree was left untouched.</small></header></section>;
  }
  if (!props.review) return <section className="agent-control-section delivery-control"><header><strong>Delivery</strong><small>Preparing review…</small></header></section>;
  const noChanges = props.review.changedFiles.length === 0 && props.review.impacts.length === 0;
  return (
    <section className="agent-control-section delivery-control">
      <header>
        <strong>{props.review.impacts.length > 0 ? "Context review needed" : "Delivery ready"}</strong>
        <small>{noChanges ? "No project changes" : `${props.review.changedFiles.length} files · ${props.review.impacts.length} Context impacts`}</small>
      </header>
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
        <button className="button-primary" type="button" onClick={props.onFinish} disabled={props.busy || !props.canResolve || !props.review.canAccept}>Finish task</button>
        {!props.review.canAccept ? <small>Resolve blocking Context impacts or send a follow-up.</small> : null}
      </div>
    </section>
  );
}

function RunHistory(props: {
  workflow: WorkflowRun | null;
  runs: AgentRun[];
  reviewEndAt: string | null;
  busy: boolean;
  onGate(decision: "approve" | "reject" | "retry", targetStepId?: string): void;
  onRetry(runId: string): void;
  onStop(runId: string): void;
}): ReactElement {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [events, setEvents] = useState<RunEventRecord[]>([]);
  const selectedRun = props.runs.find((run) => run.id === selectedRunId) ?? props.runs.at(-1) ?? null;

  useEffect(() => {
    if (!selectedRun) {
      setEvents([]);
      return;
    }
    setSelectedRunId(selectedRun.id);
    let cancelled = false;
    void window.ctxDesktop?.listRunEvents(selectedRun.id).then((next) => { if (!cancelled) setEvents(next); });
    return () => { cancelled = true; };
  }, [selectedRun?.id]);

  const text = useMemo(() => events.filter((event) => event.kind === "text")
    .map((event) => typeof event.payload.text === "string" ? event.payload.text : "")
    .join("").trim(), [events]);
  const gate = props.workflow?.definitionSnapshot.steps[props.workflow.currentStepIndex];
  const retryTarget = props.workflow?.definitionSnapshot.steps.find((step) => step.kind === "agent" && step.purpose === "implement");

  return (
    <section className="agent-control-section run-history">
      <header>
        <strong>Run history</strong>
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
          {props.runs.map((run) => <button key={run.id} type="button" className={run.id === selectedRun?.id ? "is-selected" : ""} onClick={() => setSelectedRunId(run.id)}><span style={{ background: run.agent.workspaceMode === "read_only" ? "#8a63d2" : "#e07a3f" }}>{run.agent.name.slice(0, 1)}</span><b>{run.agent.name}</b><small>{run.purpose} · {run.status}</small></button>)}
        </div>
      ) : <p className="agent-control-empty">No Agent runs yet.</p>}
      {selectedRun ? (
        <div className="run-inspector">
          <div><strong>{selectedRun.agent.name} · attempt {selectedRun.attempt}</strong><small>{runDurationLabel(selectedRun, props.reviewEndAt)}</small></div>
          {text ? <details className="run-response"><summary>Response transcript</summary><pre>{text}</pre></details> : <p>No retained response text for this run.</p>}
          {selectedRun.issue ? <p className="agent-form-issue">{selectedRun.issue}</p> : null}
          <div className="run-inspector-actions">
            {["failed", "stopped", "stale", "needs_attention"].includes(selectedRun.status) || (props.workflow?.status === "needs_attention" && selectedRun.status === "completed") ? <button className="button-secondary" type="button" disabled={props.busy} onClick={() => props.onRetry(selectedRun.id)}><RotateCcw size={14} />Retry run</button> : null}
            {["pending", "starting", "running", "needs_permission", "idle", "checking"].includes(selectedRun.status) ? <button className="button-quiet" type="button" disabled={props.busy} onClick={() => props.onStop(selectedRun.id)}>Stop run</button> : null}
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
  if (["needs_permission", "needs_attention", "delivery_review"].includes(status)) return { label: status === "delivery_review" ? "Ready to finish" : "Needs attention", tone: "attention" };
  if (["accepted", "abandoned"].includes(status)) return { label: status === "accepted" ? "Finished" : "Stopped", tone: "complete" };
  return { label: "Ready", tone: "idle" };
}

function runDurationLabel(run: AgentRun, reviewEndAt: string | null): string {
  if (!run.startedAt) return run.status.replaceAll("_", " ");
  const boundedEnd = run.completedAt ?? (["idle", "checking"].includes(run.status) ? reviewEndAt : null);
  const end = boundedEnd ? Date.parse(boundedEnd) : Date.now();
  const seconds = Math.max(0, Math.round((end - Date.parse(run.startedAt)) / 1_000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  const duration = minutes ? `${minutes}m${remainder ? ` ${remainder}s` : ""}` : `${remainder}s`;
  return `${run.status.replaceAll("_", " ")} · ${duration}`;
}
