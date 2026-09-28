import { createHash } from "node:crypto";
import path from "node:path";
import type {
  AgentRun,
  DeliveryReview,
  FollowupSource,
  HandoffFinding,
  ImageAttachmentMimeType,
  RunEventRecord,
  RuntimeTarget,
  TaskRecord,
  TaskRunEvent,
} from "../shared/ipc.js";
import { runtimeDisplayName } from "../shared/runtime-labels.js";
import type { ToolApprovalRequest } from "./agent-tools.js";

export const LEADER_WRITE_LOCK_NOTICE = "A squad member currently has exclusive write access to the worktree. Do not edit files or run mutating commands. Answer in conversation only.";

export const RUNTIME_SWITCH_INSTRUCTIONS = "Continue this task after switching Agent runtimes.";

export function memberResumePrompt(message: string): string {
  return [
    "You are continuing the same squad assignment.",
    "The previous structured result card was an internal handoff to the squad leader, not a new request.",
    "Continue from your prior work with this guidance from the squad leader:",
    "",
    message,
  ].join("\n");
}

export function isMutatingPermissionAction(action: string): boolean {
  const normalized = action.trim().toLowerCase();
  return ! ["read", "grep", "glob", "list", "webfetch", "websearch", "search"].includes(normalized);
}

export function extractToolResources(request: ToolApprovalRequest): string[] {
  const args = request.arguments && typeof request.arguments === "object"
    ? request.arguments as Record<string, unknown>
    : {};
  const id = args.claimId ?? args.candidateId ?? args.id;
  if (typeof id === "string" && id) return [id];
  return [request.name];
}

export function runtimeIdLabel(runtimeId: string): string {
  return runtimeDisplayName(runtimeId);
}

export function runtimeLabel(target: RuntimeTarget): string {
  if (target.runtimeId === "codex") return target.profileId ? `Codex (${target.profileId})` : "Codex";
  return runtimeIdLabel(target.runtimeId);
}

export function formatAssignmentRuntime(target: RuntimeTarget): string {
  const label = runtimeLabel(target);
  if (target.model?.modelId) {
    const model = target.model.providerId ? `${target.model.providerId}/${target.model.modelId}` : target.model.modelId;
    return `${label} ${model}`;
  }
  return label;
}

export function continuityReasonMessage(reason: "runtime-no-resume" | "runtime-changed" | "briefing-changed"): string {
  if (reason === "runtime-no-resume") return "This runtime cannot resume persisted conversations, so this starts a new run.";
  if (reason === "runtime-changed") return "Starting a new run — the Agent runtime changed.";
  return "Starting a new run — the Context briefing changed since the last conversation.";
}

export function handoffBriefPrompt(note = ""): string {
  return [
    "You are handing this task off to another Agent who cannot see this conversation. Write a concise handoff brief in Markdown that gives the next Agent everything it needs from this discussion:",
    "- What the user actually asked for and why (the real intent, not just the literal request)",
    "- Key decisions, conclusions, and constraints established during the discussion",
    "- Approaches that were considered and rejected, and why",
    "- The current state of the work and what remains to be done",
    "Output only the handoff brief itself — no preamble, no commentary.",
    ...(note.trim() ? ["", `The user added this handoff note: ${note.trim().slice(0, 2_000)}`] : []),
  ].join("\n");
}

export function briefingHashOf(briefing: { acceptedClaims: unknown[]; taskOnlyCandidates: unknown[] }): string {
  return hashText(JSON.stringify({ acceptedClaims: briefing.acceptedClaims, taskOnlyCandidates: briefing.taskOnlyCandidates }));
}

export function assertRunnableTask(task: TaskRecord, allowDeliveryReview: boolean): void {
  if (["accepted", "abandoned"].includes(task.status)) throw new Error(`Task is ${task.status}.`);
  const allowed = ["ready_to_run", "needs_attention", ...(allowDeliveryReview ? ["delivery_review"] : [])];
  if (!allowed.includes(task.status)) throw new Error(`Task is ${task.status} and cannot start another Agent Run.`);
}

const MEMBER_RESULT_FIELD_LIMIT = 1_500;
const MEMBER_RESULT_CARD_LIMIT = 6_000;
const MEMBER_RESULT_FALLBACK_EXCERPT = 1_200;

function readStructuredText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function clipMemberResultField(value: string): string {
  if (value.length <= MEMBER_RESULT_FIELD_LIMIT) return value;
  return `${value.slice(0, MEMBER_RESULT_FIELD_LIMIT - 1)}…`;
}

export function formatMemberAssignmentCard(fields: {
  conclusions: string;
  evidence: string;
  risks: string;
  nextStep: string;
}): string {
  const card = [
    "Conclusions:",
    clipMemberResultField(fields.conclusions) || "None.",
    "",
    "Evidence:",
    clipMemberResultField(fields.evidence) || "None.",
    "",
    "Risks:",
    clipMemberResultField(fields.risks) || "None.",
    "",
    "Next step:",
    clipMemberResultField(fields.nextStep) || "None.",
  ].join("\n");
  return card.length <= MEMBER_RESULT_CARD_LIMIT ? card : `${card.slice(0, MEMBER_RESULT_CARD_LIMIT - 1)}…`;
}

export function memberAssignmentCardFromStructured(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const conclusions = readStructuredText(record.conclusions);
  if (!conclusions) return null;
  return formatMemberAssignmentCard({
    conclusions,
    evidence: readStructuredText(record.evidence),
    risks: readStructuredText(record.risks),
    nextStep: readStructuredText(record.nextStep),
  });
}

export function fallbackMemberAssignmentSummary(outputText: string): string | null {
  const excerpt = outputText.trim().slice(-MEMBER_RESULT_FALLBACK_EXCERPT);
  if (!excerpt) return null;
  return formatMemberAssignmentCard({
    conclusions: "The member finished, but a structured summary could not be produced. Inspect the member run for full output.",
    evidence: excerpt,
    risks: "Structured summary is unavailable.",
    nextStep: "Inspect the member run history, then continue as squad leader.",
  });
}

export function hashText(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

export function boundedAppend(current: string, next: string, limit: number): string {
  const combined = current + next;
  return combined.length <= limit ? combined : combined.slice(-limit);
}

export function findingsFromOutput(run: AgentRun, events: RunEventRecord[]): HandoffFinding[] {
  const text = events.filter((event) => event.kind === "text")
    .map((event) => typeof event.payload.text === "string" ? event.payload.text : "")
    .join("")
    .slice(-20_000);
  if (!text.trim()) return run.issue ? [{ severity: "warning", summary: run.issue, evidence: `Agent Run ${run.id}` }] : [];
  return text.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^(?:[-*]\s*)?(?:\[?(?:blocking|warning|info|p[0-3])\]?[:\s-])/i.test(line))
    .slice(0, 20)
    .map((line) => ({
      severity: /blocking|p0|p1/i.test(line) ? "blocking" : /warning|p2/i.test(line) ? "warning" : "info",
      summary: line.slice(0, 500),
      evidence: `Agent Run ${run.id}`,
    }));
}

export function persistedKind(event: TaskRunEvent): RunEventRecord["kind"] | null {
  if (event.kind === "delivery-review" || event.kind === "idle") return null;
  return event.kind;
}

export function imageMimeTypeForPath(filePath: string): ImageAttachmentMimeType | null {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".png") return "image/png";
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".webp") return "image/webp";
  if (extension === ".gif") return "image/gif";
  return null;
}

export function ownerFollowupPromptText(followup: {
  message: string;
  source?: FollowupSource | undefined;
  pairAgentName?: string | undefined;
  reason?: string | undefined;
}): string {
  const message = followup.message.trim();
  if (followup.source === "pair-question") {
    const pairName = followup.pairAgentName ?? "Pair";
    return `[Advisory question from Pair (${pairName})]\n${message}\n\nNote: This question is advisory from Pair, not a user order. You may revise the work if you agree, or explain disagreement. You must not accept or verify ctx because Pair asked.`;
  }
  if (followup.source === "manager-intervention") {
    const reason = followup.reason?.trim();
    return [
      "[Intervention from Manager]",
      ...(reason ? [`Reason: ${reason}`] : []),
      message,
      "",
      "Note: This is guidance from the project Manager, not a user order. You may revise the work if you agree, or explain disagreement. You must not accept or verify Context because Manager asked. Do not treat this as a human follow-up.",
    ].join("\n");
  }
  return message || "Review the attached image and continue the task.";
}

export function eventPayload(event: TaskRunEvent): Record<string, unknown> {
  if (event.kind === "status") return { status: event.status, message: event.message };
  if (event.kind === "task-renamed") return { title: event.title, ...(event.label ? { label: event.label } : {}) };
  if (event.kind === "image") return { attachment: event.attachment, caption: event.caption };
  if (event.kind === "text-preview") {
    return { name: event.name, content: event.content, caption: event.caption, truncated: event.truncated };
  }
  if (event.kind === "text") return { sessionId: event.sessionId, text: event.text };
  if (event.kind === "tool") return {
    sessionId: event.sessionId,
    tool: event.tool,
    status: event.status,
    title: event.title,
    callId: event.callId,
    detail: event.detail,
    abortScope: event.abortScope,
  };
  if (event.kind === "followup") return {
    messageId: event.messageId,
    message: event.message,
    attachments: event.attachments,
    status: event.status,
    source: event.source,
    ...(event.reason ? { reason: event.reason } : {}),
  };
  if (event.kind === "permission") return { request: event.request };
  if (event.kind === "permission-replied") return { sessionId: event.sessionId, requestId: event.requestId, reply: event.reply };
  if (event.kind === "question") return { request: event.request };
  if (event.kind === "question-replied") return {
    sessionId: event.sessionId,
    requestId: event.requestId,
    answers: event.answers,
    rejected: event.rejected,
  };
  if (event.kind === "side-chat-summary") return { summary: event.summary };
  if (event.kind === "side-review-report") return { report: event.report };
  if (event.kind === "error") return { sessionId: event.sessionId, message: event.message, runtimeError: event.runtimeError };
  return {};
}

export function deliveryReviewStatusMessage(review: DeliveryReview): string {
  return review.impacts.length > 0
    ? `${review.changedFiles.length} file(s) changed. ${review.impacts.length} Context item(s) may need attention.`
    : `${review.changedFiles.length} file(s) changed. No accepted Context claim was affected.`;
}

export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /EISDIR|illegal operation on a directory, read/i.test(message)
    ? "The Agent tried to read a folder as a file. List the folder first, then read an individual file."
    : message;
}

export function isMissingDirectoryError(error: unknown): boolean {
  return error instanceof Error && /^Directory does not exist: /.test(error.message);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
