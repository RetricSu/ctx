import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTree,
  inspectCommitHistory,
  inspectProjectFileTree,
  inspectWorktreeDiffSummary,
  parseStatusZ,
  parseWorkspaceRelativePath,
  parseWorktreePorcelain,
  type GitRunner,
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

test("workspace relative paths reject traversal and skipped segments", () => {
  assert.equal(parseWorkspaceRelativePath("src/app.ts"), "src/app.ts");
  assert.throws(() => parseWorkspaceRelativePath("../secret"), /outside the workspace/);
  assert.throws(() => parseWorkspaceRelativePath("/etc/passwd"), /relative to the workspace/);
  assert.throws(() => parseWorkspaceRelativePath("node_modules/left-pad/index.js"), /outside the workspace/);
});

test("strict diff inspection propagates Git errors so cleanup cannot mistake them for an empty diff", async () => {
  const runGit: GitRunner = async () => { throw new Error("baseline unavailable"); };
  await assert.rejects(() => inspectWorktreeDiffSummary({
    repoId: "repo", cwd: "/repo", baseHead: "missing", runGit, strict: true,
  }), /baseline unavailable/);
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

function createBarrierGitRunner(expectedConcurrency: number, responses: Record<string, string>): {
  runGit: GitRunner;
  getMaxInFlight: () => number;
  getCalls: () => string[];
} {
  let inFlight = 0;
  let maxInFlight = 0;
  const calls: string[] = [];
  const waiting: Array<() => void> = [];

  const releaseAllIfReady = () => {
    if (waiting.length >= expectedConcurrency) {
      for (const release of waiting.splice(0)) release();
    }
  };

  const runGit: GitRunner = async (_cwd, args) => {
    const key = args.join(" ");
    calls.push(key);
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
      releaseAllIfReady();
    });
    inFlight -= 1;
    return responses[key] ?? "";
  };

  return {
    runGit,
    getMaxInFlight: () => maxInFlight,
    getCalls: () => calls,
  };
}

test("inspectProjectFileTree dispatches independent git reads concurrently", async () => {
  const headRunner = createBarrierGitRunner(3, {
    "ls-files -co --exclude-standard -z": "src/a.ts\0src/b.ts\0",
    "status --porcelain=v1 -z --untracked-files=all": " M src/a.ts\0?? src/b.ts\0",
    "diff --numstat HEAD": "3\t1\tsrc/a.ts\n",
  });
  const headTree = await inspectProjectFileTree({
    repoId: "repo_1",
    cwd: "/tmp/repo",
    rootName: "repo",
    runGit: headRunner.runGit,
  });
  assert.equal(headRunner.getMaxInFlight(), 3);
  assert.equal(headTree.stats.files, 2);
  assert.equal(headTree.stats.changed, 2);
  assert.equal(headTree.stats.additions, 3);
  assert.equal(headTree.stats.deletions, 1);

  const baseChangesRunner = createBarrierGitRunner(3, {
    "diff --name-status -z abc123 --": "M\0src/a.ts\0",
    "diff --numstat abc123 --": "4\t2\tsrc/a.ts\n",
    "status --porcelain=v1 -z --untracked-files=all": "?? src/u.ts\0",
  });
  const baseChangesTree = await inspectProjectFileTree({
    repoId: "repo_1",
    cwd: "/tmp/repo",
    rootName: "repo",
    baseHead: "abc123",
    view: "changes",
    runGit: baseChangesRunner.runGit,
  });
  assert.equal(baseChangesRunner.getMaxInFlight(), 3);
  assert.equal(baseChangesRunner.getCalls().length, 3);
  assert.equal(baseChangesTree.stats.changed, 2);
  assert.equal(baseChangesTree.dirty, true);

  const baseAllRunner = createBarrierGitRunner(4, {
    "diff --name-status -z abc123 --": "M\0src/a.ts\0",
    "diff --numstat abc123 --": "4\t2\tsrc/a.ts\n",
    "status --porcelain=v1 -z --untracked-files=all": "",
    "ls-files -co --exclude-standard -z": "src/a.ts\0src/clean.ts\0",
  });
  const baseAllTree = await inspectProjectFileTree({
    repoId: "repo_1",
    cwd: "/tmp/repo",
    rootName: "repo",
    baseHead: "abc123",
    view: "all",
    runGit: baseAllRunner.runGit,
  });
  assert.equal(baseAllRunner.getMaxInFlight(), 4);
  assert.equal(baseAllTree.stats.files, 2);
  assert.equal(baseAllTree.stats.changed, 1);
  assert.equal(baseAllTree.dirty, false);
});

test("inspectWorktreeDiffSummary dispatches independent git reads concurrently", async () => {
  const headRunner = createBarrierGitRunner(2, {
    "status --porcelain=v1 -z --untracked-files=all": " M src/a.ts\0?? src/u.ts\0",
    "diff --numstat HEAD --": "5\t2\tsrc/a.ts\n",
  });
  const headSummary = await inspectWorktreeDiffSummary({
    repoId: "repo_1",
    cwd: "/tmp/repo",
    runGit: headRunner.runGit,
  });
  assert.equal(headRunner.getMaxInFlight(), 2);
  assert.equal(headRunner.getCalls().length, 2);
  assert.equal(headSummary.changed, 1);
  assert.equal(headSummary.untracked, 1);
  assert.equal(headSummary.additions, 5);
  assert.equal(headSummary.deletions, 2);
  assert.equal(headSummary.dirty, true);

  const baseRunner = createBarrierGitRunner(3, {
    "status --porcelain=v1 -z --untracked-files=all": "?? src/u.ts\0",
    "diff --numstat abc123 --": "7\t3\tsrc/a.ts\n",
    "diff --name-status -z abc123 --": "M\0src/a.ts\0",
  });
  const baseSummary = await inspectWorktreeDiffSummary({
    repoId: "repo_1",
    cwd: "/tmp/repo",
    baseHead: "abc123",
    runGit: baseRunner.runGit,
  });
  assert.equal(baseRunner.getMaxInFlight(), 3);
  assert.equal(baseSummary.changed, 1);
  assert.equal(baseSummary.untracked, 1);
  assert.equal(baseSummary.additions, 7);
  assert.equal(baseSummary.deletions, 3);
  assert.equal(baseSummary.files?.length, 2);
});

test("inspectCommitHistory returns empty when repo has no HEAD", async () => {
  const runGit: GitRunner = async (_cwd, args) => {
    if (args.includes("HEAD")) throw new Error("fatal: your current branch 'master' does not have any commits yet");
    return "";
  };
  const result = await inspectCommitHistory({
    repoId: "repo_empty",
    cwd: "/tmp/empty",
    runGit,
  });
  assert.equal(result.head, null);
  assert.equal(result.commits.length, 0);
  assert.equal(result.truncated, false);
});

test("inspectCommitHistory parses commit log with metadata and shortstat", async () => {
  const logOutput = [
    "\x1e59f75f36689bc43251219a9dc20bf1829beb59f0\x1f59f75f3\x1fAlice\x1falice@example.com\x1f2026-11-12T17:25:57+08:00\x1fMerge commit\x1f\x1f",
    "\x1e0e0febc00bb8d6a0fd01ab0b8d0f04d66019f20a\x1f0e0febc\x1fBob\x1fbob@example.com\x1f2026-11-12T17:22:36+08:00\x1ffix: resolve latency\x1fExtended details here\x1f16 files changed, 1872 insertions(+), 28 deletions(-)",
  ].join("\n");

  const runGit: GitRunner = async (_cwd, args) => {
    if (args.includes("rev-parse") && args.includes("--verify")) return "59f75f36689bc43251219a9dc20bf1829beb59f0\n";
    if (args.includes("rev-parse") && args.includes("--abbrev-ref")) return "main\n";
    if (args.includes("log")) return logOutput;
    return "";
  };

  const result = await inspectCommitHistory({
    repoId: "repo_1",
    cwd: "/tmp/repo",
    limit: 10,
    runGit,
  });

  assert.equal(result.head, "59f75f36689bc43251219a9dc20bf1829beb59f0");
  assert.equal(result.branch, "main");
  assert.equal(result.commits.length, 2);
  assert.equal(result.truncated, false);

  const [first, second] = result.commits;
  assert.equal(first?.shortHash, "59f75f3");
  assert.equal(first?.authorName, "Alice");
  assert.equal(first?.subject, "Merge commit");
  assert.equal(first?.filesChanged, undefined);

  assert.equal(second?.shortHash, "0e0febc");
  assert.equal(second?.authorName, "Bob");
  assert.equal(second?.subject, "fix: resolve latency");
  assert.equal(second?.body, "Extended details here");
  assert.equal(second?.filesChanged, 16);
  assert.equal(second?.insertions, 1872);
  assert.equal(second?.deletions, 28);
});
