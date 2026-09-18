import assert from "node:assert/strict";
import test from "node:test";
import {
  candidateSignature,
  checkCommandBlockers,
  repoIdForRoot,
  singleLine,
} from "./project-helpers.js";
import type { CheckResult } from "../shared/ipc.js";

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
