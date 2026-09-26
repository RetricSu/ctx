import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initializeProject } from "../../src/core.js";
import {
  candidateSignature,
  checkCommandBlockers,
  repoIdForRoot,
  singleLine,
  inspectCtx,
  projectContextSnapshot,
} from "./project-helpers.js";
import type { CheckResult } from "../shared/ipc.js";

test("Context snapshot scans claims once and derives matching status from that inspection", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-snapshot-once-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  assert.equal(projectContextSnapshot("repo", repo, "now").status, "uninitialized");
  initializeProject(repo);
  assert.equal(projectContextSnapshot("repo", repo, "now").status, "empty");
  fs.writeFileSync(path.join(repo, "source.txt"), "source");
  fs.writeFileSync(path.join(repo, ".ctx", "claims", "test.json"), JSON.stringify({
    schema_version: 1, id: "test", type: "decision", lifecycle: "active", policy: "blocking",
    claim: "Fixture", anchors: [{ kind: "file", path: "source.txt", watch: "file" }], edges: [],
  }));
  const expected = inspectCtx(repo);
  const readdir = fs.readdirSync;
  let claimScans = 0;
  t.mock.method(fs, "readdirSync", (...args: Parameters<typeof fs.readdirSync>) => {
    if (String(args[0]) === path.join(repo, ".ctx", "claims")) claimScans++;
    return Reflect.apply(readdir, fs, args);
  });
  const snapshot = projectContextSnapshot("repo", repo, "now");
  assert.equal(claimScans, 1);
  assert.equal(snapshot.status, expected.status);
  assert.equal(snapshot.summary, expected.summary);
  assert.equal(snapshot.counts.blockingImpacted, 1);
  assert.equal(snapshot.nodes[0]?.health, "impacted");
});

test("singleLine collapses interior whitespace and trims the edges", () => {
  assert.equal(singleLine("  foo\n\tbar  "), "foo bar");
  assert.equal(singleLine("already clean"), "already clean");
});

test("candidateSignature is stable for the same claim and evidence span", () => {
  const evidence = { path: "src/core.ts", lineStart: 10, lineEnd: 12, quote: "must not call an LLM", fileSha256: "sha256:abc" };
  const left = candidateSignature({ claim: "  ctx stays deterministic  ", evidence });
  const right = candidateSignature({ claim: "ctx stays deterministic", evidence });
  assert.equal(left, right);
  assert.notEqual(
    left,
    candidateSignature({ claim: "ctx stays deterministic", evidence: { ...evidence, lineEnd: 13 } }),
  );
});

test("checkCommandBlockers ignore unrun checks and surface stop, exit, and timeout", () => {
  const base: CheckResult = {
    command: "pnpm test",
    exitCode: 0,
    stdout: "",
    stderr: "",
    durationMs: 1,
    startedAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:00:01.000Z",
    timedOut: false,
  };
  assert.deepEqual(checkCommandBlockers({ ...base, ran: false, exitCode: 1, timedOut: true }), []);
  assert.deepEqual(checkCommandBlockers({ ...base, ran: true, stopped: true, exitCode: 1 }), ["Check command was stopped."]);
  assert.deepEqual(checkCommandBlockers({ ...base, ran: true, exitCode: 2, timedOut: true }), [
    "Check command exited 2.",
    "Check command timed out.",
  ]);
  assert.deepEqual(checkCommandBlockers({ ...base, ran: true, exitCode: 0 }), []);
});

test("repoIdForRoot encodes the absolute path as a stable repo id", () => {
  assert.equal(repoIdForRoot("/tmp/demo"), `repo_${Buffer.from("/tmp/demo", "utf8").toString("base64url")}`);
});
