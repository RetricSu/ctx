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
  assert.ok(stored.diffLedger?.files);
  assert.equal(stored.diffLedger?.files?.length, 1);
  assert.equal(stored.diffLedger?.files?.[0]?.path, "README.md");
  assert.equal(stored.diffLedger?.files?.[0]?.status, "modified");

  await service.setTaskStatus(task.id, "accepted");
  const accepted = await service.getTask(task.id);
  assert.equal(accepted.diffLedger?.source, "accept");
  assert.equal(accepted.diffLedger?.additions, dirty.additions);
  assert.ok(accepted.diffLedger?.files);
  assert.equal(accepted.diffLedger?.files?.length, 1);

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

  // List comes from ledger.files and does not fall back to main repo
  const frozenTree = await service.listProjectFileTree(preflight.repoId, task.id);
  assert.equal(frozenTree.frozen, true);
  assert.equal(frozenTree.cwd, task.worktreePath);
  assert.equal(frozenTree.stats.changed, 1);
  assert.equal(frozenTree.entries.length, 1);
  assert.equal(frozenTree.entries[0]?.name, "README.md");
  assert.equal(frozenTree.entries[0]?.status, "modified");

  // Preview rejects when worktree is missing; does not fall back to main repo
  await assert.rejects(
    () => service.previewProjectFile(preflight.repoId, task.id, "README.md"),
    /no longer available/i,
  );
});

test("task diff views use the advanced primary HEAD after a rebase", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Rebased task",
  });

  writeFileSync(path.join(task.worktreePath, "task.txt"), "task change\n");
  git(task.worktreePath, "add", "task.txt");
  git(task.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task work");
  const beforeRebase = await service.listWorktreeDiffSummary(preflight.repoId, task.id);

  writeFileSync(path.join(repo, "upstream.txt"), "upstream change\n");
  git(repo, "add", "upstream.txt");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "upstream work");
  const primaryHead = git(repo, "rev-parse", "HEAD").trim();
  const primaryBranch = git(repo, "branch", "--show-current").trim();
  const beforeRebaseWithAdvancedPrimary = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  assert.equal(beforeRebaseWithAdvancedPrimary.baseHead, task.baseHead);
  assert.equal(beforeRebaseWithAdvancedPrimary.additions, beforeRebase.additions);
  git(task.worktreePath, "rebase", primaryBranch);

  const afterRebase = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  assert.equal(afterRebase.baseHead, primaryHead);
  assert.equal(afterRebase.changed, beforeRebase.changed);
  assert.equal(afterRebase.additions, beforeRebase.additions);
  assert.equal(afterRebase.deletions, beforeRebase.deletions);
  const stored = await service.getTask(task.id);
  assert.deepEqual(stored.diffLedger?.files?.map((file) => file.path), ["task.txt"]);

  const tree = await service.listProjectFileTree(preflight.repoId, task.id);
  assert.equal(tree.stats.changed, 1);
  assert.deepEqual(tree.entries.map((entry) => entry.name), ["task.txt"]);

  const preview = await service.previewProjectFile(preflight.repoId, task.id, "task.txt");
  assert.equal(preview.status, "added");
  assert.equal(preview.content, "task change\n");
  assert.equal(preview.original, null);

  await service.setTaskStatus(task.id, "accepted");
  const accepted = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  assert.equal(accepted.frozen, true);
  assert.equal(accepted.baseHead, primaryHead);
  assert.equal(accepted.additions, beforeRebase.additions);
});

test("task diff summary resolves advanced base when rebased onto remote tracking branch with untouched primary", async () => {
  const remote = mkdtempSync(path.join(os.tmpdir(), "ctx-remote-"));
  git(remote, "init", "--bare");

  const repo = mkdtempSync(path.join(os.tmpdir(), "ctx-primary-"));
  git(repo, "init");
  writeFileSync(path.join(repo, "README.md"), "# repo\n");
  git(repo, "add", "README.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init");
  const primaryBranch = git(repo, "branch", "--show-current").trim() || "master";
  git(repo, "remote", "add", "origin", remote);
  git(repo, "push", "-u", "origin", primaryBranch);

  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Remote rebased task",
  });

  // Task makes 1 small change
  writeFileSync(path.join(task.worktreePath, "task.txt"), "task content\n");
  git(task.worktreePath, "add", "task.txt");
  git(task.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task commit");

  // Remote advances via another clone with 100 lines
  const clone = mkdtempSync(path.join(os.tmpdir(), "ctx-clone-"));
  git(clone, "clone", remote, ".");
  writeFileSync(path.join(clone, "upstream.txt"), "upstream line 1\nupstream line 2\n");
  git(clone, "add", "upstream.txt");
  git(clone, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "upstream commit");
  git(clone, "push");
  const remoteHead = git(clone, "rev-parse", "HEAD").trim();

  // Task fetches and rebases onto origin/primaryBranch in its worktree
  // Notice: primary repo (repoRoot) is NOT touched!
  git(task.worktreePath, "fetch", "origin");
  git(task.worktreePath, "rebase", `origin/${primaryBranch}`);

  const summary = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  assert.equal(summary.baseHead, remoteHead);
  assert.equal(summary.changed, 1);
  assert.equal(summary.additions, 1);
  assert.equal(summary.deletions, 0);

  const stored = await service.getTask(task.id);
  assert.equal(stored.baseHead, remoteHead);
  assert.deepEqual(stored.diffLedger?.files?.map((f) => f.path), ["task.txt"]);
});

test("task diff summary uses merge base when primary HEAD moves beyond the rebase point", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Rebased then primary moved",
  });

  writeFileSync(path.join(task.worktreePath, "task.txt"), "task change\n");
  git(task.worktreePath, "add", "task.txt");
  git(task.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task work");

  // Upstream commit 1
  writeFileSync(path.join(repo, "upstream1.txt"), "upstream 1\n");
  git(repo, "add", "upstream1.txt");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "upstream work 1");
  const upstream1Head = git(repo, "rev-parse", "HEAD").trim();
  const primaryBranch = git(repo, "branch", "--show-current").trim();

  // Task rebases onto upstream 1
  git(task.worktreePath, "rebase", primaryBranch);

  // Upstream advances again with commit 2
  writeFileSync(path.join(repo, "upstream2.txt"), "upstream 2\n");
  git(repo, "add", "upstream2.txt");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "upstream work 2");

  // Diff summary should resolve baseHead to upstream1Head (the merge base), NOT fall back to initial baseHead!
  const summary = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  assert.equal(summary.baseHead, upstream1Head);
  assert.equal(summary.changed, 1);
  assert.equal(summary.additions, 1);
  assert.equal(summary.deletions, 0);

  const tree = await service.listProjectFileTree(preflight.repoId, task.id);
  assert.equal(tree.stats.changed, 1);
  assert.deepEqual(tree.entries.map((e) => e.name), ["task.txt"]);
});

test("task diff summary retains all task changes after interactive squash within the branch", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Interactive squashed task",
  });

  writeFileSync(path.join(task.worktreePath, "file1.txt"), "file 1 content\n");
  git(task.worktreePath, "add", "file1.txt");
  git(task.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task commit 1");

  writeFileSync(path.join(task.worktreePath, "file2.txt"), "file 2 content\n");
  git(task.worktreePath, "add", "file2.txt");
  git(task.worktreePath, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task commit 2");

  // Squash commit 2 into commit 1 via interactive rebase
  execFileSync("git", ["rebase", "-i", "HEAD~2"], {
    cwd: task.worktreePath,
    env: {
      ...process.env,
      GIT_EDITOR: "true",
      GIT_SEQUENCE_EDITOR: 'sed -i -e "2s/pick/fixup/"',
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const summary = await service.listWorktreeDiffSummary(preflight.repoId, task.id);
  assert.equal(summary.baseHead, task.baseHead);
  assert.equal(summary.changed, 2);
  assert.equal(summary.additions, 2);
  assert.equal(summary.deletions, 0);

  const tree = await service.listProjectFileTree(preflight.repoId, task.id);
  assert.equal(tree.stats.changed, 2);
  assert.deepEqual(tree.entries.map((e) => e.name).sort(), ["file1.txt", "file2.txt"]);
});

test("legacy ledger without files shows counts, empty tree, and note", async () => {
  const repo = makeRepo();
  const service = makeService();
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Old ledger",
  });
  // Simulate old ledger without files
  const state = await (service as unknown as { loadState(): Promise<{ tasks: Record<string, { diffLedger?: unknown }> }>; saveState(s: unknown): Promise<void> }).loadState();
  state.tasks[task.id]!.diffLedger = {
    baseHead: task.baseHead,
    tipHead: null,
    capturedAt: "2026-08-23T12:00:00.000Z",
    source: "accept",
    changed: 3,
    untracked: 0,
    additions: 15,
    deletions: 2,
  };
  await (service as unknown as { saveState(s: unknown): Promise<void> }).saveState(state);
  fs.rmSync(task.worktreePath, { recursive: true, force: true });

  const tree = await service.listProjectFileTree(preflight.repoId, task.id);
  assert.equal(tree.frozen, true);
  assert.equal(tree.stats.changed, 3);
  assert.equal(tree.stats.additions, 15);
  assert.equal(tree.stats.deletions, 2);
  assert.equal(tree.entries.length, 0);
  assert.match(tree.note ?? "", /recorded without file list/i);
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
