import assert from "node:assert/strict";
import test from "node:test";
import { applyTaskStatus, type TaskRecord, type TaskStatus } from "../../shared/ipc.js";
import {
  brickDwellCopy,
  buildTaskFloor,
  countFloorTasks,
  FLOOR_WAIT_HEAT_MS,
  floorHeat,
  formatFloorHeadline,
  taskStatusChangedAt,
} from "./task-floor.js";

const NOW = "2026-09-04T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);

function task(id: string, status: TaskStatus, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    repoId: "repo",
    title: id,
    checkCommand: "",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: "agent_generalist",
    agentSnapshot: null,
    status,
    ctxInit: "not_needed",
    branchName: "ctx/task",
    baseHead: "abc",
    worktreePath: "/tmp/task",
    createdAt: NOW,
    updatedAt: NOW,
    statusChangedAt: NOW,
    issue: null,
    ...extra,
  };
}

test("floor omits finished tasks and groups the rest by attention band", () => {
  const bands = buildTaskFloor([
    task("done", "accepted"),
    task("gone", "abandoned"),
    task("ship", "delivery_review"),
    task("ask", "needs_input"),
    task("perm", "needs_permission"),
    task("fix", "needs_attention"),
    task("kickoff", "context_review"),
    task("live", "running"),
    task("check", "checking"),
    task("wait", "ready_to_run"),
  ], new Set(["live"]), NOW_MS);

  assert.deepEqual(bands.map((band) => [band.id, band.bricks.map((brick) => brick.task.id)]), [
    ["delivery", ["ship"]],
    ["unblock", ["ask", "perm"]],
    ["repair", ["fix", "kickoff"]],
    ["running", ["live", "check"]],
    ["queued", ["wait"]],
  ]);
});

test("waiting heat climbs with dwell and running heat follows liveness, not work duration", () => {
  const fresh = floorHeat({ band: "unblock", statusChangedAt: NOW, live: false, nowMs: NOW_MS });
  const aged = floorHeat({
    band: "unblock",
    statusChangedAt: new Date(NOW_MS - FLOOR_WAIT_HEAT_MS).toISOString(),
    live: true,
    nowMs: NOW_MS,
  });
  const liveRun = floorHeat({ band: "running", statusChangedAt: NOW, live: true, nowMs: NOW_MS });
  const quietRun = floorHeat({
    band: "running",
    statusChangedAt: new Date(NOW_MS - FLOOR_WAIT_HEAT_MS).toISOString(),
    live: false,
    nowMs: NOW_MS,
  });
  const queued = floorHeat({ band: "queued", statusChangedAt: new Date(NOW_MS - FLOOR_WAIT_HEAT_MS).toISOString(), live: false, nowMs: NOW_MS });

  assert.equal(fresh, 0.55);
  assert.equal(aged, 1);
  assert.equal(liveRun, 0.88);
  assert.ok(quietRun < liveRun);
  assert.equal(queued, 0.42);
});

test("hotter bricks sort first inside a band", () => {
  const bands = buildTaskFloor([
    task("old", "needs_permission", { statusChangedAt: new Date(NOW_MS - FLOOR_WAIT_HEAT_MS).toISOString() }),
    task("new", "needs_input", { statusChangedAt: NOW }),
  ], new Set(), NOW_MS);
  assert.deepEqual(bands[0]?.bricks.map((brick) => brick.task.id), ["old", "new"]);
});

test("headline counts waiting versus running and ignores finished work", () => {
  const counts = countFloorTasks([
    task("a", "delivery_review"),
    task("b", "needs_permission"),
    task("c", "running"),
    task("d", "ready_to_run"),
    task("e", "accepted"),
  ]);
  assert.deepEqual(counts, { waiting: 2, running: 1, active: 4 });
  assert.equal(formatFloorHeadline(counts), "2 waiting · 1 running");
  assert.equal(formatFloorHeadline({ waiting: 0, running: 0, active: 0 }), "No active tasks");
});

test("legacy tasks without statusChangedAt fall back to updatedAt", () => {
  const record = task("legacy", "running");
  delete record.statusChangedAt;
  record.updatedAt = "2026-09-04T11:00:00.000Z";
  assert.equal(taskStatusChangedAt(record), "2026-09-04T11:00:00.000Z");
});

test("applyTaskStatus keeps the floor clock when the band does not change", () => {
  const started = task("run", "running", { statusChangedAt: "2026-09-04T11:00:00.000Z" });
  const checking = applyTaskStatus(started, "checking", NOW, null);
  assert.equal(checking.statusChangedAt, "2026-09-04T11:00:00.000Z");
  const blocked = applyTaskStatus(checking, "needs_permission", NOW, null);
  assert.equal(blocked.statusChangedAt, NOW);
});

test("brick copy names waiting time and running quiet without implying completion", () => {
  const waiting = buildTaskFloor([task("ask", "needs_input")], new Set(), NOW_MS)[0]!.bricks[0]!;
  const live = buildTaskFloor([task("run", "running")], new Set(["run"]), NOW_MS)[0]!.bricks[0]!;
  assert.equal(brickDwellCopy(waiting, NOW_MS), "Waiting");
  assert.equal(brickDwellCopy(live, NOW_MS), "Running");
});
