import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ProjectService } from "./project-service.js";
import { TerminalAttachment } from "../renderer/src/terminal-attachment.js";
import { TerminalService } from "./terminal-service.js";

for (const action of ["delete", "manual", "stale"] as const) {
  test(`${action} removal stops PTYs before deleting the worktree and blocks concurrent starts`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ctx-terminal-workspace-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
    git("init"); git("config", "user.name", "test"); git("config", "user.email", "test@example.invalid");
    writeFileSync(path.join(root, "README.md"), "test\n"); git("add", "."); git("commit", "-m", "initial");
    const terminals = new TerminalService(() => undefined, "/bin/sh");
    t.after(() => terminals.stopAll());
    let sessionId = "";
    let removals = 0;
    const service = new ProjectService({
      stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-terminal-state-")),
      withWorkspaceTeardown: (cwd, remove) => terminals.withWorkspaceTeardown(cwd, async () => {
        assert.equal(existsSync(cwd), true, "directory still exists after PTY termination");
        assert.throws(() => terminals.write(sessionId, "echo orphan\n", 1), /not running/);
        await assert.rejects(terminals.start({ webContentsId: 1, repoId: "test", cwd }), /being removed/);
        removals++;
        await remove();
      }),
    });
    const repo = await service.selectRepository(root);
    const task = await service.createTask({ repoId: repo.repoId, title: "Terminal workspace", checkCommand: "" });
    sessionId = (await terminals.start({ webContentsId: 1, repoId: repo.repoId, taskId: task.id, cwd: task.worktreePath })).sessionId;
    if (action === "delete") await service.deleteTask(task.id);
    else {
      // Business validation must reject a live task without terminating its shell.
      await service.setTaskStatus(task.id, "running", "test");
      await assert.rejects(service.removeProjectWorktree(repo.repoId, task.worktreePath, true), /use|active|running/i);
      assert.doesNotThrow(() => terminals.write(sessionId, "echo alive\n", 1));
      await service.setTaskStatus(task.id, "abandoned", "test");
      if (action === "manual") await service.removeProjectWorktree(repo.repoId, task.worktreePath, true);
      else await service.removeStaleProjectWorktrees(repo.repoId);
    }
    assert.equal(removals, 1);
    assert.equal(existsSync(task.worktreePath), false);
    assert.equal(existsSync(root), true);
  });
}


test("real PTY A → B → A preserves a command continuously producing output", async (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "ctx-terminal-switch-"));
  let screen = "";
  const terminals = new TerminalService((_window, event) => controller.onEvent(event), "/bin/sh");
  t.after(() => terminals.stopAll());
  const controller = new TerminalAttachment({
    loading() {}, settled() {}, error(error) { throw error; },
    restore(session) { screen = session.output; },
    event(event) { if (event.kind === "data") screen += event.data; },
  }, async (id) => terminals.detach(id, 1));
  const select = (taskId: string) => controller.attach(() => terminals.start({ webContentsId: 1, repoId: "repo", taskId, cwd }));
  await select("a");
  const a = await terminals.start({ webContentsId: 1, repoId: "repo", taskId: "a", cwd });
  terminals.write(a.sessionId, `i=1; while [ "$i" -le 30 ]; do printf 'tick:%s\\n' "$i"; i=$((i+1)); sleep 0.01; done; touch complete\n`, 1);
  await waitFor(() => /tick:1[\r\n]/.test(screen));
  await select("b");
  await waitFor(() => existsSync(path.join(cwd, "complete")));
  await select("a");
  const ticks = [...screen.matchAll(/tick:(\d+)[\r\n]/g)].map((match) => Number(match[1]));
  assert.deepEqual(ticks, Array.from({ length: 30 }, (_, i) => i + 1));
  controller.detach();
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const end = Date.now() + 6000;
  while (!predicate()) {
    if (Date.now() > end) throw new Error("Timed out waiting for PTY output");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

for (const action of ["task", "project"] as const) {
  test(`${action} deletion preserves state and files when terminal termination fails`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ctx-terminal-transaction-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
    git("init"); git("config", "user.name", "test"); git("config", "user.email", "test@example.invalid");
    writeFileSync(path.join(root, "README.md"), "test\n"); git("add", "."); git("commit", "-m", "initial");
    let fail = true;
    const terminals = new TerminalService(() => undefined, "/bin/sh", async (tree) => {
      if (fail) throw new Error("termination failed");
      await tree.stop();
    });
    t.after(async () => { fail = false; await terminals.stopAll(); });
    const service = new ProjectService({
      stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-terminal-transaction-state-")),
      withTerminalTeardown: terminals.withTerminalTeardown,
      withWorkspaceTeardown: (cwd, remove) => terminals.withWorkspaceTeardown(cwd, remove),
    });
    const repo = await service.selectRepository(root);
    const task = await service.createTask({ repoId: repo.repoId, title: "Retain on failure", checkCommand: "" });
    const session = await terminals.start({ webContentsId: 1, repoId: repo.repoId, taskId: task.id, cwd: task.worktreePath });
    const before = await service.getTask(task.id);
    const remove = () => action === "task" ? service.deleteTask(task.id) : service.removeProject(repo.repoId);
    await assert.rejects(remove(), /termination failed/);
    assert.deepEqual(await service.getTask(task.id), before);
    assert.equal((await service.listProjects()).some((project) => project.repoId === repo.repoId), true);
    assert.equal(existsSync(task.worktreePath), true);
    assert.doesNotThrow(() => terminals.write(session.sessionId, "echo still-running\n", 1));
    fail = false;
    await remove();
    if (action === "task") {
      await assert.rejects(service.getTask(task.id), /Unknown task/);
      assert.equal(existsSync(task.worktreePath), false);
    } else assert.equal((await service.listProjects()).some((project) => project.repoId === repo.repoId), false);
  });
}

test("visible terminal receives a stopped notification on workspace teardown", async (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "ctx-terminal-notification-"));
  let stopped = false;
  const terminals = new TerminalService((_id, event) => controller.onEvent(event), "/bin/sh");
  t.after(() => terminals.stopAll());
  const controller = new TerminalAttachment({
    loading() {}, restore() {}, settled() {}, error(error) { throw error; },
    event(event) { if (event.kind === "stopped") stopped = true; },
  }, async (id) => terminals.detach(id, 1));
  await controller.attach(() => terminals.start({ webContentsId: 1, repoId: "repo", cwd }));
  assert.equal(controller.canInput, true);
  await terminals.withWorkspaceTeardown(cwd, async () => undefined);
  assert.equal(stopped, true);
  assert.equal(controller.canInput, false);
});
