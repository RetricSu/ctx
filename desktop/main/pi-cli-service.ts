import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promisify } from "node:util";
import type {
  ImageAttachmentInput,
  RuntimeDescriptor,
  RuntimeId,
  RuntimeModelCatalog,
  RuntimeModelOption,
  RuntimeModelRef,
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
import { isTransportFailure } from "../shared/transport.js";

const execFileAsync = promisify(execFile);
export const MINIMUM_PI_VERSION = "0.70.0";
export const EXPECTED_PI_VERSION = MINIMUM_PI_VERSION;
export const MINIMUM_OMP_VERSION = "18.0.0";
export const EXPECTED_OMP_VERSION = MINIMUM_OMP_VERSION;
/** First Pi release that emits `agent_settled` after `agent_end`. */
export const AGENT_SETTLED_MIN_VERSION = "0.80.4";

export type PiCliRuntimeId = Extract<RuntimeId, "pi" | "omp">;

interface PiCliRuntimeConfig {
  label: string;
  binaryPath: string;
  expectedVersion: string;
}

const PI_CLI_RUNTIME_CONFIGS: Record<PiCliRuntimeId, PiCliRuntimeConfig> = {
  pi: { label: "Pi", binaryPath: "pi", expectedVersion: EXPECTED_PI_VERSION },
  omp: { label: "Oh My Pi", binaryPath: "omp", expectedVersion: EXPECTED_OMP_VERSION },
};

const PI_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const PI_READ_ONLY_TOOLS = "read,grep,find,ls";
const OMP_READ_ONLY_TOOLS = "read,grep,glob";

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
  runtimeId?: PiCliRuntimeId;
  binaryPath?: string;
  expectedVersion?: string;
  requestTimeoutMs?: number;
  turnTimeoutMs?: number;
}

export class PiCliService implements AgentRuntimeService {
  readonly runtimeId: PiCliRuntimeId;
  private readonly runtimeLabel: string;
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
  /** Error from the current assistant message, held until Pi decides whether to retry. */
  private pendingTurnError: RuntimeError | null = null;
  private stopping = false;
  private idleOnAgentEnd = true;
  private appliedModel: RuntimeModelRef | null = null;
  private appliedReasoningEffort: string | null = null;
  private _status: AgentRuntimeStatus = "stopped";

  constructor(options: PiCliServiceOptions = {}) {
    this.runtimeId = options.runtimeId ?? "pi";
    const config = PI_CLI_RUNTIME_CONFIGS[this.runtimeId];
    this.runtimeLabel = config.label;
    this.binaryPath = options.binaryPath ?? config.binaryPath;
    this.expectedVersion = options.expectedVersion ?? config.expectedVersion;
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
      throw new Error(`${this.runtimeLabel} RPC cannot start while ${this._status}.`);
    }
    if (options.target.runtimeId !== this.runtimeId) {
      throw new Error(`${this.runtimeLabel} received a ${options.target.runtimeId} runtime target.`);
    }
    const inspection = options.installation ?? await inspectPiInstallation({
      binaryPath: this.binaryPath,
      expectedVersion: this.expectedVersion,
      runtimeId: this.runtimeId,
    });
    if (!inspection.compatible || !inspection.binaryPath) {
      throw new Error(inspection.issue ?? `${this.runtimeLabel} ${this.expectedVersion} or newer is required.`);
    }
    this.appliedModel = null;
    this.appliedReasoningEffort = null;
    this.startOptions = options;
    this.stopping = false;
    this.sessionKey = null;
    this.streaming = false;
    this.settled = false;
    this.pendingTurnError = null;
    this.idleOnAgentEnd = this.runtimeId === "omp"
      || inspection.version == null
      || compareSemanticVersions(inspection.version, AGENT_SETTLED_MIN_VERSION) < 0;
    this.setStatus("starting");
    const child = spawn(inspection.binaryPath, piSpawnArgs(options), {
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
        this.handleCrash(`${this.runtimeLabel} RPC exited (${signal ?? code ?? "unknown"}).`);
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
    // Session switches can restore their own model and thinking settings.
    this.appliedModel = null;
    this.appliedReasoningEffort = null;
    const result = await this.request("switch_session", { sessionPath: sessionId });
    if (result.cancelled === true) throw new Error(`${this.runtimeLabel} cancelled session resume.`);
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
      const providerId = stringValue(value.provider) ?? stringValue(value.providerId);
      if (!modelId || !providerId) return [];
      const reasoning = value.reasoning === true;
      return [{
        runtimeId: this.runtimeId,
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
    if (selected?.providerId && !models.some((model) => model.providerId === selected.providerId && model.modelId === selected.modelId)) {
      models.unshift({
        runtimeId: this.runtimeId,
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
    return { runtimeId: this.runtimeId, profileId: options.target.profileId, models };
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
    const turnId = `${this.runtimeId}-turn-${++this.requestId}`;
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
      throw new RuntimeStructuredOutputError(`${this.runtimeLabel} returned invalid structured output: ${errorMessage(error)}`);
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
      pending.reject(new Error(`${this.runtimeLabel} RPC stopped before the request completed.`));
    }
    this.pending.clear();
    for (const turn of this.synchronousTurns.values()) {
      clearTimeout(turn.timeout);
      turn.reject(new Error(`${this.runtimeLabel} RPC stopped before the turn completed.`));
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
    this.appliedModel = null;
    this.appliedReasoningEffort = null;
    this.startOptions = null;
    this.sessionKey = null;
    this.streaming = false;
    this.settled = false;
    this.pendingTurnError = null;
    this.stdoutBuffer = "";
    this.stopping = false;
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
    this.pendingTurnError = null;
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
        reject(new Error(`${this.runtimeLabel} turn exceeded ${Math.round(this.turnTimeoutMs / 1_000)} seconds.`));
      }, this.turnTimeoutMs);
      timeout.unref();
      this.synchronousTurns.set(turnId, { sessionId, text: "", resolve, reject, timeout });
    });
  }

  private async applyTarget(model?: RuntimeModelRef, reasoningEffort?: string | null): Promise<void> {
    if (model?.providerId && model.modelId
      && (this.appliedModel?.providerId !== model.providerId || this.appliedModel.modelId !== model.modelId)) {
      this.appliedModel = null;
      // Changing model can reset or clamp the runtime thinking level.
      this.appliedReasoningEffort = null;
      await this.request("set_model", { provider: model.providerId, modelId: model.modelId });
      this.appliedModel = { ...model };
    }
    if (reasoningEffort && this.appliedReasoningEffort !== reasoningEffort) {
      this.appliedReasoningEffort = null;
      await this.request("set_thinking_level", { level: reasoningEffort });
      this.appliedReasoningEffort = reasoningEffort;
    }
  }

  private request(type: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    this.requireChild();
    const id = `${this.runtimeId}-${++this.requestId}`;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.runtimeLabel} ${type} request timed out.`));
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
    if (type === "ready") return;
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
      pending.reject(new Error(stringValue(value.error) ?? `${this.runtimeLabel} ${stringValue(value.command) ?? "request"} failed.`));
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
    const requestId = `${this.runtimeId}:${rpcId}`;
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
    const questions = extensionQuestions(method, value, this.runtimeId, this.runtimeLabel);
    this.uiRequests.set(requestId, { kind: "question", sessionId, rpcId, questions });
    const request: TaskQuestionRequest = { requestId, sessionId, questions };
    this.emit({ kind: "question", request });
  }

  private handleEvent(type: string, value: Record<string, unknown>): void {
    const sessionId = this.sessionKey ?? "unknown";
    if (type === "agent_start") {
      this.streaming = true;
      this.settled = false;
      this.pendingTurnError = null;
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
      if (deltaType === "message_end") {
        const messageError = piTurnError(deltaEvent?.message, this.runtimeId);
        if (messageError) this.pendingTurnError = messageError;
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
      const messageError = piMessagesError(value.messages, this.runtimeId) ?? piTurnError(value, this.runtimeId);
      if (messageError) this.pendingTurnError = messageError;
      if (value.willRetry === true) {
        // The current error is expected to be retried by Pi. Do not surface it
        // as a terminal failure; the next assistant message owns the result.
        this.pendingTurnError = null;
        this.emit({ kind: "retrying", sessionId, message: "The model provider is reconnecting." });
        return;
      }
      const terminal = this.runtimeId === "omp" ? value.isTerminal !== false : this.idleOnAgentEnd;
      if (terminal && !this.settled) this.finishTurns(sessionId);
      return;
    }
    if (type === "extension_error") {
      const runtimeError = piExtensionError(this.runtimeId, value, `${this.runtimeLabel} extension error.`);
      this.emit({ kind: "error", sessionId, message: runtimeError.message, runtimeError });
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
    const turnError = this.pendingTurnError;
    this.pendingTurnError = null;
    const turns = [...this.synchronousTurns.entries()];
    this.synchronousTurns.clear();
    if (turnError) {
      for (const [, turn] of turns) {
        clearTimeout(turn.timeout);
        turn.reject(new AgentRuntimeError(turnError));
      }
      this.emit({ kind: "error", sessionId, message: turnError.message, runtimeError: turnError });
      return;
    }
    for (const [, turn] of turns) {
      clearTimeout(turn.timeout);
      turn.resolve(turn.text);
    }
    this.emit({ kind: "idle", sessionId });
  }

  private assertSession(sessionId: string): void {
    this.requireStartOptions();
    if (this.sessionKey && this.sessionKey !== sessionId) {
      throw new Error(`${this.runtimeLabel} session does not match the active RPC process.`);
    }
    this.sessionKey = sessionId;
  }

  private requireChild(): ChildProcessWithoutNullStreams {
    if (!this.child) throw new Error(`${this.runtimeLabel} RPC is not running.`);
    return this.child;
  }

  private requireStartOptions(): AgentRuntimeStartOptions {
    if (this._status !== "running" || !this.startOptions) throw new Error(`${this.runtimeLabel} RPC is not ready.`);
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

export interface InspectPiInstallationOptions {
  binaryPath?: string;
  expectedVersion?: string;
  runtimeId?: PiCliRuntimeId;
}

export function inspectPiInstallation(options?: InspectPiInstallationOptions): Promise<RuntimeDescriptor>;
export function inspectPiInstallation(binaryPath?: string, expectedVersion?: string, runtimeId?: PiCliRuntimeId): Promise<RuntimeDescriptor>;
export async function inspectPiInstallation(
  binaryPathOrOptions: string | InspectPiInstallationOptions = {},
  positionalExpectedVersion?: string,
  positionalRuntimeId?: PiCliRuntimeId,
): Promise<RuntimeDescriptor> {
  const options = typeof binaryPathOrOptions === "string"
    ? { binaryPath: binaryPathOrOptions, expectedVersion: positionalExpectedVersion, runtimeId: positionalRuntimeId }
    : binaryPathOrOptions;
  const runtimeId = options.runtimeId ?? "pi";
  const config = PI_CLI_RUNTIME_CONFIGS[runtimeId];
  const binaryPath = options.binaryPath ?? config.binaryPath;
  const expectedVersion = options.expectedVersion ?? config.expectedVersion;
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
      id: runtimeId,
      label: config.label,
      installed: true,
      compatible,
      expectedVersion,
      binaryPath: resolvedPath,
      version,
      issue: compatible ? null : `${config.label} ${expectedVersion} or newer is required; found ${version ?? "an unknown version"}.`,
      profiles: [{ id: "", label: "Default", isDefault: true }],
    };
  } catch (error) {
    return {
      id: runtimeId,
      label: config.label,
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

export function readOnlyTools(nativeList: string, toolNames: string[] = []): string {
  const names = [
    ...nativeList.split(","),
    ...toolNames,
  ]
    .map((name) => name.trim())
    .filter(Boolean);
  return Array.from(new Set(names)).join(",");
}

function piSpawnArgs(options: AgentRuntimeStartOptions): string[] {
  const isOmp = options.target.runtimeId === "omp";
  const args = ["--mode", "rpc"];
  const adapters = runtimeToolAdapters(options);
  if (adapters?.piExtensionPath) args.push("-e", adapters.piExtensionPath);
  if (options.candidate) {
    args.push("--no-tools", "--no-session");
    if (!isOmp) args.push("--no-approve");
  } else if (options.workspaceMode === "read_only") {
    const nativeList = isOmp ? OMP_READ_ONLY_TOOLS : PI_READ_ONLY_TOOLS;
    args.push("--tools", readOnlyTools(nativeList, adapters?.toolNames));
    if (!isOmp) args.push("--approve");
  } else if (!isOmp) {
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

function sessionKeyFromState(state: Record<string, unknown>): string | null {
  return stringValue(state.sessionFile) ?? stringValue(state.sessionId) ?? null;
}

function extensionQuestions(method: string, value: Record<string, unknown>, runtimeId: PiCliRuntimeId, runtimeLabel: string): TaskQuestion[] {
  const title = stringValue(value.title) ?? `${runtimeLabel} question`;
  const options = arrayField(value.options).flatMap((option) => {
    if (typeof option === "string") return [{ label: option, description: "" }];
    if (isRecord(option) && typeof option.label === "string") {
      return [{ label: option.label, description: stringValue(option.description) ?? "" }];
    }
    return [];
  });
  return [{
    id: `${runtimeId}-question`,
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
    ?? stringValue(args.url)
    ?? stringValue(args.question);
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

function piMessagesError(value: unknown, runtimeId: PiCliRuntimeId): RuntimeError | undefined {
  if (!Array.isArray(value)) return undefined;
  for (let index = value.length - 1; index >= 0; index -= 1) {
    const message = value[index];
    if (!isRecord(message) || message.role !== "assistant") continue;
    const error = piTurnError(message, runtimeId);
    if (error) return error;
  }
  return undefined;
}

function piTurnError(value: unknown, runtimeId: PiCliRuntimeId): RuntimeError | undefined {
  if (!isRecord(value)) return undefined;
  const detail = extractPiErrorText(value.errorMessage)
    ?? extractPiErrorText(value.error)
    ?? extractPiErrorText(value.message);
  if (stringValue(value.stopReason) !== "error" && !detail) return undefined;
  return piRuntimeError(runtimeId, detail ?? "Pi reported a model provider error.");
}

function extractPiErrorText(value: unknown, depth = 0): string | undefined {
  if (depth > 8 || value == null) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith("{")) {
      try {
        return extractPiErrorText(JSON.parse(trimmed) as unknown, depth + 1) ?? trimmed;
      } catch {
        return trimmed;
      }
    }
    return trimmed || undefined;
  }
  if (!isRecord(value)) return undefined;
  return extractPiErrorText(value.message, depth + 1)
    ?? extractPiErrorText(value.error, depth + 1)
    ?? extractPiErrorText(value.errorMessage, depth + 1)
    ?? stringValue(value.name);
}

function piExtensionError(runtimeId: PiCliRuntimeId, value: Record<string, unknown>, fallback: string): RuntimeError {
  return piRuntimeError(runtimeId, extractPiErrorText(value.error) ?? fallback, "protocol");
}

function piRuntimeError(runtimeId: PiCliRuntimeId, message: string, category: RuntimeError["category"] = "provider"): RuntimeError {
  const limited = category !== "protocol" && /429|rate.?limit|resource.?exhausted|quota.*exhaust/i.test(message);
  const retryable = !limited && category !== "protocol" && isTransportFailure(message);
  return {
    runtimeId,
    category: limited ? "rate_limit" : retryable ? "transport" : category,
    message,
    retryable,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
