import type { RuntimeTarget, TaskRecord } from "./ipc.js";
export type FollowupState = "active" | "paused" | "cancelled" | "completed";
export type FollowupTaskState = "pending" | "acting" | "waiting" | "needs_human" | "done";
export const DEFAULT_STALL_LIMIT = 10;
export const MAX_STALL_LIMIT = 50;
export const DEFAULT_BUDGET_SHARE_PERCENT = 50;
/** The human-selected ceiling for a structured entrustment turn. */
export interface ManagerEntrustmentScope {
  taskIds: string[];
  startTasks: boolean;
  repairTasks: boolean;
  autoAccept: boolean;
  createTasks: boolean;
}

export function parseManagerEntrustmentScope(value: unknown): ManagerEntrustmentScope {
  const scope = value as Partial<ManagerEntrustmentScope> | null;
  if (!Array.isArray(scope?.taskIds) || scope.taskIds.some((id) => typeof id !== "string" || !id || id.trim() !== id || id.includes(","))
    || typeof scope.startTasks !== "boolean" || typeof scope.repairTasks !== "boolean")
    throw new Error("Invalid Manager entrustment scope.");
  // Older renderers omit the standing-entrustment switches; default them off.
  const autoAccept = scope.autoAccept === undefined ? false : scope.autoAccept;
  const createTasks = scope.createTasks === undefined ? false : scope.createTasks;
  if (typeof autoAccept !== "boolean" || typeof createTasks !== "boolean")
    throw new Error("Invalid Manager entrustment scope.");
  return { taskIds: scope.taskIds.length ? parseFollowupTaskIds(scope.taskIds.join(",")) : [], startTasks: scope.startTasks, repairTasks: scope.repairTasks, autoAccept, createTasks };
}

export interface FollowupPolicy {
  followupId: string;
  taskId: string;
  revision: number;
  actionId: string;
  taskRevision: string;
  kind: "start" | "attention" | "delivery" | "triage";
}
export interface FollowupAction extends FollowupPolicy {
  status: "prepared" | "dispatched" | "succeeded" | "failed" | "uncertain";
  runId: string | null;
  result: string;
  /** Progress fingerprint captured when the action was reserved; stall detection compares against it. */
  progressKey: string | null;
}
/** Record-level triage reservation: list maintenance is not bound to a single task. */
export interface FollowupTriage {
  actionId: string;
  revision: number;
  status: "prepared" | "dispatched" | "succeeded" | "failed" | "uncertain";
  runId: string | null;
  result: string;
  /** Untriaged task ids presented to the Manager in this turn. */
  taskIds: string[];
  /** In-flight deadline: past this time without a receipt the triage turn is uncertain. */
  checkAt: string | null;
  /** Backoff: do not reserve another triage turn for the same unclassified tasks before this time. */
  retryAt: string | null;
}
export interface FollowupTask {
  taskId: string;
  boundaryKey: string;
  state: FollowupTaskState;
  incidentId: string;
  attempts: number;
  /** Consecutive automatic actions without observable progress; any progress resets it. */
  stallCount: number;
  /** Last action id whose stall contribution was evaluated; prevents double counting. */
  stallEvaluatedActionId: string | null;
  checks: number;
  expiresAt: string;
  nextCheckAt: string | null;
  lastRevision: string | null;
  lastAction: string;
  nextStep: string;
  action: FollowupAction | null;
}
export interface ManagerFollowup {
  id: string;
  repoId: string;
  goal: string;
  constraints: string;
  stopCondition: string;
  startTasks: boolean;
  repairTasks: boolean;
  /** Human-set switch: delivery turns may call accept_task when the project check passes. */
  autoAccept: boolean;
  /** Human-set switch: triage turns may create new tasks under this entrustment. */
  createTasks: boolean;
  /** Inner budget: max percent of a provider usage window this entrustment may consume; null = default. */
  budgetShare: number | null;
  /** Consecutive no-progress actions before a task is handed back to the human. */
  stallLimit: number;
  /** Tasks the Manager or human judged out of scope; never re-triaged. */
  declinedTaskIds: string[];
  /** Open tasks exist that no active arrangement covers; a triage turn should classify them. */
  needsTriage: boolean;
  triage: FollowupTriage | null;
  /** Project-wide entrustment (created without an explicit list); never auto-completes. */
  standing: boolean;
  state: FollowupState;
  revision: number;
  source: {
    runId: string;
    messageId: string;
    text: string;
  };
  latestInstruction?: {
    runId: string;
    messageId: string;
    text: string;
  };
  targetRunId: string;
  target: RuntimeTarget;
  tasks: FollowupTask[];
  createdAt: string;
  updatedAt: string;
  notice: string;
}
export interface CreateManagerFollowupInput {
  goal: string;
  /** Comma-separated task ids in priority order; empty means a project-wide entrustment triaged by the Manager. */
  taskIds: string;
  constraints: string;
  stopCondition: string;
  startTasks: boolean;
  repairTasks: boolean;
  autoAccept?: boolean;
  createTasks?: boolean;
  budgetShare?: number | null;
  stallLimit?: number;
}
export interface UpdateManagerFollowupInput {
  id: string;
  operation: "pause" | "resume" | "cancel" | "update";
  constraints?: string;
  goal?: string;
  stopCondition?: string;
  /** Reorder/narrow the current list (subset of existing ids). */
  taskIds?: string;
  /** Append newly entrusted or triaged tasks (expansion; allowed for human turns and triage turns). */
  addTaskIds?: string;
  /** Mark tasks out of scope; removes them from the list and prevents re-triage. */
  declineTaskIds?: string;
  startTasks?: boolean;
  repairTasks?: boolean;
  autoAccept?: boolean;
  createTasks?: boolean;
  budgetShare?: number | null;
  stallLimit?: number;
}
export function followupTaskBoundary(task: TaskRecord): string {
  return JSON.stringify([task.ownerAgentId, task.accessMode, task.runtimeSelection, task.initialMessage, task.checkCommand, task.worktreePath]);
}
export function followupTaskRevision(task: TaskRecord): string {
  return JSON.stringify([task.updatedAt, task.status, task.ownerAgentId, task.accessMode, task.runtimeSelection, task.conversation?.sessionId, task.initialMessage, task.checkCommand, task.worktreePath]);
}
/** Observable progress fingerprint: status, failure reason and latest main-run output. Any change resets the stall counter. */
export function followupProgressKey(task: TaskRecord, latestMainOutputFingerprint: string | null): string {
  return JSON.stringify([task.status, task.issue ?? null, latestMainOutputFingerprint]);
}
export function parseFollowupTaskIds(text: string): string[] {
  if (typeof text !== "string")
    throw new Error("taskIds must be comma-separated task ids.");
  const ids = text.split(",").map((id) => id.trim()).filter(Boolean);
  if (!ids.length || ids.length > 32 || new Set(ids).size !== ids.length || ids.some((id) => id.length > 200)) {
    throw new Error("Choose 1–32 distinct task ids in priority order.");
  }
  return ids;
}
/** Like parseFollowupTaskIds but accepts an empty string (project-wide entrustment). */
export function parseFollowupTaskIdsAllowEmpty(text: string): string[] {
  if (typeof text === "string" && !text.trim()) return [];
  return parseFollowupTaskIds(text);
}
function assertSwitchFields(r: { autoAccept?: unknown; createTasks?: unknown; budgetShare?: unknown; stallLimit?: unknown }): void {
  for (const key of ["autoAccept", "createTasks"] as const)
    if (r[key] !== undefined && typeof r[key] !== "boolean")
      throw new Error(`Invalid ${key}.`);
  if (r.budgetShare !== undefined && r.budgetShare !== null && (typeof r.budgetShare !== "number" || !Number.isFinite(r.budgetShare) || r.budgetShare < 1 || r.budgetShare > 100))
    throw new Error("budgetShare must be a percentage between 1 and 100, or null.");
  if (r.stallLimit !== undefined && (typeof r.stallLimit !== "number" || !Number.isSafeInteger(r.stallLimit) || r.stallLimit < 1 || r.stallLimit > MAX_STALL_LIMIT))
    throw new Error(`stallLimit must be an integer between 1 and ${MAX_STALL_LIMIT}.`);
}
export function parseCreateFollowup(input: unknown): CreateManagerFollowupInput {
  const r = input as CreateManagerFollowupInput;
  if (!r || typeof r !== "object")
    throw new Error("Follow-up required.");
  parseFollowupTaskIdsAllowEmpty(r.taskIds);
  for (const k of ["goal", "constraints", "stopCondition"] as const)
    if (typeof r[k] !== "string" || !r[k].trim() || r[k].length > 8000)
      throw new Error(`Invalid ${k}.`);
  if (typeof r.startTasks !== "boolean" || typeof r.repairTasks !== "boolean")
    throw new Error("Explicit action scope required.");
  assertSwitchFields(r);
  return r;
}
export function parseFollowupUpdate(input: unknown): UpdateManagerFollowupInput {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Follow-up update required.");
  const r = input as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id.trim() || !["pause", "resume", "cancel", "update"].includes(String(r.operation)))
    throw new Error("Invalid follow-up id or operation.");
  for (const key of ["goal", "constraints", "stopCondition", "taskIds", "addTaskIds", "declineTaskIds"] as const) {
    if (r[key] !== undefined && (typeof r[key] !== "string" || !r[key].trim() || r[key].length > 8000))
      throw new Error(`Invalid ${key}.`);
  }
  for (const key of ["startTasks", "repairTasks", "autoAccept", "createTasks"] as const)
    if (r[key] !== undefined && typeof r[key] !== "boolean")
      throw new Error(`Invalid ${key}.`);
  assertSwitchFields(r as { budgetShare?: unknown; stallLimit?: unknown });
  if (r.taskIds !== undefined)
    parseFollowupTaskIdsAllowEmpty(r.taskIds as string);
  if (r.addTaskIds !== undefined)
    parseFollowupTaskIds(r.addTaskIds as string);
  if (r.declineTaskIds !== undefined)
    parseFollowupTaskIds(r.declineTaskIds as string);
  return r as unknown as UpdateManagerFollowupInput;
}
export function assertManagerFollowup(value: unknown): asserts value is ManagerFollowup {
  if (!value || typeof value !== "object")
    throw new Error("Invalid Manager follow-up.");
  const r = value as ManagerFollowup;
  const source = (v: unknown) => !!v && typeof v === "object" && ["text", "runId", "messageId"].every((key) => typeof (v as Record<string, unknown>)[key] === "string" && !!(v as Record<string, unknown>)[key]);
  if (![r.id, r.repoId, r.goal, r.targetRunId, r.notice].every((v) => typeof v === "string") || !source(r.source) || (r.latestInstruction && !source(r.latestInstruction))) throw new Error("Invalid Manager follow-up source.");
  const date = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));
  if (!r.id || !r.repoId || !r.goal || !["active", "paused", "cancelled", "completed"].includes(r.state)
    || !Number.isSafeInteger(r.revision) || r.revision < 1 || typeof r.constraints !== "string" || typeof r.stopCondition !== "string"
    || typeof r.startTasks !== "boolean" || typeof r.repairTasks !== "boolean" || typeof r.autoAccept !== "boolean" || typeof r.createTasks !== "boolean"
    || (r.budgetShare !== null && (typeof r.budgetShare !== "number" || r.budgetShare < 1 || r.budgetShare > 100))
    || !Number.isSafeInteger(r.stallLimit) || r.stallLimit < 1 || r.stallLimit > MAX_STALL_LIMIT
    || !Array.isArray(r.declinedTaskIds) || r.declinedTaskIds.some((id) => typeof id !== "string") || typeof r.needsTriage !== "boolean"
    || !r.source?.text || !r.source.messageId || !r.source.runId
    || !r.targetRunId || !r.target?.runtimeId || !date(r.createdAt) || !date(r.updatedAt)
    || !Array.isArray(r.tasks) || r.tasks.length > 32 || new Set(r.tasks.map((t) => t.taskId)).size !== r.tasks.length)
    throw new Error("Invalid Manager follow-up.");
  const triage = r.triage;
  if (triage && (!triage.actionId || !Number.isSafeInteger(triage.revision) || !["prepared", "dispatched", "succeeded", "failed", "uncertain"].includes(triage.status)
    || (triage.runId !== null && typeof triage.runId !== "string") || typeof triage.result !== "string"
    || (triage.checkAt !== null && !date(triage.checkAt)) || (triage.retryAt !== null && !date(triage.retryAt))
    || !Array.isArray(triage.taskIds) || triage.taskIds.some((id) => typeof id !== "string")))
    throw new Error("Invalid Manager follow-up triage.");
  if (typeof r.standing !== "boolean")
    throw new Error("Invalid Manager follow-up.");
  for (const t of r.tasks) {
    if (!t.taskId || typeof t.boundaryKey !== "string" || !t.incidentId || !["pending", "acting", "waiting", "needs_human", "done"].includes(t.state)
      || !Number.isSafeInteger(t.attempts) || t.attempts < 0 || !Number.isSafeInteger(t.stallCount) || t.stallCount < 0 || !Number.isSafeInteger(t.checks) || t.checks < 0
      || (t.stallEvaluatedActionId !== null && typeof t.stallEvaluatedActionId !== "string")
      || !date(t.expiresAt) || (t.nextCheckAt !== null && !date(t.nextCheckAt)) || typeof t.lastAction !== "string" || typeof t.nextStep !== "string"
      || (t.lastRevision !== null && typeof t.lastRevision !== "string"))
      throw new Error("Invalid Manager follow-up task.");
    const a = t.action;
    if (a && (a.followupId !== r.id || a.taskId !== t.taskId || !a.actionId || !Number.isSafeInteger(a.revision)
      || !["start", "attention", "delivery"].includes(a.kind) || !["prepared", "dispatched", "succeeded", "failed", "uncertain"].includes(a.status)
      || typeof a.taskRevision !== "string" || typeof a.result !== "string" || (a.runId !== null && typeof a.runId !== "string")
      || (a.progressKey !== null && typeof a.progressKey !== "string")))
      throw new Error("Invalid Manager follow-up action.");
  }
}
