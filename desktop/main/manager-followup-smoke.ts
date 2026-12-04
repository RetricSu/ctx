/** Real runtime dogfood, intentionally separate from deterministic test suites.
 * pnpm exec tsx desktop/main/manager-followup-smoke.ts
 * Creates only a temporary repository/state. Uses the existing Codex account/model.
 */
import { buildManagerEntrustment } from "../renderer/src/manager-entrustment.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { initializeProject } from "../../src/core.js";
import { RuntimeRegistry } from "./runtime-registry.js";
import { ProjectService } from "./project-service.js";
import { TaskRunService } from "./run-service.js";
import { deskTaskId, type RuntimeTarget } from "../shared/ipc.js";
const root = await mkdtemp(path.join(os.tmpdir(), "ctx-manager-real-"));
const repo = path.join(root, "repo");
const stateRoot = path.join(root, "state");
const registry = new RuntimeRegistry();
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
execFileSync("git", ["init", repo], { stdio: "ignore" });
await writeFile(path.join(repo, "README.md"), "# Isolated Manager follow-up dogfood\n");
initializeProject(repo);
git("add", ".");
git("-c", "user.name=Ctx Smoke", "-c", "user.email=smoke@example.invalid", "commit", "-m", "init");
const project = new ProjectService({ stateRoot });
const runs = new TaskRunService(project, registry);
const timeout = setTimeout(() => { console.error("Real smoke exceeded 8 minutes."); void runs.shutdown().then(() => registry.shutdown()).finally(() => process.exit(1)); }, 8 * 60000);
let last = "";
runs.subscribe((event) => { if (event.kind === "status" && event.status !== last) {
  last = event.status;
  console.log(JSON.stringify({ taskId: event.taskId, status: event.status }));
} });
try {
  const inventory = await registry.inspectAll();
  const codex = inventory.runtimes.find((r) => r.id === "codex");
  if (!codex?.installed || !codex.compatible)
    throw new Error("Configured Codex runtime unavailable; no model/account fallback is allowed.");
  const preflight = await project.selectRepository(repo);
  const target: RuntimeTarget = { runtimeId: "codex", profileId: null, model: null, reasoningEffort: null };
  const ids = [];
  for (const name of ["alpha", "beta"]) {
    const task = await project.createTask({ repoId: preflight.repoId, title: `Write ${name} proof`, runtimeTarget: target, accessMode: "full", checkCommand: `test "$(cat ${name}.txt)" = 'manager-followup-${name}'` });
    await project.setTaskInitialMessage(task.id, `This is an authorized isolated smoke task. Write only ${name}.txt containing exactly manager-followup-${name} followed by newline. Run the supplied check. Do not ask questions or modify Context; finish the task. Do not accept or merge. Keep the response brief.`);
    ids.push(task.id);
  }
  console.log(JSON.stringify({ root, repoId: preflight.repoId, taskIds: ids, runtime: "codex", model: "existing configured default" }));
  const entrustment = { taskIds: ids, startTasks: true, repairTasks: true, autoAccept: false, createTasks: false };
  const message = buildManagerEntrustment(await project.listTasks(), ids, "按所选顺序启动这两个隔离测试任务，推进到交付待审。失败先排查，权限、产品决定或验收交给我。请保存跟进安排。", entrustment);
  await runs.sendManagerDesk({ repoId: preflight.repoId, runtimeTarget: target, message, entrustment });
  const deadline = Date.now() + 7 * 60000;
  while (Date.now() < deadline) {
    const tasks = await Promise.all(ids.map((id) => project.getTask(id)));
    if (tasks.every((t) => t.status === "delivery_review"))
      break;
    if (tasks.some((t) => ["needs_permission", "needs_input"].includes(t.status)))
      throw new Error("Real smoke needs human permission/input; it will not bypass that boundary.");
    const records = await runs.listManagerFollowups(preflight.repoId);
    if (records.some((r) => r.tasks.some((t) => t.state === "needs_human" && !["delivery_review", "accepted"].includes(tasks.find((task) => task.id === t.taskId)?.status ?? ""))))
      throw new Error("Manager follow-up requested human attention before delivery; inspect preserved smoke state.");
    await new Promise((r) => setTimeout(r, 1000));
  }
  const tasks = await Promise.all(ids.map((id) => project.getTask(id)));
  assert.ok(tasks.every((t) => t.status === "delivery_review"), "Both tasks must reach real delivery review.");
  for (const [i, name] of ["alpha", "beta"].entries())
    assert.equal(await readFile(path.join(tasks[i]!.worktreePath, `${name}.txt`), "utf8"), `manager-followup-${name}\n`);
  await runs.reconcileSupervisor(preflight.repoId);
  const record = (await runs.listManagerFollowups(preflight.repoId))[0]!;
  assert.deepEqual(record.tasks.map((t) => t.taskId), ids);
  assert.equal(record.source.text, message);
  assert.ok(record.tasks.every((t) => t.state === "needs_human" && t.action?.status === "succeeded"));
  assert.ok(record.tasks.every((t) => t.attempts === 1));
  await runs.updateManagerFollowup({ id: record.id, operation: "pause" });
  const before = (await runs.listTaskAgentRuns(deskTaskId(preflight.repoId))).length;
  await runs.shutdown();
  const reloaded = new TaskRunService(new ProjectService({ stateRoot }), registry);
  await reloaded.recoverAfterRestart();
  assert.equal((await reloaded.listManagerFollowups(preflight.repoId))[0]!.state, "paused");
  assert.equal((await reloaded.listTaskAgentRuns(deskTaskId(preflight.repoId))).length, before);
  await reloaded.shutdown();
  const evidence = { ok: true, root, runtime: "codex", realManagerEntrustment: true, realTaskFiles: true, humanAcceptancePreserved: true, pauseAndRestartNoRedispatch: true, taskIds: ids, followupId: record.id, actions: record.tasks.map((t) => ({ taskId: t.taskId, actionId: t.action!.actionId, status: t.action!.status, attempts: t.attempts })), geminiRecovery: "not exercised or verified" };
  await writeFile(path.join(root, "evidence.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
}
finally {
  clearTimeout(timeout);
  await runs.shutdown();
  await registry.shutdown();
}
