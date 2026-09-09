import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentRun, RuntimeTarget } from "../shared/ipc.js";
import {
  conversationRevealPath,
  inspectRunConversation,
  parseSessionUsage,
  windowFromModelId,
  type RunConversationFs,
} from "./run-conversation.js";

test("parses Pi assistant usage as the latest context occupancy", () => {
  const contents = [
    JSON.stringify({ type: "session", id: "one" }),
    JSON.stringify({ type: "message", message: { role: "user", content: "hi" } }),
    JSON.stringify({ type: "message", message: { role: "assistant", usage: { input: 100, cacheRead: 20, totalTokens: 150 } } }),
    JSON.stringify({ type: "message", message: { role: "assistant", usage: { input: 900, cacheRead: 800, totalTokens: 1810 } } }),
  ].join("\n");
  assert.deepEqual(parseSessionUsage("pi", contents), { usedTokens: 1810, windowTokens: null });
  assert.deepEqual(parseSessionUsage("omp", contents), { usedTokens: 1810, windowTokens: null });
});

test("parses Codex last_token_usage against the model context window", () => {
  const contents = [
    JSON.stringify({ type: "event_msg", payload: { type: "task_started", model_context_window: 258400 } }),
    JSON.stringify({
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { total_tokens: 8_000_000 },
          last_token_usage: { total_tokens: 118239 },
          model_context_window: 258400,
        },
      },
    }),
  ].join("\n");
  assert.deepEqual(parseSessionUsage("codex", contents), { usedTokens: 118239, windowTokens: 258400 });
});

test("parses OpenCode session tokens as input plus cache read", () => {
  const contents = JSON.stringify({ tokens: { input: 12_000, output: 80, cache: { read: 4_000, write: 0 } } });
  assert.deepEqual(parseSessionUsage("opencode", contents), { usedTokens: 16_000, windowTokens: null });
});

test("reads a trailing 256k model id as the context window", () => {
  assert.equal(windowFromModelId("k3-256k"), 256_000);
  assert.equal(windowFromModelId("grok-4.6"), null);
});

test("inspects a Pi session file under the home directory", async () => {
  const sessionPath = path.join(os.homedir(), ".pi", "agent", "sessions", "run.jsonl");
  const eventsPath = "/tmp/ctx-desktop/runs/agent_run_one/events.jsonl";
  const files = new Map<string, string>([[sessionPath, JSON.stringify({
    type: "message",
    message: { role: "assistant", usage: { totalTokens: 42_000 } },
  })]]);
  const insight = await inspectRunConversation({
    run: makeRun({ runtimeId: "pi", sessionId: sessionPath, modelId: "k3-256k" }),
    eventsPath,
    fs: memoryFs(files, { [path.dirname(sessionPath)]: ["run.jsonl"] }),
  });
  assert.equal(insight.usedTokens, 42_000);
  assert.equal(insight.windowTokens, 256_000);
  assert.equal(insight.conversationPath, sessionPath);
  assert.equal(conversationRevealPath(insight), sessionPath);
});

test("locates a Codex rollout by session id near the start date", async () => {
  const sessionId = "01a0649e-d0d0-7a43-a7c5-8c6996d955ff";
  const startedAt = "2026-09-03T00:15:24.550Z";
  const homedir = "/tmp/ctx-home";
  const dir = path.join(homedir, ".codex", "sessions", "2026", "09", "03");
  const fileName = `rollout-2026-09-03T08-15-24-${sessionId}.jsonl`;
  const filePath = path.join(dir, fileName);
  const files = new Map<string, string>([[filePath, JSON.stringify({
    type: "event_msg",
    payload: { type: "token_count", info: { last_token_usage: { total_tokens: 9_001 }, model_context_window: 32_000 } },
  })]]);
  const insight = await inspectRunConversation({
    run: makeRun({ runtimeId: "codex", sessionId, startedAt, modelId: "gpt-5.5" }),
    eventsPath: "/tmp/events.jsonl",
    fs: memoryFs(files, { [dir]: [fileName] }, homedir),
  });
  assert.equal(insight.conversationPath, filePath);
  assert.equal(insight.usedTokens, 9_001);
  assert.equal(insight.windowTokens, 32_000);
});

test("does not follow session ids that escape the allowed roots", async () => {
  const insight = await inspectRunConversation({
    run: makeRun({ runtimeId: "pi", sessionId: "/etc/passwd", modelId: "k3-256k" }),
    eventsPath: "/tmp/events.jsonl",
    fs: memoryFs(new Map([["/etc/passwd", "root:x:0:0"]]), { "/etc": ["passwd"] }, "/tmp/ctx-home"),
  });
  assert.equal(insight.conversationPath, null);
  assert.equal(insight.usedTokens, null);
  assert.equal(conversationRevealPath(insight), "/tmp/events.jsonl");
});

function makeRun(input: { runtimeId: RuntimeTarget["runtimeId"]; sessionId: string; modelId: string; startedAt?: string }): Pick<AgentRun, "id" | "sessionId" | "runtimeTarget" | "startedAt"> {
  return {
    id: "agent_run_one",
    sessionId: input.sessionId,
    startedAt: input.startedAt ?? "2026-09-03T01:00:00.000Z",
    runtimeTarget: {
      runtimeId: input.runtimeId,
      profileId: null,
      model: { providerId: "test", modelId: input.modelId },
      reasoningEffort: null,
    },
  };
}

function memoryFs(files: Map<string, string>, directories: Record<string, string[]>, homedir = os.homedir()): RunConversationFs {
  return {
    homedir,
    readFile: async (filePath) => {
      const contents = files.get(filePath);
      if (contents === undefined) throw new Error(`ENOENT: ${filePath}`);
      return contents;
    },
    stat: async (filePath) => {
      if (files.has(filePath)) return { isFile: () => true, isDirectory: () => false, size: files.get(filePath)!.length };
      if (directories[filePath]) return { isFile: () => false, isDirectory: () => true, size: 0 };
      throw new Error(`ENOENT: ${filePath}`);
    },
    readdir: async (dirPath) => {
      const names = directories[dirPath];
      if (!names) throw new Error(`ENOENT: ${dirPath}`);
      return names;
    },
  };
}
