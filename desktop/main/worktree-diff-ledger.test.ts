import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ProjectService } from "./project-service.js";

test("task diff summary stays after commit and freezes when the worktree is gone", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Keep the diff counts",
  });
  writeFileSync(path.join(task.worktreePath, "README.md"), "# repo\nchanged\n");
  const dirty = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  assert.equal(dirty.frozen, false);
  assert.equal(dirty.changed, 1);
  assert.equal(dirty.dirty, true);
  assert.ok(dirty.additions > 0);

  git(task.worktreePath, "add", "README.md");
  git(task.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task work");
  const committed = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  assert.equal(committed.frozen, false);
  assert.equal(committed.changed, 1);
  assert.equal(committed.dirty, false);
  assert.equal(committed.additions, dirty.additions);
  assert.equal(committed.untracked, 0);

  const stored = await service.getTask(task.id);
  assert.equal(stored.diffLedger?.source, "inspect");
  assert.equal(stored.diffLedger?.changed, 1);
  assert.equal(stored.diffLedger?.additions, dirty.additions);

  await service.setTaskStatus(task.id, "accepted");
  const accepted = await service.getTask(task.id);
  assert.equal(accepted.diffLedger?.source, "accept");
  assert.equal(accepted.diffLedger?.additions, dirty.additions);

  fs.rmSync(task.worktreePath, { recursive: true, force: true });
  writeFileSync(path.join(repo, "README.md"), "# repo\nlater main work\n");
  const frozen = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  const primary = await service.listWorktreeDiffSummary(preflight.repoId, null);
  assert.equal(frozen.frozen, true);
  assert.equal(frozen.changed, 1);
  assert.equal(frozen.additions, dirty.additions);
  assert.equal(frozen.cwd, task.worktreePath);
  assert.notEqual(primary.cwd, frozen.cwd);
  assert.notEqual(primary.frozen, true);
});

function makeRepo(): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "ctx-diff-ledger-repo-"));
  git(repo, "init");
  writeFileSync(path.join(repo, "README.md"), "# repo\n");
  git(repo, "add", "README.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init");
  return repo;
}

function makeService(): ProjectService {
  let counter = 0;
  return new ProjectService({
    stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-diff-ledger-state-")),
    now: () => new Date("2026-08-23T12:00:00.000Z"),
    idGenerator: () => {
      counter += 1;
      return `id${counter}`;
    },
  });
}

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
