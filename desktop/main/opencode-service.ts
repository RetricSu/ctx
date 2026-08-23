import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, stat } from "node:fs/promises";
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
  type RuntimeInspection,
} from "../shared/ipc.js";

const execFileAsync = promisify(execFile);
const LOOPBACK_HOST = "127.0.0.1";

export type OpenCodeMode = "candidate" | "implementation";
export type PermissionReply = "once" | "reject";
export type ServiceStatus = "stopped" | "starting" | "running" | "stopping" | "crashed";

export interface PermissionRequest {
  requestId: string;
  sessionId: string;
  action: string;
  resources: string[];
  metadata: Record<string, unknown>;
}

export type OpenCodeServiceEvent =
  | { kind: "server"; status: ServiceStatus; detail?: string }
  | { kind: "connected" }
  | { kind: "text"; sessionId: string; text: string; delta?: string }
  | {
      kind: "tool";
      sessionId: string;
      tool: string;
      status: "pending" | "running" | "completed" | "error";
      title?: string;
    }
  | { kind: "permission"; request: PermissionRequest }
  | { kind: "permission-replied"; sessionId: string; requestId: string; reply: string }
  | { kind: "session-status"; sessionId: string; status: string }
  | { kind: "idle"; sessionId: string }
  | { kind: "error"; sessionId?: string; message: string }
  | { kind: "raw"; type: string; sessionId?: string };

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
  promptAsync(sessionId: string, prompt: string, system?: string): Promise<void>;
  replyPermission(requestId: string, reply: PermissionReply): Promise<boolean>;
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
  cwd: string;
  mode: OpenCodeMode;
}

export class OpenCodeService {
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
  private stopping = false;
  private _status: ServiceStatus = "stopped";

  constructor(options: OpenCodeServiceOptions = {}) {
    this.binaryPath = options.binaryPath ?? "opencode";
    this.expectedVersion = options.expectedVersion ?? EXPECTED_OPENCODE_VERSION;
    this.startupTimeoutMs = options.startupTimeoutMs ?? 15_000;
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
    if (this._status === "crashed") {
      await this.stop();
    }

    const cwd = path.resolve(options.cwd);
    const cwdStat = await stat(cwd).catch(() => null);
    if (!cwdStat?.isDirectory()) {
      throw new Error(`OpenCode working directory does not exist: ${cwd}`);
    }

    const inspection = await this.inspectInstallation();
    if (!inspection.compatible || !inspection.binaryPath) {
      throw new Error(inspection.issue ?? `OpenCode ${this.expectedVersion} is required.`);
    }

    this.setStatus("starting");
    this.stopping = false;
    this.currentDirectory = cwd;

    const port = await this.dependencies.reservePort();
    const password = this.dependencies.randomPassword();
    const baseUrl = `http://${LOOPBACK_HOST}:${port}`;
    const config = permissionConfig(options.mode);
    const child = this.dependencies.spawnServer(
      inspection.binaryPath,
      ["serve", "--hostname", LOOPBACK_HOST, "--port", String(port)],
      {
        cwd,
        env: {
          ...process.env,
          OPENCODE_SERVER_USERNAME: "opencode",
          OPENCODE_SERVER_PASSWORD: password,
          OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
        },
      },
    );
    this.child = child;
    child.stdout.resume();
    child.stderr.resume();
    child.once("error", (error) => this.handleChildError(error));
    child.on("exit", (code, signal) => this.handleChildExit(code, signal));

    const client = this.dependencies.createClient({
      baseUrl,
      directory: cwd,
      username: "opencode",
      password,
    });
    this.client = client;

    try {
      await this.waitForHealth(client, child);
      this.eventAbort = new AbortController();
      this.eventLoop = this.consumeEvents(client, this.eventAbort.signal);
      this.setStatus("running");
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async createSession(title: string): Promise<string> {
    const client = this.requireClient();
    const session = await client.createSession(title);
    return session.id;
  }

  async prompt(sessionId: string, prompt: string, system?: string): Promise<void> {
    await this.requireClient().promptAsync(sessionId, prompt, system);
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

  async abort(sessionId: string): Promise<boolean> {
    return this.requireClient().abort(sessionId);
  }

  async stop(): Promise<void> {
    if (this._status === "stopped") {
      return;
    }

    this.stopping = true;
    this.setStatus("stopping");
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
    this.stopping = false;
    this.setStatus("stopped");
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

    const detail = lastError instanceof Error ? ` ${lastError.message}` : "";
    throw new Error(`OpenCode server did not become healthy in time.${detail}`);
  }

  private async consumeEvents(
    client: OpenCodeClientPort,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const result = await client.subscribe(signal);
      for await (const sdkEvent of result.stream) {
        if (signal.aborted) break;
        for (const event of normalizeSdkEvent(sdkEvent)) {
          this.emit(event);
        }
      }
    } catch (error) {
      if (!signal.aborted && !this.stopping) {
        this.emit({
          kind: "error",
          message: error instanceof Error ? error.message : String(error),
        });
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
    if (path.isAbsolute(binaryPath)) {
      await access(binaryPath);
      resolvedPath = binaryPath;
    } else {
      const located = await execFileAsync("/usr/bin/which", [binaryPath], {
        encoding: "utf8",
      });
      resolvedPath = located.stdout.trim().split(/\r?\n/)[0] ?? null;
    }

    if (!resolvedPath) throw new Error("OpenCode binary was not found on PATH.");
    const result = await execFileAsync(resolvedPath, ["--version"], {
      encoding: "utf8",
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

function permissionConfig(mode: OpenCodeMode): Record<string, unknown> {
  if (mode === "candidate") {
    return {
      permission: {
        edit: "deny",
        bash: "deny",
        task: "deny",
        external_directory: "deny",
        webfetch: "deny",
        websearch: "deny",
      },
    };
  }

  return {
    permission: {
      edit: "allow",
      bash: "ask",
      task: "deny",
      external_directory: "deny",
    },
  };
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
    async promptAsync(sessionId, prompt, system) {
      const parameters = {
        sessionID: sessionId,
        parts: [{ type: "text" as const, text: prompt }],
        ...(system ? { system } : {}),
      };
      await client.session.promptAsync(parameters, { throwOnError: true });
    },
    async replyPermission(requestId, reply) {
      const result = await client.permission.reply(
        { requestID: requestId, reply },
        { throwOnError: true },
      );
      return result.data;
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

function waitForExit(child: ChildProcessPort): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => child.once("exit", () => resolve()));
}

function normalizeSdkEvent(input: unknown): OpenCodeServiceEvent[] {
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
    return [{
      kind: "tool",
      sessionId,
      tool,
      status,
      ...(typeof properties.title === "string" ? { title: properties.title } : {}),
    }];
  }

  if (type === "message.part.updated") {
    const part = isRecord(properties.part) ? properties.part : {};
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
      return [{
        kind: "tool",
        sessionId: partSessionId,
        tool: stringValue(part.tool) ?? "tool",
        status,
        ...(typeof state.title === "string" ? { title: state.title } : {}),
      }];
    }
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
    const statusValue = isRecord(properties.status)
      ? stringValue(properties.status.type)
      : stringValue(properties.status);
    return [{ kind: "session-status", sessionId, status: statusValue ?? "unknown" }];
  }
  if (type === "session.error") {
    return [{
      kind: "error",
      ...(sessionId ? { sessionId } : {}),
      message: stringValue(properties.message) ?? JSON.stringify(properties.error ?? properties),
    }];
  }

  return [{ kind: "raw", type, ...(sessionId ? { sessionId } : {}) }];
}

function toolStatus(value: unknown): "pending" | "running" | "completed" | "error" {
  return value === "running" || value === "completed" || value === "error" ? value : "pending";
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

const defaultDependencies: OpenCodeServiceDependencies = {
  inspectInstallation: inspectOpenCodeInstallation,
  reservePort: reserveLoopbackPort,
  spawnServer: spawnOpenCodeServer,
  createClient: createSdkClient,
  randomPassword: () => randomBytes(32).toString("base64url"),
  now: () => Date.now(),
  delay: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};
