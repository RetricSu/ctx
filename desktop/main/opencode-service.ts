import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import {
  createOpencodeClient,
  type OpencodeClientConfig,
} from "@opencode-ai/sdk/v2";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  EXPECTED_OPENCODE_VERSION,
  type ImageAttachmentInput,
  type OpenCodeModelCatalog,
  type OpenCodeModelRef,
  type RuntimeModelCatalog,
  type RuntimeModelRef,
  type RuntimeTarget,
  type RuntimeInspection,
  type RuntimeError,
  type TaskQuestionRequest,
} from "../shared/ipc.js";
import type { TaskAccessMode } from "../shared/ipc.js";
import {
  AgentRuntimeError,
  RuntimeStructuredOutputError,
  type AgentRuntimeEvent,
  type AgentRuntimePermissionReply,
  type AgentRuntimeService,
  type AgentRuntimeStatus,
} from "./agent-runtime.js";
import { resolveRuntimeBinary, runtimeProcessEnvironment } from "./runtime-binary.js";
import { runtimeToolAdapters, type AgentToolSession } from "./agent-tools.js";
import { isTransportFailure } from "../shared/transport.js";

const execFileAsync = promisify(execFile);
const LOOPBACK_HOST = "127.0.0.1";

export type PermissionReply = AgentRuntimePermissionReply;
export type ServiceStatus = AgentRuntimeStatus;

export class OpenCodeStructuredOutputError extends RuntimeStructuredOutputError {}

export interface PermissionRequest {
  requestId: string;
  sessionId: string;
  action: string;
  resources: string[];
  metadata: Record<string, unknown>;
}

export type OpenCodeServiceEvent = AgentRuntimeEvent;

interface SessionInfo {
  id: string;
}

interface HealthInfo {
  healthy: true;
  version: string;
}

interface EventStream {
  stream: AsyncIterable<unknown>;
}

export interface OpenCodeClientPort {
  health(signal?: AbortSignal): Promise<HealthInfo>;
  subscribe(signal: AbortSignal): Promise<EventStream>;
  createSession(title: string): Promise<SessionInfo>;
  listModels(): Promise<OpenCodeModelCatalog>;
  promptAsync(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: OpenCodeModelRef,
    attachments?: ImageAttachmentInput[],
    variant?: string,
  ): Promise<void>;
  promptText(sessionId: string, prompt: string, system?: string, model?: OpenCodeModelRef, variant?: string): Promise<string>;
  promptStructured(sessionId: string, prompt: string, schema: Record<string, unknown>, system?: string, model?: OpenCodeModelRef, variant?: string): Promise<unknown>;
  replyPermission(requestId: string, reply: PermissionReply): Promise<boolean>;
  replyQuestion?(requestId: string, answers: string[][], sessionId?: string, protocol?: "legacy" | "v2"): Promise<boolean>;
  rejectQuestion?(requestId: string, sessionId?: string, protocol?: "legacy" | "v2"): Promise<boolean>;
  abort(sessionId: string): Promise<boolean>;
  dispose(): Promise<boolean>;
}

export interface ChildProcessPort {
  readonly pid?: number | undefined;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  once(event: "error", listener: (error: Error) => void): this;
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface ClientFactoryOptions {
  baseUrl: string;
  directory: string;
  username: string;
  password: string;
}

export interface OpenCodeServiceDependencies {
  inspectInstallation: (binaryPath: string, expectedVersion: string) => Promise<RuntimeInspection>;
  reservePort: () => Promise<number>;
  spawnServer: (
    binaryPath: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
  ) => ChildProcessPort;
  createClient: (options: ClientFactoryOptions) => OpenCodeClientPort;
  randomPassword: () => string;
  now: () => number;
  delay: (milliseconds: number) => Promise<void>;
}

export interface OpenCodeServiceOptions {
  binaryPath?: string;
  expectedVersion?: string;
  startupTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  dependencies?: Partial<OpenCodeServiceDependencies>;
}

export interface StartOptions {
  installation?: RuntimeInspection;
  cwd: string;
  /** Candidate generation is a private read-only pipeline, not an Agent role. */
  candidate?: boolean;
  accessMode?: TaskAccessMode;
  workspaceMode?: "read_only" | "read_write";
  target?: RuntimeTarget;
  toolSession?: AgentToolSession;
}

export class OpenCodeService implements AgentRuntimeService {
  readonly runtimeId = "opencode" as const;
  private readonly binaryPath: string;
  private readonly expectedVersion: string;
  private readonly startupTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;
  private readonly dependencies: OpenCodeServiceDependencies;
  private readonly listeners = new Set<(event: OpenCodeServiceEvent) => void>();
  private child: ChildProcessPort | null = null;
  private client: OpenCodeClientPort | null = null;
  private eventAbort: AbortController | null = null;
  private eventLoop: Promise<void> | null = null;
  private currentDirectory: string | null = null;
  private lifecycleGeneration = 0;
  private startAbort: AbortController | null = null;
  private stopPromise: Promise<void> | null = null;
  private cleanupPromise: Promise<void> | null = null;
  private stopping = false;
  private reasoningEffort: string | null = null;
  private readonly pendingQuestions = new Map<string, TaskQuestionRequest>();
  private _status: ServiceStatus = "stopped";

  constructor(options: OpenCodeServiceOptions = {}) {
    this.binaryPath = options.binaryPath ?? "opencode";
    this.expectedVersion = options.expectedVersion ?? EXPECTED_OPENCODE_VERSION;
    this.startupTimeoutMs = options.startupTimeoutMs ?? 45_000;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? 3_000;
    this.dependencies = { ...defaultDependencies, ...options.dependencies };
  }

  get status(): ServiceStatus {
    return this._status;
  }

  subscribe(listener: (event: OpenCodeServiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async inspectInstallation(): Promise<RuntimeInspection> {
    return this.dependencies.inspectInstallation(this.binaryPath, this.expectedVersion);
  }

  async start(options: StartOptions): Promise<void> {
    if (this._status !== "stopped" && this._status !== "crashed") {
      throw new Error(`OpenCode server cannot start while ${this._status}.`);
    }
    const recoveringFromCrash = this._status === "crashed";
    const generation = ++this.lifecycleGeneration;
    const startAbort = new AbortController();
    this.startAbort = startAbort;
    this.stopping = recoveringFromCrash;
    this.setStatus("starting");

    try {
      if (recoveringFromCrash) {
        await abortable(this.cleanupResources(), startAbort.signal);
        if (generation === this.lifecycleGeneration && !startAbort.signal.aborted) {
          this.stopping = false;
        }
        this.assertStartCurrent(generation, startAbort.signal);
      }

      const cwd = path.resolve(options.cwd);
      const cwdStat = await this.awaitStart(
        stat(cwd).catch(() => null),
        generation,
        startAbort.signal,
      );
      if (!cwdStat?.isDirectory()) {
        throw new Error(`OpenCode working directory does not exist: ${cwd}`);
      }

      const inspection = await this.awaitStart(
        options.installation ? Promise.resolve(options.installation) : this.inspectInstallation(),
        generation,
        startAbort.signal,
      );
      if (!inspection.compatible || !inspection.binaryPath) {
        throw new Error(inspection.issue ?? `OpenCode ${this.expectedVersion} is required.`);
      }

      this.currentDirectory = cwd;
      this.reasoningEffort = options.target?.reasoningEffort ?? null;
      const port = await this.awaitStart(
        this.dependencies.reservePort(),
        generation,
        startAbort.signal,
      );
      const password = this.dependencies.randomPassword();
      const baseUrl = `http://${LOOPBACK_HOST}:${port}`;
      const config = permissionConfig(options.candidate, options.accessMode ?? "ask", options.workspaceMode ?? "read_write");
      const adapters = runtimeToolAdapters(options);
      if (adapters && Object.keys(adapters.opencodePermissions).length > 0) {
        Object.assign(config, { permission: mergePermission(config.permission, adapters.opencodePermissions) });
      }
      const serveArgs = [
        "serve",
        ...(options.candidate ? ["--pure"] : []),
        "--hostname",
        LOOPBACK_HOST,
        "--port",
        String(port),
      ];
      this.assertStartCurrent(generation, startAbort.signal);
      const child = this.dependencies.spawnServer(
        inspection.binaryPath,
        serveArgs,
        {
          cwd,
          env: {
            ...await runtimeProcessEnvironment(inspection.binaryPath),
            OPENCODE_SERVER_USERNAME: "opencode",
            OPENCODE_SERVER_PASSWORD: password,
            OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
            ...(adapters ? { OPENCODE_CONFIG_DIR: adapters.opencodePluginDir } : {}),
          },
        },
      );
      this.child = child;
      const startupOutput = captureStartupOutput(child);
      child.once("error", (error) => this.handleChildError(error));
      child.on("exit", (code, signal) => this.handleChildExit(code, signal));

      const client = this.dependencies.createClient({
        baseUrl,
        directory: cwd,
        username: "opencode",
        password,
      });
      this.client = client;

      await this.awaitStart(
        this.waitForHealth(client, child, startupOutput),
        generation,
        startAbort.signal,
      );
      this.eventAbort = new AbortController();
      const eventStream = await this.awaitStart(
        client.subscribe(this.eventAbort.signal),
        generation,
        startAbort.signal,
      );
      this.eventLoop = this.consumeEvents(eventStream.stream, this.eventAbort.signal);
      this.assertStartCurrent(generation, startAbort.signal);
      this.setStatus("running");
      this.assertStartCurrent(generation, startAbort.signal, "running");
    } catch (error) {
      const cancelled = error instanceof StartCancelledError
        || generation !== this.lifecycleGeneration
        || startAbort.signal.aborted;
      if (cancelled) {
        await this.stopPromise?.catch(() => undefined);
        throw new Error("OpenCode server start was cancelled.");
      }
      await this.stop();
      throw error;
    } finally {
      if (this.startAbort === startAbort) {
        this.startAbort = null;
      }
    }
  }

  async createSession(title: string): Promise<string> {
    const client = this.requireClient();
    const session = await client.createSession(title);
    return session.id;
  }

  async listModels(): Promise<RuntimeModelCatalog> {
    const catalog = await this.requireClient().listModels();
    return {
      runtimeId: "opencode",
      profileId: null,
      models: catalog.models.map((model) => ({
        ...model,
        runtimeId: "opencode",
        profileId: null,
        providerId: model.providerId,
        providerName: model.providerName,
        reasoningEfforts: model.variants,
        defaultReasoningEffort: null,
        isDefault: catalog.defaultModel?.providerId === model.providerId
          && catalog.defaultModel.modelId === model.modelId,
      })),
    };
  }

  async prompt(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    attachments: ImageAttachmentInput[] = [],
  ): Promise<void> {
    await this.requireClient().promptAsync(sessionId, prompt, system, asOpenCodeModel(model), attachments, this.reasoningEffort ?? undefined);
  }

  async promptText(sessionId: string, prompt: string, system?: string, model?: RuntimeModelRef): Promise<string> {
    return this.requireClient().promptText(sessionId, prompt, system, asOpenCodeModel(model), this.reasoningEffort ?? undefined);
  }

  async promptStructured(
    sessionId: string,
    prompt: string,
    schema: Record<string, unknown>,
    system?: string,
    model?: RuntimeModelRef,
  ): Promise<unknown> {
    return this.requireClient().promptStructured(sessionId, prompt, schema, system, asOpenCodeModel(model), this.reasoningEffort ?? undefined);
  }

  async respondPermission(
    sessionId: string,
    requestId: string,
    reply: PermissionReply,
  ): Promise<boolean> {
    if (!requestId || !sessionId) {
      throw new Error("A session id and permission request id are required.");
    }
    return this.requireClient().replyPermission(requestId, reply);
  }

  async respondQuestion(
    sessionId: string,
    requestId: string,
    answers: Record<string, string[]>,
    reject = false,
  ): Promise<boolean> {
    const request = this.pendingQuestions.get(requestId);
    if (!request || request.sessionId !== sessionId) return false;
    const client = this.requireClient();
    const result = reject
      ? client.rejectQuestion?.(requestId, sessionId, request.protocol)
      : client.replyQuestion?.(requestId, request.questions.map((question) => answers[question.id] ?? []), sessionId, request.protocol);
    if (!result) return false;
    const accepted = await result;
    if (accepted) {
      this.pendingQuestions.delete(requestId);
      this.emit({ kind: "question-replied", sessionId, requestId, answers, ...(reject ? { rejected: true } : {}) });
    }
    return accepted;
  }

  async steer(
    sessionId: string,
    prompt: string,
    attachments: ImageAttachmentInput[] = [],
    model?: RuntimeModelRef,
  ): Promise<boolean> {
    // OpenCode has no separate steer endpoint. Abort the current turn, then
    // submit the replacement to the same session.
    await this.abort(sessionId);
    await this.requireClient().promptAsync(sessionId, prompt, undefined, asOpenCodeModel(model), attachments, this.reasoningEffort ?? undefined);
    return true;
  }

  async abort(sessionId: string): Promise<boolean> {
    return this.requireClient().abort(sessionId);
  }

  stop(): Promise<void> {
    ++this.lifecycleGeneration;
    this.startAbort?.abort();
    if (this.stopPromise) return this.stopPromise;
    if (this._status === "stopped" && !this.hasResources()) return Promise.resolve();
    this.stopping = true;
    this.setStatus("stopping");
    const stopPromise = this.cleanupResources().finally(() => {
      this.pendingQuestions.clear();
      this.reasoningEffort = null;
      this.stopping = false;
      this.setStatus("stopped");
      if (this.stopPromise === stopPromise) this.stopPromise = null;
    });
    this.stopPromise = stopPromise;
    return stopPromise;
  }

  private hasResources(): boolean {
    return Boolean(this.child || this.client || this.eventAbort || this.eventLoop || this.cleanupPromise);
  }

  private cleanupResources(): Promise<void> {
    if (this.cleanupPromise) return this.cleanupPromise;
    const cleanupPromise = this.performCleanup().finally(() => {
      if (this.cleanupPromise === cleanupPromise) this.cleanupPromise = null;
    });
    this.cleanupPromise = cleanupPromise;
    return cleanupPromise;
  }

  private async performCleanup(): Promise<void> {
    this.eventAbort?.abort();

    const client = this.client;
    this.client = null;
    if (client) {
      await client.dispose().catch(() => false);
    }

    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = waitForExit(child);
      child.kill("SIGTERM");
      const graceful = await Promise.race([
        exited.then(() => true),
        this.dependencies.delay(this.shutdownTimeoutMs).then(() => false),
      ]);
      if (!graceful && child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await Promise.race([
          exited,
          this.dependencies.delay(this.shutdownTimeoutMs),
        ]);
      }
    }

    await this.eventLoop?.catch(() => undefined);
    this.child = null;
    this.eventAbort = null;
    this.eventLoop = null;
    this.currentDirectory = null;
  }

  private assertStartCurrent(
    generation: number,
    signal: AbortSignal,
    expectedStatus: ServiceStatus = "starting",
  ): void {
    if (
      signal.aborted
      || generation !== this.lifecycleGeneration
      || this._status !== expectedStatus
      || this.stopping
    ) {
      throw new StartCancelledError();
    }
  }

  private async awaitStart<T>(
    promise: Promise<T>,
    generation: number,
    signal: AbortSignal,
  ): Promise<T> {
    const value = await abortable(promise, signal);
    this.assertStartCurrent(generation, signal);
    return value;
  }

  private requireClient(): OpenCodeClientPort {
    if (this._status !== "running" || !this.client) {
      throw new Error("OpenCode server is not running.");
    }
    return this.client;
  }

  private async waitForHealth(
    client: OpenCodeClientPort,
    child: ChildProcessPort,
    startupOutput: () => string,
  ): Promise<void> {
    const deadline = this.dependencies.now() + this.startupTimeoutMs;
    let lastError: unknown;

    while (this.dependencies.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error("OpenCode server exited before becoming healthy.");
      }

      try {
        const health = await client.health(AbortSignal.timeout(1_000));
        if (health.healthy && health.version === this.expectedVersion) {
          return;
        }
        throw new Error(
          `OpenCode server reported ${health.version}; expected ${this.expectedVersion}.`,
        );
      } catch (error) {
        lastError = error;
        await this.dependencies.delay(75);
      }
    }

    const detail = lastError instanceof Error ? ` Last health error: ${lastError.message}.` : "";
    const output = startupOutput();
    throw new Error(`OpenCode server did not become healthy within ${Math.round(this.startupTimeoutMs / 1_000)} seconds.${detail}${output ? ` Startup output: ${output}` : ""}`);
  }

  private async consumeEvents(
    stream: AsyncIterable<unknown>,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const eventState: SdkEventState = { userMessageIds: new Set() };
      for await (const sdkEvent of stream) {
        if (signal.aborted) break;
        for (const event of normalizeSdkEvent(sdkEvent, eventState)) {
          if (event.kind === "question") this.pendingQuestions.set(event.request.requestId, event.request);
          this.emit(event);
        }
      }
      if (!signal.aborted && !this.stopping && this._status === "running") {
        this._status = "crashed";
        this.emit({ kind: "server", status: "crashed", detail: "OpenCode event stream ended unexpectedly." });
      }
    } catch (error) {
      if (!signal.aborted && !this.stopping && this._status !== "crashed") {
        const detail = error instanceof Error ? error.message : String(error);
        this._status = "crashed";
        this.emit({ kind: "server", status: "crashed", detail });
      }
    }
  }

  private handleChildError(error: Error): void {
    if (this.stopping) return;
    this._status = "crashed";
    this.emit({ kind: "server", status: "crashed", detail: error.message });
  }

  private handleChildExit(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.stopping || this._status === "stopped") return;
    this._status = "crashed";
    this.emit({
      kind: "server",
      status: "crashed",
      detail: `OpenCode server exited (${signal ?? code ?? "unknown"}).`,
    });
  }

  private setStatus(status: ServiceStatus): void {
    this._status = status;
    this.emit({ kind: "server", status });
  }

  private emit(event: OpenCodeServiceEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

export async function inspectOpenCodeInstallation(
  binaryPath = "opencode",
  expectedVersion = EXPECTED_OPENCODE_VERSION,
): Promise<RuntimeInspection> {
  let resolvedPath: string | null = null;
  try {
    const resolved = await resolveRuntimeBinary(binaryPath);
    resolvedPath = resolved.binaryPath;
    const result = await execFileAsync(resolvedPath, ["--version"], {
      encoding: "utf8",
      env: resolved.env,
    });
    const version = result.stdout.trim().split(/\s+/)[0] ?? null;
    if (version !== expectedVersion) {
      return {
        installed: true,
        compatible: false,
        expectedVersion,
        binaryPath: resolvedPath,
        version,
        issue: `OpenCode ${expectedVersion} is required; found ${version ?? "an unknown version"}.`,
      };
    }

    return {
      installed: true,
      compatible: true,
      expectedVersion,
      binaryPath: resolvedPath,
      version,
      issue: null,
    };
  } catch (error) {
    return {
      installed: false,
      compatible: false,
      expectedVersion,
      binaryPath: resolvedPath,
      version: null,
      issue: error instanceof Error ? error.message : String(error),
    };
  }
}

function permissionConfig(
  candidate: boolean | undefined,
  accessMode: TaskAccessMode,
  workspaceMode: "read_only" | "read_write",
): Record<string, unknown> {
  if (candidate) {
    return {
      permission: {
        "*": "deny",
        StructuredOutput: "allow",
      },
      tools: {
        read: false,
        edit: false,
        glob: false,
        grep: false,
        list: false,
        bash: false,
        task: false,
        webfetch: false,
        websearch: false,
        todowrite: false,
        lsp: false,
        skill: false,
      },
    };
  }

  if (workspaceMode === "read_only") {
    return {
      permission: {
        "*": "deny",
        read: "allow",
        glob: "allow",
        grep: "allow",
        list: "allow",
        lsp: "allow",
      },
      tools: {
        edit: false,
        bash: false,
        task: false,
        todowrite: false,
        skill: false,
      },
    };
  }

  if (accessMode === "full") return { permission: "allow" };
  if (accessMode === "auto") {
    return {
      permission: {
        "*": "allow",
        external_directory: "ask",
        doom_loop: "ask",
      },
    };
  }
  return {
    permission: {
      "*": "ask",
      read: "allow",
      glob: "allow",
      grep: "allow",
      list: "allow",
      lsp: "allow",
    },
  };
}

function mergePermission(current: unknown, extra: Record<string, string>): unknown {
  if (current === "allow") return { "*": "allow", ...extra };
  if (current && typeof current === "object" && !Array.isArray(current)) return { ...current, ...extra };
  return extra;
}

function createSdkClient(options: ClientFactoryOptions): OpenCodeClientPort {
  const authorization = Buffer.from(`${options.username}:${options.password}`, "utf8").toString(
    "base64",
  );
  const config: OpencodeClientConfig & { directory: string } = {
    baseUrl: options.baseUrl,
    directory: options.directory,
    headers: { Authorization: `Basic ${authorization}` },
    throwOnError: true,
  };
  const client = createOpencodeClient(config);

  return {
    async health(signal) {
      const result = await client.global.health({
        ...(signal ? { signal } : {}),
        throwOnError: true,
      });
      return result.data;
    },
    subscribe(signal) {
      return client.event.subscribe({}, { signal, throwOnError: true });
    },
    async createSession(title) {
      const result = await client.session.create({ title }, { throwOnError: true });
      return result.data;
    },
    async listModels() {
      const [result, configResult] = await Promise.all([
        client.provider.list({}, { throwOnError: true }),
        client.config.get({}, { throwOnError: true }),
      ]);
      const connected = new Set(result.data.connected);
      const defaultModel = parseOpenCodeModelRef(configResult.data.model);
      return {
        defaultModel,
        models: result.data.all
          .filter((provider) => connected.has(provider.id))
          .flatMap((provider) => Object.values(provider.models)
            .filter((model) => model.status !== "deprecated" && model.capabilities.toolcall)
            .map((model) => ({
              providerId: provider.id,
              providerName: provider.name,
              modelId: model.id,
              modelName: model.name,
              status: model.status,
              variants: Object.keys(model.variants ?? {}),
            })))
          .sort((left, right) => `${left.providerName}/${left.modelName}`.localeCompare(`${right.providerName}/${right.modelName}`)),
      };
    },
    async promptAsync(sessionId, prompt, system, model, attachments = [], variant) {
      const parameters = {
        sessionID: sessionId,
        parts: [
          { type: "text" as const, text: prompt },
          ...attachments.map((attachment) => ({
            type: "file" as const,
            mime: attachment.mimeType,
            filename: attachment.name,
            url: imageDataUrl(attachment),
          })),
        ],
        ...(system ? { system } : {}),
        ...(model ? { model: { providerID: model.providerId, modelID: model.modelId } } : {}),
        ...(variant ? { variant } : {}),
      };
      await client.session.promptAsync(parameters, { throwOnError: true });
    },
    async promptText(sessionId, prompt, system, model, variant) {
      const result = await client.session.prompt({
        sessionID: sessionId,
        parts: [{ type: "text", text: prompt }],
        ...(system ? { system } : {}),
        ...(model ? { model: { providerID: model.providerId, modelID: model.modelId } } : {}),
        ...(variant ? { variant } : {}),
      }, { throwOnError: true });
      if (result.data.info.error) {
        throw new AgentRuntimeError(openCodeRuntimeError(result.data.info.error, "OpenCode response failed."));
      }
      return result.data.parts
        .filter((part): part is typeof part & { type: "text"; text: string } => part.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join("\n");
    },
    async promptStructured(sessionId, prompt, schema, system, model, variant) {
      const result = await client.session.prompt({
        sessionID: sessionId,
        parts: [{ type: "text", text: prompt }],
        format: { type: "json_schema", schema },
        ...(system ? { system } : {}),
        ...(model ? { model: { providerID: model.providerId, modelID: model.modelId } } : {}),
        ...(variant ? { variant } : {}),
      }, { throwOnError: true });
      if (result.data.info.error) {
        const detail = structuredOutputErrorDetail(result.data.info.error);
        throw new OpenCodeStructuredOutputError(detail ?? "The model did not produce structured output.");
      }
      if (result.data.info.structured === undefined) {
        throw new Error("OpenCode returned no structured output.");
      }
      return result.data.info.structured;
    },
    async replyPermission(requestId, reply) {
      const result = await client.permission.reply(
        { requestID: requestId, reply },
        { throwOnError: true },
      );
      return result.data;
    },
    async replyQuestion(requestId, answers, sessionId, protocol) {
      if (protocol === "v2" && sessionId) {
        const result = await client.v2.session.question.reply({
          sessionID: sessionId,
          requestID: requestId,
          questionV2Reply: { answers },
        }, { throwOnError: true });
        return result.data === undefined || result.data === true;
      }
      const result = await client.question.reply({ requestID: requestId, answers }, { throwOnError: true });
      return result.data === true;
    },
    async rejectQuestion(requestId, sessionId, protocol) {
      if (protocol === "v2" && sessionId) {
        const result = await client.v2.session.question.reject({ sessionID: sessionId, requestID: requestId }, { throwOnError: true });
        return result.data === undefined || result.data === true;
      }
      const result = await client.question.reject({ requestID: requestId }, { throwOnError: true });
      return result.data === true;
    },
    async abort(sessionId) {
      const result = await client.session.abort(
        { sessionID: sessionId },
        { throwOnError: true },
      );
      return result.data;
    },
    async dispose() {
      const result = await client.instance.dispose({}, { throwOnError: true });
      return result.data;
    },
  };
}

function parseOpenCodeModelRef(value: unknown): OpenCodeModelRef | null {
  if (typeof value !== "string") return null;
  const separator = value.indexOf("/");
  if (separator <= 0 || separator === value.length - 1) return null;
  return { providerId: value.slice(0, separator), modelId: value.slice(separator + 1) };
}

function imageDataUrl(attachment: ImageAttachmentInput): string {
  return `data:${attachment.mimeType};base64,${Buffer.from(attachment.data).toString("base64")}`;
}

function structuredOutputErrorDetail(error: unknown): string | null {
  return extractErrorText(error) ?? null;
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
  return extractErrorText(data?.message, depth + 1)
    ?? extractErrorText(value.message, depth + 1)
    ?? extractErrorText(value.error, depth + 1)
    ?? stringValue(value.name);
}

function openCodeRuntimeError(value: unknown, fallback: string): RuntimeError {
  const message = extractErrorText(value) ?? fallback;
  const retryable = isTransportFailure(message);
  return {
    runtimeId: "opencode",
    category: retryable ? "transport" : "provider",
    message,
    retryable,
  };
}

async function reserveLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen({ host: LOOPBACK_HOST, port: 0, exclusive: true }, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not reserve a loopback port."));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function spawnOpenCodeServer(
  binaryPath: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): ChildProcessWithoutNullStreams {
  return spawn(binaryPath, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function captureStartupOutput(child: ChildProcessPort): () => string {
  let output = "";
  const append = (label: string) => (chunk: unknown) => {
    const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    output = `${output}${output ? " " : ""}${label}: ${text}`.replace(/\s+/g, " ").trim().slice(-2_000);
  };
  child.stdout.on("data", append("stdout"));
  child.stderr.on("data", append("stderr"));
  child.stdout.resume();
  child.stderr.resume();
  return () => output;
}

function waitForExit(child: ChildProcessPort): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => child.once("exit", () => resolve()));
}

class StartCancelledError extends Error {}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new StartCancelledError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new StartCancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

interface SdkEventState {
  userMessageIds: Set<string>;
}

function normalizeSdkEvent(input: unknown, state: SdkEventState): OpenCodeServiceEvent[] {
  if (!isRecord(input) || typeof input.type !== "string") return [];
  const type = input.type;
  const properties = isRecord(input.properties)
    ? input.properties
    : isRecord(input.data)
      ? input.data
      : {};
  const sessionId = stringValue(properties.sessionID);

  if (type === "server.connected") return [{ kind: "connected" }];

  if (type === "session.next.text.delta" && sessionId) {
    const delta = stringValue(properties.delta) ?? "";
    return [{ kind: "text", sessionId, text: delta, delta }];
  }

  if (type.startsWith("session.next.tool.") && sessionId) {
    const tool = stringValue(properties.tool)
      ?? stringValue(properties.toolID)
      ?? stringValue(properties.callID)
      ?? "tool";
    const status =
      type === "session.next.tool.called" || type === "session.next.tool.progress"
        ? "running"
        : type === "session.next.tool.success"
          ? "completed"
          : type === "session.next.tool.failed"
            ? "error"
            : "pending";
    const callId = stringValue(properties.callID) ?? stringValue(properties.id);
    const detail = toolEventDetail(properties);
    return [{
      kind: "tool",
      sessionId,
      tool,
      status,
      ...(typeof properties.title === "string" ? { title: properties.title } : {}),
      ...(callId ? { callId } : {}),
      ...(detail ? { detail } : {}),
    }];
  }

  if (type === "message.updated") {
    const info = isRecord(properties.info) ? properties.info : {};
    const messageId = stringValue(info.id);
    const role = stringValue(info.role);
    if (messageId && role === "user") state.userMessageIds.add(messageId);
    // An assistant message that ended in an error is a failed turn, not idle
    // completion. Surface it so TaskRunService fails (or reconnects) instead of
    // treating the following session.idle as a successful delivery.
    if (role === "assistant" && info.error !== undefined) {
      const runtimeError = openCodeRuntimeError(info.error, "The model provider failed this turn.");
      return [{ kind: "error", ...(sessionId ? { sessionId } : {}), message: runtimeError.message, runtimeError }];
    }
    return [{ kind: "raw", type }];
  }

  if (type === "message.part.updated") {
    const part = isRecord(properties.part) ? properties.part : {};
    const messageID = stringValue(part.messageID);
    if (messageID && state.userMessageIds.has(messageID)) return [{ kind: "raw", type }];
    const partSessionId = stringValue(part.sessionID) ?? sessionId;
    if (!partSessionId) return [{ kind: "raw", type }];
    if (part.type === "text") {
      return [{
        kind: "text",
        sessionId: partSessionId,
        text: stringValue(part.text) ?? "",
        ...(typeof properties.delta === "string" ? { delta: properties.delta } : {}),
      }];
    }
    if (part.type === "tool") {
      const state = isRecord(part.state) ? part.state : {};
      const status = toolStatus(state.status);
      const callId = stringValue(part.callID) ?? stringValue(part.id);
      const detail = toolEventDetail(state);
      return [{
        kind: "tool",
        sessionId: partSessionId,
        tool: stringValue(part.tool) ?? "tool",
        status,
        ...(typeof state.title === "string" ? { title: state.title } : {}),
        ...(callId ? { callId } : {}),
        ...(detail ? { detail } : {}),
      }];
    }
    if (part.type === "retry") {
      const attempt = numberValue(part.attempt);
      return [{
        kind: "retrying",
        sessionId: partSessionId,
        ...(attempt === undefined ? {} : { attempt }),
        message: extractErrorText(part.error) ?? "The model provider is retrying this request.",
      }];
    }
    return [{ kind: "raw", type, sessionId: partSessionId }];
  }

  if (type === "session.next.retried" || type === "session.next.retry") {
    const sessionRetryId = stringValue(properties.sessionID) ?? sessionId;
    if (!sessionRetryId) return [{ kind: "raw", type }];
    const attempt = numberValue(properties.attempt);
    return [{
      kind: "retrying",
      sessionId: sessionRetryId,
      ...(attempt === undefined ? {} : { attempt }),
      message: extractErrorText(properties.error) ?? "The model provider is reconnecting.",
    }];
  }

  if ((type === "question.asked" || type === "question.v2.asked") && sessionId) {
    const requestId = stringValue(properties.requestID) ?? stringValue(properties.id);
    const rawQuestions = Array.isArray(properties.questions) ? properties.questions : [];
    if (!requestId || rawQuestions.length === 0) return [{ kind: "raw", type, sessionId }];
    return [{
      kind: "question",
      request: {
        requestId,
        sessionId,
        questions: rawQuestions.flatMap((value, index) => normalizeQuestion(value, index)),
        protocol: type === "question.v2.asked" ? "v2" : "legacy",
      },
    }];
  }

  if (type === "permission.asked" || type === "permission.updated" || type === "permission.v2.asked") {
    const requestId = stringValue(properties.requestID) ?? stringValue(properties.id);
    if (!requestId || !sessionId) return [{ kind: "raw", type, ...(sessionId ? { sessionId } : {}) }];
    const resources = arrayOfStrings(properties.resources)
      ?? arrayOfStrings(properties.patterns)
      ?? (typeof properties.pattern === "string" ? [properties.pattern] : []);
    return [{
      kind: "permission",
      request: {
        requestId,
        sessionId,
        action: stringValue(properties.action)
          ?? stringValue(properties.permission)
          ?? stringValue(properties.type)
          ?? "unknown",
        resources,
        metadata: isRecord(properties.metadata) ? properties.metadata : {},
      },
    }];
  }

  if (type === "permission.replied" || type === "permission.v2.replied") {
    const requestId = stringValue(properties.requestID) ?? stringValue(properties.permissionID);
    if (requestId && sessionId) {
      return [{
        kind: "permission-replied",
        sessionId,
        requestId,
        reply: stringValue(properties.reply) ?? stringValue(properties.response) ?? "unknown",
      }];
    }
  }

  if (type === "session.idle" && sessionId) return [{ kind: "idle", sessionId }];
  if (type === "session.status" && sessionId) {
    const statusRecord = isRecord(properties.status) ? properties.status : {};
    const statusValue = stringValue(statusRecord.type)
      ?? stringValue(properties.status)
      ?? "unknown";
    // Session status "retry" is opencode's own reconnect loop (SessionStatus has
    // attempt/message/next). Surface it as a live reconnect signal so TaskRunService
    // keeps the run alive and tells the user, instead of sitting in silence.
    if (statusValue === "retry") {
      const attempt = numberValue(statusRecord.attempt);
      return [{
        kind: "retrying",
        sessionId,
        ...(attempt === undefined ? {} : { attempt }),
        message: stringValue(statusRecord.message) ?? "The model provider is reconnecting.",
      }];
    }
    return [{ kind: "session-status", sessionId, status: statusValue }];
  }
  if (type === "session.error") {
    const runtimeError = openCodeRuntimeError(properties, "OpenCode reported an error.");
    return [{
      kind: "error",
      ...(sessionId ? { sessionId } : {}),
      message: runtimeError.message,
      runtimeError,
    }];
  }

  return [{ kind: "raw", type, ...(sessionId ? { sessionId } : {}) }];
}

function toolStatus(value: unknown): "pending" | "running" | "completed" | "error" {
  return value === "running" || value === "completed" || value === "error" ? value : "pending";
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeQuestion(value: unknown, index: number): TaskQuestionRequest["questions"][number][] {
  if (!isRecord(value)) return [];
  const question = stringValue(value.question);
  if (!question) return [];
  const options = Array.isArray(value.options)
    ? value.options.flatMap((option) => {
      if (!isRecord(option) || typeof option.label !== "string") return [];
      return [{ label: option.label, description: stringValue(option.description) ?? "" }];
    })
    : [];
  return [{
    id: stringValue(value.id) ?? `question-${index + 1}`,
    header: stringValue(value.header) ?? `Question ${index + 1}`,
    question,
    options,
    ...(typeof value.multiple === "boolean" ? { multiple: value.multiple } : {}),
    ...(typeof value.custom === "boolean" ? { custom: value.custom, isOther: value.custom } : {}),
  }];
}

function toolEventDetail(value: Record<string, unknown>): string | undefined {
  const sections = [
    ["Input", value.input],
    ["Output", value.output],
    ["Error", value.error],
  ] as const;
  const detail = sections.flatMap(([label, item]) => {
    const formatted = formatToolValue(item);
    return formatted ? [`${label}\n${formatted}`] : [];
  }).join("\n\n");
  return detail ? detail.slice(0, 20_000) : undefined;
}

function formatToolValue(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return null;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function arrayOfStrings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string")
    ? value
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asOpenCodeModel(model: RuntimeModelRef | undefined): OpenCodeModelRef | undefined {
  if (!model) return undefined;
  if (!model.providerId) {
    throw new Error("OpenCode models require both a provider id and model id.");
  }
  return { providerId: model.providerId, modelId: model.modelId };
}

const defaultDependencies: OpenCodeServiceDependencies = {
  inspectInstallation: inspectOpenCodeInstallation,
  reservePort: reserveLoopbackPort,
  spawnServer: spawnOpenCodeServer,
  createClient: createSdkClient,
  randomPassword: () => randomBytes(32).toString("base64url"),
  now: () => Date.now(),
  delay: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};
