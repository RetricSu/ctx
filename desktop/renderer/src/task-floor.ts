import {
  isAgentRunBusy,
  isAgentRunInProgress,
  taskFloorBand,
  toFloorRun,
  type FloorRun,
  type TaskRecord,
  type TaskStatus,
} from "../../shared/ipc.js";
import { taskStatusLabel, taskStatusTone } from "./task-status.js";

export const FLOOR_BRICK_MIN_WIDTH_PX = 6;
export const FLOOR_BRICK_PX_PER_MINUTE = 1;
export const FLOOR_BRICK_MAX_WIDTH_PX = 420;

export type FloorView = "global" | "board";

export const FLOOR_VIEW_KEY = "ctx-desktop:task-floor-view";

export function readFloorView(storage?: Pick<Storage, "getItem"> | null): FloorView {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    const value = store?.getItem(FLOOR_VIEW_KEY);
    return value === "board" ? "board" : "global";
  } catch {
    return "global";
  }
}

export function writeFloorView(view: FloorView, storage?: Pick<Storage, "setItem"> | null): void {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    store?.setItem(FLOOR_VIEW_KEY, view);
  } catch {
    // Storage is best-effort
  }
}

export type FloorBrickTone = "success" | "warning" | "todo" | "muted" | "danger";

export interface FloorBrick {
  task: TaskRecord;
  durationMs: number;
  widthPx: number;
  live: boolean;
  tone: FloorBrickTone;
}

export type FloorSectionId = "todo" | "running" | "delivery" | "completed" | "abandoned";

export interface FloorSection {
  id: FloorSectionId;
  title: string;
  hint: string;
  bricks: FloorBrick[];
}

export function taskStatusChangedAt(task: Pick<TaskRecord, "statusChangedAt" | "updatedAt">): string {
  return task.statusChangedAt ?? task.updatedAt;
}

export function agentRunDurationMs(
  run: Pick<FloorRun, "startedAt" | "completedAt" | "updatedAt" | "status" | "activeMs" | "busyStartedAt">,
  nowMs: number,
): number {
  if (run.activeMs !== undefined || run.busyStartedAt !== undefined) {
    let total = run.activeMs ?? 0;
    if (run.busyStartedAt && isAgentRunBusy(run.status)) {
      const start = Date.parse(run.busyStartedAt);
      if (Number.isFinite(start)) total += Math.max(0, nowMs - start);
    }
    return total;
  }
  if (!run.startedAt) return 0;
  const start = Date.parse(run.startedAt);
  if (!Number.isFinite(start)) return 0;
  const end = run.completedAt
    ? Date.parse(run.completedAt)
    : isAgentRunInProgress(run.status)
      ? nowMs
      : Date.parse(run.updatedAt);
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, end - start);
}

export function mainLaneDurationMs(runs: readonly FloorRun[], taskId: string, nowMs: number): number {
  let total = 0;
  for (const run of runs) {
    if (run.taskId !== taskId || run.lane !== "main") continue;
    total += agentRunDurationMs(run, nowMs);
  }
  return total;
}

export function floorBrickWidthPx(durationMs: number): number {
  if (durationMs <= 0) return FLOOR_BRICK_MIN_WIDTH_PX;
  return Math.min(
    FLOOR_BRICK_MAX_WIDTH_PX,
    FLOOR_BRICK_MIN_WIDTH_PX + Math.round((durationMs / 60_000) * FLOOR_BRICK_PX_PER_MINUTE),
  );
}

export function mergeFloorAgentRuns(
  current: readonly FloorRun[],
  listed: readonly FloorRun[],
): FloorRun[] {
  const next = current.map(toFloorRun);
  const indexById = new Map(next.map((run, index) => [run.id, index]));
  for (const run of listed) {
    if (run.lane !== "main") continue;
    const slim = toFloorRun(run);
    const index = indexById.get(slim.id);
    if (index === undefined) {
      indexById.set(slim.id, next.length);
      next.push(slim);
      continue;
    }
    const existing = next[index];
    if (existing && existing.updatedAt >= slim.updatedAt) continue;
    next[index] = slim;
  }
  return next;
}

export function upsertFloorRun(current: readonly FloorRun[], incoming: FloorRun): FloorRun[] {
  if (incoming.lane !== "main") return [...current];
  const slim = toFloorRun(incoming);
  const index = current.findIndex((run) => run.id === slim.id);
  if (index < 0) return [...current, slim];
  if (current[index]?.updatedAt === slim.updatedAt) return [...current];
  return current.map((run, runIndex) => (runIndex === index ? slim : run));
}

export function floorBrickTone(status: TaskStatus): FloorBrickTone {
  switch (taskStatusTone(status)) {
    case "working":
      return "success";
    case "attention":
      return "warning";
    case "todo":
      return "todo";
    case "completed":
      return "muted";
    case "abandoned":
      return "danger";
  }
}

export function buildTaskFloor(
  tasks: readonly TaskRecord[],
  runs: readonly FloorRun[],
  liveTaskIds: ReadonlySet<string>,
  nowMs: number,
): FloorBrick[] {
  const durationByTask = new Map<string, number>();
  for (const run of runs) {
    if (run.lane !== "main") continue;
    durationByTask.set(run.taskId, (durationByTask.get(run.taskId) ?? 0) + agentRunDurationMs(run, nowMs));
  }
  return tasks.map((task) => {
    const durationMs = durationByTask.get(task.id) ?? 0;
    return {
      task,
      durationMs,
      widthPx: floorBrickWidthPx(durationMs),
      live: liveTaskIds.has(task.id),
      tone: floorBrickTone(task.status),
    };
  });
}

export function floorSectionId(status: TaskStatus): FloorSectionId {
  if (status === "delivery_review") return "delivery";
  if (status === "ready_to_run") return "todo";
  if (status === "accepted") return "completed";
  if (status === "abandoned") return "abandoned";
  return "running";
}

export function buildTaskFloorSections(bricks: readonly FloorBrick[]): FloorSection[] {
  const sections: Record<FloorSectionId, FloorSection> = {
    todo: { id: "todo", title: "Todo", hint: "Ready to start", bricks: [] },
    running: { id: "running", title: "Running", hint: "In progress or waiting", bricks: [] },
    delivery: { id: "delivery", title: "Delivery", hint: "Ready for review", bricks: [] },
    completed: { id: "completed", title: "Completed", hint: "Accepted tasks", bricks: [] },
    abandoned: { id: "abandoned", title: "Abandoned", hint: "Set aside", bricks: [] },
  };
  for (const brick of bricks) sections[floorSectionId(brick.task.status)].bricks.push(brick);
  for (const section of Object.values(sections)) {
    section.bricks.sort((left, right) =>
      right.task.createdAt.localeCompare(left.task.createdAt)
      || left.task.id.localeCompare(right.task.id));
  }
  return [sections.todo, sections.running, sections.delivery, sections.completed, sections.abandoned];
}

export interface FloorTaskCounts {
  todo: number;
  waiting: number;
  running: number;
  active: number;
  completed: number;
  abandoned: number;
}

export function countFloorTasks(tasks: readonly TaskRecord[]): FloorTaskCounts {
  let todo = 0;
  let waiting = 0;
  let running = 0;
  let active = 0;
  let completed = 0;
  let abandoned = 0;
  for (const task of tasks) {
    const band = taskFloorBand(task.status);
    if (task.status === "accepted") completed += 1;
    else if (task.status === "abandoned") abandoned += 1;
    else if (band === "queued") {
      todo += 1;
      active += 1;
    } else if (band === "running") {
      running += 1;
      active += 1;
    } else {
      waiting += 1;
      active += 1;
    }
  }
  return { todo, waiting, running, active, completed, abandoned };
}

export function formatFloorHeadline(counts: FloorTaskCounts): string {
  const active = [
    counts.todo > 0 ? `${counts.todo} todo` : null,
    counts.waiting > 0 ? `${counts.waiting} waiting` : null,
    counts.running > 0 ? `${counts.running} running` : null,
  ].filter((part): part is string => part !== null);
  const finished = [
    counts.completed > 0 ? `${counts.completed} completed` : null,
    counts.abandoned > 0 ? `${counts.abandoned} abandoned` : null,
  ].filter((part): part is string => part !== null);
  return [...(active.length > 0 ? active : ["No active tasks"]), ...finished].join(" · ");
}

export function formatFloorDuration(durationMs: number): string {
  const totalSeconds = Math.floor(Math.max(0, durationMs) / 1_000);
  if (totalSeconds < 1) return "no run";
  if (totalSeconds < 60) return totalSeconds === 1 ? "1 second" : `${totalSeconds} seconds`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours === 1) return remainder ? `1 hour ${remainder} min` : "1 hour";
  return remainder ? `${hours} hours ${remainder} min` : `${hours} hours`;
}

export function floorStatusLabel(status: TaskStatus): string {
  return taskStatusLabel(status);
}

export function brickAriaDetail(brick: FloorBrick): string {
  return `${floorStatusLabel(brick.task.status)}, ${formatFloorDuration(brick.durationMs)}`;
}

export function canDragFloorTask(task: TaskRecord): boolean {
  const section = floorSectionId(task.status);
  return section === "todo" || section === "running" || section === "delivery";
}

export function canMoveTaskToSection(task: TaskRecord, targetSectionId: FloorSectionId): boolean {
  const source = floorSectionId(task.status);
  if (source === targetSectionId) return false;
  if (source === "todo") {
    return targetSectionId === "running" || targetSectionId === "abandoned";
  }
  if (source === "running") {
    return targetSectionId === "abandoned";
  }
  if (source === "delivery") {
    return targetSectionId === "completed" || targetSectionId === "abandoned";
  }
  return false;
}

export function boardDropActionLabel(task: TaskRecord, targetSectionId: FloorSectionId): string | null {
  if (!canMoveTaskToSection(task, targetSectionId)) return null;
  if (targetSectionId === "running") return "Drop to start";
  if (targetSectionId === "completed") return "Drop to accept";
  if (targetSectionId === "abandoned") return "Drop to abandon";
  return "Drop to move";
}

