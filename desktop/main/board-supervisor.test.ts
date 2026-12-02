import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BoardSupervisor, type BoardSupervisorRunner } from "./board-supervisor.js";
import { DesktopStateStore, GENERALIST_AGENT_ID, emptyDesktopState } from "./desktop-state-store.js";
import type { AgentRun, TaskRecord } from "../shared/ipc.js";
import type { FollowupPolicy } from "../shared/manager-followups.js";
const target = { runtimeId: "opencode" as const, profileId: null, model: null, reasoningEffort: null };
const now = "2026-11-11T10:00:00.000Z";
function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { id, repoId: "repo", title: id, status: "ready_to_run", checkCommand: "", runtimeSelection: { mode: "inherit", target: null }, agentSnapshot: null, ctxInit: "initialized", branchName: id, issue: null, createdAt: now, updatedAt: now, baseHead: "base", worktreePath: "/tmp/repo", accessMode: "auto", placement: "isolated", ownerAgentId: GENERALIST_AGENT_ID, owner: { type: "agent", id: GENERALIST_AGENT_ID }, ...overrides };
}
async function setup(tasks = [task("a"), task("b")]) {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-followup-"));
  const store = new DesktopStateStore({ stateRoot });
  await store.update((s) => { s.repos.repo = { id: "repo", repoRoot: "/tmp/repo", name: "repo", createdAt: now, updatedAt: now, lastPreflight: {} as never }; s.tasks = Object.fromEntries(tasks.map((t) => [t.id, t])); });
  const calls: FollowupPolicy[] = [];
  let busy = true;
  let clock = Date.parse(now);
  const runner: BoardSupervisorRunner = { isDeskBusy: () => busy, sendSupervisorDesk: async (input) => { calls.push(input.policy); return { id: "desk-run" } as AgentRun; } };
  const supervisor = new BoardSupervisor({ store, runner, nowMs: () => clock });
  const create = (ids = tasks.map((t) => t.id).join(","), overrides?: Partial<Parameters<BoardSupervisor["create"]>[1]>) => supervisor.create("repo", { goal: "Track the work", taskIds: ids, constraints: "same session only", stopCondition: "delivery or human boundary", startTasks: true, repairTasks: true, ...overrides }, { runId: "desk-run", messageId: "human-message", text: "推进已授权的 A/B，卡住先排查" }, target);
  return { supervisor, store, stateRoot, calls, runner, create, setBusy(v: boolean) { busy = v; }, advance(ms: number) { clock += ms; } };
}
test("entrustment persists exact scope; busy desk doesn't dispatch, same due events dispatch once", async () => {
  const x = await setup();
  try {
    const record = await x.create();
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 0);
    x.setBusy(false);
    await Promise.all(Array.from({ length: 20 }, () => x.supervisor.reconcile("repo")));
    assert.equal(x.calls.length, 1);
    assert.equal(x.calls[0]?.taskId, "a");
    const disk = await new DesktopStateStore({ stateRoot: x.stateRoot }).read();
    assert.deepEqual(disk.managerFollowups[record.id]?.tasks.map((t) => t.taskId), ["a", "b"]);
    assert.equal(disk.managerFollowups[record.id]?.source.text, "推进已授权的 A/B，卡住先排查");
  }
  finally {
    x.supervisor.stop();
  }
});
test("tool action requires exact task, action, revision and live authorization", async () => {
  const x = await setup();
  try {
    const r = await x.create();
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    const p = x.calls[0]!;
    await x.supervisor.assertAuthorized(p, "a", "start_task");
    await assert.rejects(x.supervisor.assertAuthorized(p, "b", "inspect_task"));
    await assert.rejects(x.supervisor.assertAuthorized(p, "a", "accept_task"));
    await assert.rejects(x.supervisor.assertAuthorized(p, "a", "verify_claim"));
    await x.supervisor.update({ id: r.id, operation: "pause" });
    await assert.rejects(x.supervisor.assertAuthorized(p, "a", "start_task"));
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 1);
    await x.supervisor.update({ id: r.id, operation: "resume" });
    await assert.rejects(x.supervisor.assertAuthorized(p, "a", "start_task"));
  }
  finally {
    x.supervisor.stop();
  }
});
test("cancel while async dispatch is reading facts wins; no late tool may execute", async () => {
  const x = await setup();
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((r) => entered = r), gate = new Promise<void>((r) => release = r);
  x.runner.sendSupervisorDesk = async ({ policy }) => { x.calls.push(policy); entered(); await gate; await x.supervisor.assertAuthorized(policy, "a", "start_task"); return { id: "desk-run" } as AgentRun; };
  try {
    const r = await x.create();
    x.setBusy(false);
    const work = x.supervisor.reconcile("repo");
    await ready;
    await x.supervisor.update({ id: r.id, operation: "cancel" });
    release();
    await work;
    assert.equal((await x.supervisor.list())[0]?.state, "cancelled");
    assert.equal((await x.supervisor.list())[0]?.tasks[0]?.action?.status, "uncertain");
  }
  finally {
    release?.();
    x.supervisor.stop();
  }
});
test("Gemini wait persists checks without LLM calls and leaves a slot for B", async () => {
  const x = await setup([task("a", { status: "needs_attention", issue: "Gemini 429 quota exhausted" }), task("b")]);
  try {
    await x.create();
    await x.supervisor.reconcile("repo");
    const entry = (await x.supervisor.list())[0]!.tasks[0]!;
    assert.equal(entry.state, "waiting");
    assert.ok(entry.nextCheckAt);
    assert.equal(entry.attempts, 0);
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls[0]?.taskId, "b");
    await x.supervisor.result(x.calls[0]!, "B started");
    await x.store.update((s) => { s.tasks.b!.status = "running"; });
    x.advance(15 * 60000);
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 1);
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.checks, 2);
  }
  finally {
    x.supervisor.stop();
  }
});
test("permission, input, Context review, and delivery_review without repairTasks reach human; other work still advances", async () => {
  for (const status of ["needs_permission", "needs_input", "delivery_review", "context_review"] as const) {
    const x = await setup([task("a", { status }), task("b")]);
    try {
      await x.store.update((s) => { s.repos.repo!.managerSupervisorMaxConcurrent = 2; });
      await x.create(undefined, { repairTasks: status === "delivery_review" ? false : true });
      x.setBusy(false);
      await x.supervisor.reconcile("repo");
      assert.equal((await x.supervisor.list())[0]!.tasks[0]!.state, "needs_human");
      assert.equal(x.calls[0]?.taskId, "b");
    }
    finally {
      x.supervisor.stop();
    }
  }
});
test("delivery_review with repairTasks dispatches Manager LLM follow-up without allowing accept_task", async () => {
  const x = await setup([task("a", { status: "delivery_review" })]);
  try {
    await x.create(undefined, { repairTasks: true, goal: "跟踪 PR CI 与 review 评论直到全绿", stopCondition: "远端 CI 全绿且无未解决评论" });
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 1);
    assert.equal(x.calls[0]!.kind, "delivery");
    await assert.rejects(x.supervisor.assertAuthorized(x.calls[0]!, "a", "accept_task"));
    await x.supervisor.assertAuthorized(x.calls[0]!, "a", "inspect_task");
    await x.supervisor.assertAuthorized(x.calls[0]!, "a", "message_task_owner");
    await x.store.update((s) => { s.tasks.a!.status = "running"; s.tasks.a!.updatedAt = "2026-11-11T00:01:00.000Z"; });
    await x.supervisor.assertAuthorized(x.calls[0]!, "a", "message_task_owner", true);
    await x.supervisor.result(x.calls[0]!, "已通知负责人补提 PR");
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.state, "waiting");

    await x.store.update((s) => { s.tasks.a!.status = "delivery_review"; s.tasks.a!.updatedAt = "2026-11-11T00:02:00.000Z"; });
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 2);
    assert.equal(x.calls[1]!.kind, "delivery");
    await x.supervisor.finishTurn(x.calls[1]!, "Manager 未执行自动动作，给出的说明：PR CI 已全绿且无未解决评论，可以验收。");
    const entry = (await x.supervisor.list())[0]!.tasks[0]!;
    assert.equal(entry.state, "needs_human");
    assert.match(entry.lastAction, /PR CI 已全绿/);
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 2);
  }
  finally {
    x.supervisor.stop();
  }
});
test("restart reconciles an already-started action and never replays uncertain side effects", async () => {
  const x = await setup();
  const r = await x.create();
  x.setBusy(false);
  await x.supervisor.reconcile("repo");
  x.supervisor.stop();
  const restarted = new BoardSupervisor({ store: new DesktopStateStore({ stateRoot: x.stateRoot }), runner: x.runner });
  try {
    await restarted.recover();
    assert.equal((await restarted.list())[0]!.tasks[0]!.action!.status, "uncertain");
    assert.equal((await restarted.list())[0]!.tasks[0]!.attempts, 1);
    assert.equal(x.calls.filter((p) => p.taskId === "a").length, 1);
    assert.equal((await restarted.list())[0]!.id, r.id);
  }
  finally {
    restarted.stop();
  }
});
test("failure budget survives run/revision changes, short output and restart", async () => {
  const x = await setup([task("a", { status: "needs_attention", issue: "build failed" })]);
  try {
    await x.create();
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    await x.supervisor.result(x.calls[0]!, "one correction");
    await x.store.update((s) => { s.tasks.a!.updatedAt = "2026-11-11T10:01:00Z"; });
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 2);
    await x.supervisor.result(x.calls[1]!, "second correction");
    await x.store.update((s) => { s.tasks.a!.updatedAt = "2026-11-11T10:02:00Z"; });
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 2);
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.state, "needs_human");
    const persisted = await new DesktopStateStore({ stateRoot: x.stateRoot }).readSection("managerFollowups");
    assert.equal(Object.values(persisted)[0]!.tasks[0]!.attempts, 2);
  }
  finally {
    x.supervisor.stop();
  }
});
test("invalid/duplicate/cross-project scope and authorization expansion are rejected", async () => {
  const x = await setup();
  try {
    await assert.rejects(x.create("a,a"));
    await assert.rejects(x.create("absent"));
    const r = await x.create("a");
    await assert.rejects(x.create("a"));
    await assert.rejects(x.supervisor.update({ id: r.id, operation: "update", taskIds: "a,b" }));
    await x.supervisor.update({ id: r.id, operation: "update", startTasks: false });
    await assert.rejects(x.supervisor.update({ id: r.id, operation: "update", startTasks: true }));
    await x.supervisor.suspend("repo");
    assert.equal((await x.supervisor.list())[0]!.state, "paused");
  }
  finally {
    x.supervisor.stop();
  }
});
test("v7/v8 migration disables legacy autonomy and preserves historical capacity evidence", async () => {
  for (const schemaVersion of [7, 8]) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ctx-followup-migrate-"));
    const raw = { ...emptyDesktopState(now), schemaVersion, capacityRecoveries: { old: { repoId: "repo", state: "resuming" } } };
    raw.repos.repo = { id: "repo", repoRoot: "/tmp/repo", name: "legacy", createdAt: now, updatedAt: now, lastPreflight: {} as never, managerSupervisorMode: schemaVersion === 7 ? "review_and_continue" : "off" };
    delete (raw as Partial<typeof raw>).managerFollowups;
    await writeFile(path.join(dir, "desktop-state.json"), JSON.stringify(raw));
    const s = await new DesktopStateStore({ stateRoot: dir }).read();
    assert.equal(s.schemaVersion, 9);
    assert.deepEqual(s.managerFollowups, {});
    assert.equal(s.repos.repo?.managerSupervisorMode, "off");
    assert.ok(s.repos.repo?.managerFollowupMigrationNotice);
    assert.ok(JSON.parse(await readFile(path.join(dir, "desktop-state.json"), "utf8")).legacyCapacityRecovery.old);
  }
});
test("corrupt persistent follow-up fails closed rather than granting default authority", async () => {
  const x = await setup();
  await x.create();
  await x.supervisor.reconcile("repo");
  x.supervisor.stop();
  const raw = JSON.parse(await readFile(path.join(x.stateRoot, "desktop-state.json"), "utf8"));
  Object.values(raw.managerFollowups as Record<string, {
    revision: number;
  }>)[0]!.revision = -1;
  await writeFile(path.join(x.stateRoot, "desktop-state.json"), JSON.stringify(raw));
  await assert.rejects(new DesktopStateStore({ stateRoot: x.stateRoot }).read());
});
test("new task access or demand boundary prevents both old and newly selected automatic actions", async () => {
  const x = await setup();
  try {
    const r = await x.create("a");
    await x.store.update((s) => { s.tasks.a!.accessMode = "ask"; });
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 0);
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.state, "needs_human");
    await x.supervisor.update({ id: r.id, operation: "resume" });
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 1);
    await x.store.update((s) => { s.tasks.a!.initialMessage = "Read only; do not execute."; });
    await assert.rejects(x.supervisor.assertAuthorized(x.calls[0]!, "a", "start_task"));
  }
  finally {
    x.supervisor.stop();
  }
});
test("a quiet running task is checked on time with evidence, no LLM polling or blind replay", async () => {
  const x = await setup([task("a", { status: "running" })]);
  try {
    let reads = 0;
    x.runner.lastTaskActivity = async () => { reads++; return now; };
    await x.create();
    await x.supervisor.reconcile("repo");
    assert.ok((await x.supervisor.list())[0]!.tasks[0]!.nextCheckAt);
    for (let i = 0; i < 5; i++)
      await x.supervisor.reconcile("repo");
    assert.equal(reads, 0);
    assert.equal(x.calls.length, 0);
    x.advance(15 * 60000);
    await x.supervisor.reconcile("repo");
    assert.equal(reads, 1);
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.state, "needs_human");
    x.advance(15 * 60000);
    await x.supervisor.reconcile("repo");
    assert.equal(reads, 1);
    assert.equal(x.calls.length, 0);
  }
  finally {
    x.supervisor.stop();
  }
});
test("an action receipt cannot cover a newer human permission or delivery boundary", async () => {
  const x = await setup();
  try {
    await x.store.update((s) => { s.repos.repo!.managerSupervisorMaxConcurrent = 2; });
    await x.create();
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    await x.store.update((s) => {
      s.tasks.a!.status = "needs_permission";
      s.tasks.a!.issue = "Human approval is required.";
    });
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 2);
    assert.equal(x.calls[1]!.taskId, "b");
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.action?.status, "uncertain");
    await x.supervisor.result(x.calls[0]!, "Owner request delivered");
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.state, "needs_human");
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.nextCheckAt, null);
  } finally {
    x.supervisor.stop();
  }
});
test("possible capacity recovery asks a concrete human decision without attempting automatic resume", async () => {
  const x = await setup([task("a", { status: "needs_attention", issue: "Gemini 429 quota exhausted" })]);
  try {
    await x.create();
    await x.supervisor.reconcile("repo");
    x.runner.checkGeminiUsage = async () => ({ summary: "Fresh network readings are below capacity.", maybeAvailable: true });
    x.advance(15 * 60_000);
    await x.supervisor.reconcile("repo");
    const entry = (await x.supervisor.list())[0]!.tasks[0]!;
    assert.equal(entry.state, "needs_human");
    assert.equal(entry.nextCheckAt, null);
    assert.equal(entry.attempts, 0);
    assert.equal(x.calls.length, 0);
  } finally {
    x.supervisor.stop();
  }
});
test("limit observation uses the latest main run instead of persisted random id order", async () => {
  const x = await setup([task("a", { status: "needs_attention", issue: "429 quota exhausted" })]);
  try {
    const run = (id: string, startedAt: string, modelId: string): AgentRun => ({
      id, taskId: "a", lane: "main", attempt: 1, effectiveAccessMode: "auto", status: "failed", sessionId: id,
      agent: { agentId: GENERALIST_AGENT_ID, name: "Generalist", instructions: "", outputContract: "", workspaceMode: "read_write", accessCeiling: "full", continuity: [], capturedAt: now },
      runtimeTarget: { ...target, model: { providerId: modelId === "gemini" ? "google" : "openai", modelId } },
      startedAt, updatedAt: startedAt, completedAt: startedAt, baseHead: "base", inputFingerprint: "in", outputFingerprint: null,
      inputArtifactIds: [], outputArtifactIds: [], issue: "429 quota exhausted",
    });
    await x.store.update((s) => {
      s.agentRuns.a_new = run("a_new", "2026-11-11T10:02:00Z", "gemini");
      s.agentRuns.z_old = run("z_old", "2026-11-11T10:01:00Z", "codex");
    });
    await x.create();
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.state, "waiting");
    assert.equal(x.calls.length, 0);
  } finally {
    x.supervisor.stop();
  }
});
test("the nearest due timer wakes observation once without a manual reconcile or LLM call", async (context) => {
  const realTimeout = setTimeout;
  const realClearTimeout = clearTimeout;
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const x = await setup([task("a", { status: "needs_attention", issue: "Gemini 429 quota exhausted" })]);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await x.create();
    await x.supervisor.reconcile("repo");
    // Change subscribers finish installing the timer after the store write.
    await new Promise<void>((resolve) => setImmediate(resolve));
    let reads = 0;
    let observed!: () => void;
    const observation = new Promise<void>((resolve) => { observed = resolve; });
    x.runner.checkGeminiUsage = async () => {
      reads++;
      observed();
      return { summary: "Original limit remains unverified.", maybeAvailable: false };
    };
    x.advance(15 * 60_000);
    context.mock.timers.tick(15 * 60_000);
    await Promise.race([observation, new Promise<never>((_resolve, reject) => {
      deadline = realTimeout(() => reject(new Error("Due observation was never woken.")), 5000);
    })]);
    assert.equal(reads, 1);
    assert.equal(x.calls.length, 0);
  } finally {
    if (deadline) realClearTimeout(deadline);
    x.supervisor.stop();
  }
});
test("an acknowledged Manager dispatch without an action result reaches human rather than waiting forever", async () => {
  const x = await setup([task("a")]);
  try {
    await x.create();
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    const policy = x.calls[0]!;
    assert.ok((await x.supervisor.list())[0]!.tasks[0]!.nextCheckAt);
    x.advance(15 * 60_000);
    await x.supervisor.reconcile("repo");
    const entry = (await x.supervisor.list())[0]!.tasks[0]!;
    assert.equal(entry.state, "needs_human");
    assert.equal(entry.action?.status, "uncertain");
    assert.equal(entry.nextCheckAt, null);
    assert.equal(entry.attempts, 1);
    assert.equal(x.calls.length, 1);
    await assert.rejects(x.supervisor.assertAuthorized(policy, "a", "start_task"));
  } finally {
    x.supervisor.stop();
  }
});
test("a delayed runtime acknowledgement cannot block reconciliation or cause a late replay", async () => {
  const x = await setup([task("a")]);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  x.runner.sendSupervisorDesk = async ({ policy }) => {
    x.calls.push(policy);
    await gate;
    return { id: "desk-run" } as AgentRun;
  };
  try {
    await x.create();
    x.setBusy(false);
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 1);
    x.advance(15 * 60_000);
    await x.supervisor.reconcile("repo");
    assert.equal((await x.supervisor.list())[0]!.tasks[0]!.action?.status, "uncertain");
    release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await x.supervisor.reconcile("repo");
    assert.equal(x.calls.length, 1);
    await assert.rejects(x.supervisor.assertAuthorized(x.calls[0]!, "a", "start_task"));
  } finally {
    release();
    x.supervisor.stop();
  }
});
