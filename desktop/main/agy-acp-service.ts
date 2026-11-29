import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type Server as TcpServer, type Socket } from "node:net";
import { promisify } from "node:util";
import type {
  ImageAttachmentInput,
  RuntimeDescriptor,
  RuntimeError,
  RuntimeModelCatalog,
  RuntimeModelOption,
  RuntimeModelRef,
  TaskPermissionRequest,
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
import type { AgentToolSession } from "./agent-tools.js";
import { resolveRuntimeBinary, runtimeProcessEnvironment } from "./runtime-binary.js";
import { compareRuntimeVersions, parseRuntimeVersion } from "./runtime-version.js";
import { isTransportFailure } from "../shared/transport.js";

const execFileAsync = promisify(execFile);

export const MINIMUM_AGY_VERSION = "1.5.20";
export const EXPECTED_AGY_VERSION = MINIMUM_AGY_VERSION;

/**
 * agy's ACP server exposes host tools through the IDE channel
 * (`--ide-mcp-port`): the model sees them as `mcp_ide-tools_<name>`.
 */
const IDE_TOOL_PREFIX = "mcp_ide-tools_";

/** agy embeds the thinking level in the model id (`gemini-4-neon-high`). */
const EFFORT_SUFFIX_PATTERN = /^(.*)-(low|medium|high|xhigh)$/;

/** ctx reasoning efforts that agy does not offer, mapped to the nearest level. */
const EFFORT_ALIASES: Record<string, string> = {
  off: "low",
  minimal: "low",
  max: "xhigh",
};

const EFFORT_ORDER = ["low", "medium", "high", "xhigh"] as const;

interface PendingRequest {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout | null;
}

interface PendingPermission {
  sessionId: string;
  rpcId: string | number;
  options: AcpPermissionOption[];
}

interface AcpPermissionOption {
  optionId: string;
  kind: string;
}

interface AgyCatalogModel {
  value: string;
  name: string;
}

interface AgyCatalogState {
  models: AgyCatalogModel[];
  efforts: string[];
  currentModel: string | null;
  currentEffort: string | null;
}

export interface AgyAcpServiceOptions {
  binaryPath?: string;
  expectedVersion?: string;
  requestTimeoutMs?: number;
  turnTimeoutMs?: number;
}

/**
 * Antigravity (`agy`) runtime over the Agent Client Protocol.
 *
 * One `agy acp` child process serves one ctx session. Model and thinking
 * level are ACP config options; ctx access modes map to ACP session modes;
 * ctx tools are bridged through the IDE MCP channel (`--ide-mcp-port`)
 * because agy 1.5.x ignores `session/new` mcpServers.
 */
export class AgyAcpService implements AgentRuntimeService {
  readonly runtimeId = "agy" as const;
  private readonly binaryPath: string;
  private readonly expectedVersion: string;
  private readonly requestTimeoutMs: number;
  private readonly turnTimeoutMs: number;
  private readonly listeners = new Set<(event: AgentRuntimeEvent) => void>();
  private readonly pending = new Map<string, PendingRequest>();
  private readonly permissions = new Map<string, PendingPermission>();
  private child: ChildProcessWithoutNullStreams | null = null;
  private bridge: AgyToolBridge | null = null;
  private stdoutBuffer = "";
  private stderrTail = "";
  private requestId = 0;
  private startOptions: AgentRuntimeStartOptions | null = null;
  /** Session id owned by ctx (the id run-service stores and passes back). */
  private sessionKey: string | null = null;
  /** Session id agy expects on the wire; differs if session/load rekeys it. */
  private wireSessionId: string | null = null;
  private catalog: AgyCatalogState = { models: [], efforts: [], currentModel: null, currentEffort: null };
  private appliedModel: string | null = null;
  private appliedEffort: string | null = null;
  private turnText = "";
  private streaming = false;
  private stopping = false;
  private _status: AgentRuntimeStatus = "stopped";

  constructor(options: AgyAcpServiceOptions = {}) {
    this.binaryPath = options.binaryPath ?? "agy";
    this.expectedVersion = options.expectedVersion ?? EXPECTED_AGY_VERSION;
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
      throw new Error(`Antigravity ACP cannot start while ${this._status}.`);
    }
    if (options.target.runtimeId !== "agy") {
      throw new Error(`Antigravity received a ${options.target.runtimeId} runtime target.`);
    }
    const inspection = options.installation ?? await inspectAgyInstallation({ binaryPath: this.binaryPath, expectedVersion: this.expectedVersion });
    if (!inspection.compatible || !inspection.binaryPath) {
      throw new Error(inspection.issue ?? `Antigravity ${this.expectedVersion} or newer is required.`);
    }
    this.startOptions = options;
    this.stopping = false;
    this.sessionKey = null;
    this.wireSessionId = null;
    this.appliedModel = null;
    this.appliedEffort = null;
    this.turnText = "";
    this.streaming = false;
    this.catalog = { models: [], efforts: [], currentModel: null, currentEffort: null };
    this.setStatus("starting");
    try {
      // The IDE tool bridge must listen before spawn: agy only accepts the
      // port as a launch flag.
      if (!options.candidate && options.toolSession) {
        this.bridge = await AgyToolBridge.start(options.toolSession);
      }
      const child = spawn(inspection.binaryPath, acpSpawnArgs(options, this.bridge?.port ?? null), {
        cwd: options.cwd,
        env: await runtimeProcessEnvironment(inspection.binaryPath),
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.child = child;
      child.stdin.on("error", () => undefined);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => this.consumeStdout(chunk));
      child.stderr.on("data", (chunk: string) => {
        this.stderrTail = `${this.stderrTail}${chunk}`.slice(-8_000);
      });
      child.once("error", (error) => this.handleCrash(error.message));
      child.once("exit", (code, signal) => {
        if (!this.stopping && this._status !== "stopped") {
          this.handleCrash(`Antigravity ACP exited (${signal ?? code ?? "unknown"}).`);
        }
      });

      await this.request("initialize", {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
      });
      const session = await this.request("session/new", { cwd: options.cwd, mcpServers: [] });
      const sessionId = stringValue(session.sessionId);
      if (!sessionId) throw new Error("Antigravity session/new returned no session id.");
      this.sessionKey = sessionId;
      this.wireSessionId = sessionId;
      this.updateCatalog(session);
      await this.applyMode();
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
    if (!this.sessionKey) throw new Error("Antigravity ACP has no active session.");
    return this.sessionKey;
  }

  async resumeSession(sessionId: string): Promise<void> {
    const options = this.requireStartOptions();
    this.appliedModel = null;
    this.appliedEffort = null;
    const result = await this.request("session/load", {
      sessionId,
      cwd: options.cwd,
      mcpServers: [],
    });
    // agy may rekey the conversation on load; ctx keeps the id it stored.
    this.sessionKey = sessionId;
    this.wireSessionId = stringValue(result.sessionId) ?? sessionId;
    this.updateCatalog(result);
    await this.applyMode();
    await this.applyTarget(options.target.model ?? undefined, options.target.reasoningEffort);
  }

  async listModels(): Promise<RuntimeModelCatalog> {
    const options = this.requireStartOptions();
    const selected = options.target.model;
    const efforts = [...this.catalog.efforts];
    const models: RuntimeModelOption[] = this.catalog.models.map((entry) => ({
      runtimeId: "agy",
      profileId: null,
      providerId: agyModelProvider(entry.value),
      modelId: entry.value,
      providerName: "Antigravity",
      modelName: entry.name,
      status: "active",
      variants: [],
      reasoningEfforts: efforts,
      defaultReasoningEffort: this.catalog.currentEffort,
      isDefault: selected?.modelId === entry.value,
    }));
    if (selected && !models.some((model) => model.modelId === selected.modelId)) {
      models.unshift({
        runtimeId: "agy",
        profileId: null,
        providerId: selected.providerId ?? agyModelProvider(selected.modelId),
        modelId: selected.modelId,
        providerName: "Antigravity",
        modelName: selected.modelId,
        status: "active",
        variants: [],
        reasoningEfforts: efforts,
        defaultReasoningEffort: options.target.reasoningEffort,
        isDefault: true,
      });
    }
    if (models.length && !models.some((model) => model.isDefault)) {
      const first = models[0];
      if (first) first.isDefault = true;
    }
    return { runtimeId: "agy", profileId: null, models };
  }

  async prompt(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    attachments: ImageAttachmentInput[] = [],
  ): Promise<void> {
    const turn = this.beginTurn(sessionId, prompt, system, model, attachments, null);
    // Attach before awaiting ready: when applyTarget fails, ready and done
    // reject together and done would otherwise go unhandled.
    turn.done.catch(() => undefined);
    await turn.ready;
    // Turn completion and failure are delivered as idle/error events.
  }

  async promptText(sessionId: string, prompt: string, system?: string, model?: RuntimeModelRef): Promise<string> {
    const turn = this.beginTurn(sessionId, prompt, system, model, [], this.turnTimeoutMs);
    turn.done.catch(() => undefined);
    await turn.ready;
    return turn.done;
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
      throw new RuntimeStructuredOutputError(`Antigravity returned invalid structured output: ${errorMessage(error)}`);
    }
  }

  async respondPermission(
    sessionId: string,
    requestId: string,
    reply: AgentRuntimePermissionReply,
  ): Promise<boolean> {
    const pending = this.permissions.get(requestId);
    if (!pending || pending.sessionId !== sessionId) return false;
    this.permissions.delete(requestId);
    const option = pickPermissionOption(pending.options, reply);
    if (option) {
      this.write({ jsonrpc: "2.0", id: pending.rpcId, result: { outcome: { outcome: "selected", optionId: option.optionId } } });
    } else {
      this.write({ jsonrpc: "2.0", id: pending.rpcId, result: { outcome: { outcome: "cancelled" } } });
    }
    this.emit({ kind: "permission-replied", sessionId, requestId, reply });
    return true;
  }

  async abort(sessionId: string): Promise<boolean> {
    this.assertSession(sessionId);
    this.write({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: this.wireSessionId ?? sessionId } });
    return true;
  }

  async stop(): Promise<void> {
    if (this._status === "stopped" && !this.child) return;
    this.stopping = true;
    this.setStatus("stopping");
    const child = this.child;
    this.child = null;
    for (const pending of this.pending.values()) {
      if (pending.timeout) clearTimeout(pending.timeout);
      pending.reject(new Error("Antigravity ACP stopped before the request completed."));
    }
    this.pending.clear();
    this.permissions.clear();
    const bridge = this.bridge;
    this.bridge = null;
    if (bridge) await bridge.close();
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
    this.appliedEffort = null;
    this.startOptions = null;
    this.sessionKey = null;
    this.wireSessionId = null;
    this.streaming = false;
    this.turnText = "";
    this.stdoutBuffer = "";
    this.stderrTail = "";
    this.stopping = false;
    this.setStatus("stopped");
  }

  /**
   * Starts a turn. `ready` resolves once the prompt request is on the wire
   * (so immediate failures still throw from prompt()); `done` resolves with
   * the collected assistant text when the turn ends.
   */
  private beginTurn(
    sessionId: string,
    prompt: string,
    system: string | undefined,
    model: RuntimeModelRef | undefined,
    attachments: ImageAttachmentInput[],
    timeoutMs: number | null,
  ): { ready: Promise<void>; done: Promise<string> } {
    this.assertSession(sessionId);
    let markReady!: () => void;
    let failReady!: (error: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      failReady = reject;
    });
    const done = (async (): Promise<string> => {
      try {
        await this.applyTarget(model, this.startOptions?.target.reasoningEffort);
      } catch (error) {
        failReady(error);
        throw error;
      }
      const message = system?.trim() ? `${system.trim()}\n\n${prompt}` : prompt;
      const blocks: Record<string, unknown>[] = [
        { type: "text", text: message },
        ...attachments.map(acpImage),
      ];
      this.streaming = true;
      this.turnText = "";
      this.emit({ kind: "session-status", sessionId, status: "running" });
      const response = this.request("session/prompt", {
        sessionId: this.wireSessionId ?? sessionId,
        prompt: blocks,
      }, timeoutMs);
      markReady();
      try {
        const result = await response;
        this.streaming = false;
        const stopReason = stringValue(result.stopReason);
        if (stopReason && stopReason !== "end_turn" && stopReason !== "cancelled" && stopReason !== "refusal" && stopReason !== "max_tokens" && stopReason !== "max_turn_requests") {
          throw new Error(`Antigravity turn ended with stop reason ${stopReason}.`);
        }
        this.emit({ kind: "idle", sessionId });
        return this.turnText;
      } catch (error) {
        this.streaming = false;
        const runtimeError = agyRuntimeError(errorMessage(error));
        this.emit({ kind: "error", sessionId, message: runtimeError.message, runtimeError });
        throw new AgentRuntimeError(runtimeError);
      }
    })();
    return { ready, done };
  }

  private async applyMode(): Promise<void> {
    const options = this.startOptions;
    if (!options) return;
    const mode = agySessionMode(options);
    if (!mode) return;
    await this.request("session/set_mode", { sessionId: this.wireSessionId ?? this.sessionKey, modeId: mode });
  }

  private async applyTarget(model?: RuntimeModelRef, reasoningEffort?: string | null): Promise<void> {
    const normalized = this.normalizeTarget(model?.modelId, reasoningEffort);
    if (normalized.modelId && normalized.modelId !== this.appliedModel) {
      const result = await this.request("session/set_config_option", {
        sessionId: this.wireSessionId,
        configId: "model",
        value: normalized.modelId,
      });
      this.appliedModel = normalized.modelId;
      // A model switch can clamp or reset the thinking level.
      this.appliedEffort = null;
      this.updateCatalog(result);
    }
    if (normalized.effort && normalized.effort !== this.appliedEffort) {
      const result = await this.request("session/set_config_option", {
        sessionId: this.wireSessionId,
        configId: "thought_level",
        value: normalized.effort,
      });
      this.appliedEffort = normalized.effort;
      this.updateCatalog(result);
    }
  }

  /**
   * Accepts both catalog ids (`gemini-4-neon`) and the effort-suffixed ids
   * shown by `agy models` (`gemini-4-neon-high`), and clamps ctx efforts
   * (off/minimal/max) to levels agy offers.
   */
  private normalizeTarget(modelId: string | undefined, reasoningEffort: string | null | undefined): { modelId: string | null; effort: string | null } {
    let id = modelId?.trim() || null;
    let effort = reasoningEffort?.trim() || null;
    if (id && this.catalog.models.length > 0 && !this.catalog.models.some((entry) => entry.value === id)) {
      const match = id.match(EFFORT_SUFFIX_PATTERN);
      if (match?.[1] && match[2] && this.catalog.models.some((entry) => entry.value === match[1])) {
        id = match[1];
        effort = effort ?? match[2];
      }
    }
    if (effort) {
      const aliased = EFFORT_ALIASES[effort] ?? effort;
      effort = this.clampEffort(aliased);
    }
    return { modelId: id, effort };
  }

  private clampEffort(effort: string): string | null {
    if (this.catalog.efforts.length === 0 || this.catalog.efforts.includes(effort)) return effort;
    const targetIndex = EFFORT_ORDER.indexOf(effort as (typeof EFFORT_ORDER)[number]);
    if (targetIndex < 0) return null;
    // Pick the closest offered level, preferring the lower one on ties.
    let best: string | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const offered of this.catalog.efforts) {
      const index = EFFORT_ORDER.indexOf(offered as (typeof EFFORT_ORDER)[number]);
      if (index < 0) continue;
      const distance = Math.abs(index - targetIndex);
      if (distance < bestDistance || (distance === bestDistance && best !== null && index < EFFORT_ORDER.indexOf(best as (typeof EFFORT_ORDER)[number]))) {
        best = offered;
        bestDistance = distance;
      }
    }
    return best;
  }

  /** Merge model/effort metadata from session/new, session/load, and set_config_option responses. */
  private updateCatalog(source: Record<string, unknown>): void {
    const configOptions = arrayField(source.configOptions ?? source.config_options);
    for (const option of configOptions) {
      if (!isRecord(option)) continue;
      const id = stringValue(option.id);
      const currentValue = stringValue(option.currentValue) ?? stringValue(option.current_value);
      const values = arrayField(option.options).flatMap((entry): AgyCatalogModel[] => {
        if (!isRecord(entry)) return [];
        const value = stringValue(entry.value);
        if (!value) return [];
        return [{ value, name: stringValue(entry.name) ?? value }];
      });
      if (id === "model") {
        if (values.length > 0) this.catalog.models = values;
        if (currentValue) this.catalog.currentModel = currentValue;
      }
      if (id === "thought_level") {
        if (values.length > 0) this.catalog.efforts = values.map((entry) => entry.value);
        if (currentValue) this.catalog.currentEffort = currentValue;
      }
    }
    // Fallback for servers without configOptions: the model selector list.
    if (this.catalog.models.length === 0) {
      const models = isRecord(source.models) ? source.models : null;
      const available = arrayField(models?.availableModels ?? models?.available_models);
      const parsed = available.flatMap((entry): AgyCatalogModel[] => {
        if (!isRecord(entry)) return [];
        const modelId = stringValue(entry.modelId) ?? stringValue(entry.model_id);
        if (!modelId) return [];
        return [{ value: modelId, name: stringValue(entry.name) ?? modelId }];
      });
      if (parsed.length > 0) this.catalog.models = parsed;
    }
  }

  private request(type: string, params: Record<string, unknown>, timeoutMs: number | null = this.requestTimeoutMs): Promise<Record<string, unknown>> {
    this.requireChild();
    const id = `${this.runtimeId}-${++this.requestId}`;
    return new Promise((resolve, reject) => {
      let timeout: NodeJS.Timeout | null = null;
      if (timeoutMs !== null) {
        timeout = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`Antigravity ${type} request timed out.`));
        }, timeoutMs);
        timeout.unref();
      }
      this.pending.set(id, { resolve, reject, timeout });
      this.write({ jsonrpc: "2.0", id, method: type, params });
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
    const method = stringValue(value.method);
    const rpcId = typeof value.id === "string" || typeof value.id === "number" ? value.id : null;
    if (method && rpcId !== null) {
      this.handleServerRequest(method, rpcId, isRecord(value.params) ? value.params : {});
      return;
    }
    if (method === "session/update") {
      this.handleSessionUpdate(isRecord(value.params) ? value.params : {});
      return;
    }
    if (method) return; // other notifications (e.g. session/close echoes) are ignored
    const id = typeof value.id === "string" ? value.id : typeof value.id === "number" ? String(value.id) : null;
    if (id) this.handleResponse(id, value);
  }

  private handleResponse(id: string, value: Record<string, unknown>): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    if (pending.timeout) clearTimeout(pending.timeout);
    if (isRecord(value.error)) {
      pending.reject(new Error(stringValue(value.error.message) ?? "Antigravity request failed."));
      return;
    }
    pending.resolve(isRecord(value.result) ? value.result : {});
  }

  private handleServerRequest(method: string, rpcId: string | number, params: Record<string, unknown>): void {
    if (method === "session/request_permission") {
      const sessionId = this.sessionKey ?? stringValue(params.sessionId) ?? "unknown";
      const toolCall = isRecord(params.toolCall) ? params.toolCall : null;
      const options = arrayField(params.options).flatMap((entry): AcpPermissionOption[] => {
        if (!isRecord(entry)) return [];
        const optionId = stringValue(entry.optionId) ?? stringValue(entry.option_id);
        if (!optionId) return [];
        return [{ optionId, kind: stringValue(entry.kind) ?? "" }];
      });
      const requestId = `agy:${rpcId}`;
      this.permissions.set(requestId, { sessionId, rpcId, options });
      const title = toolCall ? stringValue(toolCall.title) ?? stringValue(toolCall.name) : undefined;
      const locations = toolCall ? arrayField(toolCall.locations).flatMap((entry) => {
        if (!isRecord(entry)) return [];
        const locationPath = stringValue(entry.path);
        return locationPath ? [locationPath] : [];
      }) : [];
      const request: TaskPermissionRequest = {
        requestId,
        sessionId,
        action: toolCall ? stringValue(toolCall.kind) ?? stringValue(toolCall.name) ?? "tool" : "tool",
        resources: [title, ...locations].filter((value): value is string => Boolean(value)),
        metadata: params,
      };
      this.emit({ kind: "permission", request });
      return;
    }
    // Unknown agent-to-client request: refuse it so the agent does not hang.
    this.write({ jsonrpc: "2.0", id: rpcId, error: { code: -32601, message: `ctx does not implement ${method}.` } });
  }

  private handleSessionUpdate(params: Record<string, unknown>): void {
    const sessionId = this.sessionKey ?? stringValue(params.sessionId) ?? "unknown";
    const update = isRecord(params.update) ? params.update : {};
    const kind = stringValue(update.sessionUpdate) ?? stringValue(update.session_update);
    if (kind === "agent_message_chunk") {
      const content = isRecord(update.content) ? update.content : {};
      const text = stringValue(content.text) ?? "";
      if (text) {
        this.turnText += text;
        this.emit({ kind: "text", sessionId, text, delta: text });
      }
      return;
    }
    if (kind === "tool_call" || kind === "tool_call_update") {
      const name = stripIdeToolPrefix(stringValue(update.name) ?? stringValue(update.title) ?? "tool");
      const title = stringValue(update.title);
      const status = acpToolStatus(stringValue(update.status), kind === "tool_call");
      const detail = toolCallDetail(update);
      const callId = stringValue(update.toolCallId) ?? stringValue(update.tool_call_id);
      this.emit({
        kind: "tool",
        sessionId,
        tool: name,
        status,
        ...(callId ? { callId } : {}),
        ...(title && title !== name ? { title } : {}),
        ...(detail ? { detail } : {}),
      });
      return;
    }
    if (kind === "config_option_update") {
      this.updateCatalog({ configOptions: update.configOptions ?? update.config_options });
      return;
    }
    this.emit({ kind: "raw", type: kind ?? "session/update", sessionId });
  }

  private assertSession(sessionId: string): void {
    this.requireStartOptions();
    if (this.sessionKey && this.sessionKey !== sessionId) {
      throw new Error("Antigravity session does not match the active ACP process.");
    }
    this.sessionKey = sessionId;
  }

  private requireChild(): ChildProcessWithoutNullStreams {
    if (!this.child) throw new Error("Antigravity ACP is not running.");
    return this.child;
  }

  private requireStartOptions(): AgentRuntimeStartOptions {
    if (this._status !== "running" || !this.startOptions) throw new Error("Antigravity ACP is not ready.");
    return this.startOptions;
  }

  private handleCrash(message: string): void {
    if (this.stopping || this._status === "crashed") return;
    this.child = null;
    this._status = "crashed";
    const detail = this.stderrTail.trim();
    const full = detail ? `${message} ${detail.slice(-1_500)}` : message;
    for (const pending of this.pending.values()) {
      if (pending.timeout) clearTimeout(pending.timeout);
      pending.reject(new Error(full));
    }
    this.pending.clear();
    this.permissions.clear();
    const bridge = this.bridge;
    this.bridge = null;
    if (bridge) void bridge.close();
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

/**
 * Maps ctx access/workspace modes to an ACP session mode. Returns null when
 * the agy default already matches ("full" is handled by the spawn flag).
 */
export function agySessionMode(options: Pick<AgentRuntimeStartOptions, "candidate" | "workspaceMode" | "accessMode">): string | null {
  if (options.candidate) return "plan";
  if (options.workspaceMode === "read_only") return "plan";
  if (options.accessMode === "auto") return "auto";
  return null;
}

export function acpSpawnArgs(options: AgentRuntimeStartOptions, bridgePort: number | null): string[] {
  const args = ["acp"];
  if (bridgePort !== null) args.push("--ide-mcp-port", String(bridgePort));
  if (options.candidate || options.workspaceMode === "read_only") {
    // Plan mode alone is a behavioral hint; --sandbox adds terminal
    // restrictions so a read-only agent cannot write through the shell.
    args.push("--sandbox");
  }
  if (!options.candidate && options.workspaceMode !== "read_only" && options.accessMode === "full") {
    args.push("--dangerously-skip-permissions");
  }
  return args;
}

/** Antigravity bills every model through the Gemini/Antigravity subscription. */
export function agyModelProvider(modelId: string): string {
  const normalized = modelId.toLowerCase();
  if (normalized.startsWith("claude")) return "anthropic";
  if (normalized.startsWith("gpt") || normalized.startsWith("o")) return "openai";
  return "google";
}

function stripIdeToolPrefix(name: string): string {
  return name.startsWith(IDE_TOOL_PREFIX) ? name.slice(IDE_TOOL_PREFIX.length) : name;
}

function acpToolStatus(status: string | undefined, isNewCall: boolean): "pending" | "running" | "completed" | "error" {
  if (status === "completed") return "completed";
  if (status === "failed" || status === "error") return "error";
  if (status === "pending" && isNewCall) return "pending";
  return "running";
}

function toolCallDetail(update: Record<string, unknown>): string | undefined {
  const sections: string[] = [];
  const rawInput = update.rawInput ?? update.raw_input;
  if (isRecord(rawInput) && Object.keys(rawInput).length > 0) {
    sections.push(`Input\n${JSON.stringify(rawInput, null, 2)}`);
  }
  const rawOutput = update.rawOutput ?? update.raw_output;
  if (rawOutput !== undefined && rawOutput !== null) {
    const rendered = typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput, null, 2);
    if (rendered.trim()) sections.push(`Output\n${rendered}`);
  }
  return sections.length > 0 ? sections.join("\n\n").slice(0, 20_000) : undefined;
}

function pickPermissionOption(options: AcpPermissionOption[], reply: AgentRuntimePermissionReply): AcpPermissionOption | null {
  if (reply === "once") {
    // A one-time approval must never escalate to a permanent allowance. The
    // optionId fallback only applies when the server sent no kind at all.
    return options.find((option) => option.kind === "allow_once")
      ?? options.find((option) => option.kind === "" && option.optionId.toLowerCase() === "allow")
      ?? null;
  }
  return options.find((option) => option.kind === "reject_once")
    ?? options.find((option) => option.kind === "reject_always")
    ?? options.find((option) => option.kind.includes("reject") || option.optionId.toLowerCase().includes("deny"))
    ?? null;
}

function acpImage(attachment: ImageAttachmentInput): Record<string, unknown> {
  return {
    type: "image",
    data: Buffer.from(attachment.data).toString("base64"),
    mimeType: attachment.mimeType,
  };
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match?.[1]?.trim() ?? trimmed;
}

function agyRuntimeError(message: string): RuntimeError {
  const limited = /429|rate.?limit|resource.?exhausted|quota.*exhaust/i.test(message);
  const auth = /401|403|unauthenticated|unauthorized|login required|not authenticated/i.test(message);
  const retryable = !limited && !auth && isTransportFailure(message);
  return {
    runtimeId: "agy",
    category: limited ? "rate_limit" : auth ? "auth" : retryable ? "transport" : "provider",
    message,
    retryable,
  };
}

/**
 * TCP bridge between agy's IDE tool channel (`--ide-mcp-port`) and the ctx
 * tool session. agy speaks newline-delimited JSON-RPC here, opening with a
 * `server/discover` handshake before classic MCP `initialize`; tool calls
 * may arrive on fresh connections, so every connection is served until close.
 *
 * Threat model: the channel has no credential field, so the ephemeral
 * loopback port is the only capability. Exposure is limited by binding to
 * 127.0.0.1, a handshake deadline, a connection cap, and frame limits; every
 * tool call still passes through the ctx ToolHost policy/approval checks.
 */
export class AgyToolBridge {
  private static readonly MAX_FRAME_BYTES = 64_000;
  private static readonly MAX_CONNECTIONS = 8;
  private static readonly DEFAULT_HANDSHAKE_TIMEOUT_MS = 10_000;

  private readonly sockets = new Set<Socket>();

  private constructor(
    private readonly session: AgentToolSession,
    private readonly server: TcpServer,
    readonly port: number,
    private readonly handshakeTimeoutMs: number,
  ) {}

  static async start(session: AgentToolSession, options: { handshakeTimeoutMs?: number } = {}): Promise<AgyToolBridge> {
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    server.unref();
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Antigravity tool bridge failed to bind.");
    const bridge = new AgyToolBridge(session, server, address.port, options.handshakeTimeoutMs ?? AgyToolBridge.DEFAULT_HANDSHAKE_TIMEOUT_MS);
    server.on("connection", (socket) => bridge.handleConnection(socket));
    return bridge;
  }

  async close(): Promise<void> {
    // server.close() waits for open connections; agy may hold its channel.
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private handleConnection(socket: Socket): void {
    if (this.sockets.size >= AgyToolBridge.MAX_CONNECTIONS) {
      socket.destroy();
      return;
    }
    this.sockets.add(socket);
    socket.once("close", () => this.sockets.delete(socket));
    socket.setEncoding("utf8");
    // The deadline only guards the handshake; it is lifted once a valid
    // JSON-RPC message arrives, because established connections may idle for
    // minutes while a human answers a tool approval.
    socket.setTimeout(this.handshakeTimeoutMs);
    socket.on("timeout", () => socket.destroy());
    socket.on("error", () => socket.destroy());
    let buffer = "";
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer, "utf8") > AgyToolBridge.MAX_FRAME_BYTES) {
        socket.destroy();
        return;
      }
      for (;;) {
        const newline = buffer.indexOf("\n");
        if (newline < 0) return;
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        void this.handleMessage(socket, message);
      }
    });
  }

  private async handleMessage(socket: Socket, value: unknown): Promise<void> {
    if (!isRecord(value)) return;
    const method = stringValue(value.method);
    if (!method) return;
    // A valid JSON-RPC message lifts the handshake deadline.
    socket.setTimeout(0);
    const id = typeof value.id === "string" || typeof value.id === "number" ? value.id : null;
    if (method.startsWith("notifications/")) return;
    if (method === "server/discover" || method === "initialize") {
      this.respond(socket, id, {
        protocolVersion: method === "server/discover" ? "2026-07-28" : "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "ctx-tools", version: "0.1.0" },
      });
      return;
    }
    if (method === "ping") {
      this.respond(socket, id, {});
      return;
    }
    if (method === "tools/list") {
      this.respond(socket, id, {
        tools: this.session.toolSpecs.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
      });
      return;
    }
    if (method === "tools/call") {
      const params = isRecord(value.params) ? value.params : {};
      const name = stripIdeToolPrefix(stringValue(params.name) ?? "");
      try {
        if (!name) throw new Error("tool name required");
        const text = await this.session.invoke(name, params.arguments ?? {}, id === null ? undefined : String(id));
        this.respond(socket, id, { content: [{ type: "text", text }] });
      } catch (error) {
        this.respondError(socket, id, errorMessage(error));
      }
      return;
    }
    if (id !== null) this.respondError(socket, id, `Method not found: ${method}`);
  }

  private respond(socket: Socket, id: string | number | null, result: Record<string, unknown>): void {
    if (id === null) return;
    socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  }

  private respondError(socket: Socket, id: string | number | null, message: string): void {
    if (id === null) return;
    socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } })}\n`);
  }
}

export interface InspectAgyInstallationOptions {
  binaryPath?: string;
  expectedVersion?: string;
}

export async function inspectAgyInstallation(options: InspectAgyInstallationOptions = {}): Promise<RuntimeDescriptor> {
  const binaryPath = options.binaryPath ?? "agy";
  const expectedVersion = options.expectedVersion ?? EXPECTED_AGY_VERSION;
  let resolvedPath: string | null = null;
  try {
    const resolved = await resolveRuntimeBinary(binaryPath);
    resolvedPath = resolved.binaryPath;
    const result = await execFileAsync(resolvedPath, ["--version"], {
      encoding: "utf8",
      env: resolved.env,
    });
    const version = parseRuntimeVersion(result.stdout.trim() || result.stderr.trim());
    const compatible = version !== null && compareRuntimeVersions(version, expectedVersion) >= 0;
    return {
      id: "agy",
      label: "Antigravity",
      installed: true,
      compatible,
      expectedVersion,
      binaryPath: resolvedPath,
      version,
      issue: compatible ? null : `Antigravity ${expectedVersion} or newer is required; found ${version ?? "an unknown version"}.`,
      profiles: [{ id: "", label: "Default", isDefault: true }],
      supportsConversationResume: true,
    };
  } catch (error) {
    return {
      id: "agy",
      label: "Antigravity",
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
