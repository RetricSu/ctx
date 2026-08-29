import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentRuntimeEvent } from "./agent-runtime.js";
import { inspectPiInstallation, PiCliService } from "./pi-cli-service.js";

test("Pi CLI accepts the minimum version and newer releases", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-version-"));
  const binaryPath = path.join(root, "fake-pi");

  for (const version of ["0.70.0", "0.84.4", "1.0.0"]) {
    writeFileSync(binaryPath, versionOnlyPiBinary(version));
    chmodSync(binaryPath, 0o755);
    const inspection = await inspectPiInstallation(binaryPath);
    assert.equal(inspection.compatible, true, version);
    assert.equal(inspection.issue, null, version);
    assert.equal(inspection.id, "pi");
  }
});

test("Pi CLI rejects releases older than the minimum version", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-version-"));
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, versionOnlyPiBinary("0.69.9"));
  chmodSync(binaryPath, 0o755);

  const inspection = await inspectPiInstallation(binaryPath);
  assert.equal(inspection.compatible, false);
  assert.equal(inspection.issue, "Pi 0.70.0 or newer is required; found 0.69.9.");
});

test("Pi RPC starts, lists models, streams a prompt, and applies read-only tools", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-runtime-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_PI_LOG;
  process.env.FAKE_PI_LOG = logPath;

  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    const inspection = await inspectPiInstallation(binaryPath);
    assert.equal(inspection.compatible, true);

    await service.start({
      cwd: root,
      mode: "implementation",
      accessMode: "ask",
      target: {
        runtimeId: "pi",
        profileId: null,
        model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
        reasoningEffort: "high",
      },
    });
    const sessionId = await service.createSession("Pi task");
    const catalog = await service.listModels();
    const text = await service.promptText(sessionId, "Say done.");

    assert.equal(sessionId, "/tmp/pi-session.jsonl");
    assert.equal(text, "done");
    assert.equal(catalog.runtimeId, "pi");
    assert.equal(catalog.models[0]?.modelId, "claude-sonnet-4");
    assert.equal(catalog.models[0]?.providerId, "anthropic");
    assert.equal(events.some((event) => event.kind === "idle"), true);
    assert.equal(events.some((event) => event.kind === "text" && event.text === "done"), true);

    const requests = readLoggedRequests(logPath);
    assert.equal(requests.some((request) => request.type === "get_state"), true);
    assert.equal(requests.some((request) => request.type === "set_model" && request.provider === "anthropic"), true);
    assert.equal(requests.some((request) => request.type === "set_thinking_level" && request.level === "high"), true);
    assert.equal(requests.some((request) => request.type === "prompt" && request.message === "Say done."), true);

    await service.stop();
    writeFileSync(logPath, "");
    const readOnlyService = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
    try {
      await readOnlyService.start({
        cwd: root,
        mode: "review",
        accessMode: "full",
        workspaceMode: "read_only",
        target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
      });
      await readOnlyService.createSession("Read-only review");
    } finally {
      await readOnlyService.stop();
    }
    const spawnArgs = readLoggedRequests(logPath).find((request) => request.type === "spawn")?.argv as string[] | undefined;
    assert.ok(spawnArgs?.includes("--mode"));
    assert.ok(spawnArgs?.includes("rpc"));
    assert.ok(spawnArgs?.includes("--tools"));
    assert.ok(spawnArgs?.includes("read,grep,find,ls"));
  } finally {
    await service.stop();
    if (previousLog === undefined) delete process.env.FAKE_PI_LOG;
    else process.env.FAKE_PI_LOG = previousLog;
  }
});

function readLoggedRequests(logPath: string): Array<Record<string, unknown>> {
  return readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

function fakePiBinary(): string {
  return `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write("0.84.4\\n");
  process.exit(0);
}
if (process.env.FAKE_PI_LOG) {
  fs.appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify({ type: "spawn", argv: process.argv.slice(2) }) + "\\n");
}
const reply = (id, command, data) => process.stdout.write(JSON.stringify({ id, type: "response", command, success: true, ...(data === undefined ? {} : { data }) }) + "\\n");
const fail = (id, command, error) => process.stdout.write(JSON.stringify({ id, type: "response", command, success: false, error }) + "\\n");
const emit = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
process.stdin.setEncoding("utf8");
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (;;) {
    const newline = buffer.indexOf("\\n");
    if (newline < 0) return;
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (process.env.FAKE_PI_LOG) fs.appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify(message) + "\\n");
    if (message.type === "get_state") return reply(message.id, "get_state", { sessionFile: "/tmp/pi-session.jsonl", sessionId: "abc123", isStreaming: false });
    if (message.type === "set_session_name") return reply(message.id, "set_session_name");
    if (message.type === "set_model") return reply(message.id, "set_model", { id: message.modelId, provider: message.provider, name: message.modelId, reasoning: true });
    if (message.type === "set_thinking_level") return reply(message.id, "set_thinking_level");
    if (message.type === "get_available_models") return reply(message.id, "get_available_models", { models: [{ id: "claude-sonnet-4", name: "Claude Sonnet 4", provider: "anthropic", reasoning: true }] });
    if (message.type === "prompt") {
      reply(message.id, "prompt");
      setTimeout(() => {
        emit({ type: "agent_start" });
        emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "done" } });
        emit({ type: "agent_settled" });
      }, 10);
      return;
    }
    if (message.type === "switch_session") return reply(message.id, "switch_session", { cancelled: false });
    if (message.id !== undefined) return reply(message.id, message.type);
    fail(undefined, "parse", "unknown");
  }
});
`;
}

function versionOnlyPiBinary(version: string): string {
  return `#!/usr/bin/env node
process.stdout.write(${JSON.stringify(`${version}\n`)});
`;
}
