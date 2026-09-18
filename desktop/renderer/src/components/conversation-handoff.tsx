import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import {
  ArrowRightLeft,
  CircleAlert,
  CircleCheck,
  FileWarning,
  LoaderCircle,
} from "lucide-react";
import {
  type ChangedFileSummary,
  type HandoffArtifact,
  type HandoffProgressPhase,
} from "../../../shared/ipc.js";

export interface HandoffProgressState {
  taskId: string;
  phase: HandoffProgressPhase;
  message: string;
  startedAt: number;
  previousPhase?: HandoffProgressPhase;
}

const HANDOFF_PROGRESS_STEPS: Array<{ phase: Exclude<HandoffProgressPhase, "completed" | "failed">; label: string }> = [
  { phase: "preparing", label: "Prepare" },
  { phase: "summarizing", label: "Capture discussion" },
  { phase: "capturing", label: "Check snapshot" },
  { phase: "copying", label: "Carry changes" },
  { phase: "starting", label: "Open next task" },
];

export function HandoffProgress(props: { progress: HandoffProgressState; onOpenControls?(): void }): ReactElement {
  const { progress } = props;
  const [now, setNow] = useState(() => Date.now());
  const finished = progress.phase === "completed" || progress.phase === "failed";
  useEffect(() => {
    if (finished) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [finished]);
  const displayPhase = progress.phase === "failed" ? progress.previousPhase : progress.phase;
  const currentIndex = HANDOFF_PROGRESS_STEPS.findIndex((step) => step.phase === displayPhase);
  const completedCount = progress.phase === "completed" ? HANDOFF_PROGRESS_STEPS.length : Math.max(0, currentIndex);
  const elapsed = formatHandoffElapsed(now - progress.startedAt);
  const heading = progress.phase === "failed" ? "Handoff stopped" : progress.phase === "completed" ? "Handoff ready" : "Handing off this task";

  return (
    <div className={`handoff-progress${progress.phase === "failed" ? " is-failed" : progress.phase === "completed" ? " is-complete" : ""}`} role="status" aria-live="polite">
      <header className="handoff-progress-heading">
        <span className="handoff-progress-icon">
          {progress.phase === "failed" ? <CircleAlert size={15} /> : progress.phase === "completed" ? <CircleCheck size={15} /> : <LoaderCircle size={15} className="run-status-spin" />}
        </span>
        <span><strong>{heading}</strong><small aria-hidden="true">{elapsed}</small></span>
      </header>
      <ol className="handoff-progress-steps" aria-label="Handoff progress">
        {HANDOFF_PROGRESS_STEPS.map((step, index) => {
          const complete = index < completedCount;
          const current = !finished && index === currentIndex;
          const failed = progress.phase === "failed" && index === currentIndex;
          return (
            <li className={`${complete ? "is-complete" : ""}${current ? " is-current" : ""}${failed ? " is-failed" : ""}`} key={step.phase}>
              <span aria-hidden="true">{complete ? <CircleCheck size={13} /> : failed ? <CircleAlert size={13} /> : current ? <LoaderCircle size={13} className="run-status-spin" /> : <span className="handoff-progress-step-dot" />}</span>
              <small>{step.label}</small>
            </li>
          );
        })}
      </ol>
      <p className="handoff-progress-message">{progress.message}</p>
      {progress.phase === "summarizing" ? <p className="handoff-progress-hint">If the discussion brief takes too long, the exact structured snapshot will still be carried over.</p> : null}
      {progress.phase === "failed" ? (
        <div className="handoff-progress-recovery">
          <p>The original task is still available. Review the Agent controls before trying again.</p>
          {props.onOpenControls ? <button className="button-quiet" type="button" onClick={props.onOpenControls}>Open Agent controls</button> : null}
        </div>
      ) : null}
    </div>
  );
}

function formatHandoffElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1_000));
  if (seconds < 1) return "Starting now";
  if (seconds < 60) return `${seconds}s elapsed`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s elapsed`;
}

export function HandoffSummary(props: { handoff: HandoffArtifact }): ReactElement {
  const { handoff } = props;
  const changedFiles = handoff.changedFiles.slice(0, 14);
  const changedBeyondCap = handoff.changedFiles.length > changedFiles.length;
  const findings = handoff.findings.slice(0, 10);
  const findingsBeyondCap = handoff.findings.length > findings.length;
  // The goal duplicates the task title already shown as the first bubble above;
  // prefer the handoff note (success criteria), which is not visible anywhere else.
  const headingNote = handoff.successCriteria[0]?.trim() || handoff.goal;
  const summaryDocument = handoff.summaryDocument?.trim() || null;
  const severityTone = (severity: HandoffArtifact["findings"][number]["severity"]): string => (
    severity === "blocking" ? "is-blocking" : severity === "warning" ? "is-warning" : "is-info"
  );
  const counts: Array<[string, number]> = [
    ["Changed files", handoff.changedFiles.length],
    ["Findings", handoff.findings.length],
    ["Context claims", handoff.impactedClaimIds.length],
    ["Unresolved", handoff.unresolved.length],
  ];
  return (
    <div className="handoff-summary">
      <header className="handoff-summary-heading">
        <span className="handoff-summary-icon"><ArrowRightLeft size={15} /></span>
        <span className="handoff-summary-title"><small>Handed off</small><strong>Structured handoff</strong></span>
        <span className="handoff-summary-goal" title={headingNote}>{headingNote}</span>
      </header>
      {summaryDocument ? (
        <details className="handoff-summary-document">
          <summary>Discussion brief from the previous Agent</summary>
          <p>{summaryDocument}</p>
        </details>
      ) : null}
      <div className="handoff-summary-counts">
        {counts.map(([label, value]) => (
          <span key={label} className="handoff-stat"><strong>{value}</strong><small>{label}</small></span>
        ))}
      </div>
      {changedFiles.length > 0 ? (
        <section className="handoff-summary-section">
          <h3>Changes carried into this task</h3>
          <ul className="handoff-change-list">
            {changedFiles.map((file) => <HandoffFileRow key={file.path} file={file} />)}
          </ul>
          {changedBeyondCap ? <p className="handoff-summary-more">+{handoff.changedFiles.length - changedFiles.length} more changed file{handoff.changedFiles.length - changedFiles.length === 1 ? "" : "s"}</p> : null}
        </section>
      ) : null}
      {findings.length > 0 ? (
        <section className="handoff-summary-section">
          <h3>Findings</h3>
          <ul className="handoff-finding-list">
            {findings.map((finding, index) => (
              <li key={index} className={severityTone(finding.severity)}>
                <span className="handoff-severity">{finding.severity}</span>
                <span className="handoff-finding-copy"><strong>{finding.summary}</strong>{finding.evidence ? <small>{finding.evidence}</small> : null}</span>
              </li>
            ))}
          </ul>
          {findingsBeyondCap ? <p className="handoff-summary-more">+{handoff.findings.length - findings.length} more finding{handoff.findings.length - findings.length === 1 ? "" : "s"}</p> : null}
        </section>
      ) : null}
      {handoff.impactedClaimIds.length > 0 ? (
        <section className="handoff-summary-section">
          <h3>Context claims touched</h3>
          <ul className="handoff-claim-list">
            {handoff.impactedClaimIds.map((claimId) => <li key={claimId}><code>{claimId}</code></li>)}
          </ul>
        </section>
      ) : null}
      {handoff.unresolved.length > 0 ? (
        <section className="handoff-summary-section is-unresolved">
          <h3><FileWarning size={13} /> Unresolved</h3>
          <ul className="handoff-unresolved-list">
            {handoff.unresolved.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function HandoffFileRow(props: { file: ChangedFileSummary }): ReactElement {
  const file = props.file;
  const status = file.status.replace(/_/g, "-");
  return (
    <li className="handoff-file">
      <span className={`handoff-file-status is-${status}`}>{status}</span>
      <span className="handoff-file-path">{file.path}</span>
    </li>
  );
}
