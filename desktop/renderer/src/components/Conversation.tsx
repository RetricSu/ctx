import { Fragment, useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import {
  Bot,
  ArrowRightLeft,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Copy,
  Clock3,
  FileCode2,
  FileWarning,
  Globe2,
  LoaderCircle,
  MessageCircleQuestion,
  MessageSquareQuote,
  Search,
  ShieldCheck,
  SquareTerminal,
  Trash2,
  TriangleAlert,
  Users,
  Wrench,
} from "lucide-react";
import type { CandidateRecord, ChangedFileSummary, DeliveryImpactCard, HandoffArtifact, HandoffProgressPhase, RuntimeTarget, TaskPermissionRequest, TaskQuestionRequest } from "../../../shared/ipc.js";
import { isTransportFailure as isTransportFailureShared } from "../../../shared/transport.js";
import type { MessageTiming } from "../task-timeline.js";
import { AgentAvatarMark, type AgentMarkSource } from "./agent-glyphs.js";

export type { MessageTiming };

export function ThreadMessage(props: {
  role?: "user" | "assistant" | "system";
  icon?: "ctx" | "success" | "warning";
  runId?: string | null;
  /** Speaking Agent when known; its custom avatar or glyph+color default replaces the generic bot mark. */
  agent?: AgentMarkSource | null;
  children: ReactNode;
  copyText?: string;
  timing?: MessageTiming | null;
  onQuote?(text: string): void;
  onOpenDetails?(): void;
}): ReactElement {
  const role = props.role ?? "assistant";
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1_500);
    return () => window.clearTimeout(timeout);
  }, [copied]);
  const actionableText = role === "assistant" ? props.copyText?.trim() : "";

  const copyMessage = async () => {
    if (!actionableText) return;
    try {
      await copyToClipboard(actionableText);
      setCopied(true);
    } catch {
      // Keep the control inert rather than leaving an unhandled rejection.
    }
  };

  return (
    <article className={`thread-message role-${role}`} data-run-id={props.runId || undefined}>
      {role !== "user" ? (
        <div className={`message-avatar avatar-${props.icon ?? "ctx"}`}>
          {props.agent
            ? <AgentAvatarMark agent={props.agent} glyphSize={22} />
            : props.icon === "success" ? <Check size={15} /> : props.icon === "warning" ? <TriangleAlert size={15} /> : <Bot size={15} />}
        </div>
      ) : null}
      <div className="message-body">
        {props.children}
        {actionableText || props.timing ? (
          <footer className="assistant-message-footer">
            <div className="assistant-message-tools">
              {actionableText ? (
                <button type="button" onClick={() => void copyMessage()} aria-label={copied ? "Copied" : "Copy response"} title={copied ? "Copied" : "Copy response"}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
              ) : null}
              {actionableText && props.onQuote ? (
                <button type="button" onClick={() => props.onQuote?.(actionableText)} aria-label="Quote in follow-up" title="Quote in follow-up">
                  <MessageSquareQuote size={15} />
                </button>
              ) : null}
            </div>
            {props.timing ? <MessageDuration timing={props.timing} {...(props.onOpenDetails ? { onOpenDetails: props.onOpenDetails } : {})} /> : null}
          </footer>
        ) : null}
      </div>
    </article>
  );
}

export function FollowupDelivered(): ReactElement {
  return (
    <span className="followup-status">
      <Check size={12} aria-hidden="true" />
      <span className="sr-only">Delivered</span>
    </span>
  );
}

/** Text file shared by the Agent via the show_text tool, rendered inline on the assistant side. */
export function AgentSharedText(props: {
  name: string;
  content: string;
  caption: string | null;
  truncated: boolean;
}): ReactElement {
  return (
    <div className="agent-text">
      <figure className="agent-text-frame" title={props.name}>
        <figcaption className="agent-text-header">
          <FileCode2 size={12} />
          <span className="agent-text-name">{props.name}</span>
          {props.truncated ? <small className="agent-text-truncated">truncated</small> : null}
        </figcaption>
        <pre className="agent-text-preview" aria-label={`${props.name} preview`}>
          {props.content}
        </pre>
      </figure>
      {props.caption ? <p className="agent-text-caption">{props.caption}</p> : null}
    </div>
  );
}

/**
 * Runtime analysis instructions are useful as a progress signal, but the raw
 * prompt is much harder to scan than the actual work plan. Keep the details
 * available while presenting the important parts as a small, readable card.
 */
export function isAnalysisMessage(text: string): boolean {
  return /^\s*\[analyze-mode\]/i.test(text) || (/\banalysis mode\b/i.test(text) && /context gathering/i.test(text));
}

export function AnalysisMessage(props: { text: string }): ReactElement {
  const summary = parseAnalysisSummary(props.text);
  return (
    <div className="analysis-message">
      <header className="analysis-message-heading">
        <span className="analysis-message-icon"><Search size={15} /></span>
        <span className="analysis-message-title"><small>Agent plan</small><strong>Analysis mode</strong></span>
        <span className="analysis-message-status">Planning</span>
      </header>
      <p className="analysis-message-intro">{summary.intro}</p>
      <div className="analysis-message-sections">
        {summary.sections.map((section) => (
          <section className="analysis-message-section" key={section.title}>
            <h3>{section.title}</h3>
            <ul>
              {section.items.map((item, index) => <li key={`${section.title}-${index}`}>{item}</li>)}
            </ul>
          </section>
        ))}
      </div>
      <details className="analysis-message-details">
        <summary>Show technical notes</summary>
        <pre>{props.text.trim()}</pre>
      </details>
    </div>
  );
}

interface AnalysisSummary {
  intro: string;
  sections: Array<{ title: string; items: string[] }>;
}

function parseAnalysisSummary(text: string): AnalysisSummary {
  const lines = text.replaceAll("\r", "").split("\n");
  const sections: Array<{ title: string; items: string[] }> = [];
  let current: { title: string; items: string[] } | null = null;
  let intro = "Gathering context before choosing an implementation path.";

  const ensureSection = (title: string) => {
    const existing = sections.find((section) => section.title === title);
    if (existing) {
      current = existing;
      return existing;
    }
    const created = { title, items: [] as string[] };
    sections.push(created);
    current = created;
    return created;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^\[analyze-mode\]$/i.test(line) || /^---+$/.test(line)) continue;
    if (/^analysis mode\b/i.test(line)) {
      const cleaned = line.replace(/^analysis mode\.?\s*/i, "").replace(/:$/, "").trim();
      if (cleaned) intro = sentenceCase(cleaned);
      continue;
    }
    if (/^context gathering\b/i.test(line)) {
      ensureSection("Context gathering");
      continue;
    }
    if (/^(if complex|specialist|consult specialists)/i.test(line)) {
      ensureSection("Specialist review");
      continue;
    }
    if (/^synthesize\b/i.test(line)) {
      const section = ensureSection("Synthesis");
      const cleaned = line.replace(/^synthesize\s*/i, "").replace(/:$/, "").trim();
      if (cleaned) section.items.push(sentenceCase(cleaned));
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const section = current ?? ensureSection("Working notes");
      section.items.push(cleanAnalysisBullet(line.replace(/^[-*]\s+/, "")));
      continue;
    }
    if (/^mandatory\b/i.test(line)) continue;
    if (/^[A-Z][A-Z\s-]{4,}:?$/.test(line)) {
      ensureSection(humanizeAnalysisHeading(line));
    }
  }

  if (sections.length === 0) {
    sections.push({ title: "Approach", items: ["Review the available context, then synthesize findings before proceeding."] });
  }
  return { intro, sections };
}

function cleanAnalysisBullet(value: string): string {
  return sentenceCase(value
    .replaceAll("**", "")
    .replace(/^1-2\s+/i, "")
    .replace(/^direct tools:\s*/i, "Use targeted tools: "));
}

function humanizeAnalysisHeading(value: string): string {
  return headingCase(value.replace(/:$/, "").replaceAll(/\s+\([^)]*\)/g, ""));
}

function sentenceCase(value: string): string {
  const compact = value.replaceAll(/\s+/g, " ").trim();
  return compact ? compact.charAt(0).toUpperCase() + compact.slice(1) : compact;
}

function headingCase(value: string): string {
  const compact = value.replaceAll(/\s+/g, " ").trim().toLowerCase();
  return compact ? compact.charAt(0).toUpperCase() + compact.slice(1) : compact;
}

export function friendlyErrorMessage(raw: string): string {
  return messageFromUnknown(raw.trim()) ?? raw;
}

export function isTransportFailure(issue: string): boolean {
  return isTransportFailureShared(issue);
}

function messageFromUnknown(value: unknown, depth = 0): string | null {
  if (depth > 8 || value == null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("{")) {
      try {
        return messageFromUnknown(JSON.parse(trimmed) as unknown, depth + 1);
      } catch {
        return null;
      }
    }
    return trimmed;
  }
  if (!isRecord(value)) return null;
  const data = isRecord(value.data) ? value.data : null;
  return messageFromUnknown(data?.message, depth + 1)
    ?? messageFromUnknown(value.message, depth + 1)
    ?? messageFromUnknown(value.error, depth + 1)
    ?? (typeof value.name === "string" && value.name.trim() ? humanizeErrorName(value.name) : null);
}

function humanizeErrorName(name: string): string {
  const withoutError = name.replace(/Error$/u, "");
  const spaced = withoutError.replaceAll(/([a-z])([A-Z])/gu, "$1 $2").replaceAll(/[_-]+/g, " ").trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : name;
}

export function RuntimeSwitchNotice(props: { message: string; brief?: string | null; loading?: boolean }): ReactElement {
  const brief = props.brief?.trim() || null;
  const loading = props.loading === true;
  return (
    <div className={`runtime-switch-notice${loading ? " is-loading" : ""}`} role={loading ? "status" : undefined} aria-live={loading ? "polite" : undefined}>
      <p>
        {loading ? <LoaderCircle className="run-status-spin" size={14} aria-hidden="true" /> : null}
        <span>{props.message}</span>
      </p>
      {brief ? (
        <details>
          <summary>View brief</summary>
          <p className="runtime-switch-brief">{brief}</p>
        </details>
      ) : null}
    </div>
  );
}

/** True when a status message describes a runtime-switch handoff, not a task-status chip. */
export function isVisibleRuntimeSwitchStatus(message: string): boolean {
  return /switching runtimes|runtime changed|handoff brief|Switched from /i.test(message);
}

/** True when a runtime-switch status message completed the switch to the new runtime. */
export function isCompletedRuntimeSwitchStatus(message: string): boolean {
  return /Switched from |runtime changed/i.test(message);
}

/** True when a status message is a provider/server reconnect notice, not a task-status chip. */
export function isReconnectStatus(message: string): boolean {
  return /Provider connection lost|Provider connection restored|Reconnecting in \d+s \(attempt \d+\/\d+\)|Reconnecting the provider channel/i.test(message);
}

export interface ReconnectStatusView {
  restored: boolean;
  delaySeconds: number | null;
  attempt: number | null;
  total: number | null;
  detail: string | null;
}

/** Human-readable destination for a reconnect notice, based on the run snapshot. */
export function reconnectTargetLabel(target: RuntimeTarget | null | undefined): string | null {
  if (!target) return null;
  const runtime = reconnectRuntimeName(target.runtimeId);
  const providerId = target.model?.providerId?.trim();
  if (!providerId) return runtime;
  return `${reconnectProviderName(providerId)} via ${runtime}`;
}

function reconnectRuntimeName(runtimeId: RuntimeTarget["runtimeId"]): string {
  if (runtimeId === "codex") return "Codex";
  if (runtimeId === "pi") return "Pi";
  if (runtimeId === "omp") return "Oh My Pi";
  if (runtimeId === "dsh") return "DeepSeek Harness";
  return "OpenCode";
}

function reconnectProviderName(providerId: string): string {
  const knownNames: Record<string, string> = {
    anthropic: "Anthropic",
    cursor: "Cursor",
    deepseek: "DeepSeek",
    gemini: "Gemini",
    github: "GitHub",
    "github-copilot": "GitHub Copilot",
    kimi: "Kimi",
    "kimi-coding": "Kimi Coding",
    moonshot: "Moonshot",
    openai: "OpenAI",
    openrouter: "OpenRouter",
    tokenapi: "Token API",
    xai: "xAI",
  };
  return knownNames[providerId.toLowerCase()]
    ?? providerId.replaceAll(/[-_]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

/** Pull countdown / attempt / reason out of the stored reconnect status line. */
export function parseReconnectStatus(message: string): ReconnectStatusView {
  const text = message.replace(/\s+/g, " ").trim();
  if (/Provider connection restored/i.test(text)) {
    return { restored: true, delaySeconds: null, attempt: null, total: null, detail: null };
  }

  const delayMatch = text.match(/Reconnecting in (\d+)s/i);
  const pairMatch = text.match(/\(attempt\s+(\d+)\s*\/\s*(\d+)\)/i);
  const soloMatch = pairMatch ? null : text.match(/\(attempt\s+(\d+)\)/i);
  const slashMatch = pairMatch ? null : text.match(/Reconnecting(?:\s+in\s+\d+s)?(?:\.\.\.|…)?[^\d]{0,24}(\d+)\s*\/\s*(\d+)/i);

  return {
    restored: false,
    delaySeconds: delayMatch ? Number(delayMatch[1]) : null,
    attempt: pairMatch ? Number(pairMatch[1]) : soloMatch ? Number(soloMatch[1]) : slashMatch ? Number(slashMatch[1]) : null,
    total: pairMatch ? Number(pairMatch[2]) : slashMatch ? Number(slashMatch[2]) : null,
    detail: cleanReconnectDetail(text),
  };
}

function cleanReconnectDetail(text: string): string | null {
  const detail = text
    .replace(/Provider connection lost\.?/ig, "")
    .replace(/Reconnecting the provider channel/ig, "")
    .replace(/Reconnecting in \d+s/ig, "")
    .replace(/\(attempt\s+\d+(?:\s*\/\s*\d+)?\)/ig, "")
    .replace(/\bReconnecting(?:\.\.\.|…)?/ig, "")
    .replace(/\b\d+\s*\/\s*\d+\b/, "")
    .replace(/[—–]+/g, " ")
    .replace(/[()]/g, " ")
    .replace(/^[.\s,:;–—…-]+/, "")
    .replace(/[.\s,:;–—…-]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return detail || null;
}

/** Compact Codex/Claude-style reconnect chip. Technical detail stays in the tooltip. */
export function ReconnectNotice(props: { message: string; occurredAt: string; runId?: string | null; runtimeTarget?: RuntimeTarget | null }): ReactElement | null {
  const parsed = parseReconnectStatus(props.message);
  const target = reconnectTargetLabel(props.runtimeTarget);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (parsed.restored || parsed.delaySeconds === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [parsed.restored, parsed.delaySeconds, props.message]);
  // A successful reconnect speaks for itself — the conversation simply
  // resumes, so the chip disappears instead of lingering as a restored
  // badge. (The restored status event still supersedes the live spinner in
  // the timeline; see lastReconnectNoticeId in App.tsx.)
  if (parsed.restored) return null;
  const remaining = parsed.delaySeconds !== null
    ? Math.max(0, parsed.delaySeconds - Math.floor((now - Date.parse(props.occurredAt)) / 1_000))
    : null;
  const reconnecting = target ? `Reconnecting to ${target}` : "Reconnecting";
  const label = remaining !== null && remaining > 0
    ? `${reconnecting} in ${remaining}s`
    : `${reconnecting}…`;
  const attempt = parsed.attempt != null
    ? parsed.total != null ? `${parsed.attempt}/${parsed.total}` : String(parsed.attempt)
    : null;
  const ariaLabel = attempt ? `${label}, attempt ${attempt}` : label;
  return (
    <div
      className="reconnect-notice"
      role="status"
      aria-live="polite"
      aria-label={ariaLabel}
      data-run-id={props.runId || undefined}
      title={parsed.detail ?? undefined}
    >
      <LoaderCircle className="run-status-spin" size={14} aria-hidden="true" />
      <span className="reconnect-notice-label">{label}</span>
      {attempt ? <span className="reconnect-notice-attempt">{attempt}</span> : null}
    </div>
  );
}

/** Compact idle notice for never-started tasks: status dot + copy + compact Start CTA. */
export function TaskStartNotice(props: {
  runtimeName: string;
  busy?: boolean;
  disabled?: boolean;
  confirming?: boolean | undefined;
  onStartTask?(): void;
  onDeleteTask?: (() => void) | undefined;
}): ReactElement {
  const [internalConfirming, setInternalConfirming] = useState(false);
  const confirming = props.confirming ?? internalConfirming;
  return (
    <div className="task-start-notice" role="status" aria-label="Not started yet">
      <span className="status-dot is-idle" aria-hidden="true" />
      <span className="task-start-notice-label">Not started yet</span>
      <div className="task-start-notice-actions">
        {confirming ? (
          <span className="task-start-delete-confirm">
            <button
              className="button-quiet is-danger"
              type="button"
              disabled={props.disabled}
              onClick={() => {
                setInternalConfirming(false);
                props.onDeleteTask?.();
              }}
            >
              Confirm delete
            </button>
            <button
              className="button-quiet"
              type="button"
              disabled={props.disabled}
              onClick={() => setInternalConfirming(false)}
            >
              Cancel
            </button>
          </span>
        ) : (
          <>
            <button
              className="button-primary"
              type="button"
              onClick={props.onStartTask}
              disabled={props.disabled}
            >
              {props.busy ? "Starting…" : `Start ${props.runtimeName}`}
            </button>
            {props.onDeleteTask ? (
              <button
                className="button-quiet is-danger"
                type="button"
                onClick={() => setInternalConfirming(true)}
                disabled={props.disabled}
                title="Delete this todo task"
              >
                <Trash2 size={13} aria-hidden="true" />
                <span>Delete task</span>
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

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

export type MarkdownTableAlign = "left" | "center" | "right";

export type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; language: string; value: string }
  | { type: "quote"; text: string }
  | { type: "table"; align: Array<MarkdownTableAlign | null>; header: string[]; rows: string[][] };

export type MarkdownInline =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "strong"; children: MarkdownInline[] }
  | { type: "em"; children: MarkdownInline[] };

export function MarkdownMessage(props: { text: string }): ReactElement {
  return (
    <div className="markdown-body assistant-copy">
      {parseMarkdownBlocks(props.text).map((block, index) => (
        <MarkdownBlockView block={block} key={`${block.type}-${index}`} />
      ))}
    </div>
  );
}

const SQUAD_ASSIGNMENT_FOOTER = "Treat this as an inspectable member artifact, not as accepted Context. Continue as squad leader.";

export function parseSquadAssignmentResult(message: string): { memberName: string; goal: string | null; summary: string } | null {
  const text = message.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
  const header = text.match(/^Squad assignment result from (.+):\n\n([\s\S]*)$/);
  if (!header?.[1] || header[2] === undefined) return null;
  const memberName = header[1].trim();
  let body = header[2];
  if (body.endsWith(SQUAD_ASSIGNMENT_FOOTER)) {
    body = body.slice(0, -SQUAD_ASSIGNMENT_FOOTER.length).trim();
  }
  let goal: string | null = null;
  if (body.startsWith("Goal:")) {
    const split = body.indexOf("\n\n");
    const goalBlock = (split === -1 ? body : body.slice(0, split)).replace(/^Goal:\s*/, "").trim();
    goal = goalBlock || null;
    body = split === -1 ? "" : body.slice(split + 2).trim();
  }
  if (body.startsWith("Summary:\n")) body = body.slice("Summary:\n".length);
  else if (body.startsWith("Summary:")) body = body.slice("Summary:".length).trimStart();
  if (body === "The member returned no summary.") body = "";
  return { memberName, goal, summary: body.trim() };
}

export function SquadAssignmentResult(props: { message: string; member?: AgentMarkSource | null }): ReactElement {
  const parsed = parseSquadAssignmentResult(props.message);
  const memberName = parsed?.memberName ?? "member";
  const summary = parsed ? parsed.summary : props.message.trim();
  return (
    <article className="squad-assignment-result">
      <header className="squad-assignment-result-heading">
        <span className="squad-assignment-result-icon">{props.member ? <AgentAvatarMark agent={props.member} glyphSize={22} /> : <Bot size={15} />}</span>
        <span className="squad-assignment-result-title">
          <small>Returned to leader</small>
          <strong>{memberName}</strong>
        </span>
        <span className="squad-assignment-result-status"><Check size={12} />Returned to leader</span>
      </header>
      <details className="squad-assignment-result-details">
        <summary>View assignment note</summary>
        {summary ? <MarkdownMessage text={summary} /> : <p className="muted-answer">No summary.</p>}
      </details>
    </article>
  );
}

function MarkdownBlockView(props: { block: MarkdownBlock }): ReactElement {
  const block = props.block;
  if (block.type === "heading") {
    const Tag = block.level <= 2 ? "h2" : block.level === 3 ? "h3" : "h4";
    return <Tag>{renderInline(block.text)}</Tag>;
  }
  if (block.type === "list") {
    const Tag = block.ordered ? "ol" : "ul";
    return (
      <Tag>
        {block.items.map((item, index) => <li key={index}>{renderInline(item)}</li>)}
      </Tag>
    );
  }
  if (block.type === "code") {
    return <pre><code>{block.value}</code></pre>;
  }
  if (block.type === "quote") {
    return <blockquote>{renderInline(block.text)}</blockquote>;
  }
  if (block.type === "table") {
    return (
      <div className="markdown-table-wrap">
        <table>
          <thead>
            <tr>
              {block.header.map((cell, index) => (
                <th key={index} {...tableAlignProps(block.align[index])}>{renderInline(cell)}</th>
              ))}
            </tr>
          </thead>
          {block.rows.length > 0 ? (
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index} {...tableAlignProps(block.align[index])}>{renderInline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          ) : null}
        </table>
      </div>
    );
  }
  return <p>{renderInline(block.text)}</p>;
}

function tableAlignProps(align: MarkdownTableAlign | null | undefined): { "data-align": MarkdownTableAlign } | Record<string, never> {
  if (align === "left" || align === "center" || align === "right") return { "data-align": align };
  return {};
}

function renderInline(text: string): ReactNode {
  return parseMarkdownInline(text).map((token, index) => (
    <Fragment key={index}>{inlineNode(token)}</Fragment>
  ));
}

function inlineNode(token: MarkdownInline): ReactNode {
  if (token.type === "text") return token.value;
  if (token.type === "code") return <code>{token.value}</code>;
  if (token.type === "strong") return <strong>{token.children.map((child, index) => <Fragment key={index}>{inlineNode(child)}</Fragment>)}</strong>;
  return <em>{token.children.map((child, index) => <Fragment key={index}>{inlineNode(child)}</Fragment>)}</em>;
}

export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  const lines = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) break;
    if (line.trim() === "") {
      index += 1;
      continue;
    }

    const fence = line.match(/^```([\w-]*)\s*$/);
    if (fence) {
      const language = fence[1] ?? "";
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index] ?? "")) {
        body.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language, value: body.join("\n") });
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading?.[1] && heading[2]) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
      index += 1;
      continue;
    }

    const quote = line.match(/^>\s?(.*)$/);
    if (quote?.[1] !== undefined) {
      const quoted = [quote[1]];
      index += 1;
      while (index < lines.length) {
        const next = lines[index]?.match(/^>\s?(.*)$/);
        if (!next || next[1] === undefined) break;
        quoted.push(next[1]);
        index += 1;
      }
      blocks.push({ type: "quote", text: quoted.join("\n") });
      continue;
    }

    const unordered = line.match(/^[-*+]\s+(.+)$/);
    if (unordered?.[1] !== undefined) {
      const list = takeListItems(lines, index, /^[-*+]\s+(.+)$/, unordered[1]);
      blocks.push({ type: "list", ordered: false, items: list.items });
      index = list.nextIndex;
      continue;
    }

    const ordered = line.match(/^\d+[.)]\s+(.+)$/);
    if (ordered?.[1] !== undefined) {
      const list = takeListItems(lines, index, /^\d+[.)]\s+(.+)$/, ordered[1]);
      blocks.push({ type: "list", ordered: true, items: list.items });
      index = list.nextIndex;
      continue;
    }

    const table = takeTable(lines, index);
    if (table) {
      blocks.push(table.block);
      index = table.nextIndex;
      continue;
    }

    const para = [line];
    index += 1;
    while (index < lines.length) {
      const next = lines[index];
      if (next === undefined || next.trim() === "") break;
      if (/^#{1,6}\s+/.test(next) || /^```/.test(next) || /^[-*+]\s+/.test(next) || /^\d+[.)]\s+/.test(next) || /^>\s?/.test(next)) break;
      if (isTableStart(lines, index)) break;
      para.push(next);
      index += 1;
    }
    blocks.push({ type: "paragraph", text: para.join("\n") });
  }

  return blocks;
}

function takeListItems(
  lines: string[],
  start: number,
  pattern: RegExp,
  firstItem: string,
): { items: string[]; nextIndex: number } {
  const items = [firstItem];
  let index = start + 1;
  while (index < lines.length) {
    const currentLine = lines[index];
    if (currentLine === undefined) break;
    const item = currentLine.match(pattern);
    const captured = item?.[1];
    if (captured !== undefined) {
      items.push(captured);
      index += 1;
      continue;
    }
    const last = items.at(-1);
    if (last !== undefined && /^[ \t]{2,}\S/.test(currentLine)) {
      items[items.length - 1] = `${last} ${currentLine.trim()}`;
      index += 1;
      continue;
    }
    break;
  }
  return { items, nextIndex: index };
}

function takeTable(
  lines: string[],
  start: number,
): { block: Extract<MarkdownBlock, { type: "table" }>; nextIndex: number } | null {
  if (!isTableStart(lines, start)) return null;
  const headerCells = splitTableRow(lines[start] ?? "");
  const align = parseTableAlign(lines[start + 1] ?? "");
  if (!headerCells || !align) return null;
  const columnCount = align.length;
  const header = normalizeTableRow(headerCells, columnCount);
  const rows: string[][] = [];
  let index = start + 2;
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined || line.trim() === "") break;
    if (/^#{1,6}\s+/.test(line) || /^```/.test(line) || /^[-*+]\s+/.test(line) || /^\d+[.)]\s+/.test(line) || /^>\s?/.test(line)) break;
    if (!line.includes("|")) break;
    const cells = splitTableRow(line);
    if (!cells) break;
    rows.push(normalizeTableRow(cells, columnCount));
    index += 1;
  }
  return { block: { type: "table", align, header, rows }, nextIndex: index };
}

function isTableStart(lines: string[], index: number): boolean {
  const header = splitTableRow(lines[index] ?? "");
  const align = parseTableAlign(lines[index + 1] ?? "");
  return Boolean(header && align && header.length === align.length && align.length > 0);
}

function parseTableAlign(line: string): Array<MarkdownTableAlign | null> | null {
  const cells = splitTableRow(line);
  if (!cells || cells.length === 0) return null;
  const align: Array<MarkdownTableAlign | null> = [];
  for (const cell of cells) {
    const token = cell.replace(/\s+/g, "");
    if (!/^:?-{3,}:?$/.test(token)) return null;
    const left = token.startsWith(":");
    const right = token.endsWith(":");
    align.push(left && right ? "center" : right ? "right" : left ? "left" : null);
  }
  return align;
}

function splitTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return null;
  let start = 0;
  let end = trimmed.length;
  if (trimmed.startsWith("|")) start = 1;
  if (end > start && trimmed.endsWith("|") && trimmed[end - 2] !== "\\") end -= 1;
  const cells: string[] = [];
  let current = "";
  for (let i = start; i < end; i += 1) {
    const char = trimmed[i];
    if (char === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char ?? "";
  }
  cells.push(current.trim());
  return cells;
}

function normalizeTableRow(cells: string[], columnCount: number): string[] {
  const row = cells.slice(0, columnCount);
  while (row.length < columnCount) row.push("");
  return row;
}

export function parseMarkdownInline(text: string): MarkdownInline[] {
  const tokens: MarkdownInline[] = [];
  let i = 0;
  let textStart = 0;
  const flushText = (end: number) => {
    if (end > textStart) tokens.push({ type: "text", value: text.slice(textStart, end) });
  };

  while (i < text.length) {
    const char = text[i];
    if (char === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flushText(i);
        tokens.push({ type: "code", value: text.slice(i + 1, end) });
        i = end + 1;
        textStart = i;
        continue;
      }
    } else if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        flushText(i);
        tokens.push({ type: "strong", children: parseMarkdownInline(text.slice(i + 2, end)) });
        i = end + 2;
        textStart = i;
        continue;
      }
    } else if (char === "*") {
      const end = text.indexOf("*", i + 1);
      if (end > i + 1 && text[end + 1] !== "*") {
        flushText(i);
        tokens.push({ type: "em", children: parseMarkdownInline(text.slice(i + 1, end)) });
        i = end + 1;
        textStart = i;
        continue;
      }
    }
    i += 1;
  }
  flushText(text.length);
  return tokens;
}

function MessageDuration(props: { timing: MessageTiming; onOpenDetails?(): void }): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (props.timing.completedAt) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [props.timing.completedAt]);
  const startedAt = Date.parse(props.timing.startedAt);
  const completedAt = props.timing.completedAt ? Date.parse(props.timing.completedAt) : now;
  const duration = formatDuration(Math.max(0, completedAt - startedAt));
  const label = props.timing.state === "working"
    ? `Working · ${duration}`
    : props.timing.state === "stopped"
      ? `Stopped after ${duration}`
      : `Worked for ${duration}`;
  return (
    <button
      className={`message-duration is-${props.timing.state}`}
      type="button"
      onClick={props.onOpenDetails}
      aria-label={`${label}. Open Agent details`}
      title="Open Agent details"
    >
      {props.timing.state === "completed" ? <CircleCheck size={13} /> : props.timing.state === "working" ? <LoaderCircle className="tool-event-spinner" size={13} /> : <CircleAlert size={13} />}
      <span>{label}</span>
      <ChevronRight size={13} />
    </button>
  );
}

function formatDuration(durationMs: number): string {
  const seconds = Math.max(0, Math.round(durationMs / 1_000));
  if (seconds < 1) return "<1s";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

async function copyToClipboard(value: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Clipboard API is denied unless Electron allows clipboard-sanitized-write.
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("Copy response failed.");
}

export interface ParsedToolSection {
  label: string;
  value: string;
  data: unknown;
}

export function ToolEvent(props: {
  tool: string;
  title?: string | null | undefined;
  detail?: string | null | undefined;
  status?: string | undefined;
  onAbort?: (() => void) | undefined;
}): ReactElement {
  const detail = props.detail?.trim() || "";
  const sections = parseToolSections(detail);
  const presentation = toolPresentation(props.tool, props.title, sections);
  const status = toolStatus(props.status);
  const isRunning = props.status === "running";
  const hasDetails = sections.length > 0 || detail.length > 0 || isRunning;
  const [open, setOpen] = useState(props.status === "error");
  useEffect(() => {
    if (props.status === "error") setOpen(true);
  }, [props.status]);
  return (
    <details className={`tool-event status-${props.status ?? "pending"}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="tool-event-icon">{presentation.icon}</span>
        <strong>{presentation.label}</strong>
        {presentation.subject ? <span className="tool-event-subject" title={presentation.tooltip || undefined}>{presentation.subject}</span> : null}
        <small>{status.icon}{status.label}</small>
        {hasDetails ? <ChevronRight className="tool-event-chevron" size={14} /> : <span />}
      </summary>
      {hasDetails ? (
        <div className="tool-event-content">
          {sections.map((section, index) => renderToolSection(section, index))}
          {detail ? (
            <details className="tool-event-raw">
              <summary>View raw input</summary>
              <pre>{detail}</pre>
            </details>
          ) : null}
          {isRunning && props.onAbort ? (
            <div className="tool-event-actions">
              <button
                type="button"
                className="button-quiet is-danger"
                onClick={(event) => {
                  event.stopPropagation();
                  props.onAbort?.();
                }}
              >
                Force end
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}

function toolPresentation(tool: string, title: string | null | undefined, sections: ParsedToolSection[]): {
  label: string;
  subject: string;
  tooltip: string;
  icon: ReactElement;
} {
  const normalized = tool.toLowerCase().replaceAll(/[^a-z]/g, "");
  const todos = todoItems(sections);
  if (/todo|plan/.test(normalized) || todos.length > 0) {
    const subject = todos.length ? `${todos.length} tasks` : toolEventSubject(tool, title, sections);
    return { label: "Updated plan", subject, tooltip: subject, icon: <CircleCheck size={14} /> };
  }
  const selected = selectToolSubject(tool, title, sections);
  if (/bash|shell|command|terminal|commandexecution/.test(normalized)) return { label: "Ran command", ...selected, icon: <SquareTerminal size={14} /> };
  if (/read|file/.test(normalized) && !/edit|write|change/.test(normalized)) return { label: "Read", ...selected, icon: <FileCode2 size={14} /> };
  if (/edit|write|patch|change/.test(normalized)) return { label: "Changed files", ...selected, icon: <FileCode2 size={14} /> };
  if (/grep|glob|search|find/.test(normalized)) return { label: "Searched", ...selected, icon: <Search size={14} /> };
  if (/web|fetch|browser/.test(normalized)) return { label: "Opened web", ...selected, icon: <Globe2 size={14} /> };
  if (/assignsquadmember/.test(normalized)) return { label: "Assign squad member", ...selected, icon: <Users size={14} /> };
  return { label: titleCaseTool(tool), ...selected, icon: <Wrench size={14} /> };
}

export function toolEventSubject(tool: string, title: string | null | undefined, sections: ParsedToolSection[]): string {
  return selectToolSubject(tool, title, sections).subject;
}

function selectToolSubject(tool: string, title: string | null | undefined, sections: ParsedToolSection[]): { subject: string; tooltip: string } {
  for (const candidate of [title, ...subjectCandidatesFromSections(sections)]) {
    if (!candidate || isRedundantToolLabel(tool, candidate)) continue;
    const subject = displayToolSubject(candidate);
    if (!subject || isRedundantToolLabel(tool, subject)) continue;
    return { subject, tooltip: candidate.replaceAll(/\s+/g, " ").trim() };
  }
  return { subject: "", tooltip: "" };
}

function subjectCandidatesFromSections(sections: ParsedToolSection[]): string[] {
  const keys = ["command", "path", "file_path", "pattern", "glob", "query", "url", "target", "goal"];
  const candidates: string[] = [];
  for (const key of keys) {
    for (const section of sections) {
      if (section.label.toLowerCase() === key && section.value.trim()) candidates.push(section.value.trim());
      if (isRecord(section.data)) {
        const value = section.data[key];
        if (typeof value === "string" && value.trim()) candidates.push(value.trim());
      }
    }
  }
  return candidates;
}

function isRedundantToolLabel(tool: string, value: string): boolean {
  const normalizedTool = tool.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
  const normalizedValue = value.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
  return !normalizedValue || normalizedValue === normalizedTool;
}

function displayToolSubject(value: string): string {
  const compact = value.replaceAll(/\s+/g, " ").trim().replace(/^cd\s+(?:'[^']+'|"[^"]+"|\S+)\s*&&\s*/, "");
  if (/^(?:~|\/|[A-Za-z]:[\\/])/.test(compact) && !compact.includes(" ")) {
    const parts = compact.replaceAll("\\", "/").split("/").filter(Boolean);
    if (parts.length > 3) return compactToolTitle(parts.slice(-3).join("/"));
  }
  return compactToolTitle(compact);
}

export function parseToolSections(detail?: string | null): ParsedToolSection[] {
  const value = detail?.trim();
  if (!value) return [];
  const headings = new Set(["input", "output", "error", "command", "cwd", "path", "changes", "aggregatedoutput", "result"]);
  const sections: Array<{ label: string; lines: string[] }> = [];
  let current: { label: string; lines: string[] } | null = null;
  for (const line of value.split(/\r?\n/)) {
    const normalized = line.trim().toLowerCase();
    if (headings.has(normalized)) {
      if (current) sections.push(current);
      current = { label: line.trim(), lines: [] };
      continue;
    }
    if (!current) current = { label: "Details", lines: [] };
    current.lines.push(line);
  }
  if (current) sections.push(current);

  const seen = new Set<string>();
  return sections.flatMap((section) => {
    const sectionValue = section.lines.join("\n").trim();
    if (!sectionValue || ["{}", "[]", "null", "undefined"].includes(sectionValue)) return [];
    return expandToolSection(section.label, sectionValue).flatMap((entry) => {
      const key = `${entry.label.toLowerCase()}\0${entry.value}`;
      if (seen.has(key) || !entry.value || ["{}", "[]", "null", "undefined"].includes(entry.value)) return [];
      seen.add(key);
      return [entry];
    });
  });
}

function expandToolSection(label: string, value: string): ParsedToolSection[] {
  const data = parseJson(value);
  if (data !== value) return normalizeParsedSection(label, value, data);
  const chunks = value.split(/\n\s*\n/).map((chunk) => chunk.trim()).filter(Boolean);
  if (chunks.length > 1) {
    const parsedChunks = chunks.map((chunk) => ({ chunk, data: parseJson(chunk) }));
    if (parsedChunks.every((entry) => entry.data !== entry.chunk)) {
      return parsedChunks.flatMap((entry) => normalizeParsedSection(label, entry.chunk, entry.data));
    }
  }
  return [{ label, value, data: value }];
}

function normalizeParsedSection(label: string, value: string, data: unknown): ParsedToolSection[] {
  if (isRecord(data) && Array.isArray(data.content)) {
    const texts = data.content.flatMap((entry) => {
      if (typeof entry === "string" && entry.trim()) return [entry];
      if (isRecord(entry) && typeof entry.text === "string" && entry.text.trim()) return [entry.text];
      return [];
    });
    if (texts.length > 0) {
      const text = texts.join("");
      return [{ label: label.toLowerCase() === "details" ? "Output" : label, value: text, data: text }];
    }
    const keys = Object.keys(data);
    if (data.content.length === 0 && keys.every((key) => key === "content" || key === "details")) return [];
  }
  return [{ label, value, data }];
}

function renderToolSection(section: ParsedToolSection, index: number): ReactElement {
  const todos = todosFromData(section.data);
  if (todos.length > 0) {
    return (
      <section className="tool-section tool-plan" key={`${section.label}-${index}`}>
        <ul>
          {todos.map((todo, todoIndex) => (
            <li className={`is-${todo.status}`} key={`${todo.content}-${todoIndex}`}>
              <span className="tool-plan-state">{todo.status === "completed" ? <Check size={13} /> : todo.status === "in_progress" ? <LoaderCircle className="tool-event-spinner" size={13} /> : <Clock3 size={13} />}</span>
              <span>{todo.content}</span>
              {todo.priority && todo.priority !== "medium" ? <small>{todo.priority}</small> : null}
            </li>
          ))}
        </ul>
      </section>
    );
  }
  if (isRecord(section.data)) {
    const entries = Object.entries(section.data).slice(0, 12);
    return (
      <section className="tool-section" key={`${section.label}-${index}`}>
        <strong>{friendlySectionLabel(section.label)}</strong>
        <dl className="tool-key-values">
          {entries.map(([key, value]) => <div key={key}><dt>{key}</dt><dd title={typeof value === "string" ? value : undefined}>{typeof value === "string" ? value : compactValue(value)}</dd></div>)}
        </dl>
      </section>
    );
  }
  if (Array.isArray(section.data)) {
    return (
      <section className="tool-section" key={`${section.label}-${index}`}>
        <strong>{friendlySectionLabel(section.label)}</strong>
        <ul className="tool-value-list">{section.data.slice(0, 20).map((entry, entryIndex) => <li key={entryIndex}>{compactValue(entry)}</li>)}</ul>
      </section>
    );
  }
  const metadata = ["command", "cwd", "path"].includes(section.label.toLowerCase());
  return (
    <section className={`tool-section${metadata ? " is-metadata" : ""}`} key={`${section.label}-${index}`}>
      <strong>{friendlySectionLabel(section.label)}</strong>
      {metadata ? <code>{section.value}</code> : <pre>{section.value}</pre>}
    </section>
  );
}

interface ToolTodo {
  content: string;
  status: string;
  priority: string | null;
}

function todoItems(sections: ParsedToolSection[]): ToolTodo[] {
  return sections.flatMap((section) => todosFromData(section.data));
}

function todosFromData(value: unknown): ToolTodo[] {
  if (!isRecord(value) || !Array.isArray(value.todos)) return [];
  return value.todos.flatMap((todo) => {
    if (!isRecord(todo) || typeof todo.content !== "string") return [];
    return [{
      content: todo.content,
      status: typeof todo.status === "string" ? todo.status : "pending",
      priority: typeof todo.priority === "string" ? todo.priority : null,
    }];
  });
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compactValue(value: unknown): string {
  if (typeof value === "string") return value.length > 240 ? `${value.slice(0, 239)}…` : value;
  if (value === null) return "None";
  try {
    const rendered = JSON.stringify(value);
    return rendered.length > 240 ? `${rendered.slice(0, 239)}…` : rendered;
  } catch {
    return String(value);
  }
}

function friendlySectionLabel(value: string): string {
  if (value.toLowerCase() === "aggregatedoutput") return "Output";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function compactToolTitle(value?: string | null): string {
  if (!value) return "";
  const compact = value.replaceAll(/\s+/g, " ").trim();
  return compact.length > 120 ? `${compact.slice(0, 119)}…` : compact;
}

function titleCaseTool(value: string): string {
  return value.replaceAll(/[_-]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function toolStatus(status?: string): { label: string; icon: ReactElement } {
  if (status === "completed") return { label: "Done", icon: <CircleCheck size={13} /> };
  if (status === "error") return { label: "Failed", icon: <CircleAlert size={13} /> };
  if (status === "running") return { label: "Running", icon: <LoaderCircle className="tool-event-spinner" size={13} /> };
  return { label: "Queued", icon: <Clock3 size={13} /> };
}

export function PermissionPrompt(props: {
  request: TaskPermissionRequest;
  busy: boolean;
  onAllow(): void;
  onReject(): void;
}): ReactElement {
  return (
    <div className="inline-card permission-prompt">
      <div className="inline-card-heading">
        <TriangleAlert size={18} />
        <div><strong>Permission requested</strong><small>{props.request.action}</small></div>
      </div>
      <code>{props.request.resources.join(" · ") || "OpenCode requested permission"}</code>
      <div className="inline-actions">
        <button className="button-primary" type="button" onClick={props.onAllow} disabled={props.busy}>Allow once</button>
        <button className="button-secondary" type="button" onClick={props.onReject} disabled={props.busy}>Reject</button>
      </div>
    </div>
  );
}

export function QuestionPrompt(props: {
  request: TaskQuestionRequest;
  busy: boolean;
  onSubmit(answers: Record<string, string[]>, reject?: boolean): void;
}): ReactElement {
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>({});

  const toggleOption = (questionId: string, label: string, multiple: boolean) => {
    setAnswers((current) => {
      const selected = current[questionId] ?? [];
      if (multiple) {
        return {
          ...current,
          [questionId]: selected.includes(label) ? selected.filter((value) => value !== label) : [...selected, label],
        };
      }
      return { ...current, [questionId]: selected[0] === label ? [] : [label] };
    });
  };

  const submit = () => {
    const submitted = { ...answers };
    for (const question of props.request.questions) {
      const custom = customAnswers[question.id]?.trim();
      if (!custom) continue;
      const selected = submitted[question.id] ?? [];
      submitted[question.id] = question.multiple ? [...selected, custom] : [custom];
    }
    props.onSubmit(submitted);
  };

  return (
    <div className="inline-card question-prompt">
      <div className="inline-card-heading">
        <MessageCircleQuestion size={18} />
        <div><strong>Agent has a question</strong><small>Answer to continue the task</small></div>
      </div>
      <div className="question-fields">
        {props.request.questions.map((question) => {
          const selected = answers[question.id] ?? [];
          const acceptsCustom = question.custom === true || question.isOther === true || question.options.length === 0;
          return (
            <fieldset className="question-field" key={question.id}>
              <legend><strong>{question.header}</strong><span>{question.question}</span></legend>
              {question.options.length > 0 ? (
                <div className="question-options">
                  {question.options.map((option) => (
                    <button
                      className={`question-option${selected.includes(option.label) ? " is-selected" : ""}`}
                      key={option.label}
                      type="button"
                      aria-pressed={selected.includes(option.label)}
                      onClick={() => toggleOption(question.id, option.label, question.multiple === true)}
                      disabled={props.busy}
                    >
                      <span className="question-option-text">
                        <strong>{option.label}</strong>
                        {option.description ? <small>{option.description}</small> : null}
                      </span>
                      {selected.includes(option.label) ? <Check size={14} /> : null}
                    </button>
                  ))}
                </div>
              ) : null}
              {acceptsCustom ? (
                question.isSecret ? (
                  <input
                    className="question-custom-input"
                    type="password"
                    placeholder="Type your answer"
                    value={customAnswers[question.id] ?? ""}
                    onChange={(event) => setCustomAnswers((current) => ({ ...current, [question.id]: event.target.value }))}
                    disabled={props.busy}
                  />
                ) : (
                  <textarea
                    className="question-custom-input"
                    rows={2}
                    placeholder={question.options.length > 0 ? "Other answer (optional)" : "Type your answer"}
                    value={customAnswers[question.id] ?? ""}
                    onChange={(event) => setCustomAnswers((current) => ({ ...current, [question.id]: event.target.value }))}
                    disabled={props.busy}
                  />
                )
              ) : null}
            </fieldset>
          );
        })}
      </div>
      <div className="inline-actions">
        <button className="button-primary" type="button" onClick={submit} disabled={props.busy}>Send answer</button>
        <button className="button-secondary" type="button" onClick={() => props.onSubmit({}, true)} disabled={props.busy}>Skip</button>
      </div>
    </div>
  );
}

export function CandidateCard(props: {
  candidate: CandidateRecord;
  busy: boolean;
  mutable: boolean;
  allowTaskDecision?: boolean;
  onDecision(decision: "protect" | "task" | "ignore"): void;
}): ReactElement {
  const decision = props.candidate.decision;
  return (
    <div className={`inline-card candidate-card decision-${decision}`}>
      <div className="inline-card-heading">
        <ShieldCheck size={18} />
        <div>
          <strong>{props.candidate.claim}</strong>
          <small>{props.candidate.evidence.path}:{props.candidate.evidence.lineStart}-{props.candidate.evidence.lineEnd}</small>
        </div>
      </div>
      {props.candidate.why ? <p>{props.candidate.why}</p> : null}
      <blockquote>{props.candidate.evidence.quote}</blockquote>
      <p className="candidate-risk"><span>Risk</span>{props.candidate.risk}</p>
      {decision === "pending" ? (
        <div className="inline-actions">
          <button className="button-primary" type="button" onClick={() => props.onDecision("protect")} disabled={props.busy || !props.mutable}>Protect claim</button>
          {props.allowTaskDecision !== false ? (
            <button className="button-secondary" type="button" onClick={() => props.onDecision("task")} disabled={props.busy || !props.mutable}>This task only</button>
          ) : null}
          <button className="button-quiet" type="button" onClick={() => props.onDecision("ignore")} disabled={props.busy}>Ignore</button>
        </div>
      ) : (
        <div className="decision-label"><Check size={15} />{decision === "protected" ? "Protected across tasks" : decision === "task_only" ? "Using for this task" : "Ignored"}</div>
      )}
    </div>
  );
}

export function ImpactCard(props: {
  impact: DeliveryImpactCard;
  busy: boolean;
  canResolve: boolean;
  onConfirm(): void;
}): ReactElement {
  return (
    <div className={`inline-card impact-card policy-${props.impact.policy}`}>
      <div className="inline-card-heading">
        <ShieldCheck size={18} />
        <div><strong>{props.impact.claim ?? "Missing Context claim"}</strong><small>{props.impact.policy} · {props.impact.claimId}</small></div>
      </div>
      {props.impact.why ? <p>{props.impact.why}</p> : null}
      <p className="impact-reason">{props.impact.causes.map((cause) => cause.reason).join(" · ")}</p>
      <div className="inline-actions">
        <button className="button-primary" type="button" onClick={props.onConfirm} disabled={props.busy || !props.canResolve}>Confirm still true</button>
      </div>
    </div>
  );
}
