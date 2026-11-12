import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentRuntimeEvent } from "./agent-runtime.js";
import { inspectPiInstallation, PiCliService, readOnlyTools } from "./pi-cli-service.js";
import { openAgentToolSession } from "./agent-tools.js";
import { renameTaskTool } from "./agent-tool-commands.js";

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

test("Oh My Pi uses the shared Pi RPC client and requires its 18.0.0 minimum", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-omp-version-"));
  const binaryPath = path.join(root, "fake-omp");
  writeFileSync(binaryPath, versionOnlyPiBinary("18.0.0"));
  chmodSync(binaryPath, 0o755);

  const accepted = await inspectPiInstallation({ binaryPath, runtimeId: "omp" });
  assert.equal(accepted.id, "omp");
  assert.equal(accepted.label, "Oh My Pi");
  assert.equal(accepted.expectedVersion, "18.0.0");
  assert.equal(accepted.compatible, true);

  writeFileSync(binaryPath, versionOnlyPiBinary("17.9.9"));
  const rejected = await inspectPiInstallation({ binaryPath, runtimeId: "omp" });
  assert.equal(rejected.compatible, false);
  assert.equal(rejected.issue, "Oh My Pi 18.0.0 or newer is required; found 17.9.9.");
});

test("Oh My Pi starts, lists provider models, resumes, and idles through the Pi RPC loop", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-omp-runtime-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-omp");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_PI_LOG;
  const previousVersion = process.env.FAKE_PI_VERSION;
  const previousMode = process.env.FAKE_PI_PROMPT_MODE;
  process.env.FAKE_PI_LOG = logPath;
  process.env.FAKE_PI_VERSION = "18.0.0";
  process.env.FAKE_PI_PROMPT_MODE = "end-only";

  const service = new PiCliService({ runtimeId: "omp", binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: {
        runtimeId: "omp",
        profileId: null,
        model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
        reasoningEffort: "high",
      },
    });
    const sessionId = await service.createSession("Oh My Pi task");
    const catalog = await service.listModels();
    const text = await service.promptText(sessionId, "Say done.");
    await service.resumeSession(sessionId);

    assert.equal(sessionId, "/tmp/pi-session.jsonl");
    assert.equal(text, "done");
    assert.equal(catalog.runtimeId, "omp");
    assert.equal(catalog.models[0]?.providerId, "anthropic");
    assert.equal(events.some((event) => event.kind === "idle"), true);
    assert.equal(events.some((event) => event.kind === "text" && event.text === "done"), true);
    assert.equal(events.some((event) => event.kind === "raw" && event.type === "ready"), false);

    const requests = readLoggedRequests(logPath);
    assert.equal(requests.some((request) => request.type === "get_state"), true);
    assert.equal(requests.some((request) => request.type === "set_model" && request.provider === "anthropic"), true);
    assert.equal(requests.some((request) => request.type === "prompt" && request.message === "Say done."), true);
    assert.equal(requests.some((request) => request.type === "switch_session" && request.sessionPath === sessionId), true);
    const spawnArgs = requests.find((request) => request.type === "spawn")?.argv as string[] | undefined;
    assert.equal(spawnArgs?.includes("--mode"), true);
    assert.equal(spawnArgs?.includes("rpc"), true);
    assert.equal(spawnArgs?.includes("--approve"), false);
  } finally {
    await service.stop();
    if (previousLog === undefined) delete process.env.FAKE_PI_LOG;
    else process.env.FAKE_PI_LOG = previousLog;
    if (previousVersion === undefined) delete process.env.FAKE_PI_VERSION;
    else process.env.FAKE_PI_VERSION = previousVersion;
    if (previousMode === undefined) delete process.env.FAKE_PI_PROMPT_MODE;
    else process.env.FAKE_PI_PROMPT_MODE = previousMode;
  }
});

test("Oh My Pi applies omp-specific spawn arguments for read-only and candidate modes", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-omp-args-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-omp");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_PI_LOG;
  const previousVersion = process.env.FAKE_PI_VERSION;
  process.env.FAKE_PI_LOG = logPath;
  process.env.FAKE_PI_VERSION = "18.0.0";

  try {
    const readOnlyService = new PiCliService({ runtimeId: "omp", binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
    await readOnlyService.start({
      cwd: root,
      accessMode: "full",
      workspaceMode: "read_only",
      target: { runtimeId: "omp", profileId: null, model: null, reasoningEffort: null },
    });
    await readOnlyService.stop();

    const readOnlyArgs = readLoggedRequests(logPath).find((request) => request.type === "spawn")?.argv as string[] | undefined;
    assert.ok(readOnlyArgs?.includes("--tools"));
    assert.ok(readOnlyArgs?.includes("read,grep,glob"));
    assert.equal(readOnlyArgs?.includes("--approve"), false);

    writeFileSync(logPath, "");
    const session = await openAgentToolSession({
      context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
      tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
      runtimeId: "omp",
    });
    try {
      const readOnlyToolService = new PiCliService({ runtimeId: "omp", binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
      await readOnlyToolService.start({
        cwd: root,
        accessMode: "full",
        workspaceMode: "read_only",
        target: { runtimeId: "omp", profileId: null, model: null, reasoningEffort: null },
        toolSession: session,
      });
      await readOnlyToolService.stop();

      const readOnlyToolArgs = readLoggedRequests(logPath).find((request) => request.type === "spawn")?.argv as string[] | undefined;
      assert.ok(readOnlyToolArgs?.includes("--tools"));
      assert.ok(readOnlyToolArgs?.includes("read,grep,glob,rename_task"));
      const extensionIndex = readOnlyToolArgs?.indexOf("-e") ?? -1;
      assert.ok(extensionIndex >= 0);
      assert.equal(readOnlyToolArgs?.[extensionIndex + 1], session.adapters.piExtensionPath);
      assert.equal(readOnlyToolArgs?.includes("--approve"), false);
    } finally {
      await session.close();
    }

    writeFileSync(logPath, "");
    const candidateService = new PiCliService({ runtimeId: "omp", binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
    await candidateService.start({
      cwd: root,
      candidate: true,
      target: { runtimeId: "omp", profileId: null, model: null, reasoningEffort: null },
    });
    await candidateService.stop();

    const candidateArgs = readLoggedRequests(logPath).find((request) => request.type === "spawn")?.argv as string[] | undefined;
    assert.ok(candidateArgs?.includes("--no-tools"));
    assert.ok(candidateArgs?.includes("--no-session"));
    assert.equal(candidateArgs?.includes("--no-approve"), false);
  } finally {
    if (previousLog === undefined) delete process.env.FAKE_PI_LOG;
    else process.env.FAKE_PI_LOG = previousLog;
    if (previousVersion === undefined) delete process.env.FAKE_PI_VERSION;
    else process.env.FAKE_PI_VERSION = previousVersion;
  }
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
    assert.equal(requests.some((request) => request.type === "spawn" && Array.isArray(request.argv) && !request.argv.includes("-e")), true);

    await service.stop();
    writeFileSync(logPath, "");
    const readOnlyService = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
    try {
      await readOnlyService.start({
        cwd: root,
        accessMode: "full",
        workspaceMode: "read_only",
        target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
      });
      await readOnlyService.createSession("Read-only workspace");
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

test("generated runtime plugin templates do not embed static import declarations", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop/main/agent-tool-adapters.ts"), "utf8");
  assert.doesNotMatch(source, /return `[ \t\n]*import\s/);
});

test("Oh My Pi tool adapters use its native TypeBox shim", async () => {
  const session = await openAgentToolSession({
    runtimeId: "omp",
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
  });
  try {
    const source = readFileSync(session.adapters.piExtensionPath, "utf8");
    assert.match(source, /const Type = pi\.typebox;/);
    assert.doesNotMatch(source, /@earendil-works\/pi-/);
    assert.match(source, /rename_task/);
  } finally {
    await session.close();
  }
});

test("Pi injects a rename_task extension for a main-lane Agent", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-rename-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_PI_LOG;
  process.env.FAKE_PI_LOG = logPath;
  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const session = await openAgentToolSession({
    runtimeId: "pi",
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
  });
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
      toolSession: session,
    });
    const spawnArgs = readLoggedRequests(logPath).find((request) => request.type === "spawn")?.argv as string[] | undefined;
    const extensionIndex = spawnArgs?.indexOf("-e") ?? -1;
    assert.ok(extensionIndex >= 0);
    const extensionPath = spawnArgs?.[extensionIndex + 1];
    assert.equal(extensionPath, session.adapters.piExtensionPath);
    const source = readFileSync(extensionPath, "utf8");
    assert.match(source, /^import \{ Type \} from "@earendil-works\/pi-ai";/);
    assert.match(source, /rename_task/);
    assert.match(source, /Projects sidebar/);
    assert.equal(spawnArgs?.includes("--tools"), false);
  } finally {
    await service.stop();
    await session.close();
    if (previousLog === undefined) delete process.env.FAKE_PI_LOG;
    else process.env.FAKE_PI_LOG = previousLog;
  }
});

test("readOnlyTools joins native tools with custom tools, trims, drops empties, and dedupes", () => {
  assert.equal(readOnlyTools("read,grep,find,ls"), "read,grep,find,ls");
  assert.equal(readOnlyTools("read,grep,glob", []), "read,grep,glob");
  assert.equal(readOnlyTools("read,grep,find,ls", ["rename_task"]), "read,grep,find,ls,rename_task");
  assert.equal(readOnlyTools("read,grep,find,ls", ["read", " rename_task ", "", "inspect_task", "rename_task"]), "read,grep,find,ls,rename_task,inspect_task");
  assert.equal(readOnlyTools("read,grep,glob", ["rename_task"]), "read,grep,glob,rename_task");
});

test("Pi includes tool session names in allowlist for read-only workspace", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-readonly-tools-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_PI_LOG;
  process.env.FAKE_PI_LOG = logPath;

  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const session = await openAgentToolSession({
    runtimeId: "pi",
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
  });
  try {
    await service.start({
      cwd: root,
      accessMode: "full",
      workspaceMode: "read_only",
      target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
      toolSession: session,
    });
    const spawnArgs = readLoggedRequests(logPath).find((request) => request.type === "spawn")?.argv as string[] | undefined;
    const extensionIndex = spawnArgs?.indexOf("-e") ?? -1;
    assert.ok(extensionIndex >= 0);
    assert.equal(spawnArgs?.[extensionIndex + 1], session.adapters.piExtensionPath);
    const toolsIndex = spawnArgs?.indexOf("--tools") ?? -1;
    assert.ok(toolsIndex >= 0);
    assert.equal(spawnArgs?.[toolsIndex + 1], "read,grep,find,ls,rename_task");
    assert.ok(spawnArgs?.includes("--approve"));
  } finally {
    await service.stop();
    await session.close();
    if (previousLog === undefined) delete process.env.FAKE_PI_LOG;
    else process.env.FAKE_PI_LOG = previousLog;
  }
});

test("Pi candidate mode ignores toolSession and uses --no-tools without extension", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-candidate-tools-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_PI_LOG;
  process.env.FAKE_PI_LOG = logPath;

  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const session = await openAgentToolSession({
    runtimeId: "pi",
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => `Renamed to ${input.title.trim()}`)],
  });
  try {
    await service.start({
      cwd: root,
      candidate: true,
      target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
      toolSession: session,
    });
    const spawnArgs = readLoggedRequests(logPath).find((request) => request.type === "spawn")?.argv as string[] | undefined;
    assert.ok(spawnArgs?.includes("--no-tools"));
    assert.ok(spawnArgs?.includes("--no-session"));
    assert.ok(spawnArgs?.includes("--no-approve"));
    assert.equal(spawnArgs?.includes("-e"), false);
    assert.equal(spawnArgs?.includes("--tools"), false);
  } finally {
    await service.stop();
    await session.close();
    if (previousLog === undefined) delete process.env.FAKE_PI_LOG;
    else process.env.FAKE_PI_LOG = previousLog;
  }
});

test("Pi RPC waits for agent_settled so agent_end cannot split streamed text", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-split-"));
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousMode = process.env.FAKE_PI_PROMPT_MODE;
  process.env.FAKE_PI_PROMPT_MODE = "split";

  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Pi split");
    const text = await service.promptText(sessionId, "Status.");
    assert.equal(text, "ahead of `origin/master` by 4). Not pushed.");
    const sequence = events
      .filter((event) => event.kind === "text" || event.kind === "idle")
      .map((event) => event.kind === "text" ? event.text : "idle");
    assert.deepEqual(sequence, ["ahead of `origin", "/master` by 4). Not pushed.", "idle"]);
  } finally {
    await service.stop();
    if (previousMode === undefined) delete process.env.FAKE_PI_PROMPT_MODE;
    else process.env.FAKE_PI_PROMPT_MODE = previousMode;
  }
});

test("Pi tool events keep command and path titles instead of the tool name", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-tools-"));
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousMode = process.env.FAKE_PI_PROMPT_MODE;
  process.env.FAKE_PI_PROMPT_MODE = "tools";

  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Pi tools");
    const text = await service.promptText(sessionId, "Inspect the repo.");
    assert.equal(text, "done");
    const tools = events.filter((event): event is Extract<AgentRuntimeEvent, { kind: "tool" }> => event.kind === "tool");
    const bash = tools.filter((event) => event.tool === "bash");
    const read = tools.filter((event) => event.tool === "read");
    assert.equal(bash.some((event) => event.title === "git status --short"), true);
    assert.equal(bash.every((event) => event.title !== "bash"), true);
    assert.match(bash.find((event) => event.status === "completed")?.detail ?? "", /M file\.ts/);
    assert.equal(read.some((event) => event.title === "/workspace/src/app.ts"), true);
    assert.equal(read.every((event) => event.title !== "read"), true);
    assert.match(read.find((event) => event.status === "completed")?.detail ?? "", /export \{\}/);
  } finally {
    await service.stop();
    if (previousMode === undefined) delete process.env.FAKE_PI_PROMPT_MODE;
    else process.env.FAKE_PI_PROMPT_MODE = previousMode;
  }
});

test("Pi RPC still idles on agent_end when agent_settled is unavailable", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-end-only-"));
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousVersion = process.env.FAKE_PI_VERSION;
  const previousMode = process.env.FAKE_PI_PROMPT_MODE;
  process.env.FAKE_PI_VERSION = "0.70.0";
  process.env.FAKE_PI_PROMPT_MODE = "end-only";

  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Pi end-only");
    const text = await service.promptText(sessionId, "Say done.");
    assert.equal(text, "done");
    assert.equal(events.some((event) => event.kind === "idle"), true);
  } finally {
    await service.stop();
    if (previousVersion === undefined) delete process.env.FAKE_PI_VERSION;
    else process.env.FAKE_PI_VERSION = previousVersion;
    if (previousMode === undefined) delete process.env.FAKE_PI_PROMPT_MODE;
    else process.env.FAKE_PI_PROMPT_MODE = previousMode;
  }
});

test("Pi RPC relays a willRetry agent_end as a reconnect signal instead of silence", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-retry-"));
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousMode = process.env.FAKE_PI_PROMPT_MODE;
  process.env.FAKE_PI_PROMPT_MODE = "retry-then-settle";

  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Pi retry");
    const text = await service.promptText(sessionId, "Say done.");
    assert.equal(text, "done");
    assert.equal(events.some((event) => event.kind === "retrying"), true);
    assert.equal(events.some((event) => event.kind === "idle"), true);
  } finally {
    await service.stop();
    if (previousMode === undefined) delete process.env.FAKE_PI_PROMPT_MODE;
    else process.env.FAKE_PI_PROMPT_MODE = previousMode;
  }
});

test("Pi RPC surfaces provider errors instead of treating an error stop as idle", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-provider-error-"));
  const binaryPath = path.join(root, "fake-pi");
  writeFileSync(binaryPath, fakePiBinary());
  chmodSync(binaryPath, 0o755);
  const previousMode = process.env.FAKE_PI_PROMPT_MODE;
  process.env.FAKE_PI_PROMPT_MODE = "provider-error";

  const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000, turnTimeoutMs: 2_000 });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      accessMode: "ask",
      target: { runtimeId: "pi", profileId: null, model: { providerId: "gemini-local", modelId: "gemini-3.8-flash-medium" }, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Pi provider error");
    await assert.rejects(() => service.promptText(sessionId, "Run the task."), /User location is not supported for the API use/);

    const providerError = events.find((event): event is Extract<AgentRuntimeEvent, { kind: "error" }> => event.kind === "error");
    assert.equal(providerError?.message, "User location is not supported for the API use.");
    assert.deepEqual(providerError?.runtimeError, {
      runtimeId: "pi",
      category: "provider",
      message: "User location is not supported for the API use.",
      retryable: false,
    });
    assert.equal(events.some((event) => event.kind === "idle"), false);
  } finally {
    await service.stop();
    if (previousMode === undefined) delete process.env.FAKE_PI_PROMPT_MODE;
    else process.env.FAKE_PI_PROMPT_MODE = previousMode;
  }
});

for (const runtimeId of ["pi", "omp"] as const) {
  test(`${runtimeId} reuses acknowledged settings, then reapplies them after model changes, resume and restart`, async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-settings-"));
    const logPath = path.join(root, "requests.jsonl");
    const binaryPath = path.join(root, "fake-pi");
    writeFileSync(binaryPath, fakePiBinary());
    chmodSync(binaryPath, 0o755);
    const previousLog = process.env.FAKE_PI_LOG;
    process.env.FAKE_PI_LOG = logPath;
    const service = new PiCliService({ runtimeId, binaryPath, requestTimeoutMs: 2_000 });
    const model = { providerId: "first-provider", modelId: "first-model" };
    const options = {
      cwd: root,
      installation: { installed: true, compatible: true, binaryPath, version: "99.0.0", expectedVersion: "0.0.0", issue: null },
      target: { runtimeId, profileId: null, model, reasoningEffort: "high" },
    };
    const settings = () => readLoggedRequests(logPath).filter((request) => ["set_model", "set_thinking_level"].includes(String(request.type)));
    try {
      await service.start(options);
      const sessionId = await service.createSession("Settings");
      assert.equal(await service.promptText(sessionId, "First", undefined, model), "done");
      assert.equal(await service.promptText(sessionId, "Again", undefined, { ...model }), "done");
      assert.deepEqual(settings().map((request) => request.type), ["set_model", "set_thinking_level"]);

      assert.equal(await service.promptText(sessionId, "New model", undefined, { ...model, modelId: "second-model" }), "done");
      assert.equal(await service.promptText(sessionId, "New provider", undefined, { ...model, providerId: "second-provider", modelId: "second-model" }), "done");
      assert.equal(settings().length, 6);
      await service.resumeSession(sessionId);
      assert.equal(settings().length, 8);
      assert.equal(await service.promptText(sessionId, "Resumed", undefined, model), "done");
      assert.equal(settings().length, 8);
      await service.stop();
      await service.start(options);
      assert.equal(settings().length, 10);
    } finally {
      await service.stop();
      if (previousLog === undefined) delete process.env.FAKE_PI_LOG;
      else process.env.FAKE_PI_LOG = previousLog;
    }
  });
}

for (const failure of ["model", "thinking"] as const) {
  test(`Pi retries unacknowledged ${failure} settings before admitting the next prompt`, async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ctx-pi-settings-failure-"));
    const logPath = path.join(root, "requests.jsonl");
    const binaryPath = path.join(root, "fake-pi");
    writeFileSync(binaryPath, fakePiBinary({ failModelOnce: failure === "model", failThinkingOnce: failure === "thinking" }));
    chmodSync(binaryPath, 0o755);
    const previousLog = process.env.FAKE_PI_LOG;
    process.env.FAKE_PI_LOG = logPath;
    const service = new PiCliService({ binaryPath, requestTimeoutMs: 2_000 });
    try {
      await service.start({ cwd: root,
        installation: { installed: true, compatible: true, binaryPath, version: "99.0.0", expectedVersion: "0.0.0", issue: null },
        target: { runtimeId: "pi", profileId: null,
          model: failure === "thinking" ? { providerId: "provider", modelId: "initial" } : null, reasoningEffort: "high" },
      });
      const sessionId = await service.createSession("Retry settings");
      const model = { providerId: "provider", modelId: "changed" };
      await assert.rejects(service.promptText(sessionId, "Rejected", undefined, model), new RegExp(`${failure} failed once`));
      assert.equal(readLoggedRequests(logPath).filter((request) => request.type === "prompt").length, 0);
      assert.equal(await service.promptText(sessionId, "Retry", undefined, model), "done");
      const requests = readLoggedRequests(logPath);
      assert.equal(requests.filter((request) => request.type === "prompt").length, 1);
      assert.equal(requests.filter((request) => request.type === (failure === "model" ? "set_model" : "set_thinking_level")).length,
        failure === "model" ? 2 : 3);
    } finally {
      await service.stop();
      if (previousLog === undefined) delete process.env.FAKE_PI_LOG;
      else process.env.FAKE_PI_LOG = previousLog;
    }
  });
}

function readLoggedRequests(logPath: string): Array<Record<string, unknown>> {
  return readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

function fakePiBinary(options: { failModelOnce?: boolean; failThinkingOnce?: boolean } = {}): string {
  return `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write((process.env.FAKE_PI_VERSION || "0.84.4") + "\\n");
  process.exit(0);
}
if (process.env.FAKE_PI_LOG) {
  fs.appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify({ type: "spawn", argv: process.argv.slice(2) }) + "\\n");
}
const reply = (id, command, data) => process.stdout.write(JSON.stringify({ id, type: "response", command, success: true, ...(data === undefined ? {} : { data }) }) + "\\n");
const fail = (id, command, error) => process.stdout.write(JSON.stringify({ id, type: "response", command, success: false, error }) + "\\n");
const emit = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
emit({ type: "ready" });
process.stdin.setEncoding("utf8");
let buffer = "";
let failedModel = false;
let failedThinking = false;
let thinkingCalls = 0;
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
    if (message.type === "set_model") {
      if (${options.failModelOnce === true} && !failedModel) { failedModel = true; return fail(message.id, "set_model", "model failed once"); }
      return reply(message.id, "set_model", { id: message.modelId, provider: message.provider, name: message.modelId, reasoning: true });
    }
    if (message.type === "set_thinking_level") {
      if (${options.failThinkingOnce === true} && thinkingCalls++ === 1 && !failedThinking) { failedThinking = true; return fail(message.id, "set_thinking_level", "thinking failed once"); }
      return reply(message.id, "set_thinking_level");
    }
    if (message.type === "get_available_models") return reply(message.id, "get_available_models", { models: [{ id: "claude-sonnet-4", name: "Claude Sonnet 4", provider: "anthropic", reasoning: true }] });
    if (message.type === "prompt") {
      reply(message.id, "prompt");
      setTimeout(() => {
        emit({ type: "agent_start" });
        const mode = process.env.FAKE_PI_PROMPT_MODE;
        if (mode === "tools") {
          emit({ type: "tool_execution_start", toolCallId: "call_1", toolName: "bash", args: { command: "git status --short" } });
          emit({ type: "tool_execution_update", toolCallId: "call_1", toolName: "bash", args: { command: "git status --short" }, partialResult: { content: [{ type: "text", text: " M file.ts" }] } });
          emit({ type: "tool_execution_end", toolCallId: "call_1", toolName: "bash", result: { content: [{ type: "text", text: " M file.ts" }] }, isError: false });
          emit({ type: "tool_execution_start", toolCallId: "call_2", toolName: "read", args: { path: "/workspace/src/app.ts" } });
          emit({ type: "tool_execution_end", toolCallId: "call_2", toolName: "read", result: { content: [{ type: "text", text: "export {}" }] }, isError: false });
          emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "done" } });
          emit({ type: "agent_settled" });
          return;
        }
        if (mode === "split") {
          emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "ahead of \`origin" } });
          emit({ type: "agent_end", willRetry: false, messages: [] });
          emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "/master\` by 4). Not pushed." } });
          emit({ type: "agent_settled" });
          return;
        }
        if (mode === "provider-error") {
          const message = {
            role: "assistant",
            content: [],
            stopReason: "error",
            errorMessage: JSON.stringify({
              error: {
                code: 400,
                message: "User location is not supported for the API use.",
                status: "FAILED_PRECONDITION",
              },
              status: "UPSTREAM_ERROR",
            }),
          };
          emit({ type: "message_update", assistantMessageEvent: { type: "message_end", message } });
          emit({ type: "agent_end", willRetry: false, messages: [message] });
          emit({ type: "agent_settled" });
          return;
        }
        emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "done" } });
        if (mode === "retry-then-settle") {
          emit({ type: "agent_end", willRetry: true, messages: [] });
          emit({ type: "agent_settled" });
          return;
        }
        if (mode === "end-only") emit({ type: "agent_end", willRetry: false, messages: [] });
        else emit({ type: "agent_settled" });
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
