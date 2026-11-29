import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentRuntimeEvent } from "./agent-runtime.js";
import { acpSpawnArgs, AgyAcpService, AgyToolBridge, agySessionMode, inspectAgyInstallation } from "./agy-acp-service.js";
import { openAgentToolSession } from "./agent-tools.js";
import { renameTaskTool } from "./agent-tool-commands.js";

test("Antigravity accepts the minimum version and newer releases", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-version-"));
  const binaryPath = path.join(root, "fake-agy");

  for (const version of ["1.5.20", "1.6.0", "2.0.0"]) {
    writeFileSync(binaryPath, versionOnlyAgyBinary(version));
    chmodSync(binaryPath, 0o755);
    const inspection = await inspectAgyInstallation({ binaryPath });
    assert.equal(inspection.compatible, true, version);
    assert.equal(inspection.issue, null, version);
    assert.equal(inspection.id, "agy");
    assert.equal(inspection.label, "Antigravity");
    assert.equal(inspection.supportsConversationResume, true);
  }
});

test("Antigravity rejects releases older than the minimum version", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-version-"));
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, versionOnlyAgyBinary("1.5.19"));
  chmodSync(binaryPath, 0o755);

  const inspection = await inspectAgyInstallation({ binaryPath });
  assert.equal(inspection.compatible, false);
  assert.equal(inspection.issue, "Antigravity 1.5.20 or newer is required; found 1.5.19.");
});

test("Antigravity reports a missing binary as not installed", async () => {
  const inspection = await inspectAgyInstallation({ binaryPath: "/nonexistent/agy-missing" });
  assert.equal(inspection.installed, false);
  assert.equal(inspection.compatible, false);
  assert.equal(inspection.binaryPath, null);
});

test("Antigravity session modes follow workspace and access modes", () => {
  assert.equal(agySessionMode({ candidate: true, workspaceMode: "read_write", accessMode: "full" }), "plan");
  assert.equal(agySessionMode({ candidate: false, workspaceMode: "read_only", accessMode: "full" }), "plan");
  assert.equal(agySessionMode({ candidate: false, workspaceMode: "read_write", accessMode: "auto" }), "auto");
  assert.equal(agySessionMode({ candidate: false, workspaceMode: "read_write", accessMode: "ask" }), null);
  assert.equal(agySessionMode({ candidate: false, workspaceMode: "read_write", accessMode: "full" }), null);
});

test("Antigravity spawn args gate --dangerously-skip-permissions behind full read-write access", () => {
  const base = { cwd: "/tmp", target: { runtimeId: "agy" as const, profileId: null, model: null, reasoningEffort: null } };
  assert.deepEqual(acpSpawnArgs({ ...base, accessMode: "full", workspaceMode: "read_write" }, null), ["acp", "--dangerously-skip-permissions"]);
  assert.deepEqual(acpSpawnArgs({ ...base, accessMode: "ask", workspaceMode: "read_write" }, null), ["acp"]);
  assert.deepEqual(acpSpawnArgs({ ...base, accessMode: "full", workspaceMode: "read_only" }, null), ["acp", "--sandbox"]);
  assert.deepEqual(acpSpawnArgs({ ...base, candidate: true, accessMode: "full", workspaceMode: "read_write" }, null), ["acp", "--sandbox"]);
  assert.deepEqual(acpSpawnArgs({ ...base, accessMode: "ask", workspaceMode: "read_write" }, 51234), ["acp", "--ide-mcp-port", "51234"]);
  assert.deepEqual(acpSpawnArgs({ ...base, accessMode: "ask", workspaceMode: "read_only" }, 51234), ["acp", "--ide-mcp-port", "51234", "--sandbox"]);
});

test("Antigravity starts, applies model and effort, and streams a prompt turn", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-runtime-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_AGY_LOG;
  process.env.FAKE_AGY_LOG = logPath;

  const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      workspaceMode: "read_write",
      target: {
        runtimeId: "agy",
        profileId: null,
        model: { providerId: "google", modelId: "gemini-3.8-flash-low" },
        reasoningEffort: "max",
      },
    });
    const sessionId = await service.createSession("Test session");
    assert.equal(sessionId, "agy-session-1");

    const catalog = await service.listModels();
    assert.equal(catalog.runtimeId, "agy");
    const flash = catalog.models.find((model) => model.modelId === "gemini-3.8-flash");
    assert.ok(flash, "base model id is listed");
    assert.equal(flash.providerId, "google");
    assert.deepEqual(flash.reasoningEfforts, ["low", "medium", "high", "xhigh"]);
    const opus = catalog.models.find((model) => model.modelId === "claude-opus-5-5");
    assert.equal(opus?.providerId, "anthropic");

    const text = await service.promptText(sessionId, "Say hello");
    assert.equal(text, "Hello world");

    await service.stop();

    const requests = readLog(logPath);
    const spawnArgs = requests.find((request) => request.type === "spawn")?.argv as string[] | undefined;
    assert.deepEqual(spawnArgs, ["acp"]);
    // Effort-suffixed model ids normalize to the base model plus a level.
    const configSets = requests.filter((request) => request.method === "session/set_config_option");
    assert.deepEqual(
      configSets.map((request) => [request.params.configId, request.params.value]),
      [["model", "gemini-3.8-flash"], ["thought_level", "xhigh"]],
    );
    // ask mode keeps the agy default session mode.
    assert.equal(requests.some((request) => request.method === "session/set_mode"), false);

    const textEvents = events.filter((event) => event.kind === "text");
    assert.deepEqual(textEvents.map((event) => event.kind === "text" ? event.text : ""), ["Hello", " world"]);
    const toolEvents = events.filter((event) => event.kind === "tool");
    assert.deepEqual(toolEvents.map((event) => event.kind === "tool" ? [event.tool, event.status] : []), [
      ["write_file", "running"],
      ["write_file", "completed"],
    ]);
    assert.equal(events.some((event) => event.kind === "idle"), true);
  } finally {
    await service.stop().catch(() => undefined);
    restoreEnv("FAKE_AGY_LOG", previousLog);
  }
});

test("Antigravity maps read-only and auto access modes to ACP session modes", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-modes-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_AGY_LOG;
  process.env.FAKE_AGY_LOG = logPath;

  try {
    for (const [workspaceMode, accessMode, expected] of [
      ["read_only", "full", "plan"],
      ["read_write", "auto", "auto"],
    ] as const) {
      writeFileSync(logPath, "");
      const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
      await service.start({
        cwd: root,
        accessMode,
        workspaceMode,
        target: { runtimeId: "agy", profileId: null, model: null, reasoningEffort: null },
      });
      await service.stop();
      const requests = readLog(logPath);
      const setMode = requests.find((request) => request.method === "session/set_mode");
      assert.equal(setMode?.params.modeId, expected, `${workspaceMode}/${accessMode}`);
      const spawnArgs = requests.find((request) => request.type === "spawn")?.argv as string[] | undefined;
      assert.equal(spawnArgs?.includes("--dangerously-skip-permissions"), false);
    }
  } finally {
    restoreEnv("FAKE_AGY_LOG", previousLog);
  }
});

test("Antigravity bridges permission requests to the host and resumes sessions", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-permission-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_AGY_LOG;
  process.env.FAKE_AGY_LOG = logPath;

  const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 4_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "agy", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Permission session");

    const turn = service.promptText(sessionId, "needs-permission: write a file");
    const permission = await waitForEvent(events, "permission");
    assert.equal(permission.kind === "permission" ? permission.request.action : "", "edit");
    assert.deepEqual(permission.kind === "permission" ? permission.request.resources : [], ["File /tmp/hello.txt", "/tmp/hello.txt"]);
    const requestId = permission.kind === "permission" ? permission.request.requestId : "";
    assert.equal(await service.respondPermission(sessionId, requestId, "once"), true);
    assert.equal(await turn, "written");

    await service.resumeSession("agy-session-1");
    const requests = readLog(logPath);
    const load = requests.find((request) => request.method === "session/load");
    assert.equal(load?.params.sessionId, "agy-session-1");
    const permissionResponse = requests.find((request) => request.id === "perm-1" && request.result);
    assert.deepEqual(permissionResponse?.result, { outcome: { outcome: "selected", optionId: "allow" } });
  } finally {
    await service.stop().catch(() => undefined);
    restoreEnv("FAKE_AGY_LOG", previousLog);
  }
});

test("Antigravity never escalates a one-time approval to allow_always", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-escalation-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_AGY_LOG;
  process.env.FAKE_AGY_LOG = logPath;

  const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 4_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "agy", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Escalation session");

    const turn = service.promptText(sessionId, "needs-permanent-permission: clean the build dir");
    const permission = await waitForEvent(events, "permission");
    const requestId = permission.kind === "permission" ? permission.request.requestId : "";
    assert.equal(await service.respondPermission(sessionId, requestId, "once"), true);
    await turn;

    const requests = readLog(logPath);
    const permissionResponse = requests.find((request) => request.id === "perm-2" && request.result);
    // The only offered option was allow_always; "once" must cancel, not select it.
    assert.deepEqual(permissionResponse?.result, { outcome: { outcome: "cancelled" } });
  } finally {
    await service.stop().catch(() => undefined);
    restoreEnv("FAKE_AGY_LOG", previousLog);
  }
});

test("Antigravity prompt surfaces config failures without unhandled rejections", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-config-fail-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_AGY_LOG;
  process.env.FAKE_AGY_LOG = logPath;

  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "agy", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Config failure session");

    await assert.rejects(
      service.prompt(sessionId, "hello", undefined, { providerId: "google", modelId: "nonexistent-model" }),
      /Unknown model/,
    );
    await assert.rejects(
      service.promptText(sessionId, "hello", undefined, { providerId: "google", modelId: "nonexistent-model" }),
      /Unknown model/,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(unhandled, []);
  } finally {
    process.removeListener("unhandledRejection", onUnhandled);
    await service.stop().catch(() => undefined);
    restoreEnv("FAKE_AGY_LOG", previousLog);
  }
});

test("Antigravity never lets an allow_once reply select a conflicting allow_always option", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-conflict-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_AGY_LOG;
  process.env.FAKE_AGY_LOG = logPath;

  const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 4_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "agy", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Conflict session");

    const turn = service.promptText(sessionId, "needs-conflicting-permission: deploy");
    const permission = await waitForEvent(events, "permission");
    const requestId = permission.kind === "permission" ? permission.request.requestId : "";
    assert.equal(await service.respondPermission(sessionId, requestId, "once"), true);
    await turn;

    const requests = readLog(logPath);
    const permissionResponse = requests.find((request) => request.id === "perm-3" && request.result);
    // optionId "allow" with kind "allow_always" must not satisfy a once reply.
    assert.deepEqual(permissionResponse?.result, { outcome: { outcome: "cancelled" } });
  } finally {
    await service.stop().catch(() => undefined);
    restoreEnv("FAKE_AGY_LOG", previousLog);
  }
});

test("Antigravity tool bridge lifts the handshake deadline only for valid messages", async () => {
  const toolSession = await openAgentToolSession({
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
    runtimeId: "agy",
  });
  const bridge = await AgyToolBridge.start(toolSession, { handshakeTimeoutMs: 150 });
  try {
    // Garbage frames do not lift the deadline: the socket is destroyed.
    const garbage = createConnection({ host: "127.0.0.1", port: bridge.port });
    await new Promise<void>((resolve) => garbage.once("connect", resolve));
    garbage.write("not json\n");
    garbage.write("{}\n");
    await new Promise<void>((resolve) => garbage.once("close", resolve));

    // A valid handshake lifts the deadline: the connection outlives it.
    const good = createConnection({ host: "127.0.0.1", port: bridge.port });
    await new Promise<void>((resolve) => good.once("connect", resolve));
    const response = await new Promise<Record<string, any>>((resolve, reject) => {
      let buffer = "";
      good.setEncoding("utf8");
      good.on("data", (chunk: string) => {
        buffer += chunk;
        const newline = buffer.indexOf("\n");
        if (newline < 0) return;
        try {
          resolve(JSON.parse(buffer.slice(0, newline)) as Record<string, any>);
        } catch (error) {
          reject(error);
        }
      });
      good.on("error", reject);
      good.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
    });
    assert.equal(response.result?.serverInfo?.name, "ctx-tools");
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(good.destroyed, false);
    good.destroy();
  } finally {
    await bridge.close();
    await toolSession.close().catch(() => undefined);
  }
});

test("Antigravity tool bridge caps concurrent connections", async () => {
  const toolSession = await openAgentToolSession({
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
    runtimeId: "agy",
  });
  const bridge = await AgyToolBridge.start(toolSession, { handshakeTimeoutMs: 60_000 });
  const held: import("node:net").Socket[] = [];
  try {
    for (let index = 0; index < 8; index += 1) {
      const socket = createConnection({ host: "127.0.0.1", port: bridge.port });
      await new Promise<void>((resolve) => socket.once("connect", resolve));
      socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: index + 1, method: "initialize", params: {} })}\n`);
      held.push(socket);
    }
    // Let the accepted connections register before probing the cap.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const ninth = createConnection({ host: "127.0.0.1", port: bridge.port });
    await new Promise<void>((resolve) => ninth.once("connect", resolve));
    await new Promise<void>((resolve) => ninth.once("close", resolve));
    assert.equal(ninth.destroyed, true);
  } finally {
    for (const socket of held) socket.destroy();
    await bridge.close();
    await toolSession.close().catch(() => undefined);
  }
});

test("Antigravity serves ctx tools over the IDE bridge channel", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-bridge-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_AGY_LOG;
  process.env.FAKE_AGY_LOG = logPath;

  const toolSession = await openAgentToolSession({
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
    runtimeId: "agy",
  });
  const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "agy", profileId: null, model: null, reasoningEffort: null },
      toolSession,
    });
    const requests = readLog(logPath);
    const spawnArgs = requests.find((request) => request.type === "spawn")?.argv as string[] | undefined;
    const portIndex = spawnArgs?.indexOf("--ide-mcp-port") ?? -1;
    assert.ok(portIndex >= 0, "spawn args carry --ide-mcp-port");
    const port = Number(spawnArgs?.[portIndex + 1]);
    assert.ok(Number.isInteger(port) && port > 0);

    // Speak agy's IDE-channel dialect against the bridge: server/discover,
    // initialize, tools/list, then tools/call on a fresh connection.
    const discover = await bridgeRoundTrip(port, { jsonrpc: "2.0", id: 1, method: "server/discover", params: {} });
    assert.equal(discover.result?.protocolVersion, "2026-07-28");
    const initialized = await bridgeRoundTrip(port, { jsonrpc: "2.0", id: 2, method: "initialize", params: {} });
    assert.equal(initialized.result?.serverInfo?.name, "ctx-tools");
    const listed = await bridgeRoundTrip(port, { jsonrpc: "2.0", id: 3, method: "tools/list", params: {} });
    const toolNames = (listed.result?.tools ?? []).map((tool: { name: string }) => tool.name);
    assert.deepEqual(toolNames, ["rename_task"]);
    const called = await bridgeRoundTrip(port, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "mcp_ide-tools_rename_task", arguments: { title: "New name", label: "feat" } },
    });
    assert.deepEqual(called.result?.content, [{ type: "text", text: "Renamed to New name" }]);
  } finally {
    await service.stop().catch(() => undefined);
    await toolSession.close().catch(() => undefined);
    restoreEnv("FAKE_AGY_LOG", previousLog);
  }
});

test("Antigravity normalizes provider quota failures and promptStructured parses JSON", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-errors-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_AGY_LOG;
  process.env.FAKE_AGY_LOG = logPath;

  const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "agy", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Error session");

    await assert.rejects(service.promptText(sessionId, "boom-quota"), (error: unknown) => {
      const runtimeError = (error as { runtimeError?: { category: string; retryable: boolean } }).runtimeError;
      assert.equal(runtimeError?.category, "rate_limit");
      assert.equal(runtimeError?.retryable, false);
      return true;
    });
    const errorEvent = events.find((event) => event.kind === "error");
    assert.equal(errorEvent?.kind === "error" ? errorEvent.runtimeError?.category : "", "rate_limit");

    const structured = await service.promptStructured(sessionId, "give-json", { type: "object" });
    assert.deepEqual(structured, { ok: true });
  } finally {
    await service.stop().catch(() => undefined);
    restoreEnv("FAKE_AGY_LOG", previousLog);
  }
});

test("AgyAcpService does not time out interactive prompt turns while keeping turnTimeoutMs for promptText", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-agy-timeout-"));
  const binaryPath = path.join(root, "fake-agy");
  writeFileSync(binaryPath, fakeAgyBinary());
  chmodSync(binaryPath, 0o755);

  const service = new AgyAcpService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 60 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "agy", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Long turn session");

    await service.prompt(sessionId, "slow-turn");
    await waitForEvent(events, "idle");
    assert.equal(events.some((event) => event.kind === "error"), false);

    await assert.rejects(
      service.promptText(sessionId, "slow-turn"),
      /Antigravity session\/prompt request timed out\./,
    );
  } finally {
    await service.stop().catch(() => undefined);
  }
});

function versionOnlyAgyBinary(version: string): string {
  return `#!/usr/bin/env node
process.stdout.write(${JSON.stringify(`${version}\n`)});
`;
}

function readLog(logPath: string): Record<string, any>[] {
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, any>);
}

async function waitForEvent(events: AgentRuntimeEvent[], kind: AgentRuntimeEvent["kind"]): Promise<AgentRuntimeEvent> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const event = events.find((candidate) => candidate.kind === kind);
    if (event) return event;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${kind} event.`);
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/** One request per connection, mirroring agy's IDE-channel behavior. */
function bridgeRoundTrip(port: number, message: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port }, () => {
      socket.write(`${JSON.stringify(message)}\n`);
    });
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      const line = buffer.slice(0, newline);
      socket.end();
      try {
        resolve(JSON.parse(line));
      } catch (error) {
        reject(error);
      }
    });
    socket.on("error", reject);
    setTimeout(() => reject(new Error("bridge round trip timed out")), 2_000).unref();
  });
}

function fakeAgyBinary(): string {
  return `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write((process.env.FAKE_AGY_VERSION || "1.5.20") + "\\n");
  process.exit(0);
}
const log = (entry) => {
  if (process.env.FAKE_AGY_LOG) fs.appendFileSync(process.env.FAKE_AGY_LOG, JSON.stringify(entry) + "\\n");
};
log({ type: "spawn", argv: process.argv.slice(2) });

const MODELS = [
  { value: "gemini-4-neon", name: "Gemini 4 Neon" },
  { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
  { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
];
const EFFORTS = ["low", "medium", "high", "xhigh"];
let currentModel = "gemini-4-neon";
let currentEffort = "high";
const configOptions = () => ([
  { id: "model", name: "Model", category: "model", type: "select", currentValue: currentModel, options: MODELS },
  { id: "thought_level", name: "Thinking", category: "thought", type: "select", currentValue: currentEffort, options: EFFORTS.map((value) => ({ value, name: value })) },
  { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default", options: [{ value: "default", name: "Default" }] },
]);

const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const result = (id, value) => send({ jsonrpc: "2.0", id, result: value });
const fail = (id, message) => send({ jsonrpc: "2.0", id, error: { code: -32602, message } });
const update = (sessionId, value) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: value } });

process.stdin.setEncoding("utf8");
let buffer = "";
let heldPrompt = null;
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (;;) {
    const newline = buffer.indexOf("\\n");
    if (newline < 0) return;
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    log(message);
    if (message.method === "initialize") {
      result(message.id, { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] });
      continue;
    }
    if (message.method === "session/new") {
      result(message.id, {
        sessionId: "agy-session-1",
        models: { availableModels: MODELS.map((entry) => ({ modelId: entry.value + "-high", name: entry.name + " (High)" })), currentModelId: "gemini-4-neon-high" },
        modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }, { id: "plan", name: "Plan" }, { id: "auto", name: "Auto" }] },
        configOptions: configOptions(),
      });
      continue;
    }
    if (message.method === "session/load") {
      result(message.id, { sessionId: message.params.sessionId, configOptions: configOptions() });
      continue;
    }
    if (message.method === "session/set_mode") {
      result(message.id, {});
      continue;
    }
    if (message.method === "session/set_config_option") {
      const { configId, value } = message.params;
      if (configId === "model") {
        if (!MODELS.some((entry) => entry.value === value)) return fail(message.id, "Unknown model " + value);
        currentModel = value;
      } else if (configId === "thought_level") {
        if (!EFFORTS.includes(value)) return fail(message.id, 'Thinking level "' + value + '" is not offered for model "' + currentModel + '"');
        currentEffort = value;
      }
      result(message.id, { configOptions: configOptions() });
      continue;
    }
    if (message.method === "session/prompt") {
      const sessionId = message.params.sessionId;
      const text = (message.params.prompt || []).map((block) => block.text || "").join("\\n");
      if (text.includes("boom-quota")) {
        fail(message.id, "429 quota exceeded for this model");
        continue;
      }
      if (text.includes("slow-turn")) {
        setTimeout(() => {
          send({
            jsonrpc: "2.0",
            method: "session/update",
            params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "finished slowly" } } },
          });
          result(message.id, { stopReason: "end_turn" });
        }, 160);
        continue;
      }
      if (text.includes("needs-conflicting-permission")) {
        heldPrompt = message.id;
        send({
          jsonrpc: "2.0",
          id: "perm-3",
          method: "session/request_permission",
          params: {
            sessionId,
            toolCall: { toolCallId: "call_3", name: "run_command", title: "deploy", kind: "execute", status: "pending" },
            options: [{ optionId: "allow", name: "Allow", kind: "allow_always" }],
          },
        });
        continue;
      }
      if (text.includes("needs-permanent-permission")) {
        heldPrompt = message.id;
        send({
          jsonrpc: "2.0",
          id: "perm-2",
          method: "session/request_permission",
          params: {
            sessionId,
            toolCall: { toolCallId: "call_2", name: "run_command", title: "rm -rf build", kind: "execute", status: "pending" },
            options: [{ optionId: "always", name: "Always allow", kind: "allow_always" }],
          },
        });
        continue;
      }
      if (text.includes("needs-permission")) {
        heldPrompt = message.id;
        send({
          jsonrpc: "2.0",
          id: "perm-1",
          method: "session/request_permission",
          params: {
            sessionId,
            toolCall: { toolCallId: "call_1", name: "write_file", title: "File /tmp/hello.txt", kind: "edit", status: "pending", locations: [{ path: "/tmp/hello.txt" }] },
            options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }],
          },
        });
        continue;
      }
      if (text.includes("give-json")) {
        update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "{\\"ok\\": true}" } });
        result(message.id, { stopReason: "end_turn", usage: { totalTokens: 3 } });
        continue;
      }
      update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello" } });
      update(sessionId, { sessionUpdate: "tool_call", toolCallId: "call_1", name: "write_file", title: "File /tmp/hello.txt", status: "in_progress", rawInput: { Path: "/tmp/hello.txt" } });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call_1", name: "write_file", status: "completed", rawOutput: "ok" });
      update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: " world" } });
      result(message.id, { stopReason: "end_turn", usage: { totalTokens: 3 } });
      continue;
    }
    if (message.id !== undefined && message.result !== undefined && heldPrompt !== null) {
      // Client answered the held permission request: finish the turn.
      const promptId = heldPrompt;
      heldPrompt = null;
      update("agy-session-1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "written" } });
      result(promptId, { stopReason: "end_turn", usage: { totalTokens: 3 } });
      continue;
    }
    if (message.id !== undefined && message.method === undefined) continue;
    if (message.id !== undefined) fail(message.id, "Method not found: " + message.method);
  }
});
`;
}
