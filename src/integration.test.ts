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
