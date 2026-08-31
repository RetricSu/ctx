import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type Server as HttpServer } from "node:http";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  ImageAttachmentInput,
  RuntimeDescriptor,
  RuntimeModelCatalog,
  RuntimeModelOption,
  RuntimeModelRef,
  TaskPermissionRequest,
  TaskQuestion,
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

const execFileAsync = promisify(execFile);
export const MINIMUM_PI_VERSION = "0.70.0";
export const EXPECTED_PI_VERSION = MINIMUM_PI_VERSION;
/** First Pi release that emits `agent_settled` after `agent_end`. */
export const AGENT_SETTLED_MIN_VERSION = "0.80.4";

const PI_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const READ_ONLY_TOOLS = "read,grep,find,ls";
const LOOPBACK_HOST = "127.0.0.1";

interface PendingRequest {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
}

interface PendingTurn {
  sessionId: string;
  text: string;
  resolve(value: string): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
}

interface PendingUiRequest {
  kind: "permission" | "question";
  sessionId: string;
  rpcId: string;
  questions: TaskQuestion[];
}

export interface PiCliServiceOptions {
  binaryPath?: string;
  expectedVersion?: string;
  requestTimeoutMs?: number;
  turnTimeoutMs?: number;
}

export class PiCliService implements AgentRuntimeService {
  readonly runtimeId = "pi" as const;
  private readonly binaryPath: string;
  private readonly expectedVersion: string;
  private readonly requestTimeoutMs: number;
  private readonly turnTimeoutMs: number;
  private readonly listeners = new Set<(event: AgentRuntimeEvent) => void>();
  private readonly pending = new Map<string, PendingRequest>();
  private readonly uiRequests = new Map<string, PendingUiRequest>();
  private readonly synchronousTurns = new Map<string, PendingTurn>();
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = "";
  private stderrTail = "";
  private requestId = 0;
  private startOptions: AgentRuntimeStartOptions | null = null;
  private sessionKey: string | null = null;
  private streaming = false;
  private settled = false;
  private stopping = false;
  private idleOnAgentEnd = true;
  private _status: AgentRuntimeStatus = "stopped";
  private renameServer: HttpServer | null = null;
  private renamePluginDir: string | null = null;

  constructor(options: PiCliServiceOptions = {}) {
    this.binaryPath = options.binaryPath ?? "pi";
    this.expectedVersion = options.expectedVersion ?? EXPECTED_PI_VERSION;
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
      throw new Error(`Pi RPC cannot start while ${this._status}.`);
    }
    if (options.target.runtimeId !== "pi") {
      throw new Error(`Pi received a ${options.target.runtimeId} runtime target.`);
    }
    const inspection = await inspectPiInstallation(this.binaryPath, this.expectedVersion);
    if (!inspection.compatible || !inspection.binaryPath) {
      throw new Error(inspection.issue ?? `Pi ${this.expectedVersion} or newer is required.`);
    }
    this.startOptions = options;
    this.stopping = false;
    this.sessionKey = null;
    this.streaming = false;
    this.settled = false;
    this.idleOnAgentEnd = inspection.version == null
      || compareSemanticVersions(inspection.version, AGENT_SETTLED_MIN_VERSION) < 0;
    this.setStatus("starting");
    const renameExtension = options.onRenameTask && options.mode !== "candidate"
      ? await this.prepareRenameExtension(options.onRenameTask)
      : null;
    const child = spawn(inspection.binaryPath, piSpawnArgs(options, renameExtension), {
      cwd: options.cwd,
      env: {
        ...await runtimeProcessEnvironment(inspection.binaryPath),
        PI_SKIP_VERSION_CHECK: "1",
        PI_TELEMETRY: "0",
      },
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
        this.handleCrash(`Pi RPC exited (${signal ?? code ?? "unknown"}).`);
      }
    });

    try {
      await this.request("get_state");
      await this.applyTarget(options.target.model ?? undefined, options.target.reasoningEffort);
      this.setStatus("running");
      this.emit({ kind: "connected" });
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async createSession(title: string): Promise<string> {
    this.requireStartOptions();
    const state = await this.request("get_state");
    const sessionKey = sessionKeyFromState(state) ?? "ephemeral";
    this.sessionKey = sessionKey;
    await this.request("set_session_name", { name: title.slice(0, 120) }).catch(() => undefined);
    return sessionKey;
  }

  async resumeSession(sessionId: string): Promise<void> {
    this.requireStartOptions();
    const result = await this.request("switch_session", { sessionPath: sessionId });
    if (result.cancelled === true) throw new Error("Pi cancelled session resume.");
    this.sessionKey = sessionId;
    await this.applyTarget(this.startOptions?.target.model ?? undefined, this.startOptions?.target.reasoningEffort);
  }

  async listModels(): Promise<RuntimeModelCatalog> {
    const options = this.requireStartOptions();
    const response = await this.request("get_available_models");
    const selected = options.target.model;
    const models = arrayField(response.models).flatMap((value): RuntimeModelOption[] => {
      if (!isRecord(value)) return [];
      const modelId = stringValue(value.id);
      const providerId = stringValue(value.provider);
      if (!modelId || !providerId) return [];
      const reasoning = value.reasoning === true;
      return [{
        runtimeId: "pi",
        profileId: options.target.profileId,
        providerId,
        modelId,
        providerName: providerId,
        modelName: stringValue(value.name) ?? modelId,
        status: "active",
        variants: [],
        reasoningEfforts: reasoning ? [...PI_THINKING_LEVELS] : [],
        defaultReasoningEffort: reasoning ? "off" : null,
        isDefault: selected?.providerId === providerId && selected.modelId === modelId,
      }];
    });
    if (selected && !models.some((model) => model.providerId === selected.providerId && model.modelId === selected.modelId)) {
      models.unshift({
        runtimeId: "pi",
        profileId: options.target.profileId,
        providerId: selected.providerId,
        modelId: selected.modelId,
        providerName: selected.providerId,
        modelName: selected.modelId,
        status: "active",
        variants: [],
        reasoningEfforts: [...PI_THINKING_LEVELS],
        defaultReasoningEffort: options.target.reasoningEffort,
        isDefault: true,
      });
    }
    if (models.length && !models.some((model) => model.isDefault)) {
      const first = models[0];
      if (first) first.isDefault = true;
    }
    return { runtimeId: "pi", profileId: options.target.profileId, models };
  }

  async prompt(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    attachments: ImageAttachmentInput[] = [],
  ): Promise<void> {
    await this.startTurn(sessionId, prompt, system, model, attachments);
  }

  async promptText(sessionId: string, prompt: string, system?: string, model?: RuntimeModelRef): Promise<string> {
    this.assertSession(sessionId);
    await this.applyTarget(model, this.startOptions?.target.reasoningEffort);
    const turnId = `pi-turn-${++this.requestId}`;
    const pending = this.waitForTurn(sessionId, turnId);
    try {
      await this.sendPrompt(prompt, system, []);
    } catch (error) {
      const turn = this.synchronousTurns.get(turnId);
      if (turn) {
        this.synchronousTurns.delete(turnId);
        clearTimeout(turn.timeout);
        turn.reject(error instanceof Error ? error : new Error(String(error)));
      }
      throw error;
    }
    return pending;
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
      throw new RuntimeStructuredOutputError(`Pi returned invalid structured output: ${errorMessage(error)}`);
    }
  }

  async respondPermission(
    sessionId: string,
    requestId: string,
    reply: AgentRuntimePermissionReply,
  ): Promise<boolean> {
    const pending = this.uiRequests.get(requestId);
    if (!pending || pending.kind !== "permission" || pending.sessionId !== sessionId) return false;
    this.uiRequests.delete(requestId);
    this.write({
      type: "extension_ui_response",
      id: pending.rpcId,
      confirmed: reply === "once",
    });
    this.emit({ kind: "permission-replied", sessionId, requestId, reply });
    return true;
  }

  async respondQuestion(
    sessionId: string,
    requestId: string,
    answers: Record<string, string[]>,
    reject = false,
  ): Promise<boolean> {
    const pending = this.uiRequests.get(requestId);
    if (!pending || pending.kind !== "question" || pending.sessionId !== sessionId) return false;
    this.uiRequests.delete(requestId);
    if (reject) {
      this.write({ type: "extension_ui_response", id: pending.rpcId, cancelled: true });
    } else {
      const first = pending.questions[0];
      const value = first ? answers[first.id]?.[0] ?? "" : "";
      this.write({ type: "extension_ui_response", id: pending.rpcId, value });
    }
    this.emit({ kind: "question-replied", sessionId, requestId, answers, ...(reject ? { rejected: true } : {}) });
    return true;
  }

  async steer(
    sessionId: string,
    prompt: string,
    attachments: ImageAttachmentInput[] = [],
    model?: RuntimeModelRef,
  ): Promise<boolean> {
    this.assertSession(sessionId);
    if (!this.streaming) return false;
    await this.applyTarget(model, this.startOptions?.target.reasoningEffort);
    await this.request("steer", {
      message: prompt,
      ...(attachments.length ? { images: attachments.map(piImage) } : {}),
    });
    return true;
  }

  async abort(sessionId: string): Promise<boolean> {
    this.assertSession(sessionId);
    await this.request("abort");
    this.streaming = false;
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
      pending.reject(new Error("Pi RPC stopped before the request completed."));
    }
    this.pending.clear();
    for (const turn of this.synchronousTurns.values()) {
      clearTimeout(turn.timeout);
      turn.reject(new Error("Pi RPC stopped before the turn completed."));
    }
    this.synchronousTurns.clear();
    this.uiRequests.clear();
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
    this.sessionKey = null;
    this.streaming = false;
    this.settled = false;
    this.stdoutBuffer = "";
    this.stopping = false;
    await this.cleanupRenameExtension();
    this.setStatus("stopped");
  }

  private async startTurn(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    attachments: ImageAttachmentInput[] = [],
  ): Promise<void> {
    this.assertSession(sessionId);
    await this.applyTarget(model, this.startOptions?.target.reasoningEffort);
    await this.sendPrompt(prompt, system, attachments);
  }

  private async sendPrompt(
    prompt: string,
    system: string | undefined,
    attachments: ImageAttachmentInput[],
  ): Promise<void> {
    const message = system?.trim() ? `${system.trim()}\n\n${prompt}` : prompt;
    const alreadyStreaming = this.streaming;
    this.streaming = true;
    this.settled = false;
    await this.request("prompt", {
      message,
      ...(attachments.length ? { images: attachments.map(piImage) } : {}),
      ...(alreadyStreaming ? { streamingBehavior: "followUp" } : {}),
    });
  }

  private waitForTurn(sessionId: string, turnId: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.synchronousTurns.delete(turnId);
        reject(new Error(`Pi turn exceeded ${Math.round(this.turnTimeoutMs / 1_000)} seconds.`));
      }, this.turnTimeoutMs);
      timeout.unref();
      this.synchronousTurns.set(turnId, { sessionId, text: "", resolve, reject, timeout });
    });
  }

  private async applyTarget(model?: RuntimeModelRef, reasoningEffort?: string | null): Promise<void> {
    if (model?.providerId && model.modelId) {
      await this.request("set_model", { provider: model.providerId, modelId: model.modelId });
    }
    if (reasoningEffort) {
      await this.request("set_thinking_level", { level: reasoningEffort });
    }
  }

  private request(type: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    this.requireChild();
    const id = `pi-${++this.requestId}`;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Pi ${type} request timed out.`));
      }, this.requestTimeoutMs);
      timeout.unref();
      this.pending.set(id, { resolve, reject, timeout });
      this.write({ id, type, ...extra });
    });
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
      let line = this.stdoutBuffer.slice(0, newline);
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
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
    const type = stringValue(value.type);
    if (type === "response") {
      this.handleResponse(value);
      return;
    }
    if (type === "extension_ui_request") {
      this.handleExtensionUi(value);
      return;
    }
    if (type) this.handleEvent(type, value);
  }

  private handleResponse(value: Record<string, unknown>): void {
    const id = stringValue(value.id);
    if (!id) return;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timeout);
    if (value.success === false) {
      pending.reject(new Error(stringValue(value.error) ?? `Pi ${stringValue(value.command) ?? "request"} failed.`));
      return;
    }
    pending.resolve(isRecord(value.data) ? value.data : value);
  }

  private handleExtensionUi(value: Record<string, unknown>): void {
    const rpcId = stringValue(value.id);
    const method = stringValue(value.method);
    const sessionId = this.sessionKey ?? "unknown";
    if (!rpcId || !method) return;
    if (method === "notify" || method === "setStatus" || method === "setWidget" || method === "setTitle" || method === "set_editor_text") {
      return;
    }
    const requestId = `pi:${rpcId}`;
    if (method === "confirm") {
      const request: TaskPermissionRequest = {
        requestId,
        sessionId,
        action: stringValue(value.title) ?? "confirm",
        resources: [stringValue(value.message) ?? ""].filter(Boolean),
        metadata: value,
      };
      this.uiRequests.set(requestId, { kind: "permission", sessionId, rpcId, questions: [] });
      this.emit({ kind: "permission", request });
      return;
    }
    const questions = extensionQuestions(method, value);
    this.uiRequests.set(requestId, { kind: "question", sessionId, rpcId, questions });
    const request: TaskQuestionRequest = { requestId, sessionId, questions };
    this.emit({ kind: "question", request });
  }

  private handleEvent(type: string, value: Record<string, unknown>): void {
    const sessionId = this.sessionKey ?? "unknown";
    if (type === "agent_start") {
      this.streaming = true;
      this.settled = false;
      this.emit({ kind: "session-status", sessionId, status: "running" });
      return;
    }
    if (type === "message_update") {
      const deltaEvent = isRecord(value.assistantMessageEvent) ? value.assistantMessageEvent : null;
      const deltaType = deltaEvent ? stringValue(deltaEvent.type) : undefined;
      if (deltaType === "text_delta") {
        const delta = stringValue(deltaEvent?.delta) ?? "";
        this.appendTurnText(delta);
        this.emit({ kind: "text", sessionId, text: delta, delta });
      }
      if (deltaType === "toolcall_start") {
        const callId = stringValue(deltaEvent?.id);
        this.emit({
          kind: "tool",
          sessionId,
          tool: stringValue(deltaEvent?.toolName) ?? "tool",
          status: "running",
          ...(callId ? { callId } : {}),
        });
      }
      return;
    }
    if (type === "tool_execution_start" || type === "tool_execution_update" || type === "tool_execution_end") {
      const isError = value.isError === true;
      const callId = stringValue(value.toolCallId);
      const title = toolTitle(value);
      // Start has args, end has result. Updates are cumulative and would duplicate Output after merge.
      const detail = type === "tool_execution_update" ? undefined : toolDetail(value);
      this.emit({
        kind: "tool",
        sessionId,
        tool: stringValue(value.toolName) ?? "tool",
        status: type === "tool_execution_end" ? (isError ? "error" : "completed") : "running",
        ...(callId ? { callId } : {}),
        ...(title ? { title } : {}),
        ...(detail ? { detail } : {}),
      });
      return;
    }
    if (type === "agent_settled") {
      if (!this.settled) this.finishTurns(sessionId);
      return;
    }
    if (type === "agent_end") {
      // Modern Pi still emits agent_end before compaction/retry/follow-up, then
      // agent_settled. Treating agent_end as idle lets delivery-review jump any
      // in-flight text_deltas and split one sentence into two bubbles.
      if (value.willRetry !== true && this.idleOnAgentEnd && !this.settled) this.finishTurns(sessionId);
      return;
    }
    if (type === "extension_error") {
      this.emit({ kind: "error", sessionId, message: stringValue(value.error) ?? "Pi extension error." });
      return;
    }
    this.emit({ kind: "raw", type, sessionId });
  }

  private appendTurnText(delta: string): void {
    for (const turn of this.synchronousTurns.values()) turn.text += delta;
  }

  private finishTurns(sessionId: string): void {
    this.streaming = false;
    this.settled = true;
    const turns = [...this.synchronousTurns.entries()];
    this.synchronousTurns.clear();
    for (const [, turn] of turns) {
      clearTimeout(turn.timeout);
      turn.resolve(turn.text);
    }
    this.emit({ kind: "idle", sessionId });
  }

  private assertSession(sessionId: string): void {
    this.requireStartOptions();
    if (this.sessionKey && this.sessionKey !== sessionId) {
      throw new Error("Pi session does not match the active RPC process.");
    }
    this.sessionKey = sessionId;
  }

  private requireChild(): ChildProcessWithoutNullStreams {
    if (!this.child) throw new Error("Pi RPC is not running.");
    return this.child;
  }

  private requireStartOptions(): AgentRuntimeStartOptions {
    if (this._status !== "running" || !this.startOptions) throw new Error("Pi RPC is not ready.");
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
    this.uiRequests.clear();
    void this.cleanupRenameExtension();
    this.emit({ kind: "server", status: "crashed", detail: full });
  }

  private async prepareRenameExtension(onRenameTask: (title: string) => Promise<string>): Promise<string> {
    await this.cleanupRenameExtension();
    const token = randomBytes(24).toString("hex");
    const pluginDir = path.join(os.tmpdir(), `ctx-pi-rename-${randomBytes(6).toString("hex")}`);
    const server = createServer((request, response) => {
      if (request.method !== "POST" || request.url !== "/rename" || request.headers.authorization !== `Bearer ${token}`) {
        response.writeHead(404).end();
        return;
      }
      const chunks: Buffer[] = [];
      request.on("data", (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        if (chunks.reduce((total, item) => total + item.length, 0) > 4_096) request.destroy();
      });
      request.on("end", () => {
        void (async () => {
          try {
            const title = JSON.parse(Buffer.concat(chunks).toString("utf8")).title;
            if (typeof title !== "string") throw new Error("title required");
            const renamed = await onRenameTask(title);
            response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(renamed);
          } catch (error) {
            response.writeHead(400, { "content-type": "text/plain; charset=utf-8" })
              .end(error instanceof Error ? error.message : String(error));
          }
        })();
      });
    });
    this.renameServer = server;
    this.renamePluginDir = pluginDir;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, LOOPBACK_HOST, () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Rename tool server failed to bind.");
    await mkdir(pluginDir, { recursive: true });
    const extensionPath = path.join(pluginDir, "rename_task.ts");
    await writeFile(extensionPath, piRenameExtensionSource(address.port, token));
    return extensionPath;
  }

  private async cleanupRenameExtension(): Promise<void> {
    const server = this.renameServer;
    const pluginDir = this.renamePluginDir;
    this.renameServer = null;
    this.renamePluginDir = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (pluginDir) await rm(pluginDir, { recursive: true, force: true }).catch(() => undefined);
  }

  private setStatus(status: AgentRuntimeStatus): void {
    this._status = status;
    this.emit({ kind: "server", status });
  }

  private emit(event: AgentRuntimeEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

export async function inspectPiInstallation(
  binaryPath = "pi",
  expectedVersion = EXPECTED_PI_VERSION,
): Promise<RuntimeDescriptor> {
  let resolvedPath: string | null = null;
  try {
    const resolved = await resolveRuntimeBinary(binaryPath);
    resolvedPath = resolved.binaryPath;
    const result = await execFileAsync(resolvedPath, ["--version"], {
      encoding: "utf8",
      env: resolved.env,
    });
    const version = parsePiVersion(result.stdout.trim() || result.stderr.trim());
    const compatible = version !== null && compareSemanticVersions(version, expectedVersion) >= 0;
    return {
      id: "pi",
      label: "Pi",
      installed: true,
      compatible,
      expectedVersion,
      binaryPath: resolvedPath,
      version,
      issue: compatible ? null : `Pi ${expectedVersion} or newer is required; found ${version ?? "an unknown version"}.`,
      profiles: [{ id: "", label: "Default", isDefault: true }],
    };
  } catch (error) {
    return {
      id: "pi",
      label: "Pi",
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

function piSpawnArgs(options: AgentRuntimeStartOptions, renameExtension?: string | null): string[] {
  const args = ["--mode", "rpc"];
  if (renameExtension) args.push("-e", renameExtension);
  if (options.mode === "candidate") {
    args.push("--no-tools", "--no-session", "--no-approve");
  } else if (options.workspaceMode === "read_only" || options.mode === "review" || options.mode === "test") {
    args.push("--tools", READ_ONLY_TOOLS, "--approve");
  } else {
    args.push("--approve");
  }
  const model = options.target.model;
  if (model?.providerId && model.modelId) {
    args.push("--provider", model.providerId, "--model", model.modelId);
  }
  if (options.target.reasoningEffort) {
    args.push("--thinking", options.target.reasoningEffort);
  }
  return args;
}

function piRenameExtensionSource(port: number, token: string): string {
  // Keep the keyword `import` out of this template. electron-vite's esm-shim
  // regex-matches `import ... from` anywhere in the main chunk and injects CJS
  // shims after the last hit; a match here crashes the packaged app on launch.
  const im = "import";
  return `${im} { Type } from "@earendil-works/pi-ai";
${im} type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "rename_task",
    label: "Rename task",
    description: "Rename this ctx task. Call once after you understand the request so the Projects sidebar shows a short name instead of the first message.",
    promptSnippet: "Rename the ctx task sidebar title",
    promptGuidelines: [
      "Use rename_task once after you understand the user request. Keep the title under 80 characters and name the work, do not paste the first message.",
    ],
    parameters: Type.Object({
      title: Type.String({ description: "New task title, max 80 chars." }),
    }),
    async execute(_toolCallId, params) {
      const response = await fetch("http://127.0.0.1:${port}/rename", {
        method: "POST",
        headers: { authorization: "Bearer ${token}", "content-type": "application/json" },
        body: JSON.stringify({ title: String(params.title ?? "") }),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(text);
      return { content: [{ type: "text", text }], details: {} };
    },
  });
}
`;
}

function sessionKeyFromState(state: Record<string, unknown>): string | null {
  return stringValue(state.sessionFile) ?? stringValue(state.sessionId) ?? null;
}

function extensionQuestions(method: string, value: Record<string, unknown>): TaskQuestion[] {
  const title = stringValue(value.title) ?? "Pi question";
  const options = arrayField(value.options).flatMap((option) => {
    if (typeof option === "string") return [{ label: option, description: "" }];
    if (isRecord(option) && typeof option.label === "string") {
      return [{ label: option.label, description: stringValue(option.description) ?? "" }];
    }
    return [];
  });
  return [{
    id: "pi-question",
    header: title,
    question: stringValue(value.message) ?? stringValue(value.placeholder) ?? title,
    options,
    ...(method === "input" || method === "editor" ? { custom: true } : {}),
  }];
}

function piImage(attachment: ImageAttachmentInput): { type: "image"; data: string; mimeType: string } {
  return {
    type: "image",
    data: Buffer.from(attachment.data).toString("base64"),
    mimeType: attachment.mimeType,
  };
}

function toolTitle(value: Record<string, unknown>): string | undefined {
  const args = isRecord(value.args) ? value.args : null;
  if (!args) return undefined;
  return stringValue(args.command)
    ?? stringValue(args.path)
    ?? stringValue(args.file_path)
    ?? stringValue(args.pattern)
    ?? stringValue(args.glob)
    ?? stringValue(args.query)
    ?? stringValue(args.url);
}

function toolDetail(value: Record<string, unknown>): string | undefined {
  const args = isRecord(value.args) ? value.args : null;
  const result = isRecord(value.result) ? value.result : isRecord(value.partialResult) ? value.partialResult : null;
  const sections: string[] = [];
  if (args && Object.keys(args).length > 0) {
    const rendered = formatToolValue(args);
    if (rendered) sections.push(`Input\n${rendered}`);
  }
  const output = formatToolResult(result);
  if (output) sections.push(`Output\n${output}`);
  return sections.length > 0 ? sections.join("\n\n").slice(0, 20_000) : undefined;
}

function formatToolResult(result: Record<string, unknown> | null): string | undefined {
  if (!result) return undefined;
  if (typeof result.output === "string" && result.output.trim()) return result.output;
  if (typeof result.text === "string" && result.text.trim()) return result.text;
  if (Array.isArray(result.content)) {
    const texts = result.content.flatMap((entry) => {
      if (typeof entry === "string" && entry.trim()) return [entry];
      if (isRecord(entry) && typeof entry.text === "string" && entry.text.trim()) return [entry.text];
      return [];
    });
    const joined = texts.join("").trim();
    if (joined) return joined;
  }
  return formatToolValue(result);
}

function formatToolValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value.trim() ? value : undefined;
  try {
    const rendered = JSON.stringify(value, null, 2);
    return rendered && rendered !== "{}" && rendered !== "[]" ? rendered : undefined;
  } catch {
    return String(value);
  }
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match?.[1]?.trim() ?? trimmed;
}

function parsePiVersion(output: string): string | null {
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

function arrayField(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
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
