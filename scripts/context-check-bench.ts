// Synthetic Context-check probe; no Electron, provider calls, or user state access.
// Run: pnpm exec tsx scripts/context-check-bench.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { initializeProject, inspectProject, verifyClaims } from "../src/core.js";
import { projectContextSnapshot } from "../desktop/main/project-helpers.js";

console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch }));

type AnchorKind = "small" | "lines" | "file";

function anchorsFor(kind: AnchorKind, index: number): unknown[] {
  if (kind === "small" || index > 0) return [{ kind: "file", path: "small.txt", watch: "file" }];
  if (kind === "lines") return [{ kind: "file", path: "big.txt", watch: "lines", line_start: 1, line_end: 5 }];
  return [{ kind: "file", path: "big.txt", watch: "file" }];
}

function makeRepo(options: { claims: number; anchorBytes: number; kind: AnchorKind }): string {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-context-bench-"));
  initializeProject(repo);
  fs.writeFileSync(path.join(repo, "big.txt"), "line\n".repeat(Math.ceil(options.anchorBytes / 5)).slice(0, options.anchorBytes));
  fs.writeFileSync(path.join(repo, "small.txt"), "export const n = 1;\n");
  for (let index = 0; index < options.claims; index += 1) {
    fs.writeFileSync(path.join(repo, ".ctx", "claims", `claim_${index}.json`), JSON.stringify({
      schema_version: 1, id: `claim_${index}`, type: "decision", lifecycle: "active", policy: "blocking",
      claim: `Synthetic claim ${index}`, anchors: anchorsFor(options.kind, index), edges: [],
      owner: "bench", why: "probe", tags: [], status: "active",
    }));
  }
  // Verified claims are the realistic case: only claims with a lock snapshot get
  // their anchors re-hashed, so an unverified fixture would skip the hot path.
  verifyClaims(repo, Array.from({ length: options.claims }, (_, index) => `claim_${index}`));
  return repo;
}

/** Time a synchronous call and the longest interval-timer gap it caused. */
async function measure(fn: () => void): Promise<{ blockingMs: number; maxTickGapMs: number }> {
  let last = performance.now();
  let maxGap = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
  }, 1);
  await new Promise((resolve) => setTimeout(resolve, 25));
  last = performance.now();
  maxGap = 0;
  const start = performance.now();
  fn();
  const blockingMs = performance.now() - start;
  await new Promise((resolve) => setTimeout(resolve, 25));
  clearInterval(timer);
  return { blockingMs: Math.round(blockingMs), maxTickGapMs: Math.round(maxGap) };
}

const MEGABYTE = 1024 * 1024;
for (const scenario of [
  { label: "50 claims, small anchors", claims: 50, anchorBytes: 0, kind: "small" as AnchorKind },
  { label: "1 claim, lines 1-5 of a 16 MB file", claims: 1, anchorBytes: 16 * MEGABYTE, kind: "lines" as AnchorKind },
  { label: "1 claim, whole-file anchor on 16 MB", claims: 1, anchorBytes: 16 * MEGABYTE, kind: "file" as AnchorKind },
  { label: "200 claims, lines anchor on 16 MB", claims: 200, anchorBytes: 16 * MEGABYTE, kind: "lines" as AnchorKind },
  { label: "200 claims, whole-file anchor on 16 MB", claims: 200, anchorBytes: 16 * MEGABYTE, kind: "file" as AnchorKind },
]) {
  const repo = makeRepo(scenario);
  try {
    const inspect = await measure(() => { inspectProject(repo); });
    const snapshot = await measure(() => { projectContextSnapshot("repo_bench", repo, "2026-01-01T00:00:00.000Z"); });
    const state = inspectProject(repo);
    console.log(JSON.stringify({
      probe: "context-check", scenario: scenario.label,
      anchorMegabytes: Math.round((scenario.anchorBytes / MEGABYTE) * 10) / 10,
      inspectBlockingMs: inspect.blockingMs, snapshotBlockingMs: snapshot.blockingMs,
      snapshotMaxTickGapMs: snapshot.maxTickGapMs, impacts: state.impacts.length,
      errors: state.diagnostics.filter((diagnostic) => diagnostic.level === "error").length,
    }));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}
