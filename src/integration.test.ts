import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  initializeProject,
  inspectProject,
  verifyClaims,
} from "./core.js";
import { ContextClaim } from "./types.js";

test("a separate Git repo can enforce unresolved blocking impacts in CI", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-external-repo-"));
  git(repo, "init");

  writeFile(repo, "src/auth.ts", "export const authMode = 'single-use';\n");
  initializeProject(repo);
  writeClaim(repo, {
    schema_version: 1,
    id: "auth.refresh-token.single-use",
    type: "constraint",
    lifecycle: "active",
    policy: "blocking",
    claim: "Refresh tokens are single-use.",
    anchors: [{ kind: "file", path: "src/auth.ts", watch: "file" }],
  });
  verifyClaims(repo, ["auth.refresh-token.single-use"]);

  git(repo, "add", ".");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "initial");

  assert.equal(runCli(repo, "check", "--ci").status, 0);

  writeFile(repo, "src/auth.ts", "export const authMode = 'rotated';\n");
  const state = inspectProject(repo);
  assert.deepEqual(state.impacts.map((impact) => impact.claim_id), ["auth.refresh-token.single-use"]);
  assert.equal(runCli(repo, "check", "--ci").status, 2);

  assert.equal(runCli(repo, "verify", "auth.refresh-token.single-use").status, 0);
  assert.equal(runCli(repo, "check", "--ci").status, 0);

  writeFile(repo, ".ctx/claims/broken.json", "{\n");
  assert.equal(runCli(repo, "check", "--ci").status, 1);
});

test("acceptance merge script previews a clean merge before changing master", () => {
  const fixture = acceptanceFixture("clean");
  try {
    const primaryHeadBefore = gitOutput(fixture.primary, "rev-parse", "HEAD");
    writeFile(fixture.task, "task.txt", "task change\n");
    git(fixture.task, "add", "task.txt");
    git(fixture.task, "commit", "-m", "task change");

    const result = runAcceptance(fixture, "merge");
    assert.equal(result.status, 0, acceptanceOutput(result));
    assert.equal(gitOutput(fixture.primary, "status", "--porcelain"), "");
    assert.notEqual(gitOutput(fixture.primary, "rev-parse", "HEAD"), primaryHeadBefore);
    assert.match(acceptanceOutput(result), /Checking whether .* can merge cleanly into master/);
  } finally {
    cleanupAcceptanceFixture(fixture);
  }
});

test("acceptance merge script can squash a task into one commit", () => {
  const fixture = acceptanceFixture("clean");
  try {
    git(fixture.primary, "branch", "-M", "main");
    writeFile(fixture.task, "first.txt", "first\n");
    git(fixture.task, "add", "first.txt");
    git(fixture.task, "commit", "-m", "first task commit");
    writeFile(fixture.task, "second.txt", "second\n");
    git(fixture.task, "add", "second.txt");
    git(fixture.task, "commit", "-m", "second task commit");

    const primaryHeadBefore = gitOutput(fixture.primary, "rev-parse", "HEAD");
    const result = runAcceptance(fixture, "squash");
    assert.equal(result.status, 0, acceptanceOutput(result));
    assert.equal(gitOutput(fixture.primary, "rev-list", "--count", `${primaryHeadBefore}..HEAD`), "1");
    assert.equal(gitOutput(fixture.primary, "show", "--format=%P", "--no-patch", "HEAD"), primaryHeadBefore);
    assert.equal(fs.readFileSync(path.join(fixture.primary, "first.txt"), "utf8"), "first\n");
    assert.equal(fs.readFileSync(path.join(fixture.primary, "second.txt"), "utf8"), "second\n");
    assert.match(acceptanceOutput(result), /Squash merging .* into main/);
  } finally {
    cleanupAcceptanceFixture(fixture);
  }
});

test("acceptance merge script rejects conflicts without changing master", () => {
  const fixture = acceptanceFixture("conflict");
  try {
    const primaryHeadBefore = gitOutput(fixture.primary, "rev-parse", "HEAD");
    const result = runAcceptance(fixture, "merge");
    const output = acceptanceOutput(result);
    assert.notEqual(result.status, 0, output);
    assert.equal(gitOutput(fixture.primary, "rev-parse", "HEAD"), primaryHeadBefore);
    assert.equal(gitOutput(fixture.primary, "status", "--porcelain"), "");
    assert.doesNotMatch(output, /Merging .* into master/);
    assert.match(output, /Merge preview found conflicts; master was not changed/);
    assert.match(fs.readFileSync(fixture.feedback, "utf8"), /Resolve the conflicts in the task worktree/);
  } finally {
    cleanupAcceptanceFixture(fixture);
  }
});

function runCli(repo: string, ...args: string[]): ReturnType<typeof spawnSync> {
  const cliPath = fileURLToPath(new URL("./cli.js", import.meta.url));
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

function git(repo: string, ...args: string[]): void {
  execFileSync("git", args, { cwd: repo, stdio: ["ignore", "ignore", "pipe"] });
}

function writeFile(repo: string, repoPath: string, content: string): void {
  const fullPath = path.join(repo, repoPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

function writeClaim(repo: string, claim: ContextClaim): void {
  const claimPath = path.join(repo, ".ctx", "claims", `${claim.id}.json`);
  fs.writeFileSync(claimPath, `${JSON.stringify(claim, null, 2)}\n`);
}

type AcceptanceFixture = {
  root: string;
  primary: string;
  task: string;
  feedback: string;
  branch: string;
};

function acceptanceFixture(kind: "clean" | "conflict"): AcceptanceFixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-accept-merge-"));
  const primary = path.join(root, "primary");
  const task = path.join(root, "task");
  const feedback = path.join(root, "feedback.md");
  fs.mkdirSync(primary, { recursive: true });
  git(primary, "init", "--initial-branch=master");
  git(primary, "config", "user.name", "ctx acceptance test");
  git(primary, "config", "user.email", "ctx@example.invalid");
  writeFile(primary, "shared.txt", "base\n");
  git(primary, "add", "shared.txt");
  git(primary, "commit", "-m", "base");

  const branch = `ctx/accept-test-${kind}-${process.pid}-${Date.now()}`;
  git(primary, "worktree", "add", "-b", branch, task, "master");
  if (kind === "conflict") {
    writeFile(task, "shared.txt", "task change\n");
    git(task, "add", "shared.txt");
    git(task, "commit", "-m", "task change");
    writeFile(primary, "shared.txt", "master change\n");
    git(primary, "add", "shared.txt");
    git(primary, "commit", "-m", "master change");
  }
  return { root, primary, task, feedback, branch };
}

function cleanupAcceptanceFixture(fixture: AcceptanceFixture): void {
  try {
    git(fixture.primary, "worktree", "remove", "--force", fixture.task);
  } catch {
    // The fixture is temporary; removal below is sufficient if Git already
    // removed the worktree metadata.
  }
  fs.rmSync(fixture.root, { recursive: true, force: true });
}

function runAcceptance(fixture: AcceptanceFixture, strategy: "merge" | "squash"): { status: number | null; stdout: string; stderr: string } {
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "merge-and-accept.sh");
  const result = spawnSync(script, [`--${strategy}`], {
    cwd: fixture.task,
    env: {
      ...process.env,
      CTX_BRANCH: fixture.branch,
      CTX_FEEDBACK_FILE: fixture.feedback,
      CTX_WORKTREE: fixture.task,
      GIT_EDITOR: "true",
    },
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
}

function acceptanceOutput(result: { stdout: string; stderr: string }): string {
  return `${result.stdout}\n${result.stderr}`;
}

function gitOutput(repo: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}
