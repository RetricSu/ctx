import {
  taskFloorBand,
  type TaskFloorBand,
  type TaskRecord,
  type TaskStatus,
} from "../../shared/ipc.js";

export const FLOOR_BANDS: readonly TaskFloorBand[] = ["delivery", "unblock", "repair", "running", "queued"];
export const FLOOR_WAIT_HEAT_MS = 15 * 60 * 1000;

export const FLOOR_BAND_LABELS: Record<TaskFloorBand, string> = {
  delivery: "Delivery",
  unblock: "Unblock",
  repair: "Repair",
  running: "Running",
  queued: "Queued",
};

export interface FloorBrick {
  task: TaskRecord;
  band: TaskFloorBand;
  heat: number;
  live: boolean;
}

export interface FloorBandView {
  id: TaskFloorBand;
  label: string;
  bricks: FloorBrick[];
}

export function taskStatusChangedAt(task: Pick<TaskRecord, "statusChangedAt" | "updatedAt">): string {
  return task.statusChangedAt ?? task.updatedAt;
}

export function floorHeat(input: {
  band: TaskFloorBand;
  statusChangedAt: string;
  live: boolean;
  nowMs: number;
}): number {
  const dwell = Math.max(0, input.nowMs - Date.parse(input.statusChangedAt));
  const wait = Math.min(1, dwell / FLOOR_WAIT_HEAT_MS);
  if (input.band === "queued") return 0.42;
  if (input.band === "running") return input.live ? 0.88 : 0.38 + wait * 0.3;
  return 0.55 + wait * 0.45;
}

export function buildTaskFloor(
  tasks: readonly TaskRecord[],
  liveTaskIds: ReadonlySet<string>,
  nowMs: number,
): FloorBandView[] {
  const buckets: Record<TaskFloorBand, FloorBrick[]> = {
    delivery: [],
    unblock: [],
    repair: [],
    running: [],
    queued: [],
  };
  for (const task of tasks) {
    const band = taskFloorBand(task.status);
    if (!band) continue;
    const live = liveTaskIds.has(task.id);
    buckets[band].push({
      task,
      band,
      live,
      heat: floorHeat({ band, statusChangedAt: taskStatusChangedAt(task), live, nowMs }),
    });
  }
  for (const bricks of Object.values(buckets)) {
    bricks.sort((left, right) => right.heat - left.heat || right.task.updatedAt.localeCompare(left.task.updatedAt));
  }
  return FLOOR_BANDS
    .map((id) => ({ id, label: FLOOR_BAND_LABELS[id], bricks: buckets[id] }))
    .filter((band) => band.bricks.length > 0);
}

export function countFloorTasks(tasks: readonly TaskRecord[]): { waiting: number; running: number; active: number } {
  let waiting = 0;
  let running = 0;
  let active = 0;
  for (const task of tasks) {
    const band = taskFloorBand(task.status);
    if (!band) continue;
    active += 1;
    if (band === "running") running += 1;
    else if (band !== "queued") waiting += 1;
  }
  return { waiting, running, active };
}

export function formatFloorHeadline(counts: { waiting: number; running: number; active: number }): string {
  if (counts.active === 0) return "No active tasks";
  return `${counts.waiting} waiting · ${counts.running} running`;
}

export function formatFloorDwell(statusChangedAt: string, nowMs: number): string {
  const minutes = Math.floor(Math.max(0, nowMs - Date.parse(statusChangedAt)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes === 1) return "1 minute";
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours === 1) return "1 hour";
  if (hours < 24) return `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

export function floorStatusLabel(status: TaskStatus): string {
  if (status === "needs_permission") return "Waiting for permission";
  if (status === "needs_input") return "Waiting for an answer";
  if (status === "delivery_review") return "Ready for delivery review";
  if (status === "needs_attention") return "Needs attention";
  if (status === "context_review") return "Context review";
  if (status === "running") return "Running";
  if (status === "checking") return "Checking";
  if (status === "ready_to_run") return "Queued";
  return status;
}

export function brickDwellCopy(brick: FloorBrick, nowMs: number): string {
  const dwell = formatFloorDwell(taskStatusChangedAt(brick.task), nowMs);
  if (brick.band === "running") {
    if (brick.live) return "Running";
    return dwell === "just now" ? "Quiet" : `Quiet for ${dwell}`;
  }
  if (brick.band === "queued") return "Queued";
  if (dwell === "just now") return "Waiting";
  return `Waiting ${dwell}`;
}
