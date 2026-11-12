// Local preparation and RPC overhead only; no provider requests or personal state.
// Run before and after the change: node --import tsx scripts/chat-startup-bench.ts > result.jsonl
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { openAgentToolSession, type ToolDefinition } from "../desktop/main/agent-tools.js";
import { PiCliService } from "../desktop/main/pi-cli-service.js";
import type { RuntimeId } from "../desktop/shared/ipc.js";

const rounds = 30;
const runtimes: RuntimeId[] = ["codex", "pi", "omp", "opencode", "dsh"];
console.log(JSON.stringify({ probe: "environment", node: process.version, platform: process.platform,
  arch: process.arch, revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  sourceHashes: Object.fromEntries(["agent-tools.ts", "agent-tool-adapters.ts", "pi-cli-service.ts"].map((name) =>
    [name, createHash("sha256").update(readFileSync(new URL(`../desktop/main/${name}`, import.meta.url))).digest("hex")])),
  rounds, fixture: "synthetic tools (1 direct / 37 main), fake Pi/OMP RPC, no model" }));

function summary(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return { medianMs: sorted[Math.floor(sorted.length / 2)], p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1], samplesMs: samples };
}

for (const toolCount of [1, 37]) {
  const tools: ToolDefinition[] = Array.from({ length: toolCount }, (_, index) => ({
    name: `bench_tool_${index}`,
    description: "Inspect project evidence or propose a bounded change under the current Agent contract.",
    policy: { risk: "low", approval: index % 3 === 0 ? "human" : "auto" },
    inputSchema: { type: "object", additionalProperties: false, properties: {
      query: { type: "string", description: "Optional bounded query for this project." },
    }, required: [] },
    parse: (input) => input,
    execute: async () => "ok",
  }));
  const samples = new Map(runtimes.map((runtimeId) => [runtimeId, [] as number[]]));
  const files = new Map<RuntimeId, { count: number; bytes: number }>();
  // Interleave runtimes; discard one warm-up per runtime.
  for (let round = -1; round < rounds; round++) {
    for (const runtimeId of runtimes) {
      const start = performance.now();
      const session = await openAgentToolSession({
        context: { taskId: "task_bench", runId: "run_bench", agentId: "agent_bench", lane: "main" },
        tools, runtimeId, approve: async () => true,
        // The baseline uses this option for its OMP variant; the selected-runtime implementation ignores it.
        ...(runtimeId === "omp" ? { piRuntimeId: "omp" as const } : {}),
      });
      const elapsed = performance.now() - start;
      try {
        assert.equal(await session.invoke("bench_tool_0", {}), "ok");
        if (round >= 0) samples.get(runtimeId)!.push(elapsed);
        if (round === 0) {
          const dir = path.dirname(session.adapters.piExtensionPath);
          const entries = await readdir(dir, { recursive: true, withFileTypes: true });
          const sizes = await Promise.all(entries.filter((entry) => entry.isFile())
            .map(async (entry) => (await stat(path.join(entry.parentPath, entry.name))).size));
          files.set(runtimeId, { count: sizes.length, bytes: sizes.reduce((a, b) => a + b, 0) });
        }
      } finally { await session.close(); }
    }
  }
  for (const runtimeId of runtimes) console.log(JSON.stringify({ probe: "tool-session", runtimeId, toolCount,
    files: files.get(runtimeId), ...summary(samples.get(runtimeId)!) }));
}

const root = await mkdtemp(path.join(os.tmpdir(), "ctx-chat-rpc-bench-"));
try {
  const binaryPath = path.join(root, "fake-pi.cjs");
  const logPath = path.join(root, "requests.jsonl");
  await writeFile(binaryPath, `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  fs.appendFileSync(${JSON.stringify(logPath)}, line + "\\n");
  send({ id: msg.id, type: "response", command: msg.type, success: true,
    data: msg.type === "get_state" ? { sessionFile: "bench-session", isStreaming: false } : {} });
  if (msg.type === "prompt") {
    send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "done" } });
    send({ type: process.argv[1].includes("omp") ? "agent_end" : "agent_settled", willRetry: false, messages: [] });
  }
});
`);
  await chmod(binaryPath, 0o755);
  const ompBinaryPath = path.join(root, "fake-omp.cjs");
  await writeFile(ompBinaryPath, await readFile(binaryPath));
  await chmod(ompBinaryPath, 0o755);
  for (const runtimeId of ["pi", "omp"] as const) {
    const selectedBinaryPath = runtimeId === "omp" ? ompBinaryPath : binaryPath;
    await writeFile(logPath, "");
    const service = new PiCliService({ runtimeId, binaryPath: selectedBinaryPath, requestTimeoutMs: 5_000 });
    try {
      await service.start({ cwd: root,
        installation: { installed: true, compatible: true, binaryPath: selectedBinaryPath, version: "99.0.0", expectedVersion: "0.0.0", issue: null },
        target: { runtimeId, profileId: null, model: { providerId: "bench", modelId: "bench" }, reasoningEffort: "high" },
      });
      const sessionId = await service.createSession("bench");
      const samples: number[] = [];
      for (let round = -1; round < rounds; round++) {
        const start = performance.now();
        const text = await service.promptText(sessionId, "bench", undefined, { providerId: "bench", modelId: "bench" });
        assert.equal(text, "done");
        if (round >= 0) samples.push(performance.now() - start);
      }
      const requests = (await readFile(logPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
      const requestCounts = Object.fromEntries(["set_model", "set_thinking_level", "prompt"]
        .map((type) => [type, requests.filter((request) => request.type === type).length]));
      console.log(JSON.stringify({ probe: "fake-rpc-followup", runtimeId, requestCounts,
        includesStartupAndWarmupInCounts: true, ...summary(samples) }));
    } finally { await service.stop(); }
  }
} finally { await rm(root, { recursive: true, force: true }); }
