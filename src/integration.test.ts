import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { impactedClaims, initializeProject, validateProject } from "./core.js";
import { gitChangedFiles } from "./git.js";
import { ContextClaim } from "./types.js";

test("a separate git repo can use ctx diff impact analysis", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-external-repo-"));
  git(repo, "init");

  writeFile(repo, "src/auth.ts", "export const authMode = 'single-use';\n");
  initializeProject(repo);
  writeClaim(repo, {
    schema_version: 1,
    id: "auth.refresh-token.single-use",
    type: "constraint",
    status: "current",
    claim: "Refresh tokens are single-use.",
    anchors: [{ kind: "file", path: "src/auth.ts" }],
  });

  git(repo, "add", ".");
  git(repo, "-c", "user.name=ctx", "-c", "user.email=ctx@example.invalid", "commit", "-m", "initial");

  writeFile(repo, "src/auth.ts", "export const authMode = 'rotated';\n");

  const result = validateProject(repo);
  const changedFiles = gitChangedFiles(repo);
  const impacts = impactedClaims(result.claims, changedFiles);

  assert.deepEqual(changedFiles, ["src/auth.ts"]);
  assert.deepEqual(impacts, [
    {
      claim_id: "auth.refresh-token.single-use",
      reason: "anchor_changed",
      changed_path: "src/auth.ts",
    },
  ]);
});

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

