import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { parse } from "smol-toml";
import type {
  ImageAttachmentInput,
  RuntimeDescriptor,
  RuntimeModelCatalog,
  RuntimeModelOption,
  RuntimeModelRef,
  RuntimeTarget,
  RuntimeError,
  TaskPermissionRequest,
  TaskQuestion,
  TaskQuestionRequest,
} from "../shared/ipc.js";
import {
  AgentRuntimeError,
  RuntimeStructuredOutputError,
  type AgentRuntimeEvent,
  type AgentRuntimePermissionReply,
  type AgentRuntimeService,
  type AgentRuntimeStartOptions,
  type AgentRuntimeStatus,
} from "./agent-runtime.js";
import { resolveRuntimeBinary, runtimeProcessEnvironment } from "./runtime-binary.js";
import { runtimeToolAdapters } from "./agent-tools.js";
import type { AgentToolMcpServer } from "./agent-tool-adapters.js";
import { isTransportFailure } from "../shared/transport.js";

const execFileAsync = promisify(execFile);
export const MINIMUM_CODEX_VERSION = "0.149.0";
// Kept for callers that still use the shared RuntimeInspection field name.
export const EXPECTED_CODEX_VERSION = MINIMUM_CODEX_VERSION;

interface JsonRpcResponse {
  id: number | string;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

interface JsonRpcNotification {
  method: string;
  params?: unknown;
}

interface JsonRpcServerRequest extends JsonRpcNotification {
  id: number | string;
}

interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
}

interface PendingApproval {
  rpcId: number | string;
  method: string;
  sessionId: string;
  params: Record<string, unknown>;
}

interface PendingQuestion {
  rpcId: number | string;
  sessionId: string;
  questions: TaskQuestion[];
}

interface SynchronousTurn {
  sessionId: string;
  text: string;
  resolve(value: string): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
}

interface ThreadStartResult {
  thread: { id: string };
}

interface TurnStartResult {
  turn: { id: string };
}

export interface CodexCliServiceOptions {
  binaryPath?: string;
  expectedVersion?: string;
  requestTimeoutMs?: number;
  turnTimeoutMs?: number;
}

export class CodexCliService implements AgentRuntimeService {
  readonly runtimeId = "codex" as const;
  private readonly binaryPath: string;
  private readonly expectedVersion: string;
  private readonly requestTimeoutMs: number;
  private readonly turnTimeoutMs: number;
  private readonly listeners = new Set<(event: AgentRuntimeEvent) => void>();
  private readonly pending = new Map<number, PendingRequest>();
  private readonly approvals = new Map<string, PendingApproval>();
  private readonly questions = new Map<string, PendingQuestion>();
  private readonly synchronousTurns = new Map<string, SynchronousTurn>();
  private readonly activeTurns = new Map<string, string>();
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = "";
  private stderrTail = "";
  private requestId = 0;
  private startOptions: AgentRuntimeStartOptions | null = null;
  private profileConfig: Record<string, unknown> = {};
  private stopping = false;
  private _status: AgentRuntimeStatus = "stopped";

  constructor(options: CodexCliServiceOptions = {}) {
    this.binaryPath = options.binaryPath ?? "codex";
    this.expectedVersion = options.expectedVersion ?? EXPECTED_CODEX_VERSION;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.turnTimeoutMs = options.turnTimeoutMs ?? 600_000;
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
      throw new Error(`Codex app-server cannot start while ${this._status}.`);
    }
    if (options.target.runtimeId !== "codex") {
      throw new Error(`Codex received a ${options.target.runtimeId} runtime target.`);
    }
    const inspection = options.installation ?? await inspectCodexInstallation(this.binaryPath, this.expectedVersion);
    if (!inspection.compatible || !inspection.binaryPath) {
      throw new Error(inspection.issue ?? `Codex CLI ${this.expectedVersion} or newer is required.`);
    }
    this.profileConfig = await readCodexProfileConfig(options.target.profileId);
    this.startOptions = options;
    this.stopping = false;
    this.setStatus("starting");
    const child = spawn(inspection.binaryPath, ["app-server", "--listen", "stdio://"], {
      cwd: options.cwd,
      env: await runtimeProcessEnvironment(inspection.binaryPath),
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.consumeStdout(chunk));
    child.stderr.on("data", (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-8_000);
    });
    child.once("error", (error) => this.handleCrash(error.message));
    child.once("exit", (code, signal) => {
      if (!this.stopping && this._status !== "stopped") {
        this.handleCrash(`Codex app-server exited (${signal ?? code ?? "unknown"}).`);
      }
    });

    try {
      await this.request("initialize", {
        clientInfo: { name: "ctx", title: "Ctx Desktop", version: "0.1.0" },
        capabilities: {
          experimentalApi: true,
          requestAttestation: false,
          // Declare form-elicitation support so Codex forwards MCP elicitation
          // requests (e.g. the bundled computer-use plugin's per-app approval)
          // to ctx instead of declining them at the protocol level.
          extensions: { "openai/elicitation": { form: {} } },
        },
      });
      this.notify("initialized");
      this.setStatus("running");
      this.emit({ kind: "connected" });
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async createSession(title: string): Promise<string> {
    const options = this.requireStartOptions();
    const config = mergeTargetConfig(this.profileConfig, options.target, mcpServersFor(options), browserUseEnabledFor(options));
    const access = codexAccess(options);
    const model = options.target.model;
    const result = await this.request("thread/start", {
      cwd: options.cwd,
      runtimeWorkspaceRoots: [options.cwd],
      approvalPolicy: access.approvalPolicy,
      approvalsReviewer: access.approvalsReviewer,
      sandbox: access.sandbox,
      config,
      ...(model ? { model: model.modelId } : {}),
      ...(model?.providerId ? { modelProvider: model.providerId } : {}),
      ephemeral: options.candidate === true,
    }) as ThreadStartResult;
    const sessionId = result.thread.id;
    await this.request("thread/name/set", { threadId: sessionId, name: title.slice(0, 120) }).catch(() => undefined);
    return sessionId;
  }

  async resumeSession(sessionId: string): Promise<void> {
    const options = this.requireStartOptions();
    const config = mergeTargetConfig(this.profileConfig, options.target, mcpServersFor(options), browserUseEnabledFor(options));
    const access = codexAccess(options);
    const model = options.target.model;
    await this.request("thread/resume", {
      threadId: sessionId,
      cwd: options.cwd,
      runtimeWorkspaceRoots: [options.cwd],
      approvalPolicy: access.approvalPolicy,
      approvalsReviewer: access.approvalsReviewer,
      sandbox: access.sandbox,
      config,
      ...(model ? { model: model.modelId } : {}),
      ...(model?.providerId ? { modelProvider: model.providerId } : {}),
    });
  }

  async listModels(): Promise<RuntimeModelCatalog> {
    const options = this.requireStartOptions();
    const response = await this.request("model/list", { limit: 100, includeHidden: false }) as {
      data?: unknown[];
    };
    const profileModel = stringField(this.profileConfig, "model");
    const providerId = stringField(this.profileConfig, "model_provider");
    const profileEffort = stringField(this.profileConfig, "model_reasoning_effort");
    const models = (response.data ?? []).flatMap((value): RuntimeModelOption[] => {
      if (!isRecord(value)) return [];
      const modelId = stringValue(value.model) ?? stringValue(value.id);
      if (!modelId) return [];
      const efforts = Array.isArray(value.supportedReasoningEfforts)
        ? value.supportedReasoningEfforts.flatMap((entry) => isRecord(entry) && typeof entry.reasoningEffort === "string" ? [entry.reasoningEffort] : [])
        : [];
      return [{
        runtimeId: "codex",
        profileId: options.target.profileId,
        providerId,
        modelId,
        providerName: providerId,
        modelName: stringValue(value.displayName) ?? modelId,
        status: value.hidden === true ? "deprecated" : "active",
        variants: [],
        reasoningEfforts: efforts,
        defaultReasoningEffort: stringValue(value.defaultReasoningEffort) ?? profileEffort,
        isDefault: value.isDefault === true || modelId === profileModel,
      }];
    });
    if (profileModel && !models.some((model) => model.modelId === profileModel)) {
      models.unshift({
        runtimeId: "codex",
        profileId: options.target.profileId,
        providerId,
        modelId: profileModel,
        providerName: providerId,
        modelName: profileModel,
        status: "active",
        variants: [],
        reasoningEfforts: profileEffort ? [profileEffort] : [],
        defaultReasoningEffort: profileEffort,
        isDefault: true,
      });
    }
    return { runtimeId: "codex", profileId: options.target.profileId, models };
  }

  async prompt(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    attachments: ImageAttachmentInput[] = [],
  ): Promise<void> {
    await this.startTurn(sessionId, prompt, system, model, undefined, attachments);
  }

  async promptText(sessionId: string, prompt: string, system?: string, model?: RuntimeModelRef): Promise<string> {
    const turnId = await this.startTurn(sessionId, prompt, system, model);
    return this.waitForTurn(sessionId, turnId);
  }

  async promptStructured(
    sessionId: string,
    prompt: string,
    schema: Record<string, unknown>,
    system?: string,
    model?: RuntimeModelRef,
  ): Promise<unknown> {
    const turnId = await this.startTurn(sessionId, prompt, system, model, schema);
    const text = await this.waitForTurn(sessionId, turnId);
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      throw new RuntimeStructuredOutputError(`Codex returned invalid structured output: ${errorMessage(error)}`);
    }
  }

  async respondPermission(
    sessionId: string,
    requestId: string,
    reply: AgentRuntimePermissionReply,
  ): Promise<boolean> {
    const approval = this.approvals.get(requestId);
    if (!approval || approval.sessionId !== sessionId) return false;
    this.approvals.delete(requestId);
    const result = approvalResponse(approval, reply);
    this.write({ id: approval.rpcId, result });
    this.emit({ kind: "permission-replied", sessionId, requestId, reply });
    return true;
  }

  async respondQuestion(
    sessionId: string,
    requestId: string,
    answers: Record<string, string[]>,
    reject = false,
  ): Promise<boolean> {
    const question = this.questions.get(requestId);
    if (!question || question.sessionId !== sessionId) return false;
    this.questions.delete(requestId);
    const response = reject
      ? { answers: Object.fromEntries(question.questions.map((item) => [item.id, { answers: [] }])) }
      : { answers: Object.fromEntries(question.questions.map((item) => [item.id, { answers: answers[item.id] ?? [] }])) };
    this.write({ id: question.rpcId, result: response });
    this.emit({ kind: "question-replied", sessionId, requestId, answers, ...(reject ? { rejected: true } : {}) });
    return true;
  }

  async steer(
    sessionId: string,
    prompt: string,
    attachments: ImageAttachmentInput[] = [],
    model?: RuntimeModelRef,
  ): Promise<boolean> {
    const turnId = this.activeTurns.get(sessionId);
    if (!turnId) return false;
    await this.request("turn/steer", {
      threadId: sessionId,
      expectedTurnId: turnId,
      input: [
        { type: "text", text: prompt, text_elements: [] },
        ...attachments.map((attachment) => ({ type: "image", url: imageDataUrl(attachment) })),
      ],
    });
    return true;
  }

  async abort(sessionId: string): Promise<boolean> {
    const turnId = this.activeTurns.get(sessionId);
    if (!turnId) return false;
    await this.request("turn/interrupt", { threadId: sessionId, turnId });
    return true;
  }

  async stop(): Promise<void> {
    if (this._status === "stopped" && !this.child) return;
    this.stopping = true;
    this.setStatus("stopping");
    const child = this.child;
    this.child = null;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Codex app-server stopped before the request completed."));
    }
    this.pending.clear();
    for (const turn of this.synchronousTurns.values()) {
      clearTimeout(turn.timeout);
      turn.reject(new Error("Codex app-server stopped before the turn completed."));
    }
    this.synchronousTurns.clear();
    this.activeTurns.clear();
    this.approvals.clear();
    this.questions.clear();
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGTERM");
      const graceful = await Promise.race([
        exited.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2_000)),
      ]);
      if (!graceful && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    this.startOptions = null;
    this.profileConfig = {};
    this.stdoutBuffer = "";
    this.stopping = false;
    this.setStatus("stopped");
  }

  private async startTurn(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    outputSchema?: Record<string, unknown>,
    attachments: ImageAttachmentInput[] = [],
  ): Promise<string> {
    const options = this.requireStartOptions();
    const selectedModel = model ?? options.target.model ?? undefined;
    const text = system?.trim() ? `${system.trim()}\n\n${prompt}` : prompt;
    const result = await this.request("turn/start", {
      threadId: sessionId,
      input: [
        { type: "text", text, text_elements: [] },
        ...attachments.map((attachment) => ({
          type: "image",
          url: imageDataUrl(attachment),
        })),
      ],
      ...(selectedModel ? { model: selectedModel.modelId } : {}),
      ...(options.target.reasoningEffort ? { effort: options.target.reasoningEffort } : {}),
      ...(outputSchema ? { outputSchema } : {}),
    }) as TurnStartResult;
    this.activeTurns.set(sessionId, result.turn.id);
    return result.turn.id;
  }

  private waitForTurn(sessionId: string, turnId: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.synchronousTurns.delete(turnId);
        reject(new Error(`Codex turn exceeded ${Math.round(this.turnTimeoutMs / 1_000)} seconds.`));
      }, this.turnTimeoutMs);
      timeout.unref();
      this.synchronousTurns.set(turnId, { sessionId, text: "", resolve, reject, timeout });
    });
  }

  private request(method: string, params?: unknown): Promise<unknown> {
    this.requireChild();
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex ${method} request timed out.`));
      }, this.requestTimeoutMs);
      timeout.unref();
      this.pending.set(id, { resolve, reject, timeout });
      this.write({ method, id, ...(params === undefined ? {} : { params }) });
    });
  }

  private notify(method: string, params?: unknown): void {
    this.write({ method, ...(params === undefined ? {} : { params }) });
  }

  private write(message: Record<string, unknown>): void {
    const child = this.requireChild();
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private consumeStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    for (;;) {
      const newline = this.stdoutBuffer.indexOf("\n");
      if (newline < 0) return;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (!line) continue;
      try {
        this.handleMessage(JSON.parse(line) as unknown);
      } catch {
        this.stderrTail = `${this.stderrTail}\n${line}`.slice(-8_000);
      }
    }
  }

  private handleMessage(value: unknown): void {
    if (!isRecord(value)) return;
    if ((typeof value.id === "number" || typeof value.id === "string") && typeof value.method !== "string") {
      this.handleResponse(value as unknown as JsonRpcResponse);
      return;
    }
    if (typeof value.method !== "string") return;
    if (typeof value.id === "number" || typeof value.id === "string") {
      this.handleServerRequest(value as unknown as JsonRpcServerRequest);
      return;
    }
    this.handleNotification(value as unknown as JsonRpcNotification);
  }

  private handleResponse(response: JsonRpcResponse): void {
    if (typeof response.id !== "number") return;
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.pending.delete(response.id);
    clearTimeout(pending.timeout);
    if (response.error) {
      pending.reject(new Error(response.error.message ?? `Codex request ${response.id} failed.`));
    } else {
      pending.resolve(response.result);
    }
  }

  private handleServerRequest(request: JsonRpcServerRequest): void {
    const params = isRecord(request.params) ? request.params : {};
    const sessionId = stringValue(params.threadId) ?? "unknown";
    if (request.method === "item/commandExecution/requestApproval"
      || request.method === "item/fileChange/requestApproval"
      || request.method === "item/permissions/requestApproval") {
      const requestId = `codex:${String(request.id)}`;
      this.approvals.set(requestId, { rpcId: request.id, method: request.method, sessionId, params });
      this.emit({ kind: "permission", request: permissionRequest(requestId, sessionId, request.method, params) });
      return;
    }
    if (request.method === "mcpServer/elicitation/request") {
      this.handleElicitationRequest(request.id, sessionId, params);
      return;
    }
    if (request.method === "item/tool/requestUserInput") {
      const requestId = `codex:${String(request.id)}`;
      const questions = Array.isArray(params.questions)
        ? params.questions.flatMap((value, index) => normalizeCodexQuestion(value, index))
        : [];
      if (!questions.length) {
        this.write({ id: request.id, result: { answers: {} } });
        this.emit({ kind: "error", sessionId, message: "Codex requested an invalid user-input question." });
        return;
      }
      this.questions.set(requestId, { rpcId: request.id, sessionId, questions });
      const questionRequest: TaskQuestionRequest = {
        requestId,
        sessionId,
        questions,
      };
      this.emit({ kind: "question", request: questionRequest });
      return;
    }
    this.write({ id: request.id, error: { code: -32601, message: `Ctx does not implement ${request.method}.` } });
  }

  /**
   * Codex forwards MCP elicitation requests here (e.g. the bundled computer-use
   * plugin asking "Allow Computer Use to use \"SomeApp\"?"). Message-only form
   * elicitations become a regular ctx permission prompt; anything ctx cannot
   * answer (URL flows, user verification, forms with input fields) is canceled
   * with an explanatory error event instead of failing opaquely downstream.
   */
  private handleElicitationRequest(
    rpcId: number | string,
    sessionId: string,
    params: Record<string, unknown>,
  ): void {
    const mode = stringValue(params.mode);
    const message = stringValue(params.message);
    const schemaProperties = isRecord(params.requestedSchema) && isRecord(params.requestedSchema.properties)
      ? params.requestedSchema.properties
      : {};
    const messageOnlyForm = (mode === "form" || mode === "openai/form" || mode === "openaiForm")
      && Boolean(message)
      && Object.keys(schemaProperties).length === 0;
    if (messageOnlyForm) {
      const requestId = `codex:${String(rpcId)}`;
      this.approvals.set(requestId, { rpcId, method: "mcpServer/elicitation/request", sessionId, params });
      this.emit({ kind: "permission", request: permissionRequest(requestId, sessionId, "mcpServer/elicitation/request", params) });
      return;
    }
    const reason = mode === "url"
      ? "URL elicitation is not supported by ctx"
      : mode === "userVerification" || mode === "openai/userVerification"
        ? "user verification elicitation is not supported by ctx"
        : message
          ? "elicitation forms with input fields are not supported by ctx yet"
          : `unsupported elicitation mode '${mode ?? "unknown"}'`;
    // Hand the cancellation back to Codex without a ctx event: the declined
    // tool call returns to the Agent, which relays the reason in its reply.
    this.write({ id: rpcId, result: { action: "cancel", content: null, _meta: null } });
  }

  /**
   * Codex resolves outstanding server requests itself when a turn completes or
   * is interrupted. Drop matching pending prompts so the UI never keeps a
   * zombie approval card, and record an explicit cancellation.
   */
  private handleServerRequestResolved(
    sessionId: string | undefined,
    params: Record<string, unknown>,
  ): void {
    const rpcId = params.requestId;
    if (rpcId === undefined || rpcId === null || !sessionId) return;
    for (const [requestId, approval] of this.approvals) {
      if (approval.rpcId !== rpcId || approval.sessionId !== sessionId) continue;
      this.approvals.delete(requestId);
      this.emit({ kind: "permission-replied", sessionId, requestId, reply: "cancelled" });
    }
    for (const [requestId, question] of this.questions) {
      if (question.rpcId !== rpcId || question.sessionId !== sessionId) continue;
      this.questions.delete(requestId);
      this.emit({ kind: "question-replied", sessionId, requestId, answers: {}, rejected: true });
    }
  }

  private handleNotification(notification: JsonRpcNotification): void {
    const params = isRecord(notification.params) ? notification.params : {};
    const sessionId = stringValue(params.threadId);
    if (notification.method === "serverRequest/resolved") {
      this.handleServerRequestResolved(sessionId, params);
      return;
    }
    const turnId = stringValue(params.turnId) ?? (isRecord(params.turn) ? stringValue(params.turn.id) : undefined);
    if (notification.method === "item/agentMessage/delta" && sessionId && turnId) {
      const delta = stringValue(params.delta) ?? "";
      const synchronous = this.synchronousTurns.get(turnId);
      if (synchronous) synchronous.text += delta;
      this.emit({ kind: "text", sessionId, text: delta, delta });
      return;
    }
    if ((notification.method === "item/started" || notification.method === "item/completed") && sessionId) {
      const item = isRecord(params.item) ? params.item : {};
      const mapped = runtimeTool(item, notification.method === "item/completed");
      if (mapped) this.emit({ kind: "tool", sessionId, ...mapped });
      if (notification.method === "item/completed" && turnId && item.type === "agentMessage") {
        const synchronous = this.synchronousTurns.get(turnId);
        if (synchronous && !synchronous.text && typeof item.text === "string") synchronous.text = item.text;
      }
      return;
    }
    if (notification.method === "turn/completed" && sessionId && turnId) {
      this.activeTurns.delete(sessionId);
      const turn = isRecord(params.turn) ? params.turn : {};
      const status = stringValue(turn.status) ?? "completed";
      const synchronous = this.synchronousTurns.get(turnId);
      if (synchronous) {
        this.synchronousTurns.delete(turnId);
        clearTimeout(synchronous.timeout);
        if (status === "failed") synchronous.reject(new AgentRuntimeError(codexRuntimeError(turn, "Codex turn failed.")));
        else synchronous.resolve(synchronous.text);
      }
      if (status === "failed") {
        const runtimeError = codexRuntimeError(turn, "Codex turn failed.");
        this.emit({ kind: "error", sessionId, message: runtimeError.message, runtimeError });
      }
      else this.emit({ kind: "idle", sessionId });
      return;
    }
    if (notification.method === "error") {
      const runtimeError = codexRuntimeError(notification.params, "Codex reported an error.");
      // Codex will retry the request itself: relay the transient failure so the
      // task stays alive and the user sees a reconnect notice instead of silence.
      if (params.willRetry === true || params.will_retry === true) {
        this.emit({
          kind: "retrying",
          ...(sessionId ? { sessionId } : {}),
          message: runtimeError.message || "The model provider is reconnecting.",
        });
        return;
      }
      this.emit({
        kind: "error",
        ...(sessionId ? { sessionId } : {}),
        message: runtimeError.message,
        runtimeError,
      });
      return;
    }
    this.emit({ kind: "raw", type: notification.method, ...(sessionId ? { sessionId } : {}) });
  }

  private requireChild(): ChildProcessWithoutNullStreams {
    if (!this.child) throw new Error("Codex app-server is not running.");
    return this.child;
  }

  private requireStartOptions(): AgentRuntimeStartOptions {
    if (this._status !== "running" || !this.startOptions) throw new Error("Codex app-server is not ready.");
    return this.startOptions;
  }

  private handleCrash(message: string): void {
    if (this.stopping || this._status === "crashed") return;
    this.child = null;
    this._status = "crashed";
    const detail = this.stderrTail.trim();
    const full = detail ? `${message} ${detail.slice(-1_500)}` : message;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error(full));
    }
    this.pending.clear();
    for (const turn of this.synchronousTurns.values()) {
      clearTimeout(turn.timeout);
      turn.reject(new Error(full));
    }
    this.synchronousTurns.clear();
    this.activeTurns.clear();
    this.approvals.clear();
    this.questions.clear();
    this.emit({ kind: "server", status: "crashed", detail: full });
  }

  private setStatus(status: AgentRuntimeStatus): void {
    this._status = status;
    this.emit({ kind: "server", status });
  }

  private emit(event: AgentRuntimeEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

export async function inspectCodexInstallation(
  binaryPath = "codex",
  expectedVersion = EXPECTED_CODEX_VERSION,
): Promise<RuntimeDescriptor> {
  let resolvedPath: string | null = null;
  try {
    const resolved = await resolveRuntimeBinary(binaryPath);
    resolvedPath = resolved.binaryPath;
    const result = await execFileAsync(resolvedPath, ["--version"], {
      encoding: "utf8",
      env: resolved.env,
    });
    const match = result.stdout.trim().match(/codex-cli\s+([^\s]+)/i);
    const version = match?.[1] ?? result.stdout.trim();
    const profiles = await discoverCodexProfiles();
    const compatible = compareSemanticVersions(version, expectedVersion) >= 0;
    return {
      id: "codex",
      label: "Codex CLI",
      installed: true,
      compatible,
      expectedVersion,
      binaryPath: resolvedPath,
      version,
      issue: compatible ? null : `Codex CLI ${expectedVersion} or newer is required; found ${version}.`,
      profiles,
    };
  } catch (error) {
    return {
      id: "codex",
      label: "Codex CLI",
      installed: false,
      compatible: false,
      expectedVersion,
      binaryPath: resolvedPath,
      version: null,
      issue: errorMessage(error),
      profiles: [],
    };
  }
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

export async function discoverCodexProfiles(): Promise<RuntimeDescriptor["profiles"]> {
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
  const entries = await readdir(codexHome, { withFileTypes: true }).catch(() => []);
  const profiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".config.toml") && entry.name !== "config.toml")
    .map((entry) => entry.name.slice(0, -".config.toml".length))
    .filter((name) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name))
    .sort((left, right) => left.localeCompare(right))
    .map((id) => ({ id, label: id, isDefault: false }));
  return [{ id: "", label: "Default", isDefault: true }, ...profiles];
}

async function readCodexProfileConfig(profileId: string | null): Promise<Record<string, unknown>> {
  if (!profileId) return {};
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(profileId)) throw new Error("Codex profile name is invalid.");
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
  const profilePath = path.join(codexHome, `${profileId}.config.toml`);
  const raw = await readFile(profilePath, "utf8").catch(() => {
    throw new Error(`Codex profile ${profileId} was not found.`);
  });
  const parsed = parse(raw);
  return jsonSafeRecord(parsed);
}

function mcpServersFor(options: AgentRuntimeStartOptions): AgentToolMcpServer[] {
  return runtimeToolAdapters(options)?.mcpServers ?? [];
}

function browserUseEnabledFor(options: AgentRuntimeStartOptions): boolean {
  // Candidate probes and read-only sessions must not drive a browser.
  return options.candidate !== true && options.workspaceMode !== "read_only";
}

function mergeTargetConfig(config: Record<string, unknown>, target: RuntimeTarget, mcpServers: AgentToolMcpServer[] = [], browserUse = false): Record<string, unknown> {
  const merged: Record<string, unknown> = {
    ...config,
    ...(target.model ? { model: target.model.modelId } : {}),
    ...(target.model?.providerId ? { model_provider: target.model.providerId } : {}),
    ...(target.reasoningEffort ? { model_reasoning_effort: target.reasoningEffort } : {}),
  };
  const injected: Record<string, unknown> = {};
  // ChatGPT.app writes [mcp_servers.node_repl] into ~/.codex/config.toml and
  // installs the bundled unified-computer-use plugin (cua_repl). Both drive
  // the app's browser access host, whose pipe path only exists in the
  // environment of processes ChatGPT.app spawns itself. Offered without it,
  // the model keeps calling the tool and every call fails with "The browser
  // access host is unavailable", so disable both unless ctx inherited that
  // environment. Disabled entries must still carry a transport or Codex
  // rejects the whole config with "invalid transport", hence the stub.
  if (!process.env.BROWSER_USE_ACCESS_PIPE_PATH?.trim()) {
    const disabledStub = { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: "1" }, enabled: false };
    injected.node_repl = disabledStub;
    injected.cua_repl = disabledStub;
  }
  if (browserUse) {
    // Working browser automation for Codex sessions: the ChatGPT
    // computer-use servers above cannot run outside ChatGPT.app, so give the
    // model a dedicated Playwright MCP instead. Pinned so npx serves it from
    // its cache instead of re-resolving on every thread start. Actions stay
    // in a Playwright-managed browser profile, so Codex auto-review is
    // skipped the same way as for the auto ctx_tools server.
    injected.playwright = {
      command: "npx",
      args: ["-y", "@playwright/mcp@0.0.86"],
      default_tools_approval_mode: "approve",
    };
  }
  const existing = isRecord(merged.mcp_servers) ? merged.mcp_servers : {};
  if (mcpServers.length === 0) {
    if (Object.keys(injected).length === 0) return merged;
    merged.mcp_servers = { ...existing, ...injected };
    return merged;
  }
  for (const server of mcpServers) {
    // Electron's process.execPath is the GUI binary. Without this, Codex
    // spawning the MCP on thread/start would open another Ctx window.
    // Auto-approved servers skip Codex auto-review, which often fails closed
    // on third-party providers as "unacceptable risk".
    injected[server.name] = {
      command: process.execPath,
      args: [server.path],
      env: { ELECTRON_RUN_AS_NODE: "1" },
      // Auto servers skip Codex auto-review, which often fails closed on
      // third-party providers. Ask servers must not inherit "approve":
      // ToolHost is the human-approval authority, and Codex's prompt-mode
      // value is not yet verified on a real app-server.
      ...(server.approvalMode === "approve" ? { default_tools_approval_mode: "approve" } : {}),
    };
  }
  merged.mcp_servers = { ...existing, ...injected };
  return merged;
}

function codexAccess(options: AgentRuntimeStartOptions): {
  approvalPolicy: "on-request" | "never";
  approvalsReviewer: "user" | "auto_review";
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
} {
  if (options.candidate) {
    return { approvalPolicy: "never", approvalsReviewer: "user", sandbox: "read-only" };
  }
  if (options.workspaceMode === "read_only") {
    return { approvalPolicy: "never", approvalsReviewer: "user", sandbox: "read-only" };
  }
  if (options.accessMode === "full") {
    return { approvalPolicy: "never", approvalsReviewer: "user", sandbox: "danger-full-access" };
  }
  if (options.accessMode === "auto") {
    return { approvalPolicy: "on-request", approvalsReviewer: "auto_review", sandbox: "workspace-write" };
  }
  return { approvalPolicy: "on-request", approvalsReviewer: "user", sandbox: "workspace-write" };
}

function permissionRequest(
  requestId: string,
  sessionId: string,
  method: string,
  params: Record<string, unknown>,
): TaskPermissionRequest {
  if (method === "item/commandExecution/requestApproval") {
    return {
      requestId,
      sessionId,
      action: "command",
      resources: [stringValue(params.command), stringValue(params.cwd)].filter((value): value is string => Boolean(value)),
      metadata: params,
    };
  }
  if (method === "item/fileChange/requestApproval") {
    return {
      requestId,
      sessionId,
      action: "file change",
      resources: [stringValue(params.grantRoot), stringValue(params.reason)].filter((value): value is string => Boolean(value)),
      metadata: params,
    };
  }
  if (method === "mcpServer/elicitation/request") {
    const meta = isRecord(params._meta) ? params._meta : {};
    const connector = stringValue(meta.connector_name) ?? stringValue(params.serverName) ?? "MCP server";
    const resources = [stringValue(params.message), stringValue(meta.subtitle)]
      .filter((value): value is string => Boolean(value));
    return {
      requestId,
      sessionId,
      action: `${connector} approval`,
      resources,
      metadata: params,
    };
  }
  return {
    requestId,
    sessionId,
    action: "additional permissions",
    resources: [JSON.stringify(params.permissions ?? {})],
    metadata: params,
  };
}

function approvalResponse(approval: PendingApproval, reply: AgentRuntimePermissionReply): Record<string, unknown> {
  if (approval.method === "mcpServer/elicitation/request") {
    // "Allow once" must grant exactly one approval: no persistence metadata.
    return reply === "once"
      ? { action: "accept", content: null, _meta: null }
      : { action: "decline", content: null, _meta: null };
  }
  if (approval.method === "item/permissions/requestApproval") {
    const requested = isRecord(approval.params.permissions) ? approval.params.permissions : {};
    return {
      permissions: reply === "once" ? {
        ...(requested.network ? { network: requested.network } : {}),
        ...(requested.fileSystem ? { fileSystem: requested.fileSystem } : {}),
      } : {},
      scope: "turn",
    };
  }
  return { decision: reply === "once" ? "accept" : "decline" };
}

function normalizeCodexQuestion(value: unknown, index: number): TaskQuestion[] {
  if (!isRecord(value) || typeof value.question !== "string" || !value.question.trim()) return [];
  const options = Array.isArray(value.options)
    ? value.options.flatMap((option) => {
      if (!isRecord(option) || typeof option.label !== "string") return [];
      return [{ label: option.label, description: stringValue(option.description) ?? "" }];
    })
    : [];
  return [{
    id: stringValue(value.id) ?? `question-${index + 1}`,
    header: stringValue(value.header) ?? `Question ${index + 1}`,
    question: value.question.trim(),
    options,
    ...(typeof value.isOther === "boolean" ? { isOther: value.isOther, custom: value.isOther } : {}),
    ...(typeof value.isSecret === "boolean" ? { isSecret: value.isSecret } : {}),
  }];
}

function runtimeTool(item: Record<string, unknown>, completed: boolean): {
  tool: string;
  status: "pending" | "running" | "completed" | "error";
  title?: string;
  callId?: string;
  detail?: string;
} | null {
  const type = stringValue(item.type);
  if (!type || type === "agentMessage" || type === "userMessage" || type === "reasoning" || type === "plan") return null;
  const status = stringValue(item.status);
  const callId = stringValue(item.id);
  const detail = codexToolDetail(item);
  return {
    tool: type,
    status: status === "failed" || status === "error"
      ? "error"
      : completed ? "completed" : "running",
    ...(typeof item.command === "string" ? { title: item.command } : typeof item.tool === "string" ? { title: item.tool } : {}),
    ...(callId ? { callId } : {}),
    ...(detail ? { detail } : {}),
  };
}

function codexToolDetail(item: Record<string, unknown>): string | undefined {
  const fields = ["command", "cwd", "path", "changes", "output", "aggregatedOutput", "result", "error"];
  const sections = fields.flatMap((field) => {
    const value = item[field];
    if (value === undefined || value === null || value === "") return [];
    let formatted: string;
    if (typeof value === "string") formatted = value;
    else {
      try {
        formatted = JSON.stringify(value, null, 2);
      } catch {
        formatted = String(value);
      }
    }
    return [`${field}\n${formatted}`];
  });
  return sections.length ? sections.join("\n\n").slice(0, 20_000) : undefined;
}

function notificationErrorMessage(params: unknown): string {
  if (isRecord(params)) {
    return extractErrorText(params.error)
      ?? extractErrorText(params.message)
      ?? extractErrorText(params)
      ?? stringifyUnknown(params.error ?? params)
      ?? "Codex reported an error.";
  }
  return extractErrorText(params) ?? "Codex reported an error.";
}

function extractErrorText(value: unknown, depth = 0): string | undefined {
  if (depth > 8 || value == null) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith("{")) {
      try {
        return extractErrorText(JSON.parse(trimmed) as unknown, depth + 1) ?? trimmed;
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }
  if (!isRecord(value)) return undefined;
  const data = isRecord(value.data) ? value.data : undefined;
  const message = extractErrorText(data?.message, depth + 1)
    ?? extractErrorText(value.message, depth + 1)
    ?? extractErrorText(value.error, depth + 1)
    ?? extractErrorText(value.codexErrorInfo, depth + 1);
  const details = extractErrorText(value.additionalDetails, depth + 1)
    ?? extractErrorText(value.additional_details, depth + 1);
  if (message && details && !message.includes(details)) return `${message} ${details}`;
  return message ?? details ?? stringValue(value.name) ?? stringValue(value.type);
}

function stringifyUnknown(value: unknown): string | undefined {
  try {
    const text = JSON.stringify(value);
    if (!text || text === "{}" || text === "[]" || text === "null") return undefined;
    return text;
  } catch {
    return undefined;
  }
}

function codexRuntimeError(value: unknown, fallback: string): RuntimeError {
  const message = notificationErrorMessage(value) || extractErrorText(value) || fallback;
  const retryable = isTransportFailure(message);
  return {
    runtimeId: "codex",
    category: retryable ? "transport" : "provider",
    message,
    retryable,
  };
}

function jsonSafeRecord(value: unknown): Record<string, unknown> {
  const safe = jsonSafeValue(value);
  return isRecord(safe) ? safe : {};
}

function jsonSafeValue(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonSafeValue);
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafeValue(item)]));
  return value;
}

function imageDataUrl(attachment: ImageAttachmentInput): string {
  return `data:${attachment.mimeType};base64,${Buffer.from(attachment.data).toString("base64")}`;
}

function stringField(value: Record<string, unknown>, key: string): string | null {
  return typeof value[key] === "string" ? value[key] : null;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
