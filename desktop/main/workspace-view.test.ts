import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildTree,
  inspectProjectFilePreview,
  inspectProjectFileTree,
  inspectProjectWorktrees,
  inspectWorktreeDiffSummary,
  parseStatusZ,
  parseWorkspaceRelativePath,
  parseWorktreePorcelain,
  removeInspectedWorktree,
} from "./workspace-view.js";

test("parseWorktreePorcelain reads path, branch, lock, and prunable records", () => {
  const parsed = parseWorktreePorcelain([
    "worktree /repo",
    "HEAD abc",
    "branch refs/heads/main",
    "",
    "worktree /repo/.ctx-worktrees/task",
    "HEAD def",
    "branch refs/heads/ctx/task-1",
    "locked",
    "",
    "worktree /missing",
    "HEAD ghi",
    "detached",
    "prunable gitdir file points to non-existent location",
    "",
  ].join("\n"));
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0]?.path, "/repo");
  assert.equal(parsed[0]?.branch, "main");
  assert.equal(parsed[1]?.locked, true);
  assert.equal(parsed[1]?.branch, "ctx/task-1");
  assert.equal(parsed[2]?.prunable, true);
  assert.equal(parsed[2]?.branch, null);
});

test("parseStatusZ keeps rename destinations and untracked files", () => {
  const map = parseStatusZ(["R  next.ts", "prev.ts", "?? new.txt", " M readme.md"].join("\0") + "\0");
  assert.equal(map.get("next.ts")?.xy, "R ");
  assert.equal(map.get("new.txt")?.xy, "??");
  assert.equal(map.get("readme.md")?.xy, " M");
});

test("lists the primary checkout plus a merged extra worktree that can be removed", async () => {
  const repo = makeRepo();
  const extra = mkdtempSync(path.join(os.tmpdir(), "ctx-extra-worktree-"));
  fs.rmSync(extra, { recursive: true, force: true });
  git(repo, "worktree", "add", extra);
  const snapshot = await inspectProjectWorktrees({
    repoId: "repo_test",
    repoRoot: repo,
    tasks: [],
    loadedAt: "2026-08-23T12:00:00.000Z",
  });
  const extraTree = snapshot.worktrees.find((worktree) => worktree.kind !== "primary");
  assert.equal(snapshot.worktrees.some((worktree) => worktree.kind === "primary"), true);
  assert.ok(extraTree);
  assert.equal(extraTree?.canRemove, true);
  assert.equal(extraTree?.aheadCount, 0);
  assert.equal(extraTree?.kind, "merged");
  await removeInspectedWorktree({
    repoRoot: snapshot.repoRoot,
    snapshot,
    worktreePath: extraTree!.path,
    force: false,
  });
  assert.equal(fs.existsSync(extra), false);
});

test("refuses to remove an active task worktree", async () => {
  const repo = makeRepo();
  const extra = mkdtempSync(path.join(os.tmpdir(), "ctx-active-worktree-"));
  fs.rmSync(extra, { recursive: true, force: true });
  git(repo, "worktree", "add", extra);
  const snapshot = await inspectProjectWorktrees({
    repoId: "repo_test",
    repoRoot: repo,
    tasks: [{
      id: "task_1",
      repoId: "repo_test",
      title: "Live task",
      checkCommand: "",
      runtimeSelection: { mode: "inherit", target: null },
      ownerAgentId: "agent_generalist",
      agentSnapshot: null,
      status: "running",
      ctxInit: "not_needed",
      branchName: "ctx/task-1",
      baseHead: "HEAD",
      worktreePath: extra,
      createdAt: "2026-08-23T12:00:00.000Z",
      updatedAt: "2026-08-23T12:00:00.000Z",
      issue: null,
    }],
    loadedAt: "2026-08-23T12:00:00.000Z",
  });
  const extraTree = snapshot.worktrees.find((worktree) => worktree.kind !== "primary");
  assert.equal(extraTree?.kind, "active");
  assert.equal(extraTree?.canRemove, false);
  await assert.rejects(
    () => removeInspectedWorktree({
      repoRoot: snapshot.repoRoot,
      snapshot,
      worktreePath: extraTree!.path,
      force: false,
    }),
    /in use/i,
  );
});

test("diff summary counts tracked edits separately from untracked files", async () => {
  const repo = makeRepo();
  mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(path.join(repo, "src", "app.ts"), "export const n = 1;\n");
  git(repo, "add", "src/app.ts");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "app");
  writeFileSync(path.join(repo, "README.md"), "# repo\nchanged\n");
  writeFileSync(path.join(repo, "src", "new.ts"), "export const x = 2;\n");
  const summary = await inspectWorktreeDiffSummary({ repoId: "repo_test", cwd: repo });
  assert.equal(summary.changed, 1);
  assert.equal(summary.untracked, 1);
  assert.equal(summary.dirty, true);
  assert.ok(summary.additions > 0);
  assert.equal(summary.deletions, 0);
});

test("diff summary is clean when the worktree matches HEAD", async () => {
  const repo = makeRepo();
  const summary = await inspectWorktreeDiffSummary({ repoId: "repo_test", cwd: repo });
  assert.equal(summary.changed, 0);
  assert.equal(summary.untracked, 0);
  assert.equal(summary.additions, 0);
  assert.equal(summary.deletions, 0);
  assert.equal(summary.dirty, false);
});

test("diff summary against baseHead still counts committed task edits", async () => {
  const repo = makeRepo();
  const baseHead = git(repo, "rev-parse", "HEAD").trim();
  writeFileSync(path.join(repo, "README.md"), "# repo\nchanged\n");
  mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(path.join(repo, "src", "app.ts"), "export const n = 1;\n");
  git(repo, "add", "README.md", "src/app.ts");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "task work");
  const vsHead = await inspectWorktreeDiffSummary({ repoId: "repo_test", cwd: repo });
  assert.equal(vsHead.changed, 0);
  assert.equal(vsHead.untracked, 0);
  assert.equal(vsHead.dirty, false);
  const vsBase = await inspectWorktreeDiffSummary({ repoId: "repo_test", cwd: repo, baseHead });
  assert.equal(vsBase.changed, 2);
  assert.equal(vsBase.untracked, 0);
  assert.ok(vsBase.additions > 0);
  assert.equal(vsBase.dirty, false);
});

test("file tree reports nested files and diff counts", async () => {
  const repo = makeRepo();
  mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(path.join(repo, "src", "app.ts"), "export const n = 1;\n");
  git(repo, "add", "src/app.ts");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "app");
  writeFileSync(path.join(repo, "README.md"), "# repo\nchanged\n");
  writeFileSync(path.join(repo, "src", "new.ts"), "export const x = 2;\n");
  const tree = await inspectProjectFileTree({ repoId: "repo_test", cwd: repo, rootName: "repo" });
  assert.equal(tree.rootName, "repo");
  assert.ok(tree.stats.changed >= 2);
  assert.ok((tree.stats.additions ?? 0) > 0);
  const readme = tree.entries.find((entry) => entry.name === "README.md");
  const src = tree.entries.find((entry) => entry.name === "src");
  assert.equal(readme?.status, "modified");
  assert.equal(src?.kind, "directory");
  assert.equal(src?.children?.some((child) => child.name === "new.ts" && child.status === "untracked"), true);
});

test("workspace relative paths reject traversal and skipped segments", () => {
  assert.equal(parseWorkspaceRelativePath("src/app.ts"), "src/app.ts");
  assert.throws(() => parseWorkspaceRelativePath("../secret"), /outside the workspace/);
  assert.throws(() => parseWorkspaceRelativePath("/etc/passwd"), /relative to the workspace/);
  assert.throws(() => parseWorkspaceRelativePath("node_modules/left-pad/index.js"), /outside the workspace/);
});

test("file preview returns text, original, and a diff for modified files", async () => {
  const repo = makeRepo();
  writeFileSync(path.join(repo, "README.md"), "# repo\nchanged\n");
  const preview = await inspectProjectFilePreview({ repoId: "repo_test", cwd: repo, path: "README.md" });
  assert.equal(preview.kind, "text");
  assert.equal(preview.status, "modified");
  assert.equal(preview.original, "# repo\n");
  assert.equal(preview.content, "# repo\nchanged\n");
  assert.ok((preview.additions ?? 0) > 0);
});

test("file preview treats untracked files as added content", async () => {
  const repo = makeRepo();
  writeFileSync(path.join(repo, "notes.txt"), "hello\n");
  const preview = await inspectProjectFilePreview({ repoId: "repo_test", cwd: repo, path: "notes.txt" });
  assert.equal(preview.status, "untracked");
  assert.equal(preview.content, "hello\n");
  assert.equal(preview.original, null);
});

test("file preview refuses directories and missing files", async () => {
  const repo = makeRepo();
  mkdirSync(path.join(repo, "src"), { recursive: true });
  await assert.rejects(
    () => inspectProjectFilePreview({ repoId: "repo_test", cwd: repo, path: "src" }),
    /directory/i,
  );
  await assert.rejects(
    () => inspectProjectFilePreview({ repoId: "repo_test", cwd: repo, path: "missing.ts" }),
    /not found/i,
  );
});

test("after commit, file tree and preview against baseHead still show modified with original and content", async () => {
  const repo = makeRepo();
  const baseHead = git(repo, "rev-parse", "HEAD").trim();
  writeFileSync(path.join(repo, "README.md"), "# repo\nchanged in task\n");
  git(repo, "add", "README.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "committed work");

  // vs HEAD: clean
  const treeHead = await inspectProjectFileTree({ repoId: "repo_test", cwd: repo, rootName: "repo" });
  assert.equal(treeHead.stats.changed, 0);

  // vs baseHead: modified in changed-only view
  const treeBase = await inspectProjectFileTree({
    repoId: "repo_test",
    cwd: repo,
    rootName: "repo",
    baseHead,
    view: "changes",
  });
  assert.equal(treeBase.stats.changed, 1);
  const readmeNode = treeBase.entries.find((e) => e.name === "README.md");
  assert.equal(readmeNode?.status, "modified");

  // preview vs baseHead: still modified, has original and content
  const preview = await inspectProjectFilePreview({
    repoId: "repo_test",
    cwd: repo,
    path: "README.md",
    baseHead,
  });
  assert.equal(preview.kind, "text");
  assert.equal(preview.status, "modified");
  assert.equal(preview.original, "# repo\n");
  assert.equal(preview.content, "# repo\nchanged in task\n");
  assert.ok((preview.additions ?? 0) > 0);
});

test("inspectProjectFileTree and diff summary expand untracked directories into files", async () => {
  const repo = makeRepo();
  const baseHead = git(repo, "rev-parse", "HEAD").trim();

  // Create untracked directories with files inside them (e.g. .build and output)
  mkdirSync(path.join(repo, ".build"), { recursive: true });
  writeFileSync(path.join(repo, ".build", "temp.txt"), "build temp\n");
  mkdirSync(path.join(repo, "output"), { recursive: true });
  writeFileSync(path.join(repo, "output", "slides.txt"), "slide contents\n");

  const tree = await inspectProjectFileTree({
    repoId: "repo_test",
    cwd: repo,
    rootName: "repo",
    baseHead,
    view: "changes",
  });

  // Verify that .build and output are directory nodes, not file nodes
  assert.equal(tree.stats.changed, 2);
  assert.equal(tree.stats.files, 2);
  const buildNode = tree.entries.find((e) => e.name === ".build");
  assert.ok(buildNode);
  assert.equal(buildNode.kind, "directory");
  assert.equal(buildNode.children?.length, 1);
  assert.equal(buildNode.children?.[0]?.name, "temp.txt");
  assert.equal(buildNode.children?.[0]?.kind, "file");

  const outputNode = tree.entries.find((e) => e.name === "output");
  assert.ok(outputNode);
  assert.equal(outputNode.kind, "directory");
  assert.equal(outputNode.children?.length, 1);
  assert.equal(outputNode.children?.[0]?.name, "slides.txt");
  assert.equal(outputNode.children?.[0]?.kind, "file");

  // Verify the preview succeeds on the child file
  const filePreview = await inspectProjectFilePreview({
    repoId: "repo_test",
    cwd: repo,
    path: ".build/temp.txt",
    baseHead,
  });
  assert.equal(filePreview.kind, "text");
  assert.equal(filePreview.status, "untracked");
  assert.equal(filePreview.content, "build temp\n");

  // Verify diff summary counts files, not directories
  const summary = await inspectWorktreeDiffSummary({
    repoId: "repo_test",
    cwd: repo,
    baseHead,
  });
  assert.equal(summary.untracked, 2);
  assert.equal(summary.files?.some((f) => f.path === ".build/temp.txt"), true);
  assert.equal(summary.files?.some((f) => f.path === "output/slides.txt"), true);
  assert.equal(summary.files?.some((f) => f.path.endsWith("/")), false);
});

test("buildTree treats explicit directory paths ending with slash as directory kind", () => {
  const files = new Map([
    [".build/", { status: "untracked" as const, additions: null, deletions: null }],
    ["output/slides.txt", { status: "untracked" as const, additions: null, deletions: null }],
  ]);
  const nodes = buildTree(files);
  const buildNode = nodes.find((n) => n.name === ".build");
  assert.ok(buildNode);
  assert.equal(buildNode.kind, "directory");
  assert.equal(buildNode.path, ".build");

  const outputNode = nodes.find((n) => n.name === "output");
  assert.ok(outputNode);
  assert.equal(outputNode.kind, "directory");
  assert.equal(outputNode.children?.[0]?.name, "slides.txt");
  assert.equal(outputNode.children?.[0]?.kind, "file");
});

function makeRepo(): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "ctx-workspace-repo-"));
  git(repo, "init");
  writeFileSync(path.join(repo, "README.md"), "# repo\n");
  git(repo, "add", "README.md");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "init");
  return repo;
}

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
