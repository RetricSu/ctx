import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentRuntimeEvent } from "./agent-runtime.js";
import { DshWebService, inspectDshInstallation, type DshHostClientPort } from "./dsh-web-service.js";
import { openAgentToolSession } from "./agent-tools.js";
import { renameTaskTool } from "./agent-tool-commands.js";

interface LoggedRequest {
  argv?: string[];
  permissionMode?: string;
}

interface FakeClient extends DshHostClientPort {
  calls: Array<{ method: string; payload: unknown }>;
  responds: Array<{ rpcId: string; result: unknown }>;
  emitMux(frame: Record<string, unknown>, rpcId?: string): void;
  emitHost(frame: Record<string, unknown>, rpcId?: string): void;
}

function fakeClient(): FakeClient {
  const calls: FakeClient["calls"] = [];
  const responds: FakeClient["responds"] = [];
  let muxHandler: ((frame: Record<string, unknown>, rpcId: string) => void) | null = null;
  let hostHandler: ((frame: Record<string, unknown>, rpcId: string) => void) | null = null;
  let counter = 0;
  return {
    calls,
    responds,
    async call(method, payload) {
      calls.push({ method, payload });
      if (method === "host.describe") return { version: "0.0.1", provider: "deepseek-official", model: "deepseek-v4-flash" };
      if (method === "session.create") return { sessionId: "session-fake-1" };
      if (method === "session.rename") return { title: "t", seq: 1 };
      if (method === "session.list") {
        return { items: [{ sessionId: "session-persisted-1" }] };
      }
      if (method === "session.prompt") return { accepted: true };
      if (method === "session.cancel") return { accepted: true };
      if (method === "llm.models") {
        return {
          groups: [{
            id: "deepseek-official",
            name: "DeepSeek",
            models: [{
              id: "deepseek-v4-flash",
              name: "DeepSeek V4 Flash",
              reasoning: { efforts: [{ id: "low", name: "Low" }, { id: "high", name: "High" }], defaultEffort: "low" },
            }],
          }],
          failures: [],
        };
      }
      if (method === "session.models") {
        return {
          current: { provider: "deepseek-official", model: "deepseek-v4-flash" },
          routable: true,
          groups: [{
            id: "deepseek-official",
            name: "DeepSeek",
            models: [{
              id: "deepseek-v4-flash",
              name: "DeepSeek V4 Flash",
              reasoning: { efforts: [{ id: "low", name: "Low" }, { id: "high", name: "High" }], defaultEffort: "low" },
            }],
          }],
          failures: [],
        };
      }
      if (method === "session.selectModel") return { selected: {} };
      throw new Error(`unexpected call ${method}`);
    },
    async respond(rpcId, result) {
      responds.push({ rpcId, result });
      return true;
    },
    openMux(handler) {
      muxHandler = handler;
    },
    openHost(handler) {
      hostHandler = handler;
    },
    close() {},
    emitMux(frame, rpcId = `rpc-${++counter}`) {
      muxHandler?.(frame, rpcId);
    },
    emitHost(frame, rpcId = `rpc-${++counter}`) {
      hostHandler?.(frame, rpcId);
    },
  };
}

async function startService(options: { accessMode?: "ask" | "full"; workspaceMode?: "read_only" | "read_write"; mode?: "candidate" | "implementation" | "review" | "test" } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-web-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, fakeDshWebBinary());
  chmodSync(binaryPath, 0o755);
  process.env.FAKE_DSH_LOG = logPath;
  const client = fakeClient();
  const service = new DshWebService({ binaryPath, dependencies: { createClient: () => client } });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  await service.start({
    cwd: root,
    mode: options.mode ?? "implementation",
    accessMode: options.accessMode ?? "ask",
    workspaceMode: options.workspaceMode ?? "read_write",
    target: { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null },
  });
  return { service, client, events, logPath, root };
}

function readLoggedRequests(logPath: string): LoggedRequest[] {
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LoggedRequest);
}

async function waitFor(predicate: () => boolean, attempts = 50): Promise<void> {
  for (let index = 0; index < attempts; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(predicate());
}

test("DeepSeek Harness accepts the installed release candidate and newer versions", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-version-"));
  const binaryPath = path.join(root, "fake-dsh");

  for (const version of ["0.1.1-rc.2", "0.1.1-rc.3", "0.1.1", "0.2.0"]) {
    writeFileSync(binaryPath, versionOnlyDshBinary(version));
    chmodSync(binaryPath, 0o755);
    const inspection = await inspectDshInstallation(binaryPath);
    assert.equal(inspection.compatible, true, version);
    assert.equal(inspection.issue, null, version);
    assert.equal(inspection.id, "dsh");
    assert.equal(inspection.supportsConversationResume, true);
  }
});

test("DeepSeek Harness rejects releases older than the supported CLI contract", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-version-"));
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, versionOnlyDshBinary("0.1.1-rc.1"));
  chmodSync(binaryPath, 0o755);

  const inspection = await inspectDshInstallation(binaryPath);
  assert.equal(inspection.compatible, false);
  assert.equal(inspection.issue, "DeepSeek Harness 0.1.1-rc.2 or newer is required; found 0.1.1-rc.1.");
});

test("DeepSeek Harness injects a ctx-tools patch when a tool session is provided", async () => {
  const session = await openAgentToolSession({
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main", purpose: "implement", mode: "implementation" },
    tools: [renameTaskTool(async (title) => title)],
  });
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-tools-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, fakeDshWebBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_DSH_LOG;
  process.env.FAKE_DSH_LOG = logPath;
  const service = new DshWebService({ binaryPath, dependencies: { createClient: () => fakeClient() } });
  try {
    await service.start({
      cwd: root,
      mode: "implementation",
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null },
      toolSession: session,
    });
    const requests = readLoggedRequests(logPath);
    assert.deepEqual(requests[0]?.argv, ["--profile", "web", "--patch", session.adapters.dshPatchPath, "--no-open", "--port", "0"]);
    assert.match(readFileSync(session.adapters.dshPatchPath, "utf8"), /id: ctx-tools/);
  } finally {
    await service.stop();
    await session.close();
    if (previousLog === undefined) delete process.env.FAKE_DSH_LOG;
    else process.env.FAKE_DSH_LOG = previousLog;
  }
});

test("DeepSeek Harness surfaces host stderr when the web process dies before serving", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-fail-"));
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, failingDshWebBinary());
  chmodSync(binaryPath, 0o755);
  const service = new DshWebService({ binaryPath });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  await assert.rejects(
    () => service.start({
      cwd: root,
      mode: "implementation",
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null },
    }),
    /Cannot find package '@deepseek-ai\/dsh-tools'/
  );
  const crashed = events.find((event) => event.kind === "server" && event.status === "crashed");
  assert.match(String(crashed && "detail" in crashed ? crashed.detail : ""), /Cannot find package '@deepseek-ai\/dsh-tools'/);
});

test("DeepSeek Harness boots the web profile with loopback flags and the mapped permission mode", async () => {
  const { service, logPath } = await startService({ accessMode: "full", workspaceMode: "read_only", mode: "review" });
  try {
    const requests = readLoggedRequests(logPath);
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0]?.argv, ["--profile", "web", "--no-open", "--port", "0"]);
    assert.equal(requests[0]?.permissionMode, "read-only");
  } finally {
    await service.stop();
  }
});

test("DeepSeek Harness streams assistant chunks, maps tools, and resolves promptText on turn end", async () => {
  const { service, client, events } = await startService();
  try {
    const sessionId = await service.createSession("Dsh task");
    assert.equal(sessionId, "session-fake-1");
    const rename = client.calls.find((call) => call.method === "session.rename");
    assert.deepEqual(rename?.payload, { sessionId, title: "Dsh task" });

    const turn = service.promptText(sessionId, "Do the work.", "System contract.");
    client.emitMux({ type: "session/event", sessionId, event: { type: "turn/start", seq: 1, time: 1, data: { turn: 1 } } });
    client.emitMux({
      type: "session/event",
      sessionId,
      event: { type: "assistant/chunk", seq: 2, time: 2, data: { turn: 1, step: 1, chunk: { type: "text-delta", index: 0, text: "do" } } },
    });
    client.emitMux({
      type: "session/event",
      sessionId,
      event: { type: "assistant/chunk", seq: 3, time: 3, data: { turn: 1, step: 1, chunk: { type: "text-delta", index: 0, text: "ne" } } },
    });
    client.emitMux({
      type: "session/event",
      sessionId,
      event: { type: "tool/call", seq: 4, time: 4, data: { turn: 1, step: 1, callId: "call-1", name: "bash", arguments: "{\"cmd\":\"ls\"}" } },
    });
    client.emitMux({
      type: "session/event",
      sessionId,
      event: {
        type: "tool/result",
        seq: 5,
        time: 5,
        data: {
          turn: 1,
          step: 1,
          message: {
            id: "message-1",
            role: "user",
            source: { kind: "tool", callId: "call-1" },
            content: [{ type: "tool-result", toolCallId: "call-1", content: [{ type: "text", text: "done" }], isError: false }],
          },
        },
      },
    });
    client.emitMux({ type: "session/event", sessionId, event: { type: "turn/end", seq: 6, time: 6, data: { turn: 1, reason: { kind: "completed" } } } });

    assert.equal(await turn, "done");
    const deltas = events.filter((event) => event.kind === "text");
    assert.deepEqual(deltas.map((event) => event.kind === "text" ? event.delta : null), ["do", "ne"]);
    assert.equal(deltas[1]?.kind === "text" && deltas[1].text, "done");
    assert.equal(events.some((event) => event.kind === "tool" && event.status === "running" && event.tool === "bash" && event.callId === "call-1"), true);
    assert.equal(events.some((event) => event.kind === "tool" && event.status === "completed" && event.callId === "call-1"), true);
    assert.equal(events.some((event) => event.kind === "idle" && event.sessionId === sessionId), true);

    const prompt = client.calls.find((call) => call.method === "session.prompt");
    assert.deepEqual(prompt?.payload, {
      sessionId,
      mode: "queue",
      content: [{ type: "text", text: "System contract.\n\nDo the work." }],
    });
  } finally {
    await service.stop();
  }
});

test("DeepSeek Harness answers approvals and questions through the respond channel", async () => {
  const { service, client, events } = await startService();
  try {
    const sessionId = await service.createSession("Dsh task");
    client.emitMux({
      type: "approval/requested",
      sessionId,
      approvalId: "approval-1",
      toolName: "bash",
      callId: "call-9",
      reason: "wants to run tests",
    }, "rpc-approval-1");
    client.emitMux({
      type: "question/requested",
      sessionId,
      questions: [{ id: "q1", question: "Pick one", header: "Choice", options: [{ label: "A" }, { label: "B", description: "second" }] }],
    }, "rpc-question-1");

    const permission = events.find((event) => event.kind === "permission");
    assert.equal(permission?.kind, "permission");
    if (permission?.kind !== "permission") throw new Error("unreachable");
    assert.equal(permission.request.requestId, "rpc-approval-1");
    assert.equal(permission.request.action, "bash");
    assert.equal(permission.request.metadata.approvalId, "approval-1");

    const question = events.find((event) => event.kind === "question");
    assert.equal(question?.kind, "question");
    if (question?.kind !== "question") throw new Error("unreachable");
    assert.equal(question.request.questions[0]?.options[1]?.description, "second");

    assert.equal(await service.respondPermission(sessionId, "rpc-approval-1", "once"), true);
    assert.deepEqual(client.responds[0], {
      rpcId: "rpc-approval-1",
      result: { ok: true, value: { sessionId, approvalId: "approval-1", outcome: "allowed-once" } },
    });

    assert.equal(await service.respondQuestion(sessionId, "rpc-question-1", { q1: ["B"] }), true);
    assert.deepEqual(client.responds[1], {
      rpcId: "rpc-question-1",
      result: { ok: true, value: { sessionId, answer: { answers: [{ id: "q1", selected: ["B"] }] } } },
    });

    assert.equal(await service.respondQuestion(sessionId, "rpc-question-2", {}, true), false);
    assert.equal(events.some((event) => event.kind === "permission-replied" && event.requestId === "rpc-approval-1"), true);
    assert.equal(events.some((event) => event.kind === "question-replied" && event.requestId === "rpc-question-1"), true);
  } finally {
    await service.stop();
  }
});

test("DeepSeek Harness lists the host-level model catalog before any session exists", async () => {
  const { service, client } = await startService();
  try {
    const catalog = await service.listModels();
    assert.equal(catalog.models.length, 1);
    assert.equal(catalog.models[0]?.providerId, "deepseek-official");
    assert.equal(catalog.models[0]?.modelId, "deepseek-v4-flash");
    assert.deepEqual(catalog.models[0]?.reasoningEfforts, ["low", "high"]);
    assert.equal(catalog.models[0]?.isDefault, true);
    assert.equal(client.calls.some((call) => call.method === "session.models"), false);
  } finally {
    await service.stop();
  }
});

test("DeepSeek Harness resumes persisted sessions and cancels turns", async () => {
  const { service, client } = await startService();
  try {
    await service.resumeSession("session-persisted-1");
    await assert.rejects(service.resumeSession("session-missing"), /not found/);

    const turn = service.promptText("session-persisted-1", "Continue.", undefined, { providerId: null, modelId: "deepseek-v4-flash" });
    await waitFor(() => client.calls.some((call) => call.method === "session.prompt"));
    const selectModel = client.calls.find((call) => call.method === "session.selectModel");
    assert.deepEqual(selectModel?.payload, { sessionId: "session-persisted-1", provider: "deepseek-official", model: "deepseek-v4-flash" });

    assert.equal(await service.abort("session-persisted-1"), true);
    await assert.rejects(turn, /aborted/);
    assert.deepEqual(client.calls.find((call) => call.method === "session.cancel")?.payload, { sessionId: "session-persisted-1" });
  } finally {
    await service.stop();
  }
});

function fakeDshWebBinary(): string {
  return `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const log = process.env.FAKE_DSH_LOG;
if (process.argv.includes("--version")) {
  console.log("dsh 0.1.1-rc.2");
  process.exit(0);
}
if (log) {
  appendFileSync(log, JSON.stringify({
    argv: process.argv.slice(2),
    permissionMode: process.env.DSH_PERMISSION_MODE ?? null,
  }) + "\\n");
}
console.log("dsh web: http://127.0.0.1:59999");
setInterval(() => {}, 1000);
process.on("SIGTERM", () => process.exit(0));
`;
}

function failingDshWebBinary(): string {
  return `#!/usr/bin/env node
if (process.argv.includes("--version")) {
  console.log("dsh 0.1.1-rc.2");
  process.exit(0);
}
console.error("Error: dsh: plugin tree failed to load: Cannot find package '@deepseek-ai/dsh-tools' imported from /tmp/dsh-tools.mjs");
process.exit(1);
`;
}

function versionOnlyDshBinary(version: string): string {
  return `#!/usr/bin/env node
if (process.argv.includes("--version")) {
  console.log("dsh ${version}");
  process.exit(0);
}
process.exit(1);
`;
}
