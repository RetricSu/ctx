import assert from "node:assert/strict";
import test from "node:test";
import { buildTree, parseStatusZ, parseWorkspaceRelativePath, parseWorktreePorcelain } from "./workspace-view.js";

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

test("workspace relative paths reject traversal and skipped segments", () => {
  assert.equal(parseWorkspaceRelativePath("src/app.ts"), "src/app.ts");
  assert.throws(() => parseWorkspaceRelativePath("../secret"), /outside the workspace/);
  assert.throws(() => parseWorkspaceRelativePath("/etc/passwd"), /relative to the workspace/);
  assert.throws(() => parseWorkspaceRelativePath("node_modules/left-pad/index.js"), /outside the workspace/);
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
