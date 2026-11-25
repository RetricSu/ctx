import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentRuntimeEvent } from "./agent-runtime.js";
import { CodexCliService, discoverCodexProfiles, inspectCodexInstallation } from "./codex-cli-service.js";
import { openAgentToolSession } from "./agent-tools.js";
import { renameTaskTool } from "./agent-tool-commands.js";

test("Codex CLI accepts the minimum version and newer releases", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-version-"));
  const binaryPath = path.join(root, "fake-codex");

  for (const version of ["0.149.0", "0.150.0", "1.0.0"]) {
    writeFileSync(binaryPath, versionOnlyCodexBinary(version));
    chmodSync(binaryPath, 0o755);
    const inspection = await inspectCodexInstallation(binaryPath);
    assert.equal(inspection.compatible, true, version);
    assert.equal(inspection.issue, null, version);
  }
});

test("Codex CLI rejects releases older than the minimum version", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-version-"));
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, versionOnlyCodexBinary("0.148.9"));
  chmodSync(binaryPath, 0o755);

  const inspection = await inspectCodexInstallation(binaryPath);
  assert.equal(inspection.compatible, false);
  assert.equal(inspection.issue, "Codex CLI 0.149.0 or newer is required; found 0.148.9.");
});

test("Codex CLI discovers named profiles and applies the selected profile through app-server config", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-runtime-"));
  const codexHome = path.join(root, "codex-home");
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-codex");
  await import("node:fs/promises").then(({ mkdir }) => mkdir(codexHome, { recursive: true }));
  writeFileSync(path.join(codexHome, "relay.config.toml"), [
    'model = "gpt-5.5"',
    'model_provider = "tokenapi"',
    'model_reasoning_effort = "high"',
    "[model_providers.tokenapi]",
    'name = "Token API"',
    'base_url = "https://example.invalid/v1"',
  ].join("\n"));
  writeFileSync(binaryPath, fakeCodexBinary());
  chmodSync(binaryPath, 0o755);
  const previousHome = process.env.CODEX_HOME;
  const previousLog = process.env.FAKE_CODEX_LOG;
  process.env.CODEX_HOME = codexHome;
  process.env.FAKE_CODEX_LOG = logPath;

  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    const profiles = await discoverCodexProfiles();
    assert.deepEqual(profiles.map((profile) => profile.id), ["", "relay"]);
    const inspection = await inspectCodexInstallation(binaryPath);
    assert.equal(inspection.compatible, true);

    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "relay", model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Relay task");
    const catalog = await service.listModels();
    const text = await service.promptText(sessionId, "Say done.");

    assert.equal(sessionId, "thread-relay");
    assert.equal(text, "done");
    assert.equal(catalog.profileId, "relay");
    assert.equal(catalog.models[0]?.modelId, "gpt-5.5");
    assert.equal(catalog.models[0]?.providerId, "tokenapi");
    assert.equal(events.some((event) => event.kind === "idle"), true);

    const requests = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> });
    const start = requests.find((request) => request.method === "thread/start");
    const disabledStub = { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: "1" }, enabled: false };
    assert.deepEqual(start?.params.config, {
      model: "gpt-5.5",
      model_provider: "tokenapi",
      model_reasoning_effort: "high",
      model_providers: { tokenapi: { name: "Token API", base_url: "https://example.invalid/v1" } },
      mcp_servers: {
        node_repl: disabledStub,
        cua_repl: disabledStub,
        playwright: { command: "npx", args: ["-y", "@playwright/mcp@0.0.86"], default_tools_approval_mode: "approve" },
      },
    });
    assert.equal(start?.params.cwd, root);
    assert.equal(start?.params.sandbox, "workspace-write");

    await service.stop();
    writeFileSync(logPath, "");
    const readOnlyService = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
    try {
      await readOnlyService.start({
        cwd: root,
        accessMode: "full",
        workspaceMode: "read_only",
        target: { runtimeId: "codex", profileId: "relay", model: null, reasoningEffort: null },
      });
      await readOnlyService.createSession("Read-only review");
    } finally {
      await readOnlyService.stop();
    }
    const readOnlyRequests = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> });
    const readOnlyStart = readOnlyRequests.find((request) => request.method === "thread/start");
    assert.equal(readOnlyStart?.params.approvalPolicy, "never");
    assert.equal(readOnlyStart?.params.sandbox, "read-only");
    // Read-only sessions must not drive a browser.
    const readOnlyServers = (readOnlyStart?.params.config as { mcp_servers?: Record<string, unknown> } | undefined)?.mcp_servers;
    assert.equal(readOnlyServers?.playwright, undefined);
  } finally {
    await service.stop();
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    if (previousLog === undefined) delete process.env.FAKE_CODEX_LOG;
    else process.env.FAKE_CODEX_LOG = previousLog;
  }
});

test("Codex injects an auto-approved ctx_tools MCP server for a main-lane Agent", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-rename-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, fakeCodexBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_CODEX_LOG;
  process.env.FAKE_CODEX_LOG = logPath;
  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const session = await openAgentToolSession({
    runtimeId: "codex",
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
  });
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "", model: null, reasoningEffort: null },
      toolSession: session,
    });
    await service.createSession("Rename task");
    const requests = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> });
    const start = requests.find((request) => request.method === "thread/start");
    const servers = (start?.params.config as { mcp_servers?: Record<string, { command?: string; args?: string[]; env?: Record<string, string>; default_tools_approval_mode?: string }> } | undefined)?.mcp_servers;
    assert.equal(servers?.ctx_tools?.command, process.execPath);
    assert.equal(servers?.ctx_tools?.env?.ELECTRON_RUN_AS_NODE, "1");
    assert.equal(servers?.ctx_tools?.default_tools_approval_mode, "approve");
    assert.equal(servers?.ctx_tools_ask, undefined);
    const script = servers?.ctx_tools?.args?.[0];
    assert.equal(script, session.adapters.mcpServers[0]?.path);
    assert.ok(script);
    assert.match(readFileSync(script, "utf8"), /rename_task/);
  } finally {
    await service.stop();
    await session.close();
    if (previousLog === undefined) delete process.env.FAKE_CODEX_LOG;
    else process.env.FAKE_CODEX_LOG = previousLog;
  }
});

test("Codex ask MCP server is injected without auto-approval", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-ask-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, fakeCodexBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_CODEX_LOG;
  process.env.FAKE_CODEX_LOG = logPath;
  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const session = await openAgentToolSession({
    runtimeId: "codex",
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [
      renameTaskTool(async (input) => input.title),
      {
        name: "create_agent",
        description: "Create an Agent.",
        inputSchema: { type: "object", additionalProperties: false, properties: { name: { type: "string" } }, required: ["name"] },
        policy: { risk: "high", approval: "human" },
        parse: (input) => input,
        execute: async () => "created",
      },
    ],
  });
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "", model: null, reasoningEffort: null },
      toolSession: session,
    });
    await service.createSession("Ask tools");
    const requests = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> });
    const start = requests.find((request) => request.method === "thread/start");
    const servers = (start?.params.config as { mcp_servers?: Record<string, { command?: string; args?: string[]; env?: Record<string, string>; default_tools_approval_mode?: string }> } | undefined)?.mcp_servers;
    assert.equal(servers?.ctx_tools?.default_tools_approval_mode, "approve");
    assert.equal(servers?.ctx_tools_ask?.command, process.execPath);
    assert.equal(servers?.ctx_tools_ask?.default_tools_approval_mode, undefined);
    const script = servers?.ctx_tools?.args?.[0];
    assert.equal(script, session.adapters.mcpServers[0]?.path);
    assert.ok(script);
    assert.match(readFileSync(script, "utf8"), /rename_task/);
  } finally {
    await service.stop();
    await session.close();
    if (previousLog === undefined) delete process.env.FAKE_CODEX_LOG;
    else process.env.FAKE_CODEX_LOG = previousLog;
  }
});

test("Codex disables the ChatGPT computer-use MCP servers when the browser access host is absent", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-cua-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, fakeCodexBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_CODEX_LOG;
  const previousPipe = process.env.BROWSER_USE_ACCESS_PIPE_PATH;
  process.env.FAKE_CODEX_LOG = logPath;
  delete process.env.BROWSER_USE_ACCESS_PIPE_PATH;
  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "", model: null, reasoningEffort: null },
    });
    await service.createSession("Computer use disabled");
    const requests = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> });
    const start = requests.find((request) => request.method === "thread/start");
    const servers = (start?.params.config as { mcp_servers?: Record<string, { command?: string; enabled?: boolean }> } | undefined)?.mcp_servers;
    // Both entries must stay disabled stubs with a transport: Codex rejects
    // the whole thread config with "invalid transport" otherwise.
    assert.equal(servers?.node_repl?.enabled, false);
    assert.ok(servers?.node_repl?.command);
    assert.equal(servers?.cua_repl?.enabled, false);
    assert.ok(servers?.cua_repl?.command);
    // The broken ChatGPT computer-use servers are replaced with Playwright.
    assert.equal((servers?.playwright as { command?: string } | undefined)?.command, "npx");
  } finally {
    await service.stop();
    if (previousLog === undefined) delete process.env.FAKE_CODEX_LOG;
    else process.env.FAKE_CODEX_LOG = previousLog;
    if (previousPipe === undefined) delete process.env.BROWSER_USE_ACCESS_PIPE_PATH;
    else process.env.BROWSER_USE_ACCESS_PIPE_PATH = previousPipe;
  }
});

test("Codex CLI surfaces nested error notification messages instead of a generic fallback", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-error-"));
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, fakeCodexErrorBinary());
  chmodSync(binaryPath, 0o755);

  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "", model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Error task");
    const errorEvent = waitForEvent(events, service, (event) => event.kind === "error");
    await service.prompt(sessionId, "Fail this turn.");
    const error = await errorEvent;
    assert.equal(error.kind, "error");
    assert.equal(error.message, "Usage limit exceeded. Resets at noon.");
    assert.equal(error.sessionId, "thread-relay");
    assert.equal(events.filter((event) => event.kind === "error").length, 1);
    // The willRetry notification is relayed as a reconnect signal, not swallowed.
    assert.equal(events.some((event) => event.kind === "retrying" && event.message === "stream dropped"), true);
  } finally {
    await service.stop();
  }
});

test("Codex MCP elicitation approval is surfaced as a permission prompt and answered with accept", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-elicit-accept-"));
  const logPath = path.join(root, "responses.jsonl");
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, fakeCodexElicitationBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_CODEX_LOG;
  process.env.FAKE_CODEX_LOG = logPath;

  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "", model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Elicit task");
    const prompt = service.promptText(sessionId, "Control the app.");
    const permission = await waitForEvent(
      events,
      service,
      (event) => event.kind === "permission" && event.request.metadata.mode === "openaiForm",
    );
    assert.equal(permission.kind, "permission");
    if (permission.kind !== "permission") throw new Error("unreachable");
    assert.equal(permission.request.action, "Computer Use approval");
    assert.deepEqual(permission.request.resources, ['Allow Computer Use to use "s2k"?']);
    assert.equal(await service.respondPermission(sessionId, permission.request.requestId, "once"), true);
    assert.equal(await prompt, "done");

    const responses = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    // ctx must declare form-elicitation support or Codex declines these at the protocol level.
    const initialize = responses.find((message) => message.method === "initialize");
    assert.deepEqual(initialize?.params.capabilities.extensions, { "openai/elicitation": { form: {} } });
    const elicitationResponse = responses.find((message) => message.id === 9001);
    assert.deepEqual(elicitationResponse?.result, { action: "accept", content: null, _meta: null });
  } finally {
    if (previousLog === undefined) delete process.env.FAKE_CODEX_LOG;
    else process.env.FAKE_CODEX_LOG = previousLog;
    await service.stop();
  }
});

test("Codex MCP elicitation rejection is answered with decline", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-elicit-decline-"));
  const logPath = path.join(root, "responses.jsonl");
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, fakeCodexElicitationBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_CODEX_LOG;
  process.env.FAKE_CODEX_LOG = logPath;

  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "", model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Elicit task");
    const prompt = service.promptText(sessionId, "Control the app.");
    const permission = await waitForEvent(events, service, (event) => event.kind === "permission");
    if (permission.kind !== "permission") throw new Error("unreachable");
    assert.equal(await service.respondPermission(sessionId, permission.request.requestId, "reject"), true);
    assert.equal(await prompt, "done");

    const responses = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const elicitationResponse = responses.find((message) => message.id === 9001);
    assert.deepEqual(elicitationResponse?.result, { action: "decline", content: null, _meta: null });
  } finally {
    if (previousLog === undefined) delete process.env.FAKE_CODEX_LOG;
    else process.env.FAKE_CODEX_LOG = previousLog;
    await service.stop();
  }
});

test("Codex MCP elicitation modes ctx cannot answer are canceled without a fatal error", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-elicit-url-"));
  const logPath = path.join(root, "responses.jsonl");
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, fakeCodexElicitationBinary("url"));
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_CODEX_LOG;
  process.env.FAKE_CODEX_LOG = logPath;

  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "", model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Elicit task");
    const prompt = service.promptText(sessionId, "Open the login URL.");
    assert.equal(await prompt, "done");
    // Cancellation is handed back to Codex only; no fatal error event, no zombie prompt.
    assert.equal(events.some((event) => event.kind === "error"), false);
    assert.equal(events.some((event) => event.kind === "permission"), false);

    const responses = readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const elicitationResponse = responses.find((message) => message.id === 9001);
    assert.deepEqual(elicitationResponse?.result, { action: "cancel", content: null, _meta: null });
  } finally {
    if (previousLog === undefined) delete process.env.FAKE_CODEX_LOG;
    else process.env.FAKE_CODEX_LOG = previousLog;
    await service.stop();
  }
});

test("Codex serverRequest/resolved clears pending elicitation prompts as cancelled", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-codex-elicit-resolved-"));
  const logPath = path.join(root, "responses.jsonl");
  const binaryPath = path.join(root, "fake-codex");
  writeFileSync(binaryPath, fakeCodexElicitationBinary("openaiForm", true));
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_CODEX_LOG;
  process.env.FAKE_CODEX_LOG = logPath;

  const service = new CodexCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "codex", profileId: "", model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Elicit task");
    const prompt = service.promptText(sessionId, "Control the app.");
    const permission = await waitForEvent(events, service, (event) => event.kind === "permission");
    if (permission.kind !== "permission") throw new Error("unreachable");

    // Codex resolves the request itself (turn interrupted) before the user answers.
    const resolved = await waitForEvent(
      events,
      service,
      (event) => event.kind === "permission-replied" && event.requestId === permission.request.requestId,
    );
    assert.equal(resolved.kind, "permission-replied");
    if (resolved.kind !== "permission-replied") throw new Error("unreachable");
    assert.equal(resolved.reply, "cancelled");
    assert.equal(await prompt, "done");
    // The stale prompt no longer accepts replies.
    assert.equal(await service.respondPermission(sessionId, permission.request.requestId, "once"), false);
  } finally {
    if (previousLog === undefined) delete process.env.FAKE_CODEX_LOG;
    else process.env.FAKE_CODEX_LOG = previousLog;
    await service.stop();
  }
});

function waitForEvent(
  events: AgentRuntimeEvent[],
  service: CodexCliService,
  predicate: (event: AgentRuntimeEvent) => boolean,
): Promise<AgentRuntimeEvent> {
  const existing = events.find(predicate);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    const unsubscribe = service.subscribe((event) => {
      if (!predicate(event)) return;
      unsubscribe();
      resolve(event);
    });
  });
}

function fakeCodexErrorBinary(): string {
  return `#!/usr/bin/env node
const readline = require("node:readline");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.149.0\\n");
  process.exit(0);
}
const reply = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + "\\n");
const notify = (method, params) => process.stdout.write(JSON.stringify({ method, params }) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return reply(message.id, { capabilities: {} });
  if (message.method === "thread/start") return reply(message.id, { thread: { id: "thread-relay" } });
  if (message.method === "thread/name/set") return reply(message.id, {});
  if (message.method === "turn/start") {
    reply(message.id, { turn: { id: "turn-one" } });
    setTimeout(() => {
      notify("error", {
        threadId: "thread-relay",
        turnId: "turn-one",
        willRetry: true,
        error: { message: "stream dropped" },
      });
      notify("error", {
        threadId: "thread-relay",
        turnId: "turn-one",
        willRetry: false,
        error: { message: "Usage limit exceeded.", additionalDetails: "Resets at noon." },
      });
    }, 10);
    return;
  }
  if (message.id !== undefined) reply(message.id, {});
});
`;
}

function fakeCodexBinary(): string {
  return `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.149.0\\n");
  process.exit(0);
}
const reply = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + "\\n");
const notify = (method, params) => process.stdout.write(JSON.stringify({ method, params }) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (process.env.FAKE_CODEX_LOG) fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify(message) + "\\n");
  if (message.method === "initialize") return reply(message.id, { capabilities: {} });
  if (message.method === "thread/start") return reply(message.id, { thread: { id: "thread-relay" } });
  if (message.method === "thread/name/set") return reply(message.id, {});
  if (message.method === "model/list") return reply(message.id, { data: [{ model: "gpt-5.5", displayName: "GPT-5.5", isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: "high" }] }] });
  if (message.method === "turn/start") {
    reply(message.id, { turn: { id: "turn-one" } });
    setTimeout(() => {
      notify("item/agentMessage/delta", { threadId: "thread-relay", turnId: "turn-one", delta: "done" });
      notify("turn/completed", { threadId: "thread-relay", turnId: "turn-one", turn: { id: "turn-one", status: "completed" } });
    }, 10);
    return;
  }
  if (message.id !== undefined) reply(message.id, {});
});
`;
}

function fakeCodexElicitationBinary(mode = "openaiForm", resolveBeforeAnswer = false): string {
  const params = mode === "url"
    ? {
      threadId: "thread-relay",
      turnId: "turn-one",
      serverName: "cua_repl",
      environmentId: null,
      mode: "url",
      _meta: null,
      message: "Open this URL to continue",
      url: "https://example.invalid/login",
      elicitationId: "elicitation-one",
    }
    : {
      threadId: "thread-relay",
      turnId: "turn-one",
      serverName: "cua_repl",
      environmentId: null,
      mode,
      _meta: { connector_name: "Computer Use" },
      message: 'Allow Computer Use to use "s2k"?',
      requestedSchema: { type: "object", properties: {} },
    };
  const resolveFirst = resolveBeforeAnswer
    ? `setTimeout(() => {
      notify("serverRequest/resolved", { threadId: "thread-relay", requestId: 9001 });
      finish();
    }, 50);`
    : "";
  return `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.149.0\\n");
  process.exit(0);
}
const reply = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + "\\n");
const notify = (method, params) => process.stdout.write(JSON.stringify({ method, params }) + "\\n");
const finish = () => {
  notify("item/agentMessage/delta", { threadId: "thread-relay", turnId: "turn-one", delta: "done" });
  notify("turn/completed", { threadId: "thread-relay", turnId: "turn-one", turn: { id: "turn-one", status: "completed" } });
};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (process.env.FAKE_CODEX_LOG) fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify(message) + "\\n");
  if (message.method === "initialize") return reply(message.id, { capabilities: {} });
  if (message.method === "thread/start") return reply(message.id, { thread: { id: "thread-relay" } });
  if (message.method === "thread/name/set") return reply(message.id, {});
  if (message.method === "turn/start") {
    reply(message.id, { turn: { id: "turn-one" } });
    setTimeout(() => process.stdout.write(JSON.stringify({ id: 9001, method: "mcpServer/elicitation/request", params: ${JSON.stringify(params)} }) + "\\n"), 10);
    ${resolveFirst}
    return;
  }
  if (message.id === 9001) return finish();
  if (message.id !== undefined) reply(message.id, {});
});
`;
}

function versionOnlyCodexBinary(version: string): string {
  return `#!/usr/bin/env node
process.stdout.write(${JSON.stringify(`codex-cli ${version}\n`)});
`;
}
