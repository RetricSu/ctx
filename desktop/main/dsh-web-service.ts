import { randomUUID } from "node:crypto";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promisify } from "node:util";
import type {
  ImageAttachmentInput,
  RuntimeDescriptor,
  RuntimeModelCatalog,
  RuntimeModelOption,
  RuntimeModelRef,
  TaskPermissionRequest,
  TaskQuestionRequest,
} from "../shared/ipc.js";
import {
  RuntimeStructuredOutputError,
  type AgentRuntimeEvent,
  type AgentRuntimePermissionReply,
  type AgentRuntimeService,
  type AgentRuntimeStartOptions,
  type AgentRuntimeStatus,
} from "./agent-runtime.js";
import { resolveRuntimeBinary, runtimeProcessEnvironment } from "./runtime-binary.js";
import { runtimeToolAdapters } from "./agent-tools.js";

const execFileAsync = promisify(execFile);
export const MINIMUM_DSH_VERSION = "0.1.1-rc.2";
const EXPECTED_DSH_VERSION = MINIMUM_DSH_VERSION;

const STARTUP_TIMEOUT_MS = 45_000;
const SHUTDOWN_GRACE_MS = 2_000;
const TOOL_ARGUMENTS_PREVIEW_CHARS = 500;

/**
 * Transport port for one booted `dsh web` host. The default implementation
 * speaks the /api contract (unary POST, /respond, and the two downlink-only
 * WebSocket streams); tests inject a fake.
 */
export interface DshHostClientPort {
  call(method: string, payload: unknown): Promise<unknown>;
  respond(rpcId: string, result: unknown): Promise<boolean>;
  openMux(handler: (frame: Record<string, unknown>, rpcId: string) => void, onClosed: (reason: string) => void): void;
  openHost(handler: (frame: Record<string, unknown>, rpcId: string) => void, onClosed: (reason: string) => void): void;
  close(): void;
}

export interface DshWebServiceDependencies {
  spawnHost: (
    binaryPath: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
  ) => ChildProcessWithoutNullStreams;
  createClient: (baseUrl: string) => DshHostClientPort;
}

export interface DshWebServiceOptions {
  binaryPath?: string;
  expectedVersion?: string;
  startupTimeoutMs?: number;
  dependencies?: Partial<DshWebServiceDependencies>;
}

interface PendingApproval {
  sessionId: string;
  approvalId: string;
}

interface PendingTurn {
  sessionId: string;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
}

/** Browser-carrier client for the dsh `/api` contract (loopback, non-browser posture). */
export class DshHostClient implements DshHostClientPort {
  private readonly sockets = new Set<WebSocket>();

  constructor(private readonly baseUrl: string) {}

  async call(method: string, payload: unknown): Promise<unknown> {
    const rpcId = randomUUID();
    const response = await fetch(`${this.baseUrl}/api/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "client-request", rpcId, method, payload }),
    });
    if (!response.ok) throw new Error(`DeepSeek Harness ${method} failed: HTTP ${response.status}.`);
    const body = await response.json() as { type?: string; rpcId?: string; result?: unknown };
    if (body.type !== "server-response" || body.rpcId !== rpcId) {
      throw new Error(`DeepSeek Harness ${method} returned a malformed response envelope.`);
    }
    return unwrapRpcResult(method, body.result);
  }

  async respond(rpcId: string, result: unknown): Promise<boolean> {
    const response = await fetch(`${this.baseUrl}/api/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "client-response", rpcId, result }),
    });
    if (!response.ok) return false;
    const body = await response.json() as { accepted?: boolean };
    return body.accepted === true;
  }

  openMux(
    handler: (frame: Record<string, unknown>, rpcId: string) => void,
    onClosed: (reason: string) => void,
  ): void {
    this.openStream("/api/events.mux", handler, onClosed);
  }

  openHost(
    handler: (frame: Record<string, unknown>, rpcId: string) => void,
    onClosed: (reason: string) => void,
  ): void {
    this.openStream("/api/events.host", handler, onClosed);
  }

  close(): void {
    for (const socket of this.sockets) {
      try {
        socket.close();
      } catch {
        // already closed
      }
    }
    this.sockets.clear();
  }

  private openStream(
    path: string,
    handler: (frame: Record<string, unknown>, rpcId: string) => void,
    onClosed: (reason: string) => void,
  ): void {
    const url = new URL(path, this.baseUrl);
    url.protocol = "ws:";
    const socket = new WebSocket(url);
    this.sockets.add(socket);
    let closedByUs = false;
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      let message: { type?: string; rpcId?: string; payload?: unknown };
      try {
        message = JSON.parse(event.data) as typeof message;
      } catch {
        return;
      }
      if (message?.type !== "server-request" || typeof message.rpcId !== "string" || !isRecord(message.payload)) return;
      handler(message.payload, message.rpcId);
    });
    socket.addEventListener("close", () => {
      this.sockets.delete(socket);
      if (!closedByUs) onClosed("stream closed");
    });
    socket.addEventListener("error", () => {
      this.sockets.delete(socket);
      if (!closedByUs) onClosed("stream error");
    });
    const originalClose = socket.close.bind(socket);
    socket.close = () => {
      closedByUs = true;
      originalClose();
    };
  }
}

export class DshWebService implements AgentRuntimeService {
  readonly runtimeId = "dsh" as const;
  private readonly binaryPath: string;
  private readonly expectedVersion: string;
  private readonly startupTimeoutMs: number;
  private readonly dependencies: DshWebServiceDependencies;
  private readonly listeners = new Set<(event: AgentRuntimeEvent) => void>();
  private child: ChildProcessWithoutNullStreams | null = null;
  private client: DshHostClientPort | null = null;
  private startOptions: AgentRuntimeStartOptions | null = null;
  private readonly knownSessions = new Set<string>();
  private activeSessionId: string | null = null;
  private readonly systemPromptBySession = new Map<string, string>();
  private readonly turnTextBySession = new Map<string, string>();
  private readonly chunkStepsBySession = new Map<string, Set<string>>();
  private readonly toolNameByCallId = new Map<string, string>();
  private readonly pendingApprovals = new Map<string, PendingApproval>();
  private readonly requestIdByApprovalId = new Map<string, string>();
  private readonly pendingQuestions = new Map<string, string>();
  private hostDefaultModel: { provider?: string; model?: string } = {};
  private pendingTurn: PendingTurn | null = null;
  private stopping = false;
  private _status: AgentRuntimeStatus = "stopped";

  constructor(options: DshWebServiceOptions = {}) {
    this.binaryPath = options.binaryPath ?? "dsh";
    this.expectedVersion = options.expectedVersion ?? EXPECTED_DSH_VERSION;
    this.startupTimeoutMs = options.startupTimeoutMs ?? STARTUP_TIMEOUT_MS;
    this.dependencies = {
      spawnHost: (binaryPath, args, spawnOptions) => spawn(binaryPath, args, {
        cwd: spawnOptions.cwd,
        env: spawnOptions.env,
        stdio: ["pipe", "pipe", "pipe"],
      }),
      createClient: (baseUrl) => new DshHostClient(baseUrl),
      ...options.dependencies,
    };
  }

  get status(): AgentRuntimeStatus {
    return this._status;
  }

  subscribe(listener: (event: AgentRuntimeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(options: AgentRuntimeStartOptions): Promise<void> {
    if (this._status !== "stopped" && this._status !== "crashed") {
      throw new Error(`DeepSeek Harness cannot start while ${this._status}.`);
    }
    if (options.target.runtimeId !== "dsh") {
      throw new Error(`DeepSeek Harness received a ${options.target.runtimeId} runtime target.`);
    }
    if (options.target.profileId) {
      throw new Error("DeepSeek Harness currently supports only its built-in web profile.");
    }
    const inspection = await inspectDshInstallation(this.binaryPath, this.expectedVersion);
    if (!inspection.compatible || !inspection.binaryPath) {
      throw new Error(inspection.issue ?? `DeepSeek Harness ${this.expectedVersion} or newer is required.`);
    }
    const processEnv = {
      ...await runtimeProcessEnvironment(inspection.binaryPath),
      DSH_PERMISSION_MODE: dshPermissionMode(options),
    };
    this.startOptions = options;
    this.stopping = false;
    this.setStatus("starting");

    try {
      const adapters = runtimeToolAdapters(options);
      const args = [
        "--profile", "web",
        ...(adapters ? ["--patch", adapters.dshPatchPath] : []),
        "--no-open", "--port", "0",
      ];
      const child = this.dependencies.spawnHost(inspection.binaryPath, args, { cwd: options.cwd, env: processEnv });
      this.child = child;
      const baseUrl = await this.waitForUrl(child);
      const client = this.dependencies.createClient(baseUrl);
      this.client = client;
      const description = await client.call("host.describe", {}) as { provider?: unknown; model?: unknown };
      this.hostDefaultModel = {
        ...(typeof description.provider === "string" ? { provider: description.provider } : {}),
        ...(typeof description.model === "string" ? { model: description.model } : {}),
      };
      client.openMux((frame, rpcId) => this.handleMuxFrame(frame, rpcId), (reason) => this.handleStreamClosed(reason));
      client.openHost((frame, rpcId) => this.handleHostFrame(frame, rpcId), (reason) => this.handleStreamClosed(reason));
      this.watchChild(child);
    } catch (error) {
      const message = errorMessage(error);
      await this.cleanupAfterFailedStart();
      this.setStatus("crashed", message);
      throw error;
    }

    this.setStatus("running");
    this.emit({ kind: "connected" });
  }

  async createSession(title: string): Promise<string> {
    const client = this.requireClient();
    const created = await client.call("session.create", {}) as { sessionId?: unknown };
    const sessionId = typeof created.sessionId === "string" ? created.sessionId : null;
    if (!sessionId) throw new Error("DeepSeek Harness session.create returned no session id.");
    const trimmed = title.trim();
    if (trimmed) {
      await client.call("session.rename", { sessionId, title: trimmed });
    }
    this.knownSessions.add(sessionId);
    this.activeSessionId = sessionId;
    return sessionId;
  }

  async listModels(): Promise<RuntimeModelCatalog> {
    const options = this.requireStartOptions();
    const client = this.requireClient();
    const catalog = await client.call("llm.models", {}) as { groups?: unknown };
    const models: RuntimeModelOption[] = [];
    const groups = Array.isArray(catalog.groups) ? catalog.groups : [];
    for (const group of groups) {
      if (!isRecord(group) || typeof group.id !== "string") continue;
      const entries = Array.isArray(group.models) ? group.models : [];
      for (const entry of entries) {
        if (!isRecord(entry) || typeof entry.id !== "string") continue;
        const reasoning = isRecord(entry.reasoning) ? entry.reasoning : null;
        const efforts = reasoning && Array.isArray(reasoning.efforts)
          ? reasoning.efforts.flatMap((effort) => isRecord(effort) && typeof effort.id === "string" ? [effort.id] : [])
          : [];
        models.push({
          runtimeId: "dsh",
          profileId: options.target.profileId,
          providerId: group.id,
          modelId: entry.id,
          providerName: typeof group.name === "string" ? group.name : group.id,
          modelName: typeof entry.name === "string" ? entry.name : entry.id,
          status: "active",
          variants: [],
          reasoningEfforts: efforts,
          defaultReasoningEffort: reasoning && typeof reasoning.defaultEffort === "string" ? reasoning.defaultEffort : null,
          isDefault: this.hostDefaultModel.provider === group.id && this.hostDefaultModel.model === entry.id,
        });
      }
    }
    return { runtimeId: "dsh", profileId: options.target.profileId, models };
  }

  async prompt(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    attachments: ImageAttachmentInput[] = [],
  ): Promise<void> {
    await this.sendPrompt(sessionId, prompt, system, model, attachments, "queue");
  }

  async promptText(sessionId: string, prompt: string, system?: string, model?: RuntimeModelRef): Promise<string> {
    if (this.pendingTurn) throw new Error("DeepSeek Harness is already running a promptText turn.");
    return new Promise<string>((resolve, reject) => {
      this.pendingTurn = { sessionId, resolve, reject };
      this.sendPrompt(sessionId, prompt, system, model, [], "queue").catch((error: unknown) => {
        if (this.pendingTurn?.sessionId === sessionId) this.pendingTurn = null;
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  async promptStructured(
    sessionId: string,
    prompt: string,
    schema: Record<string, unknown>,
    system?: string,
    model?: RuntimeModelRef,
  ): Promise<unknown> {
    const instructed = [
      prompt,
      "",
      "Respond with JSON only. Do not wrap it in markdown. Match this schema:",
      JSON.stringify(schema),
    ].join("\n");
    const text = await this.promptText(sessionId, instructed, system, model);
    try {
      return JSON.parse(stripJsonFence(text)) as unknown;
    } catch (error) {
      throw new RuntimeStructuredOutputError(`DeepSeek Harness returned invalid structured output: ${errorMessage(error)}`);
    }
  }

  async respondPermission(
    _sessionId: string,
    requestId: string,
    reply: AgentRuntimePermissionReply,
  ): Promise<boolean> {
    const client = this.requireClient();
    const pending = this.pendingApprovals.get(requestId);
    if (!pending) return false;
    const accepted = await client.respond(requestId, {
      ok: true,
      value: {
        sessionId: pending.sessionId,
        approvalId: pending.approvalId,
        outcome: reply === "once" ? "allowed-once" : "rejected",
      },
    });
    if (accepted) {
      this.pendingApprovals.delete(requestId);
      this.requestIdByApprovalId.delete(pending.approvalId);
      this.emit({ kind: "permission-replied", sessionId: pending.sessionId, requestId, reply });
    }
    return accepted;
  }

  async respondQuestion(
    _sessionId: string,
    requestId: string,
    answers: Record<string, string[]>,
    reject?: boolean,
  ): Promise<boolean> {
    const client = this.requireClient();
    const sessionId = this.pendingQuestions.get(requestId);
    if (!sessionId) return false;
    const result = reject
      ? { ok: false, error: { code: "cancelled", message: "The user dismissed the question.", details: {} } }
      : {
        ok: true,
        value: {
          sessionId,
          answer: {
            answers: Object.entries(answers).map(([id, selected]) => ({ id, selected })),
          },
        },
      };
    const accepted = await client.respond(requestId, result);
    if (accepted) {
      this.pendingQuestions.delete(requestId);
      this.emit({
        kind: "question-replied",
        sessionId,
        requestId,
        answers,
        ...(reject ? { rejected: true } : {}),
      });
    }
    return accepted;
  }

  async steer(
    sessionId: string,
    prompt: string,
    attachments: ImageAttachmentInput[] = [],
    model?: RuntimeModelRef,
  ): Promise<boolean> {
    try {
      await this.sendPrompt(sessionId, prompt, undefined, model, attachments, "steer");
      return true;
    } catch {
      return false;
    }
  }

  async resumeSession(sessionId: string): Promise<void> {
    const client = this.requireClient();
    const listed = await client.call("session.list", {}) as { items?: unknown };
    const items = Array.isArray(listed.items) ? listed.items : [];
    const found = items.some((item) => isRecord(item) && item.sessionId === sessionId);
    if (!found) throw new Error(`DeepSeek Harness session ${sessionId} was not found on the host.`);
    this.knownSessions.add(sessionId);
    this.activeSessionId = sessionId;
  }

  async abort(sessionId: string): Promise<boolean> {
    const client = this.requireClient();
    this.assertSession(sessionId);
    try {
      await client.call("session.cancel", { sessionId });
    } catch {
      return false;
    }
    this.failPendingTurn(new Error("DeepSeek Harness turn was aborted."));
    return true;
  }

  async stop(): Promise<void> {
    if (this._status === "stopped" && !this.child) return;
    this.setStatus("stopping");
    this.stopping = true;
    this.client?.close();
    await this.terminateChild();
    this.cleanupState();
    this.setStatus("stopped");
  }

  private async sendPrompt(
    sessionId: string,
    prompt: string,
    system: string | undefined,
    model: RuntimeModelRef | undefined,
    attachments: ImageAttachmentInput[],
    mode: "queue" | "steer",
  ): Promise<void> {
    const client = this.requireClient();
    this.assertSession(sessionId);
    const text = this.composePrompt(sessionId, prompt, system);
    if (model) await this.selectModel(sessionId, model);
    const content: Array<Record<string, unknown>> = [{ type: "text", text }];
    for (const attachment of attachments) {
      content.push({
        type: "image",
        mediaType: attachment.mimeType,
        data: Buffer.from(attachment.data).toString("base64"),
        name: attachment.name,
      });
    }
    const result = await client.call("session.prompt", { sessionId, mode, content }) as { accepted?: unknown };
    if (result.accepted !== true) throw new Error("DeepSeek Harness did not accept the prompt.");
    this.activeSessionId = sessionId;
  }

  private composePrompt(sessionId: string, prompt: string, system: string | undefined): string {
    const trimmed = system?.trim() ?? "";
    if (!trimmed) return prompt;
    const existing = this.systemPromptBySession.get(sessionId);
    if (existing && existing !== trimmed) {
      throw new Error("DeepSeek Harness cannot replace the system prompt inside one logical session.");
    }
    if (existing) return prompt;
    this.systemPromptBySession.set(sessionId, trimmed);
    return `${trimmed}\n\n${prompt}`;
  }

  private async selectModel(sessionId: string, model: RuntimeModelRef): Promise<void> {
    const client = this.requireClient();
    let provider = model.providerId;
    if (!provider) {
      const directory = await client.call("session.models", { sessionId }) as { current?: { provider?: unknown } };
      const current = typeof directory.current?.provider === "string" ? directory.current.provider : null;
      provider = current ?? this.hostDefaultModel.provider ?? null;
      if (!provider) throw new Error("DeepSeek Harness cannot resolve a provider for the requested model.");
    }
    const reasoningEffort = this.startOptions?.target.reasoningEffort ?? undefined;
    await client.call("session.selectModel", {
      sessionId,
      provider,
      model: model.modelId,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    });
  }

  private handleMuxFrame(frame: Record<string, unknown>, rpcId: string): void {
    const sessionId = typeof frame.sessionId === "string" ? frame.sessionId : undefined;
    switch (frame.type) {
      case "session/event": {
        if (!sessionId || !isRecord(frame.event)) return;
        this.handleSessionEvent(sessionId, frame.event);
        return;
      }
      case "approval/requested": {
        if (!sessionId || typeof frame.approvalId !== "string") return;
        const request: TaskPermissionRequest = {
          requestId: rpcId,
          sessionId,
          action: typeof frame.toolName === "string" ? frame.toolName : "unknown",
          resources: [],
          metadata: {
            approvalId: frame.approvalId,
            ...(typeof frame.callId === "string" ? { callId: frame.callId } : {}),
            ...(typeof frame.reason === "string" ? { reason: frame.reason } : {}),
          },
        };
        this.pendingApprovals.set(rpcId, { sessionId, approvalId: frame.approvalId });
        this.requestIdByApprovalId.set(frame.approvalId, rpcId);
        this.emit({ kind: "permission", request });
        return;
      }
      case "approval/resolved": {
        if (!sessionId || typeof frame.approvalId !== "string") return;
        const requestId = this.requestIdByApprovalId.get(frame.approvalId);
        this.pendingApprovals.delete(requestId ?? "");
        this.requestIdByApprovalId.delete(frame.approvalId);
        if (requestId) {
          this.emit({
            kind: "permission-replied",
            sessionId,
            requestId,
            reply: typeof frame.outcome === "string" ? frame.outcome : "unknown",
          });
        }
        return;
      }
      case "question/requested": {
        if (!sessionId || !Array.isArray(frame.questions)) return;
        const questions = frame.questions.flatMap((value, index) => normalizeQuestion(value, index));
        if (questions.length === 0) return;
        const request: TaskQuestionRequest = { requestId: rpcId, sessionId, questions };
        this.pendingQuestions.set(rpcId, sessionId);
        this.emit({ kind: "question", request });
        return;
      }
      case "question/resolved": {
        if (!sessionId || typeof frame.questionRpcId !== "string") return;
        this.pendingQuestions.delete(frame.questionRpcId);
        this.emit({
          kind: "question-replied",
          sessionId,
          requestId: frame.questionRpcId,
          answers: {},
          ...(frame.outcome === "cancelled" ? { rejected: true } : {}),
        });
        return;
      }
      case "stream/error": {
        const message = isRecord(frame.error) && typeof frame.error.message === "string"
          ? frame.error.message
          : "DeepSeek Harness event stream failed.";
        this.emit({ kind: "error", ...(sessionId ? { sessionId } : {}), message });
        this.failPendingTurn(new Error(message));
        return;
      }
      default:
        return;
    }
  }

  private handleSessionEvent(sessionId: string, event: Record<string, unknown>): void {
    const data = isRecord(event.data) ? event.data : {};
    switch (event.type) {
      case "turn/start": {
        this.turnTextBySession.set(sessionId, "");
        this.chunkStepsBySession.set(sessionId, new Set());
        this.emit({ kind: "session-status", sessionId, status: "running" });
        return;
      }
      case "assistant/chunk": {
        const chunk = isRecord(data.chunk) ? data.chunk : null;
        if (!chunk || chunk.type !== "text-delta" || typeof chunk.text !== "string" || !chunk.text) return;
        const stepKey = `${String(data.turn)}:${String(data.step)}`;
        this.chunkStepsBySession.get(sessionId)?.add(stepKey);
        const text = (this.turnTextBySession.get(sessionId) ?? "") + chunk.text;
        this.turnTextBySession.set(sessionId, text);
        this.emit({ kind: "text", sessionId, text, delta: chunk.text });
        return;
      }
      case "assistant/message": {
        const stepKey = `${String(data.turn)}:${String(data.step)}`;
        if (this.chunkStepsBySession.get(sessionId)?.has(stepKey)) return;
        const message = isRecord(data.message) ? data.message : null;
        const content = message && Array.isArray(message.content) ? message.content : [];
        const assembled = content
          .flatMap((block) => isRecord(block) && block.type === "text" && typeof block.text === "string" ? [block.text] : [])
          .join("");
        if (!assembled) return;
        const text = (this.turnTextBySession.get(sessionId) ?? "") + assembled;
        this.turnTextBySession.set(sessionId, text);
        this.emit({ kind: "text", sessionId, text, delta: assembled });
        return;
      }
      case "tool/call": {
        const callId = typeof data.callId === "string" ? data.callId : undefined;
        const tool = typeof data.name === "string" ? data.name : "tool";
        if (callId) this.toolNameByCallId.set(callId, tool);
        this.emit({
          kind: "tool",
          sessionId,
          tool,
          status: "running",
          ...(callId ? { callId } : {}),
          ...(typeof data.arguments === "string" && data.arguments
            ? { detail: data.arguments.slice(0, TOOL_ARGUMENTS_PREVIEW_CHARS) }
            : {}),
        });
        return;
      }
      case "tool/result": {
        const message = isRecord(data.message) ? data.message : {};
        const source = isRecord(message.source) ? message.source : {};
        const resultBlock = Array.isArray(message.content)
          ? message.content.find((block) => isRecord(block) && block.type === "tool-result")
          : undefined;
        const callId = typeof source.callId === "string"
          ? source.callId
          : isRecord(resultBlock) && typeof resultBlock.toolCallId === "string"
            ? resultBlock.toolCallId
            : undefined;
        const tool = (callId && this.toolNameByCallId.get(callId)) || "tool";
        this.emit({
          kind: "tool",
          sessionId,
          tool,
          status: isRecord(data.error) || (isRecord(resultBlock) && resultBlock.isError === true) ? "error" : "completed",
          ...(callId ? { callId } : {}),
        });
        return;
      }
      case "turn/end": {
        const text = this.turnTextBySession.get(sessionId) ?? "";
        this.emit({ kind: "idle", sessionId });
        if (this.pendingTurn?.sessionId === sessionId) {
          const waiter = this.pendingTurn;
          this.pendingTurn = null;
          waiter.resolve(text);
        }
        return;
      }
      default:
        return;
    }
  }

  private handleHostFrame(frame: Record<string, unknown>, _rpcId: string): void {
    const sessionId = typeof frame.sessionId === "string" ? frame.sessionId : undefined;
    switch (frame.type) {
      case "host/session-status": {
        if (!sessionId || frame.running !== true) return;
        this.emit({ kind: "session-status", sessionId, status: "running" });
        return;
      }
      case "host/agent-error": {
        const message = typeof frame.message === "string" ? frame.message : "DeepSeek Harness agent failed.";
        this.emit({ kind: "error", ...(sessionId ? { sessionId } : {}), message });
        if (sessionId) this.failPendingTurn(new Error(message));
        return;
      }
      default:
        return;
    }
  }

  private handleStreamClosed(reason: string): void {
    if (this.stopping || this._status !== "running") return;
    this.emit({ kind: "error", message: `DeepSeek Harness event ${reason}.` });
    this.failPendingTurn(new Error(`DeepSeek Harness event ${reason}.`));
  }

  private failPendingTurn(error: Error): void {
    const waiter = this.pendingTurn;
    this.pendingTurn = null;
    waiter?.reject(error);
  }

  private waitForUrl(child: ChildProcessWithoutNullStreams): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let output = "";
      let settled = false;
      const timer = setTimeout(() => {
        finish(new Error(`DeepSeek Harness web host did not report its URL within ${this.startupTimeoutMs}ms.`));
      }, this.startupTimeoutMs);
      const finish = (error: Error | null, url?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else if (url) resolve(url);
      };
      const onData = (chunk: string) => {
        output += chunk;
        const match = output.match(/https?:\/\/127\.0\.0\.1:\d+/);
        if (match) finish(null, match[0]);
      };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.once("error", (error) => finish(error));
      child.once("close", (code, signal) => {
        const reason = signal ?? code ?? "unknown";
        const summary = summarizeHostOutput(output);
        finish(new Error(
          summary
            ? `DeepSeek Harness web host exited before serving (${reason}): ${summary}`
            : `DeepSeek Harness web host exited before serving (${reason}).`,
        ));
      });
    });
  }

  private watchChild(child: ChildProcessWithoutNullStreams): void {
    child.once("close", (code, signal) => {
      if (this.child === child) this.child = null;
      if (this.stopping) return;
      const message = `DeepSeek Harness web host exited unexpectedly (${signal ?? code ?? "unknown"}).`;
      this.emit({ kind: "error", message });
      this.failPendingTurn(new Error(message));
      this.setStatus("crashed");
    });
    child.once("error", () => undefined);
  }

  private async terminateChild(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
    child.kill("SIGTERM");
    const graceful = await Promise.race([
      exited.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), SHUTDOWN_GRACE_MS)),
    ]);
    if (!graceful && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited.catch(() => undefined);
  }

  private async cleanupAfterFailedStart(): Promise<void> {
    this.client?.close();
    await this.terminateChild();
    this.cleanupState();
  }

  private cleanupState(): void {
    this.client = null;
    this.startOptions = null;
    this.knownSessions.clear();
    this.activeSessionId = null;
    this.systemPromptBySession.clear();
    this.turnTextBySession.clear();
    this.chunkStepsBySession.clear();
    this.toolNameByCallId.clear();
    this.pendingApprovals.clear();
    this.requestIdByApprovalId.clear();
    this.pendingQuestions.clear();
    this.hostDefaultModel = {};
    this.failPendingTurn(new Error("DeepSeek Harness stopped."));
    this.stopping = false;
  }

  private assertSession(sessionId: string): void {
    this.requireStartOptions();
    if (!this.knownSessions.has(sessionId)) {
      throw new Error("DeepSeek Harness session does not match the active service.");
    }
  }

  private requireClient(): DshHostClientPort {
    this.requireStartOptions();
    if (!this.client) throw new Error("DeepSeek Harness is not ready.");
    return this.client;
  }

  private requireStartOptions(): AgentRuntimeStartOptions {
    if (this._status !== "running" || !this.startOptions) throw new Error("DeepSeek Harness is not ready.");
    return this.startOptions;
  }

  private setStatus(status: AgentRuntimeStatus, detail?: string): void {
    this._status = status;
    this.emit({ kind: "server", status, ...(detail ? { detail } : {}) });
  }

  private emit(event: AgentRuntimeEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

export async function inspectDshInstallation(
  binaryPath = "dsh",
  expectedVersion = EXPECTED_DSH_VERSION,
): Promise<RuntimeDescriptor> {
  let resolvedPath: string | null = null;
  try {
    const resolved = await resolveRuntimeBinary(binaryPath);
    resolvedPath = resolved.binaryPath;
    const result = await execFileAsync(resolvedPath, ["--version"], {
      encoding: "utf8",
      env: resolved.env,
    });
    const version = parseDshVersion(result.stdout.trim() || result.stderr.trim());
    const compatible = version !== null && compareSemanticVersions(version, expectedVersion) >= 0;
    return {
      id: "dsh",
      label: "DeepSeek Harness",
      installed: true,
      compatible,
      expectedVersion,
      binaryPath: resolvedPath,
      version,
      issue: compatible ? null : `DeepSeek Harness ${expectedVersion} or newer is required; found ${version ?? "an unknown version"}.`,
      profiles: [{ id: "", label: "Web", isDefault: true }],
      supportsConversationResume: true,
    };
  } catch (error) {
    return {
      id: "dsh",
      label: "DeepSeek Harness",
      installed: false,
      compatible: false,
      expectedVersion,
      binaryPath: resolvedPath,
      version: null,
      issue: errorMessage(error),
      profiles: [],
      supportsConversationResume: false,
    };
  }
}

function dshPermissionMode(options: AgentRuntimeStartOptions): "read-only" | "workspace-write" | "danger-full-access" {
  if (options.mode === "candidate" || options.workspaceMode === "read_only" || options.mode === "review" || options.mode === "test") {
    return "read-only";
  }
  return options.accessMode === "full" ? "danger-full-access" : "workspace-write";
}

function unwrapRpcResult(method: string, result: unknown): unknown {
  if (!isRecord(result) || typeof result.ok !== "boolean") {
    throw new Error(`DeepSeek Harness ${method} returned a malformed result.`);
  }
  if (result.ok) return (result as { value?: unknown }).value;
  const error = (result as { error?: unknown }).error;
  const message = isRecord(error) && typeof error.message === "string" ? error.message : `DeepSeek Harness ${method} was rejected.`;
  throw new Error(message);
}

function normalizeQuestion(value: unknown, index: number): TaskQuestionRequest["questions"] {
  if (!isRecord(value)) return [];
  const question = typeof value.question === "string" ? value.question : "";
  if (!question) return [];
  const options = Array.isArray(value.options)
    ? value.options.flatMap((option) => {
      if (!isRecord(option) || typeof option.label !== "string") return [];
      return [{
        label: option.label,
        description: typeof option.description === "string" ? option.description : "",
      }];
    })
    : [];
  return [{
    id: typeof value.id === "string" ? value.id : `q${index + 1}`,
    header: typeof value.header === "string" ? value.header : "",
    question,
    options,
    ...(value.multiSelect === true ? { multiple: true } : {}),
  }];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match?.[1]?.trim() ?? trimmed;
}

function parseDshVersion(output: string): string | null {
  const match = output.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  return match?.[1] ?? null;
}

function compareSemanticVersions(left: string, right: string): number {
  const leftVersion = parseSemanticVersion(left);
  const rightVersion = parseSemanticVersion(right);
  if (!leftVersion || !rightVersion) return -1;
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftVersion.core[index] ?? 0) - (rightVersion.core[index] ?? 0);
    if (difference !== 0) return difference;
  }
  if (!leftVersion.prerelease && !rightVersion.prerelease) return 0;
  if (!leftVersion.prerelease) return 1;
  if (!rightVersion.prerelease) return -1;
  const length = Math.max(leftVersion.prerelease.length, rightVersion.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const leftIdentifier = leftVersion.prerelease[index];
    const rightIdentifier = rightVersion.prerelease[index];
    if (leftIdentifier === undefined) return -1;
    if (rightIdentifier === undefined) return 1;
    if (leftIdentifier === rightIdentifier) continue;
    const leftNumber = /^\d+$/.test(leftIdentifier) ? Number(leftIdentifier) : null;
    const rightNumber = /^\d+$/.test(rightIdentifier) ? Number(rightIdentifier) : null;
    if (leftNumber !== null && rightNumber !== null) return leftNumber - rightNumber;
    if (leftNumber !== null) return -1;
    if (rightNumber !== null) return 1;
    return leftIdentifier.localeCompare(rightIdentifier);
  }
  return 0;
}

function parseSemanticVersion(version: string): { core: [number, number, number]; prerelease: string[] | null } | null {
  const match = version.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4]?.split(".") ?? null,
  };
}

function summarizeHostOutput(output: string): string {
  const compact = output.replace(/\s+/g, " ").trim();
  if (!compact) return "";
  const index = compact.indexOf("Error: ");
  return (index >= 0 ? compact.slice(index) : compact).slice(0, 800);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
