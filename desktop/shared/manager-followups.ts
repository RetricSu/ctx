import type { RuntimeTarget, TaskRecord } from "./ipc.js";
export type FollowupState = "active" | "paused" | "cancelled" | "completed";
export type FollowupTaskState = "pending" | "acting" | "waiting" | "needs_human" | "done";
/** The human-selected ceiling for a structured entrustment turn. */
export interface ManagerEntrustmentScope {
  taskIds: string[];
  startTasks: boolean;
  repairTasks: boolean;
}

export function parseManagerEntrustmentScope(value: unknown): ManagerEntrustmentScope {
  const scope = value as Partial<ManagerEntrustmentScope> | null;
  if (!Array.isArray(scope?.taskIds) || scope.taskIds.some((id) => typeof id !== "string" || !id || id.trim() !== id || id.includes(","))
    || typeof scope.startTasks !== "boolean" || typeof scope.repairTasks !== "boolean")
    throw new Error("Invalid Manager entrustment scope.");
  return { taskIds: parseFollowupTaskIds(scope.taskIds.join(",")), startTasks: scope.startTasks, repairTasks: scope.repairTasks };
}

export interface FollowupPolicy {
  followupId: string;
  taskId: string;
  revision: number;
  actionId: string;
  taskRevision: string;
  kind: "start" | "attention" | "delivery";
}
export interface FollowupAction extends FollowupPolicy {
  status: "prepared" | "dispatched" | "succeeded" | "failed" | "uncertain";
  runId: string | null;
  result: string;
}
export interface FollowupTask {
  taskId: string;
  boundaryKey: string;
  state: FollowupTaskState;
  incidentId: string;
  attempts: number;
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
  taskIds: string;
  constraints: string;
  stopCondition: string;
  startTasks: boolean;
  repairTasks: boolean;
}
export interface UpdateManagerFollowupInput {
  id: string;
  operation: "pause" | "resume" | "cancel" | "update";
  constraints?: string;
  goal?: string;
  stopCondition?: string;
  taskIds?: string;
  startTasks?: boolean;
  repairTasks?: boolean;
}
export function followupTaskBoundary(task: TaskRecord): string {
  return JSON.stringify([task.ownerAgentId, task.accessMode, task.runtimeSelection, task.initialMessage, task.checkCommand, task.worktreePath]);
}
export function followupTaskRevision(task: TaskRecord): string {
  return JSON.stringify([task.updatedAt, task.status, task.ownerAgentId, task.accessMode, task.runtimeSelection, task.conversation?.sessionId, task.initialMessage, task.checkCommand, task.worktreePath]);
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
export function parseFollowupUpdate(input: unknown): UpdateManagerFollowupInput {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Follow-up update required.");
  const r = input as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id.trim() || !["pause", "resume", "cancel", "update"].includes(String(r.operation)))
    throw new Error("Invalid follow-up id or operation.");
  for (const key of ["goal", "constraints", "stopCondition", "taskIds"] as const) {
    if (r[key] !== undefined && (typeof r[key] !== "string" || !r[key].trim() || r[key].length > 8000))
      throw new Error(`Invalid ${key}.`);
  }
  for (const key of ["startTasks", "repairTasks"] as const)
    if (r[key] !== undefined && typeof r[key] !== "boolean")
      throw new Error(`Invalid ${key}.`);
  if (r.taskIds !== undefined)
    parseFollowupTaskIds(r.taskIds as string);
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
    || typeof r.startTasks !== "boolean" || typeof r.repairTasks !== "boolean" || !r.source?.text || !r.source.messageId || !r.source.runId
    || !r.targetRunId || !r.target?.runtimeId || !date(r.createdAt) || !date(r.updatedAt)
    || !Array.isArray(r.tasks) || r.tasks.length > 32 || !r.tasks.length || new Set(r.tasks.map((t) => t.taskId)).size !== r.tasks.length)
    throw new Error("Invalid Manager follow-up.");
  for (const t of r.tasks) {
    if (!t.taskId || typeof t.boundaryKey !== "string" || !t.incidentId || !["pending", "acting", "waiting", "needs_human", "done"].includes(t.state)
      || !Number.isSafeInteger(t.attempts) || t.attempts < 0 || !Number.isSafeInteger(t.checks) || t.checks < 0
      || !date(t.expiresAt) || (t.nextCheckAt !== null && !date(t.nextCheckAt)) || typeof t.lastAction !== "string" || typeof t.nextStep !== "string"
      || (t.lastRevision !== null && typeof t.lastRevision !== "string"))
      throw new Error("Invalid Manager follow-up task.");
    const a = t.action;
    if (a && (a.followupId !== r.id || a.taskId !== t.taskId || !a.actionId || !Number.isSafeInteger(a.revision)
      || !["start", "attention", "delivery"].includes(a.kind) || !["prepared", "dispatched", "succeeded", "failed", "uncertain"].includes(a.status)
      || typeof a.taskRevision !== "string" || typeof a.result !== "string" || (a.runId !== null && typeof a.runId !== "string")))
      throw new Error("Invalid Manager follow-up action.");
  }
}
