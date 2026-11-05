import assert from "node:assert/strict";
import test from "node:test";
import { applyTaskStatus, type AgentRun, type TaskRecord, type TaskStatus } from "../../shared/ipc.js";
import {
  agentRunDurationMs,
  boardDropActionLabel,
  brickAriaDetail,
  buildTaskFloor,
  buildTaskFloorSections,
  canDragFloorTask,
  canMoveTaskToSection,
  countFloorTasks,
  FLOOR_BRICK_MAX_WIDTH_PX,
  FLOOR_BRICK_MIN_WIDTH_PX,
  FLOOR_BRICK_PX_PER_MINUTE,
  FLOOR_VIEW_KEY,
  floorBrickWidthPx,
  formatFloorDuration,
  formatFloorHeadline,
  mainLaneDurationMs,
  mergeFloorAgentRuns,
  readFloorView,
  taskStatusChangedAt,
  upsertFloorRun,
  writeFloorView,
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

function run(extra: Partial<AgentRun> & Pick<AgentRun, "taskId">): AgentRun {
  return {
    id: extra.id ?? `run-${extra.taskId}`,
    taskId: extra.taskId,
    attempt: extra.attempt ?? 1,
    lane: extra.lane ?? "main",
    agent: extra.agent ?? {
      agentId: "agent_generalist",
      name: "Generalist",
      instructions: "",
      outputContract: "",
      workspaceMode: "read_write",
      accessCeiling: "full",
      continuity: [],
      capturedAt: NOW,
    },
    runtimeTarget: extra.runtimeTarget ?? {
      runtimeId: "opencode",
      profileId: null,
      model: { providerId: "github", modelId: "gpt-5.2" },
      reasoningEffort: null,
    },
    effectiveAccessMode: extra.effectiveAccessMode ?? "full",
    status: extra.status ?? "completed",
    sessionId: extra.sessionId ?? null,
    baseHead: extra.baseHead ?? "abc",
    inputFingerprint: extra.inputFingerprint ?? "in",
    outputFingerprint: extra.outputFingerprint ?? "out",
    inputArtifactIds: extra.inputArtifactIds ?? [],
    outputArtifactIds: extra.outputArtifactIds ?? [],
    startedAt: extra.startedAt ?? NOW,
    updatedAt: extra.updatedAt ?? NOW,
    completedAt: extra.completedAt === undefined ? NOW : extra.completedAt,
    issue: extra.issue ?? null,
    ...(extra.activeMs !== undefined ? { activeMs: extra.activeMs } : {}),
    ...(extra.busyStartedAt !== undefined ? { busyStartedAt: extra.busyStartedAt } : {}),
  };
}

test("floor keeps finished tasks and lays every task as one brick", () => {
  const bricks = buildTaskFloor([
    task("done", "accepted"),
    task("gone", "abandoned"),
    task("ship", "delivery_review"),
    task("ask", "needs_input"),
    task("live", "running"),
    task("wait", "ready_to_run"),
  ], [], new Set(["live"]), NOW_MS);

  assert.deepEqual(bricks.map((brick) => [brick.task.id, brick.task.status, brick.tone]), [
    ["done", "accepted", "muted"],
    ["gone", "abandoned", "danger"],
    ["ship", "delivery_review", "warning"],
    ["ask", "needs_input", "warning"],
    ["live", "running", "success"],
    ["wait", "ready_to_run", "todo"],
  ]);
  assert.ok(bricks.every((brick) => brick.widthPx === FLOOR_BRICK_MIN_WIDTH_PX));
});

test("brick width follows main-lane run duration, not waiting heat", () => {
  const fiveMin = 5 * 60_000;
  const hour = 60 * 60_000;
  const bricks = buildTaskFloor([
    task("short", "accepted"),
    task("long", "running"),
    task("queued", "ready_to_run"),
  ], [
    run({
      taskId: "short",
      startedAt: new Date(NOW_MS - fiveMin).toISOString(),
      completedAt: NOW,
    }),
    run({
      taskId: "long",
      status: "running",
      startedAt: new Date(NOW_MS - hour).toISOString(),
      completedAt: null,
    }),
  ], new Set(["long"]), NOW_MS);

  assert.equal(bricks[0]?.durationMs, fiveMin);
  assert.equal(bricks[0]?.widthPx, floorBrickWidthPx(fiveMin));
  assert.equal(bricks[1]?.durationMs, hour);
  assert.equal(bricks[1]?.widthPx, floorBrickWidthPx(hour));
  assert.equal(bricks[2]?.durationMs, 0);
  assert.equal(bricks[2]?.widthPx, FLOOR_BRICK_MIN_WIDTH_PX);
  assert.ok(bricks[1]!.widthPx > bricks[0]!.widthPx);
  assert.equal(floorBrickWidthPx(60_000), FLOOR_BRICK_MIN_WIDTH_PX + FLOOR_BRICK_PX_PER_MINUTE);
  assert.ok(floorBrickWidthPx(fiveMin) < FLOOR_BRICK_MAX_WIDTH_PX);
});

test("hour-scale main runs keep lengthening until a far cap", () => {
  const hour = 60 * 60_000;
  const threeHours = 3 * hour;
  const day = 24 * hour;
  assert.ok(FLOOR_BRICK_MIN_WIDTH_PX <= 8);
  assert.ok(FLOOR_BRICK_PX_PER_MINUTE <= 2);
  assert.ok(floorBrickWidthPx(hour) < FLOOR_BRICK_MAX_WIDTH_PX);
  assert.ok(floorBrickWidthPx(hour) < floorBrickWidthPx(threeHours));
  assert.ok(floorBrickWidthPx(threeHours) < FLOOR_BRICK_MAX_WIDTH_PX);
  assert.ok(floorBrickWidthPx(threeHours) < floorBrickWidthPx(8 * hour));
  assert.equal(floorBrickWidthPx(day), FLOOR_BRICK_MAX_WIDTH_PX);
  const bricks = buildTaskFloor([
    task("marathon", "running"),
  ], [
    run({
      taskId: "marathon",
      status: "running",
      startedAt: new Date(NOW_MS - day).toISOString(),
      completedAt: null,
    }),
  ], new Set(["marathon"]), NOW_MS);
  assert.equal(bricks[0]?.durationMs, day);
  assert.equal(bricks[0]?.widthPx, FLOOR_BRICK_MAX_WIDTH_PX);
  assert.ok(floorBrickWidthPx(5 * 60_000) < floorBrickWidthPx(20 * 60_000));
  assert.ok(floorBrickWidthPx(20 * 60_000) < FLOOR_BRICK_MAX_WIDTH_PX);
});

test("floor gives todo, running, delivery, completed, and abandoned their own lanes", () => {
  const bricks = buildTaskFloor([
    task("done-short", "accepted", { createdAt: "2026-09-04T10:00:00.000Z" }),
    task("run-long", "running", { createdAt: "2026-09-04T11:30:00.000Z" }),
    task("delivery", "delivery_review", { createdAt: "2026-09-04T09:00:00.000Z" }),
    task("done-long", "abandoned", { createdAt: "2026-09-04T11:00:00.000Z" }),
    task("run-short", "ready_to_run", { createdAt: "2026-09-04T10:30:00.000Z" }),
  ], [
    run({ taskId: "done-short", startedAt: new Date(NOW_MS - 2 * 60_000).toISOString(), completedAt: NOW }),
    run({ taskId: "run-long", startedAt: new Date(NOW_MS - 10 * 60_000).toISOString(), completedAt: NOW }),
    run({ taskId: "delivery", startedAt: new Date(NOW_MS - 5 * 60_000).toISOString(), completedAt: NOW }),
    run({ taskId: "done-long", startedAt: new Date(NOW_MS - 8 * 60_000).toISOString(), completedAt: NOW }),
    run({ taskId: "run-short", startedAt: new Date(NOW_MS - 1 * 60_000).toISOString(), completedAt: NOW }),
  ], new Set(), NOW_MS);

  const sections = buildTaskFloorSections(bricks);
  assert.deepEqual(sections.map((section) => section.id), ["todo", "running", "delivery", "completed", "abandoned"]);
  assert.deepEqual(sections.map((section) => section.bricks.map((brick) => brick.task.id)), [
    ["run-short"],
    ["run-long"],
    ["delivery"],
    ["done-short"],
    ["done-long"],
  ]);
});

test("floor lanes order newest first and tie-break equal createdAt by id", () => {
  const sameDuration = 5 * 60_000;
  const bricks = buildTaskFloor([
    task("newer", "running", { createdAt: "2026-09-04T11:30:00.000Z" }),
    task("older", "running", { createdAt: "2026-09-04T11:00:00.000Z" }),
    task("twin-b", "accepted", { createdAt: "2026-09-04T10:00:00.000Z" }),
    task("twin-a", "abandoned", { createdAt: "2026-09-04T10:00:00.000Z" }),
  ], [
    run({ taskId: "newer", startedAt: new Date(NOW_MS - sameDuration).toISOString(), completedAt: NOW }),
    run({ taskId: "older", startedAt: new Date(NOW_MS - sameDuration).toISOString(), completedAt: NOW }),
    run({ taskId: "twin-b", startedAt: new Date(NOW_MS - sameDuration).toISOString(), completedAt: NOW }),
    run({ taskId: "twin-a", startedAt: new Date(NOW_MS - sameDuration).toISOString(), completedAt: NOW }),
  ], new Set(), NOW_MS);

  const sections = buildTaskFloorSections(bricks);
  const running = sections.find((section) => section.id === "running");
  const completed = sections.find((section) => section.id === "completed");
  const abandoned = sections.find((section) => section.id === "abandoned");
  assert.equal(running?.bricks[0]?.durationMs, sameDuration);
  assert.equal(running?.bricks[1]?.durationMs, sameDuration);
  assert.deepEqual(running?.bricks.map((brick) => brick.task.id), ["newer", "older"]);
  assert.deepEqual(completed?.bricks.map((brick) => brick.task.id), ["twin-b"]);
  assert.deepEqual(abandoned?.bricks.map((brick) => brick.task.id), ["twin-a"]);
});

test("newest createdAt wins inside a lane and same createdAt stays stable by id", () => {
  const bricks = buildTaskFloor([
    task("mid", "running", { createdAt: "2026-09-04T11:00:00.000Z" }),
    task("newest", "running", { createdAt: "2026-09-04T12:00:00.000Z" }),
    task("oldest", "running", { createdAt: "2026-09-04T10:00:00.000Z" }),
    task("twin-b", "running", { createdAt: "2026-09-04T11:30:00.000Z" }),
    task("twin-a", "running", { createdAt: "2026-09-04T11:30:00.000Z" }),
  ], [], new Set(), NOW_MS);

  const sections = buildTaskFloorSections(bricks);
  assert.deepEqual(sections.find((section) => section.id === "running")?.bricks.map((brick) => brick.task.id), [
    "newest",
    "twin-a",
    "twin-b",
    "mid",
    "oldest",
  ]);
});

test("floor lane order does not depend on brick input order", () => {
  const makeBricks = () => buildTaskFloor([
    task("a", "running", { createdAt: "2026-09-04T10:00:00.000Z" }),
    task("b", "running", { createdAt: "2026-09-04T12:00:00.000Z" }),
    task("c", "delivery_review", { createdAt: "2026-09-04T09:00:00.000Z" }),
    task("d", "accepted", { createdAt: "2026-09-04T11:00:00.000Z" }),
  ], [], new Set(), NOW_MS);

  const idsOf = (sections: ReturnType<typeof buildTaskFloorSections>) =>
    sections.map((section) => section.bricks.map((brick) => brick.task.id));
  const expected = idsOf(buildTaskFloorSections(makeBricks()));
  assert.deepEqual(idsOf(buildTaskFloorSections([...makeBricks()].reverse())), expected);
  const rotated = [...makeBricks()];
  rotated.push(rotated.shift()!);
  assert.deepEqual(idsOf(buildTaskFloorSections(rotated)), expected);
  assert.deepEqual(idsOf(buildTaskFloorSections(makeBricks())), [
    [],
    ["b", "a"],
    ["c"],
    ["d"],
    [],
  ]);
});

test("list snapshots upsert by id and do not clobber a newer live run", () => {
  const live = run({
    id: "r1",
    taskId: "keep",
    status: "running",
    updatedAt: "2026-09-04T12:00:00.000Z",
    completedAt: null,
  });
  const stale = run({
    id: "r1",
    taskId: "keep",
    status: "running",
    updatedAt: "2026-09-04T11:59:00.000Z",
    completedAt: null,
  });
  const extra = run({ id: "r2", taskId: "other" });
  const side = run({ id: "r3", taskId: "keep", lane: "side" });
  const merged = mergeFloorAgentRuns([live], [stale, extra, side]);
  assert.equal(merged.find((item) => item.id === "r1")?.updatedAt, live.updatedAt);
  assert.equal(merged.some((item) => item.id === "r2"), true);
  assert.equal(merged.some((item) => item.id === "r3"), false);
  const untouched = mergeFloorAgentRuns([live], []);
  assert.equal(untouched.length, 1);
  assert.equal(untouched[0]?.id, "r1");
  assert.equal(untouched[0]?.updatedAt, live.updatedAt);
  const older = run({
    id: "r1",
    taskId: "keep",
    status: "running",
    updatedAt: "2026-09-04T11:00:00.000Z",
    completedAt: null,
  });
  assert.equal(mergeFloorAgentRuns([older], [live])[0]?.updatedAt, live.updatedAt);
});

test("in-progress main runs use nowMs and completed runs stay bounded", () => {
  const started = new Date(NOW_MS - 12 * 60_000).toISOString();
  const finished = new Date(NOW_MS - 4 * 60_000).toISOString();
  const live = run({
    taskId: "live",
    status: "running",
    startedAt: started,
    completedAt: null,
  });
  const done = run({
    id: "done-run",
    taskId: "done",
    status: "completed",
    startedAt: started,
    completedAt: finished,
  });
  assert.equal(mainLaneDurationMs([live], "live", NOW_MS), 12 * 60_000);
  assert.equal(mainLaneDurationMs([done], "done", NOW_MS), 8 * 60_000);
});

test("side and member lanes do not widen the brick; main runs sum", () => {
  const tenMin = 10 * 60_000;
  const bricks = buildTaskFloor([task("work", "delivery_review")], [
    run({
      id: "main-1",
      taskId: "work",
      startedAt: new Date(NOW_MS - 20 * 60_000).toISOString(),
      completedAt: new Date(NOW_MS - 10 * 60_000).toISOString(),
    }),
    run({
      id: "main-2",
      taskId: "work",
      attempt: 2,
      startedAt: new Date(NOW_MS - tenMin).toISOString(),
      completedAt: NOW,
    }),
    run({
      id: "side",
      taskId: "work",
      lane: "side",
      startedAt: new Date(NOW_MS - 40 * 60_000).toISOString(),
      completedAt: NOW,
    }),
    run({
      id: "member",
      taskId: "work",
      lane: "member",
      startedAt: new Date(NOW_MS - 40 * 60_000).toISOString(),
      completedAt: NOW,
    }),
  ], new Set(), NOW_MS);
  assert.equal(bricks[0]?.durationMs, 20 * 60_000);
  assert.equal(bricks[0]?.widthPx, floorBrickWidthPx(20 * 60_000));
});

test("headline counts waiting versus running and reports finished work", () => {
  const counts = countFloorTasks([
    task("a", "delivery_review"),
    task("b", "needs_permission"),
    task("c", "running"),
    task("d", "ready_to_run"),
    task("e", "accepted"),
  ]);
  assert.deepEqual(counts, { todo: 1, waiting: 2, running: 1, active: 4, completed: 1, abandoned: 0 });
  assert.equal(formatFloorHeadline(counts), "1 todo · 2 waiting · 1 running · 1 completed");
  assert.equal(formatFloorHeadline({ todo: 0, waiting: 0, running: 0, active: 0, completed: 0, abandoned: 0 }), "No active tasks");
  assert.equal(formatFloorHeadline({ todo: 0, waiting: 0, running: 0, active: 0, completed: 6, abandoned: 2 }), "No active tasks · 6 completed · 2 abandoned");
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

test("aria copy names status and duration without a brick title", () => {
  const waiting = buildTaskFloor(
    [task("ask", "needs_input")],
    [run({
      taskId: "ask",
      startedAt: new Date(NOW_MS - 3 * 60_000).toISOString(),
      completedAt: NOW,
    })],
    new Set(),
    NOW_MS,
  )[0]!;
  const live = buildTaskFloor(
    [task("run", "running")],
    [run({
      taskId: "run",
      status: "running",
      startedAt: new Date(NOW_MS - 60_000).toISOString(),
      completedAt: null,
    })],
    new Set(["run"]),
    NOW_MS,
  )[0]!;
  const idle = buildTaskFloor([task("wait", "ready_to_run")], [], new Set(), NOW_MS)[0]!;
  assert.equal(brickAriaDetail(waiting), "Waiting for an answer, 3 minutes");
  assert.equal(brickAriaDetail(live), "Running, 1 minute");
  assert.equal(brickAriaDetail(idle), "Todo, no run");
  assert.equal(formatFloorDuration(0), "no run");
});

test("idle two hours then accept does not widen the brick", () => {
  const busyMs = 12 * 60_000;
  const started = new Date(NOW_MS - 2 * 60 * 60_000 - busyMs).toISOString();
  const idleAt = new Date(NOW_MS - 2 * 60 * 60_000).toISOString();
  const idle = run({
    taskId: "ship",
    status: "idle",
    startedAt: started,
    updatedAt: idleAt,
    completedAt: null,
    activeMs: busyMs,
    busyStartedAt: null,
  });
  const accepted = run({
    taskId: "ship",
    status: "completed",
    startedAt: started,
    updatedAt: NOW,
    completedAt: NOW,
    activeMs: busyMs,
    busyStartedAt: null,
  });
  assert.equal(agentRunDurationMs(idle, NOW_MS), busyMs);
  assert.equal(agentRunDurationMs(accepted, NOW_MS), busyMs);
  assert.equal(mainLaneDurationMs([accepted], "ship", NOW_MS + 60_000), busyMs);
  const bricks = buildTaskFloor([task("ship", "accepted")], [accepted], new Set(), NOW_MS);
  assert.equal(bricks[0]?.durationMs, busyMs);
});

test("follow-up only adds the new busy segment", () => {
  const firstBusy = 10 * 60_000;
  const secondBusy = 5 * 60_000;
  const followup = run({
    taskId: "work",
    status: "running",
    startedAt: new Date(NOW_MS - firstBusy - 2 * 60 * 60_000).toISOString(),
    updatedAt: NOW,
    completedAt: null,
    activeMs: firstBusy,
    busyStartedAt: NOW,
  });
  assert.equal(agentRunDurationMs(followup, NOW_MS), firstBusy);
  assert.equal(agentRunDurationMs(followup, NOW_MS + secondBusy), firstBusy + secondBusy);
  const settled = run({
    ...followup,
    status: "idle",
    activeMs: firstBusy + secondBusy,
    busyStartedAt: null,
    updatedAt: new Date(NOW_MS + secondBusy).toISOString(),
  });
  assert.equal(agentRunDurationMs(settled, NOW_MS + secondBusy + 2 * 60 * 60_000), firstBusy + secondBusy);
});

test("in-progress busy grows with nowMs and idle freezes", () => {
  const settled = 8 * 60_000;
  const live = run({
    taskId: "live",
    status: "running",
    startedAt: new Date(NOW_MS - settled).toISOString(),
    completedAt: null,
    activeMs: settled,
    busyStartedAt: NOW,
  });
  const idle = run({
    taskId: "idle",
    status: "idle",
    startedAt: new Date(NOW_MS - settled).toISOString(),
    updatedAt: NOW,
    completedAt: null,
    activeMs: settled,
    busyStartedAt: null,
  });
  const waiting = run({
    taskId: "ask",
    status: "needs_permission",
    startedAt: new Date(NOW_MS - settled).toISOString(),
    updatedAt: NOW,
    completedAt: null,
    activeMs: settled,
    busyStartedAt: null,
  });
  assert.equal(agentRunDurationMs(live, NOW_MS), settled);
  assert.equal(agentRunDurationMs(live, NOW_MS + 3 * 60_000), settled + 3 * 60_000);
  assert.equal(agentRunDurationMs(idle, NOW_MS), settled);
  assert.equal(agentRunDurationMs(idle, NOW_MS + 2 * 60 * 60_000), settled);
  assert.equal(agentRunDurationMs(waiting, NOW_MS + 60 * 60_000), settled);
});

test("side and member activeMs still do not widen the brick", () => {
  const bricks = buildTaskFloor([task("work", "delivery_review")], [
    run({
      id: "main-1",
      taskId: "work",
      activeMs: 20 * 60_000,
      busyStartedAt: null,
    }),
    run({
      id: "side",
      taskId: "work",
      lane: "side",
      activeMs: 90 * 60_000,
      busyStartedAt: null,
    }),
    run({
      id: "member",
      taskId: "work",
      lane: "member",
      activeMs: 90 * 60_000,
      busyStartedAt: null,
    }),
  ], new Set(), NOW_MS);
  assert.equal(bricks[0]?.durationMs, 20 * 60_000);
});

test("floor merge and upsert keep only slim duration fields", () => {
  const fat = run({
    id: "r1",
    taskId: "keep",
    status: "running",
    completedAt: null,
    activeMs: 4_000,
    busyStartedAt: NOW,
  });
  const merged = mergeFloorAgentRuns([], [fat]);
  assert.equal(merged.length, 1);
  assert.equal("agent" in merged[0]!, false);
  assert.equal("runtimeTarget" in merged[0]!, false);
  assert.equal("instructions" in merged[0]!, false);
  assert.equal(merged[0]?.activeMs, 4_000);
  const upserted = upsertFloorRun([], fat);
  assert.equal("agent" in upserted[0]!, false);
  assert.equal(upserted[0]?.id, "r1");
  assert.equal(upsertFloorRun(upserted, { ...fat, lane: "side" }).length, 1);
});

test("floor view storage defaults to global and persists board", () => {
  assert.equal(FLOOR_VIEW_KEY, "ctx-desktop:task-floor-view");

  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, val: string) => { map.set(key, val); },
  };

  assert.equal(readFloorView(mockStorage), "global");

  mockStorage.setItem(FLOOR_VIEW_KEY, "invalid");
  assert.equal(readFloorView(mockStorage), "global");

  mockStorage.setItem(FLOOR_VIEW_KEY, "");
  assert.equal(readFloorView(mockStorage), "global");

  mockStorage.setItem(FLOOR_VIEW_KEY, "global");
  assert.equal(readFloorView(mockStorage), "global");

  writeFloorView("board", mockStorage);
  assert.equal(mockStorage.getItem(FLOOR_VIEW_KEY), "board");
  assert.equal(readFloorView(mockStorage), "board");

  writeFloorView("global", mockStorage);
  assert.equal(mockStorage.getItem(FLOOR_VIEW_KEY), "global");
  assert.equal(readFloorView(mockStorage), "global");

  const throwingStorage = {
    getItem: () => { throw new Error("storage access denied"); },
    setItem: () => { throw new Error("storage access denied"); },
  };
  assert.equal(readFloorView(throwingStorage), "global");
  assert.doesNotThrow(() => writeFloorView("board", throwingStorage));
});

test("board always provides 5 columns in todo, running, delivery, completed, abandoned order", () => {
  const emptySections = buildTaskFloorSections([]);
  assert.deepEqual(
    emptySections.map((s) => s.id),
    ["todo", "running", "delivery", "completed", "abandoned"],
  );
  assert.ok(emptySections.every((s) => s.bricks.length === 0));

  const populated = buildTaskFloorSections(
    buildTaskFloor([
      task("d1", "delivery_review"),
      task("r1", "running"),
      task("t1", "ready_to_run"),
      task("c1", "accepted"),
      task("a1", "abandoned"),
    ], [], new Set(), NOW_MS),
  );
  assert.deepEqual(
    populated.map((s) => s.id),
    ["todo", "running", "delivery", "completed", "abandoned"],
  );
  assert.ok(populated.every((s) => s.bricks.length === 1));
});

test("board task moving rules allow todo to start and restrict invalid moves", () => {
  const todoTask = task("todo", "ready_to_run");
  const runningTask = task("run", "running");
  const deliveryTask = task("del", "delivery_review");
  const completedTask = task("done", "accepted");
  const abandonedTask = task("drop", "abandoned");

  // Draggable check
  assert.equal(canDragFloorTask(todoTask), true);
  assert.equal(canDragFloorTask(runningTask), true);
  assert.equal(canDragFloorTask(deliveryTask), true);
  assert.equal(canDragFloorTask(completedTask), false);
  assert.equal(canDragFloorTask(abandonedTask), false);

  // Todo moves: can move to running (start) and abandoned
  assert.equal(canMoveTaskToSection(todoTask, "running"), true);
  assert.equal(canMoveTaskToSection(todoTask, "abandoned"), true);
  assert.equal(canMoveTaskToSection(todoTask, "todo"), false);
  assert.equal(canMoveTaskToSection(todoTask, "delivery"), false);
  assert.equal(canMoveTaskToSection(todoTask, "completed"), false);

  // Running moves: can move to abandoned
  assert.equal(canMoveTaskToSection(runningTask, "abandoned"), true);
  assert.equal(canMoveTaskToSection(runningTask, "running"), false);
  assert.equal(canMoveTaskToSection(runningTask, "todo"), false);
  assert.equal(canMoveTaskToSection(runningTask, "completed"), false);

  // Delivery moves: can move to completed (accept) and abandoned
  assert.equal(canMoveTaskToSection(deliveryTask, "completed"), true);
  assert.equal(canMoveTaskToSection(deliveryTask, "abandoned"), true);
  assert.equal(canMoveTaskToSection(deliveryTask, "delivery"), false);
  assert.equal(canMoveTaskToSection(deliveryTask, "running"), false);
  assert.equal(canMoveTaskToSection(deliveryTask, "todo"), false);

  // Terminal tasks cannot move
  assert.equal(canMoveTaskToSection(completedTask, "running"), false);
  assert.equal(canMoveTaskToSection(abandonedTask, "running"), false);

  // Drop action labels
  assert.equal(boardDropActionLabel(todoTask, "running"), "Drop to start");
  assert.equal(boardDropActionLabel(todoTask, "abandoned"), "Drop to abandon");
  assert.equal(boardDropActionLabel(deliveryTask, "completed"), "Drop to accept");
  assert.equal(boardDropActionLabel(todoTask, "completed"), null);
});

