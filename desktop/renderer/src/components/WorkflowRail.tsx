import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { Check, Clock3, RotateCcw, ShieldAlert } from "lucide-react";
import type { AgentRun, RunEventRecord, WorkflowRun } from "../../../shared/ipc.js";

interface WorkflowRailProps {
  workflow: WorkflowRun | null;
  runs: AgentRun[];
  busy: boolean;
  onGate(decision: "approve" | "reject" | "retry", targetStepId?: string): void;
  onRetry(runId: string): void;
  onStop(runId: string): void;
}

export function WorkflowRail(props: WorkflowRailProps): ReactElement | null {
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
  if (!props.workflow && props.runs.length === 0) return null;
  const gate = props.workflow?.definitionSnapshot.steps[props.workflow.currentStepIndex];
  const retryTarget = props.workflow?.definitionSnapshot.steps.find((step) => step.kind === "agent" && step.purpose === "implement");

  return (
    <section className="workflow-rail" aria-label="Task Agent Runs">
      <header><div><small>Protected task history</small><h3>{props.workflow?.definitionSnapshot.name ?? "Agent Runs"}</h3></div>{props.workflow ? <span className={`workflow-status is-${props.workflow.status}`}>{props.workflow.status.replaceAll("_", " ")}</span> : null}</header>
      {props.workflow ? (
        <ol className="workflow-stages">
          {props.workflow.definitionSnapshot.steps.map((step, index) => {
            const run = [...props.runs].reverse().find((candidate) => candidate.workflowRunId === props.workflow?.id && candidate.stepId === step.id);
            const state = run?.status ?? (index < props.workflow!.currentStepIndex ? "completed" : index === props.workflow!.currentStepIndex ? props.workflow!.status : "pending");
            return <li key={step.id} className={`is-${state}`}><i>{state === "completed" ? <Check size={12} /> : state === "needs_attention" || state === "failed" || state === "stale" ? <ShieldAlert size={12} /> : <Clock3 size={12} />}</i><span><strong>{step.label}</strong><small>{run ? `${run.agent.name} · ${run.status}` : step.kind.replace("_", " ")}</small></span></li>;
          })}
        </ol>
      ) : null}
      <div className="agent-run-tabs">
        {props.runs.map((run) => <button key={run.id} type="button" className={run.id === selectedRun?.id ? "is-selected" : ""} onClick={() => setSelectedRunId(run.id)}><span style={{ background: run.agent.workspaceMode === "read_only" ? "#8a63d2" : "#e07a3f" }}>{run.agent.name.slice(0, 1)}</span><b>{run.agent.name}</b><small>{run.purpose} · {run.status}</small></button>)}
      </div>
      {selectedRun ? (
        <div className="run-inspector">
          <div><strong>{selectedRun.agent.name} · attempt {selectedRun.attempt}</strong><small>{selectedRun.inputFingerprint}</small></div>
          {text ? <pre>{text}</pre> : <p>No retained text events for this run.</p>}
          {selectedRun.issue ? <p className="agent-form-issue">{selectedRun.issue}</p> : null}
          {["failed", "stopped", "stale", "needs_attention"].includes(selectedRun.status) || (props.workflow?.status === "needs_attention" && selectedRun.status === "completed") ? <button className="button-secondary" type="button" disabled={props.busy} onClick={() => props.onRetry(selectedRun.id)}><RotateCcw size={14} />Retry run</button> : null}
          {["pending", "starting", "running", "needs_permission", "idle", "checking"].includes(selectedRun.status) ? <button className="button-quiet" type="button" disabled={props.busy} onClick={() => props.onStop(selectedRun.id)}>Stop run</button> : null}
        </div>
      ) : null}
      {props.workflow?.status === "waiting_human" && gate?.kind === "human_gate" ? (
        <div className="workflow-gate"><strong>{gate.label}</strong><p>{props.workflow.issue}</p><div><button className="button-primary" type="button" disabled={props.busy} onClick={() => props.onGate("approve")}>{gate.action === "accept_delivery" ? "Accept delivery" : "Approve gate"}</button>{retryTarget ? <button className="button-secondary" type="button" disabled={props.busy} onClick={() => props.onGate("retry", retryTarget.id)}>Return to {retryTarget.label}</button> : null}<button className="button-quiet" type="button" disabled={props.busy} onClick={() => props.onGate("reject")}>Needs attention</button></div></div>
      ) : null}
    </section>
  );
}
