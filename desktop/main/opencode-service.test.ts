import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import {
  EXPECTED_OPENCODE_VERSION,
  type OpenCodeModelCatalog,
  type OpenCodeModelRef,
  type RuntimeInspection,
} from "../shared/ipc.js";
import {
  OpenCodeService,
  type ChildProcessPort,
  type ClientFactoryOptions,
  type OpenCodeClientPort,
  type OpenCodeServiceEvent,
} from "./opencode-service.js";
import { openAgentToolSession } from "./agent-tools.js";
import { renameTaskTool } from "./agent-tool-commands.js";

class FakeChild extends EventEmitter implements ChildProcessPort {
  readonly pid = 4812;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  stdout = new PassThrough();
  stderr = new PassThrough();
  killedWith: NodeJS.Signals[] = [];

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.killedWith.push(signal);
    this.signalCode = signal;
    queueMicrotask(() => this.emit("exit", null, signal));
    return true;
  }

  crash(code = 1): void {
    this.exitCode = code;
    this.emit("exit", code, null);
  }
}

class FakeClient implements OpenCodeClientPort {
  healthCalls = 0;
  disposed = false;
  createdTitles: string[] = [];
  prompts: Array<{ sessionId: string; prompt: string; system?: string; model?: OpenCodeModelRef; variant?: string }> = [];
  textPrompts: Array<{ sessionId: string; prompt: string; system?: string; model?: OpenCodeModelRef; variant?: string }> = [];
  structuredPrompts: Array<{ sessionId: string; prompt: string; schema: Record<string, unknown>; system?: string; model?: OpenCodeModelRef; variant?: string }> = [];
  replies: Array<{ requestId: string; reply: string }> = [];
  questionReplies: Array<{ requestId: string; answers: string[][]; protocol?: "legacy" | "v2" }> = [];
  aborts: string[] = [];

  constructor(private readonly events: unknown[] = [], private readonly closeAfterEvents = false) {}

  async health(): Promise<{ healthy: true; version: string }> {
    this.healthCalls += 1;
    return { healthy: true, version: EXPECTED_OPENCODE_VERSION };
  }

  async subscribe(signal?: AbortSignal): Promise<{ stream: AsyncIterable<unknown> }> {
    const events = this.events;
    const closeAfterEvents = this.closeAfterEvents;
    return {
      stream: (async function* stream() {
        for (const event of events) yield event;
        if (closeAfterEvents) return;
        await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
      })(),
    };
  }

  async createSession(title: string): Promise<{ id: string }> {
    this.createdTitles.push(title);
    return { id: `session-${this.createdTitles.length}` };
  }

  async listModels(): Promise<OpenCodeModelCatalog> {
    return { models: [], defaultModel: null };
  }

  async promptAsync(sessionId: string, prompt: string, system?: string, model?: OpenCodeModelRef, _attachments = [], variant?: string): Promise<void> {
    this.prompts.push({ sessionId, prompt, ...(system ? { system } : {}), ...(model ? { model } : {}), ...(variant ? { variant } : {}) });
  }

  async promptText(sessionId: string, prompt: string, system?: string, model?: OpenCodeModelRef, variant?: string): Promise<string> {
    this.textPrompts.push({ sessionId, prompt, ...(system ? { system } : {}), ...(model ? { model } : {}), ...(variant ? { variant } : {}) });
    return "final text";
  }

  async promptStructured(
    sessionId: string,
    prompt: string,
    schema: Record<string, unknown>,
    system?: string,
    model?: OpenCodeModelRef,
    variant?: string,
  ): Promise<unknown> {
    this.structuredPrompts.push({ sessionId, prompt, schema, ...(system ? { system } : {}), ...(model ? { model } : {}), ...(variant ? { variant } : {}) });
    return { ok: true };
  }

  async replyPermission(requestId: string, reply: "once" | "reject"): Promise<boolean> {
    this.replies.push({ requestId, reply });
    return true;
  }

  async replyQuestion(requestId: string, answers: string[][], _sessionId?: string, protocol?: "legacy" | "v2"): Promise<boolean> {
    this.questionReplies.push({ requestId, answers, ...(protocol ? { protocol } : {}) });
    return true;
  }

  async rejectQuestion(requestId: string, _sessionId?: string, protocol?: "legacy" | "v2"): Promise<boolean> {
    this.questionReplies.push({ requestId, answers: [], ...(protocol ? { protocol } : {}) });
    return true;
  }

  async abort(sessionId: string): Promise<boolean> {
    this.aborts.push(sessionId);
    return true;
  }

  async dispose(): Promise<boolean> {
    this.disposed = true;
    return true;
  }
}

function compatibleInspection(): RuntimeInspection {
  return {
    installed: true,
    compatible: true,
    expectedVersion: EXPECTED_OPENCODE_VERSION,
    binaryPath: "/usr/local/bin/opencode",
    version: EXPECTED_OPENCODE_VERSION,
    issue: null,
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function createHarness(events: unknown[] = []) {
  const child = new FakeChild();
  const client = new FakeClient(events);
  const spawns: Array<{ binaryPath: string; args: string[]; options: { cwd: string; env: NodeJS.ProcessEnv } }> = [];
  const clientOptions: ClientFactoryOptions[] = [];
  const emitted: OpenCodeServiceEvent[] = [];
  let nextPort = 41025;
  const service = new OpenCodeService({
    startupTimeoutMs: 500,
    shutdownTimeoutMs: 1,
    dependencies: {
      inspectInstallation: async () => compatibleInspection(),
      reservePort: async () => nextPort++,
      spawnServer: (binaryPath, args, options) => {
        spawns.push({ binaryPath, args, options });
        return child;
      },
      createClient: (options) => {
        clientOptions.push(options);
        return client;
      },
      randomPassword: () => "test-password",
      now: () => Date.now(),
      delay: async () => undefined,
    },
  });
  service.subscribe((event) => emitted.push(event));
  return { service, child, client, spawns, clientOptions, emitted };
}

test("rejects incompatible OpenCode before spawning the server", async () => {
  let spawned = false;
  const service = new OpenCodeService({
    dependencies: {
      inspectInstallation: async () => ({
        installed: true,
        compatible: false,
        expectedVersion: EXPECTED_OPENCODE_VERSION,
        binaryPath: "/usr/local/bin/opencode",
        version: "1.18.31",
        issue: "OpenCode 1.18.32 is required; found 1.18.31.",
      }),
      reservePort: async () => 41025,
      spawnServer: () => {
        spawned = true;
        throw new Error("should not spawn");
      },
      createClient: () => new FakeClient(),
      randomPassword: () => "test-password",
      now: () => Date.now(),
      delay: async () => undefined,
    },
  });

  await assert.rejects(
    () => service.start({ cwd: process.cwd() }),
    /1\.18\.32/,
  );
  assert.equal(spawned, false);
});

test("rejects startup when event subscription setup fails", async () => {
  const subscriptionFailures: Array<() => Promise<{ stream: AsyncIterable<unknown> }>> = [
    () => {
      throw new Error("SSE setup failed synchronously");
    },
    async () => {
      throw new Error("SSE setup failed asynchronously");
    },
  ];

  for (const subscribe of subscriptionFailures) {
    const child = new FakeChild();
    const client = new FakeClient();
    client.subscribe = subscribe;
    const emitted: OpenCodeServiceEvent[] = [];
    const service = new OpenCodeService({
      startupTimeoutMs: 500,
      shutdownTimeoutMs: 1,
      dependencies: {
        inspectInstallation: async () => compatibleInspection(),
        reservePort: async () => 41025,
        spawnServer: () => child,
        createClient: () => client,
        randomPassword: () => "test-password",
        now: () => Date.now(),
        delay: async () => undefined,
      },
    });
    service.subscribe((event) => emitted.push(event));

    await assert.rejects(
      () => service.start({ cwd: process.cwd() }),
      /SSE setup failed/,
    );

    assert.equal(service.status, "stopped");
    assert.equal(client.disposed, true);
    assert.deepEqual(child.killedWith, ["SIGTERM"]);
    assert.equal(
      emitted.some((event) => event.kind === "server" && event.status === "running"),
      false,
    );
  }
});

test("stop cancels a start waiting on installation inspection before it can spawn", async () => {
  const inspection = deferred<RuntimeInspection>();
  const inspectionStarted = deferred<void>();
  let spawned = 0;
  const service = new OpenCodeService({
    dependencies: {
      inspectInstallation: async () => {
        inspectionStarted.resolve();
        return inspection.promise;
      },
      reservePort: async () => 41025,
      spawnServer: () => {
        spawned += 1;
        return new FakeChild();
      },
      createClient: () => new FakeClient(),
      randomPassword: () => "test-password",
      now: () => Date.now(),
      delay: async () => undefined,
    },
  });

  const starting = service.start({ cwd: process.cwd() });
  const startRejected = assert.rejects(starting, /start was cancelled/);
  await inspectionStarted.promise;
  assert.equal(service.status, "starting");
  await assert.rejects(
    () => service.start({ cwd: process.cwd() }),
    /cannot start while starting/,
  );

  await service.stop();
  inspection.resolve(compatibleInspection());

  await startRejected;
  assert.equal(spawned, 0);
  assert.equal(service.status, "stopped");
});

test("starts the official server with loopback auth and default permissions", async () => {
  const { service, child, client, spawns, clientOptions, emitted } = createHarness();

  await service.start({ cwd: process.cwd() });

  assert.equal(service.status, "running");
  assert.equal(client.healthCalls, 1);
  assert.deepEqual(spawns[0]?.args, ["serve", "--hostname", "127.0.0.1", "--port", "41025"]);
  assert.equal(spawns[0]?.binaryPath, "/usr/local/bin/opencode");
  assert.equal(spawns[0]?.options.cwd, process.cwd());
  assert.equal(spawns[0]?.options.env.OPENCODE_SERVER_USERNAME, "opencode");
  assert.equal(spawns[0]?.options.env.OPENCODE_SERVER_PASSWORD, "test-password");
  assert.equal(spawns[0]?.args.includes("--auto"), false);
  assert.equal(spawns[0]?.args.includes("session.init"), false);

  const config = JSON.parse(String(spawns[0]?.options.env.OPENCODE_CONFIG_CONTENT));
  assert.deepEqual(config.permission, {
    "*": "ask",
    read: "allow",
    glob: "allow",
    grep: "allow",
    list: "allow",
    lsp: "allow",
  });
  assert.deepEqual(clientOptions[0], {
    baseUrl: "http://127.0.0.1:41025",
    directory: process.cwd(),
    username: "opencode",
    password: "test-password",
  });
  assert.equal(emitted.some((event) => event.kind === "server" && event.status === "running"), true);

  await service.stop();
  assert.equal(client.disposed, true);
  assert.deepEqual(child.killedWith, ["SIGTERM"]);
  assert.equal(service.status, "stopped");
});

test("maps auto and full conversation access to OpenCode permissions", async () => {
  const automatic = createHarness();
  await automatic.service.start({ cwd: process.cwd(), accessMode: "auto" });
  const automaticConfig = JSON.parse(String(automatic.spawns[0]?.options.env.OPENCODE_CONFIG_CONTENT));
  assert.deepEqual(automaticConfig.permission, {
    "*": "allow",
    external_directory: "ask",
    doom_loop: "ask",
  });
  await automatic.service.stop();

  const full = createHarness();
  await full.service.start({ cwd: process.cwd(), accessMode: "full" });
  const fullConfig = JSON.parse(String(full.spawns[0]?.options.env.OPENCODE_CONFIG_CONTENT));
  assert.equal(fullConfig.permission, "allow");
  await full.service.stop();
});

test("read-only Agent workspace policy disables edits, shell, and subagents", async () => {
  const readOnly = createHarness();
  await readOnly.service.start({
    cwd: process.cwd(),
    accessMode: "full",
    workspaceMode: "read_only",
  });
  const config = JSON.parse(String(readOnly.spawns[0]?.options.env.OPENCODE_CONFIG_CONTENT));
  assert.equal(config.permission.edit, undefined);
  assert.equal(config.permission.bash, undefined);
  assert.equal(config.tools.edit, false);
  assert.equal(config.tools.bash, false);
  assert.equal(config.tools.task, false);
  assert.equal(config.permission.read, "allow");
  await readOnly.service.stop();
});

test("candidate generation denies mutating and broad-access permissions", async () => {
  const { service, spawns } = createHarness();

  await service.start({ cwd: process.cwd(), candidate: true });

  assert.deepEqual(spawns[0]?.args, ["serve", "--pure", "--hostname", "127.0.0.1", "--port", "41025"]);
  const config = JSON.parse(String(spawns[0]?.options.env.OPENCODE_CONFIG_CONTENT));
  assert.deepEqual(config.permission, { "*": "deny", StructuredOutput: "allow" });
  assert.equal(Object.values(config.tools).every((enabled) => enabled === false), true);
  assert.equal(spawns[0]?.options.env.OPENCODE_CONFIG_DIR, undefined);

  await service.stop();
});

test("a main-lane Agent injects a compact rename_task tool when a tool session is provided", async () => {
  const { service, spawns } = createHarness();
  const session = await openAgentToolSession({
    runtimeId: "opencode",
    context: { taskId: "task_test", runId: "run_test", agentId: "agent_test", lane: "main" },
    tools: [renameTaskTool(async (input) => input.title)],
  });
  try {
    await service.start({
      cwd: process.cwd(),
      toolSession: session,
    });

    const pluginDir = String(spawns[0]?.options.env.OPENCODE_CONFIG_DIR);
    assert.equal(pluginDir, session.adapters.opencodePluginDir);
    const config = JSON.parse(String(spawns[0]?.options.env.OPENCODE_CONFIG_CONTENT));
    assert.equal(config.permission.rename_task, "allow");
    const toolSource = readFileSync(path.join(pluginDir, "tools", "rename_task.js"), "utf8");
    assert.match(toolSource, /Rename this ctx task/);
    assert.match(toolSource, /Projects sidebar/);
    assert.doesNotMatch(toolSource, /You are working inside ctx Desktop/);

    await service.stop();
  } finally {
    await session.close();
  }
});

test("normalizes v2 text, tool, permission, reply, and idle events", async () => {
  const { service, emitted } = createHarness([
    { type: "server.connected", data: {} },
    {
      type: "session.next.text.delta",
      data: { sessionID: "s1", delta: "hello" },
    },
    {
      type: "session.next.tool.called",
      data: { sessionID: "s1", tool: "bash", title: "pwd" },
    },
    {
      type: "permission.v2.asked",
      data: {
        id: "p1",
        sessionID: "s1",
        action: "bash",
        resources: ["pwd"],
        metadata: { command: "pwd" },
      },
    },
    {
      type: "permission.v2.replied",
      data: { sessionID: "s1", requestID: "p1", reply: "once" },
    },
    { type: "session.idle", data: { sessionID: "s1" } },
  ]);

  await service.start({ cwd: process.cwd() });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    emitted.filter((event) => event.kind !== "server"),
    [
      { kind: "connected" },
      { kind: "text", sessionId: "s1", text: "hello", delta: "hello" },
      { kind: "tool", sessionId: "s1", tool: "bash", status: "running", title: "pwd" },
      {
        kind: "permission",
        request: {
          requestId: "p1",
          sessionId: "s1",
          action: "bash",
          resources: ["pwd"],
          metadata: { command: "pwd" },
        },
      },
      { kind: "permission-replied", sessionId: "s1", requestId: "p1", reply: "once" },
      { kind: "idle", sessionId: "s1" },
    ],
  );

  await service.stop();
});

test("parses session.error payloads instead of dumping raw JSON", async () => {
  const { service, emitted } = createHarness([
    {
      type: "session.error",
      data: {
        sessionID: "s1",
        error: { name: "MessageAbortedError", data: { message: "Aborted" } },
      },
    },
  ]);

  await service.start({ cwd: process.cwd() });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    emitted.filter((event) => event.kind === "error"),
    [{
      kind: "error",
      sessionId: "s1",
      message: "Aborted",
      runtimeError: { runtimeId: "opencode", category: "provider", message: "Aborted", retryable: false },
    }],
  );

  await service.stop();
});

test("parses question.asked events and replies through the pending request", async () => {
  const { service, client, emitted } = createHarness([
    {
      type: "question.v2.asked",
      data: {
        requestID: "q1",
        sessionID: "s1",
        questions: [{
          id: "runtime",
          header: "Runtime",
          question: "Which runtime should this use?",
          options: [{ label: "OpenCode", description: "Use OpenCode" }],
        }],
      },
    },
  ]);

  await service.start({ cwd: process.cwd() });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    emitted.filter((event) => event.kind === "question"),
    [{
      kind: "question",
      request: {
        requestId: "q1",
        sessionId: "s1",
        questions: [{
          id: "runtime",
          header: "Runtime",
          question: "Which runtime should this use?",
          options: [{ label: "OpenCode", description: "Use OpenCode" }],
        }],
        protocol: "v2",
      },
    }],
  );
  assert.equal(await service.respondQuestion("s1", "q1", { runtime: ["OpenCode"] }), true);
  assert.deepEqual(client.questionReplies, [{ requestId: "q1", answers: [["OpenCode"]], protocol: "v2" }]);

  await service.stop();
});

test("suppresses user message part echoes so injected prompts never render as assistant text", async () => {
  const { service, emitted } = createHarness([
    { type: "message.updated", data: { info: { id: "msg_user", role: "user", sessionID: "s1" } } },
    {
      type: "message.part.updated",
      data: { part: { type: "text", messageID: "msg_user", sessionID: "s1", text: "You are working on one ctx Desktop task." } },
    },
    {
      type: "message.part.updated",
      data: { part: { type: "tool", messageID: "msg_user", sessionID: "s1", tool: "read", state: { status: "completed" } } },
    },
    { type: "message.updated", data: { info: { id: "msg_assistant", role: "assistant", sessionID: "s1" } } },
    {
      type: "message.part.updated",
      data: { part: { type: "text", messageID: "msg_assistant", sessionID: "s1", text: "Working on it." } },
    },
  ]);

  await service.start({ cwd: process.cwd() });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    emitted.filter((event) => event.kind !== "server" && event.kind !== "raw"),
    [
      { kind: "text", sessionId: "s1", text: "Working on it." },
    ],
  );

  await service.stop();
});

test("surfaces assistant message errors so failed turns never look like silent success", async () => {
  const { service, emitted } = createHarness([
    { type: "message.updated", data: { sessionID: "s1", info: { id: "msg_assistant", role: "assistant", sessionID: "s1", error: { name: "APIError", data: { message: "unexpected status 503 Service Unavailable: 无可用渠道 (distributor)", isRetryable: true } } } } },
  ]);

  await service.start({ cwd: process.cwd() });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    emitted.filter((event) => event.kind === "error"),
    [{
      kind: "error",
      sessionId: "s1",
      message: "unexpected status 503 Service Unavailable: 无可用渠道 (distributor)",
      runtimeError: {
        runtimeId: "opencode",
        category: "transport",
        message: "unexpected status 503 Service Unavailable: 无可用渠道 (distributor)",
        retryable: true,
      },
    }],
  );

  await service.stop();
});

test("relays retry parts and session retry status as reconnect signals", async () => {
  const { service, emitted } = createHarness([
    {
      type: "message.part.updated",
      data: { part: { type: "retry", messageID: "msg_assistant", sessionID: "s1", attempt: 2, error: { name: "APIError", data: { message: "stream dropped", isRetryable: true } } } },
    },
    { type: "session.status", data: { sessionID: "s1", status: { type: "retry", attempt: 3, message: "Provider is reconnecting." } } },
    { type: "session.next.retried", data: { sessionID: "s1", attempt: 4, error: { name: "APIError", data: { message: "no available channel", isRetryable: true } } } },
  ]);

  await service.start({ cwd: process.cwd() });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    emitted.filter((event) => event.kind === "retrying"),
    [
      { kind: "retrying", sessionId: "s1", attempt: 2, message: "stream dropped" },
      { kind: "retrying", sessionId: "s1", attempt: 3, message: "Provider is reconnecting." },
      { kind: "retrying", sessionId: "s1", attempt: 4, message: "no available channel" },
    ],
  );

  await service.stop();
});

test("routes session prompts, permission replies, and aborts through the SDK port", async () => {
  const { service, client } = createHarness();
  client.listModels = async () => ({
    defaultModel: { providerId: "openai", modelId: "gpt-5" },
    models: [{
      providerId: "openai",
      providerName: "OpenAI",
      modelId: "gpt-5",
      modelName: "GPT-5",
      status: "active" as const,
      variants: ["low", "high"],
    }],
  });

  await service.start({
    cwd: process.cwd(),
    target: {
      runtimeId: "opencode",
      profileId: null,
      model: { providerId: "openai", modelId: "gpt-5" },
      reasoningEffort: "high",
    },
  });
  const sessionId = await service.createSession("M1 smoke");
  assert.deepEqual(await service.listModels(), {
    runtimeId: "opencode",
    profileId: null,
    models: [{
      runtimeId: "opencode",
      profileId: null,
      providerId: "openai",
      providerName: "OpenAI",
      modelId: "gpt-5",
      modelName: "GPT-5",
      status: "active",
      variants: ["low", "high"],
      reasoningEfforts: ["low", "high"],
      defaultReasoningEffort: null,
      isDefault: true,
    }],
  });
  await service.prompt(sessionId, "run pwd", "stay brief", { providerId: "openai", modelId: "gpt-5" });
  assert.equal(await service.promptText(sessionId, "final answer"), "final text");
  assert.deepEqual(
    await service.promptStructured(
      sessionId,
      "return status",
      { type: "object", properties: { ok: { type: "boolean" } } },
      "follow schema",
      { providerId: "openai", modelId: "gpt-5" },
    ),
    { ok: true },
  );
  assert.equal(await service.respondPermission(sessionId, "p1", "reject"), true);
  assert.equal(await service.abort(sessionId), true);

  assert.deepEqual(client.createdTitles, ["M1 smoke"]);
  assert.deepEqual(client.prompts, [{
    sessionId,
    prompt: "run pwd",
    system: "stay brief",
    model: { providerId: "openai", modelId: "gpt-5" },
    variant: "high",
  }]);
  assert.deepEqual(client.textPrompts, [{ sessionId, prompt: "final answer", variant: "high" }]);
  assert.deepEqual(client.structuredPrompts, [{
    sessionId,
    prompt: "return status",
    schema: { type: "object", properties: { ok: { type: "boolean" } } },
    system: "follow schema",
    model: { providerId: "openai", modelId: "gpt-5" },
    variant: "high",
  }]);
  assert.deepEqual(client.replies, [{ requestId: "p1", reply: "reject" }]);
  assert.deepEqual(client.aborts, [sessionId]);

  await service.stop();
});

test("marks the server crashed when the SSE event stream ends unexpectedly", async () => {
  const child = new FakeChild();
  const client = new FakeClient([], true);
  const emitted: OpenCodeServiceEvent[] = [];
  const service = new OpenCodeService({
    startupTimeoutMs: 500,
    shutdownTimeoutMs: 1,
    dependencies: {
      inspectInstallation: async () => compatibleInspection(),
      reservePort: async () => 41025,
      spawnServer: () => child,
      createClient: () => client,
      randomPassword: () => "test-password",
      now: () => Date.now(),
      delay: async () => undefined,
    },
  });
  service.subscribe((event) => emitted.push(event));

  await service.start({ cwd: process.cwd() });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(service.status, "crashed");
  assert.equal(emitted.some((event) => event.kind === "server" && event.status === "crashed" && event.detail?.includes("event stream")), true);

  await service.stop();
});

test("marks the server crashed when the SSE event iterator throws", async () => {
  const child = new FakeChild();
  const client = new FakeClient();
  client.subscribe = async () => ({
    stream: (async function* stream() {
      throw new Error("SSE stream read failed");
    })(),
  });
  const emitted: OpenCodeServiceEvent[] = [];
  const service = new OpenCodeService({
    startupTimeoutMs: 500,
    shutdownTimeoutMs: 1,
    dependencies: {
      inspectInstallation: async () => compatibleInspection(),
      reservePort: async () => 41025,
      spawnServer: () => child,
      createClient: () => client,
      randomPassword: () => "test-password",
      now: () => Date.now(),
      delay: async () => undefined,
    },
  });
  service.subscribe((event) => emitted.push(event));

  await service.start({ cwd: process.cwd() });
  await new Promise((resolve) => setImmediate(resolve));

  const crashes = emitted.filter(
    (event): event is Extract<OpenCodeServiceEvent, { kind: "server" }> =>
      event.kind === "server" && event.status === "crashed",
  );
  assert.equal(service.status, "crashed");
  assert.equal(crashes.length, 1);
  assert.equal(crashes[0]?.detail, "SSE stream read failed");

  await service.stop();
});

test("emits crashed status when the OpenCode server exits unexpectedly", async () => {
  const { service, child, emitted } = createHarness();

  await service.start({ cwd: process.cwd() });
  child.crash(23);

  assert.equal(service.status, "crashed");
  assert.equal(
    emitted.some(
      (event) => event.kind === "server" && event.status === "crashed" && event.detail?.includes("23"),
    ),
    true,
  );

  await service.stop();
});

test("cleans up a crashed server before starting again", async () => {
  const firstChild = new FakeChild();
  const secondChild = new FakeChild();
  const firstClient = new FakeClient();
  const secondClient = new FakeClient();
  let spawnCount = 0;
  let clientCount = 0;
  const service = new OpenCodeService({
    startupTimeoutMs: 500,
    shutdownTimeoutMs: 1,
    dependencies: {
      inspectInstallation: async () => compatibleInspection(),
      reservePort: async () => 41025 + spawnCount,
      spawnServer: () => {
        spawnCount += 1;
        return spawnCount === 1 ? firstChild : secondChild;
      },
      createClient: () => {
        clientCount += 1;
        return clientCount === 1 ? firstClient : secondClient;
      },
      randomPassword: () => "test-password",
      now: () => Date.now(),
      delay: async () => undefined,
    },
  });

  await service.start({ cwd: process.cwd() });
  firstChild.crash(1);
  assert.equal(service.status, "crashed");

  await service.start({ cwd: process.cwd() });

  assert.equal(firstClient.disposed, true);
  assert.equal(service.status, "running");
  assert.equal(spawnCount, 2);

  await service.stop();
});
