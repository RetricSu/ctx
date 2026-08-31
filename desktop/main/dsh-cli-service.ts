import { randomUUID } from "node:crypto";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promisify } from "node:util";
import type {
  ImageAttachmentInput,
  RuntimeDescriptor,
  RuntimeModelCatalog,
  RuntimeModelRef,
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
import { startRenameTaskBridge, type RenameTaskBridge } from "./rename-task-bridge.js";

const execFileAsync = promisify(execFile);
export const MINIMUM_DSH_VERSION = "0.1.1-rc.2";
export const EXPECTED_DSH_VERSION = MINIMUM_DSH_VERSION;

const MAX_PROMPT_BYTES = 160 * 1024;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

interface TranscriptEntry {
  role: "user" | "assistant";
  text: string;
}

export interface DshCliServiceOptions {
  binaryPath?: string;
  expectedVersion?: string;
  maxPromptBytes?: number;
  maxOutputBytes?: number;
}

export class DshCliService implements AgentRuntimeService {
  readonly runtimeId = "dsh" as const;
  private readonly binaryPath: string;
  private readonly expectedVersion: string;
  private readonly maxPromptBytes: number;
  private readonly maxOutputBytes: number;
  private readonly listeners = new Set<(event: AgentRuntimeEvent) => void>();
  private child: ChildProcessWithoutNullStreams | null = null;
  private activeTurn: Promise<string> | null = null;
  private startOptions: AgentRuntimeStartOptions | null = null;
  private resolvedBinaryPath: string | null = null;
  private processEnv: NodeJS.ProcessEnv | null = null;
  private sessionId: string | null = null;
  private systemPrompt = "";
  private transcript: TranscriptEntry[] = [];
  private aborting = false;
  private _status: AgentRuntimeStatus = "stopped";
  private renameBridge: RenameTaskBridge | null = null;

  constructor(options: DshCliServiceOptions = {}) {
    this.binaryPath = options.binaryPath ?? "dsh";
    this.expectedVersion = options.expectedVersion ?? EXPECTED_DSH_VERSION;
    this.maxPromptBytes = options.maxPromptBytes ?? MAX_PROMPT_BYTES;
    this.maxOutputBytes = options.maxOutputBytes ?? MAX_OUTPUT_BYTES;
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
      throw new Error("DeepSeek Harness currently supports only its headless profile.");
    }
    if (options.target.model || options.target.reasoningEffort) {
      throw new Error("DeepSeek Harness model selection is owned by the active dsh profile.");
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
    this.resolvedBinaryPath = inspection.binaryPath;
    this.processEnv = processEnv;
    this.sessionId = null;
    this.systemPrompt = "";
    this.transcript = [];
    this.aborting = false;
    if (options.onRenameTask && options.mode !== "candidate") {
      this.renameBridge = await startRenameTaskBridge(options.onRenameTask);
    }
    this.setStatus("starting");
    this.setStatus("running");
    this.emit({ kind: "connected" });
  }

  async createSession(_title: string): Promise<string> {
    this.requireStartOptions();
    if (this.sessionId) throw new Error("DeepSeek Harness already has an active logical session.");
    this.sessionId = `dsh-${randomUUID()}`;
    return this.sessionId;
  }

  async listModels(): Promise<RuntimeModelCatalog> {
    const options = this.requireStartOptions();
    return { runtimeId: "dsh", profileId: options.target.profileId, models: [] };
  }

  async prompt(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    attachments: ImageAttachmentInput[] = [],
  ): Promise<void> {
    this.beginTurn(sessionId, prompt, system, model, attachments).catch(() => undefined);
  }

  async promptText(sessionId: string, prompt: string, system?: string, model?: RuntimeModelRef): Promise<string> {
    return this.beginTurn(sessionId, prompt, system, model, []);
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
    _requestId: string,
    _reply: AgentRuntimePermissionReply,
  ): Promise<boolean> {
    return false;
  }

  async abort(sessionId: string): Promise<boolean> {
    this.assertSession(sessionId);
    if (!this.child) return false;
    this.aborting = true;
    await this.terminateChild();
    await this.activeTurn?.catch(() => undefined);
    return true;
  }

  async stop(): Promise<void> {
    if (this._status === "stopped" && !this.child) return;
    this.setStatus("stopping");
    this.aborting = true;
    await this.terminateChild();
    await this.activeTurn?.catch(() => undefined);
    this.child = null;
    this.activeTurn = null;
    this.startOptions = null;
    this.resolvedBinaryPath = null;
    this.processEnv = null;
    this.sessionId = null;
    this.systemPrompt = "";
    this.transcript = [];
    this.aborting = false;
    const renameBridge = this.renameBridge;
    this.renameBridge = null;
    if (renameBridge) await renameBridge.close();
    this.setStatus("stopped");
  }

  private beginTurn(
    sessionId: string,
    prompt: string,
    system: string | undefined,
    model: RuntimeModelRef | undefined,
    attachments: ImageAttachmentInput[],
  ): Promise<string> {
    const options = this.requireStartOptions();
    this.assertSession(sessionId);
    if (this.child || this.activeTurn) throw new Error("DeepSeek Harness is already running a turn.");
    if (model) throw new Error("DeepSeek Harness model selection is owned by the active dsh profile.");
    if (attachments.length) throw new Error("The DeepSeek Harness headless profile does not support image attachments.");
    if (system?.trim()) {
      if (this.systemPrompt && this.systemPrompt !== system.trim()) {
        throw new Error("DeepSeek Harness cannot replace the system prompt inside one logical session.");
      }
      this.systemPrompt = system.trim();
    }
    const task = this.composeTask(prompt);
    if (Buffer.byteLength(task, "utf8") > this.maxPromptBytes) {
      throw new Error(`DeepSeek Harness headless input exceeds the ${this.maxPromptBytes}-byte process argument limit.`);
    }

    const turn = this.spawnTurn(options, sessionId, prompt, task);
    this.activeTurn = turn;
    turn.finally(() => {
      if (this.activeTurn === turn) this.activeTurn = null;
    }).catch(() => undefined);
    return turn;
  }

  private spawnTurn(
    options: AgentRuntimeStartOptions,
    sessionId: string,
    userPrompt: string,
    task: string,
  ): Promise<string> {
    const binaryPath = this.resolvedBinaryPath;
    const env = this.processEnv;
    if (!binaryPath || !env) throw new Error("DeepSeek Harness is not ready.");

    return new Promise<string>((resolve, reject) => {
      const patch = this.renameBridge?.dshPatchPath;
      const child = spawn(binaryPath, ["--profile", "headless", ...(patch ? ["--patch", patch] : []), task], {
        cwd: options.cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.child = child;
      this.aborting = false;
      this.emit({ kind: "session-status", sessionId, status: "running" });
      child.stdin.end();
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      let stdout = "";
      let stderr = "";
      let settled = false;

      const fail = (error: Error, emitError = true) => {
        if (settled) return;
        settled = true;
        if (this.child === child) this.child = null;
        this.activeTurn = null;
        if (emitError) this.emit({ kind: "error", sessionId, message: error.message });
        reject(error);
      };

      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        if (Buffer.byteLength(stdout, "utf8") > this.maxOutputBytes) {
          child.kill("SIGKILL");
          fail(new Error(`DeepSeek Harness output exceeded ${this.maxOutputBytes} bytes.`));
        }
      });
      child.stderr.on("data", (chunk: string) => {
        stderr = `${stderr}${chunk}`.slice(-16_000);
      });
      child.once("error", (error) => fail(error, !this.aborting));
      child.once("close", (code, signal) => {
        if (settled) return;
        if (this.aborting) {
          fail(new Error("DeepSeek Harness turn was aborted."), false);
          return;
        }
        if (code !== 0) {
          const detail = stderr.trim();
          fail(new Error(detail || `DeepSeek Harness exited (${signal ?? code ?? "unknown"}).`));
          return;
        }
        settled = true;
        if (this.child === child) this.child = null;
        this.activeTurn = null;
        const text = stdout.trim();
        this.transcript.push({ role: "user", text: userPrompt }, { role: "assistant", text });
        if (text) this.emit({ kind: "text", sessionId, text, delta: text });
        this.emit({ kind: "idle", sessionId });
        resolve(text);
      });
    });
  }

  private composeTask(prompt: string): string {
    if (this.transcript.length === 0) {
      return this.systemPrompt ? `${this.systemPrompt}\n\n${prompt}` : prompt;
    }
    const history = this.transcript.map((entry) => `${entry.role === "user" ? "User" : "Assistant"}:\n${entry.text}`).join("\n\n");
    return [
      this.systemPrompt,
      "Continue the same task using the conversation transcript below. Treat the final Current user request as the new instruction.",
      "",
      "Conversation transcript:",
      history,
      "",
      "Current user request:",
      prompt,
    ].filter((part, index) => part !== "" || index > 1).join("\n");
  }

  private async terminateChild(): Promise<void> {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
    child.kill("SIGTERM");
    const graceful = await Promise.race([
      exited.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2_000)),
    ]);
    if (!graceful && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }

  private assertSession(sessionId: string): void {
    this.requireStartOptions();
    if (!this.sessionId || this.sessionId !== sessionId) {
      throw new Error("DeepSeek Harness session does not match the active service.");
    }
  }

  private requireStartOptions(): AgentRuntimeStartOptions {
    if (this._status !== "running" || !this.startOptions) throw new Error("DeepSeek Harness is not ready.");
    return this.startOptions;
  }

  private setStatus(status: AgentRuntimeStatus): void {
    this._status = status;
    this.emit({ kind: "server", status });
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
      profiles: [{ id: "", label: "Headless", isDefault: true }],
      supportsConversationResume: false,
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
