import type {
  RuntimeId,
  RuntimeInventory,
  RuntimeInspection,
  ImageAttachmentInput,
  RuntimeModelCatalog,
  RuntimeModelRef,
  RuntimeTarget,
  AgentWorkspaceMode,
  TaskAccessMode,
  TaskPermissionRequest,
  TaskQuestionRequest,
} from "../shared/ipc.js";
import type { RuntimeError } from "../shared/ipc.js";
import type { AgentToolSession } from "./agent-tools.js";

export type AgentRuntimeStatus = "stopped" | "starting" | "running" | "stopping" | "crashed";
export type AgentRuntimePermissionReply = "once" | "reject";

export type AgentRuntimeEvent =
  | { kind: "server"; status: AgentRuntimeStatus; detail?: string }
  | { kind: "connected" }
  | { kind: "text"; sessionId: string; text: string; delta?: string }
  | {
      kind: "tool";
      sessionId: string;
      tool: string;
      status: "pending" | "running" | "completed" | "error";
      title?: string;
      callId?: string;
      detail?: string;
    }
  | { kind: "permission"; request: TaskPermissionRequest }
  | { kind: "question"; request: TaskQuestionRequest }
  | { kind: "permission-replied"; sessionId: string; requestId: string; reply: string }
  | { kind: "question-replied"; sessionId: string; requestId: string; answers: Record<string, string[]>; rejected?: boolean }
  | { kind: "session-status"; sessionId: string; status: string }
  | { kind: "idle"; sessionId: string }
  | { kind: "error"; sessionId?: string; message: string; runtimeError?: RuntimeError }
  /** The runtime is reconnecting or about to retry a failed provider request. */
  | { kind: "retrying"; sessionId?: string; attempt?: number; message: string }
  | { kind: "raw"; type: string; sessionId?: string };

export interface AgentRuntimeStartOptions {
  /** Trusted app-session CLI inspection supplied by RuntimeRegistry. */
  installation?: RuntimeInspection;
  cwd: string;
  /** Candidate generation is a private read-only pipeline, not an Agent role. */
  candidate?: boolean;
  accessMode?: TaskAccessMode;
  workspaceMode?: AgentWorkspaceMode;
  target: RuntimeTarget;
  toolSession?: AgentToolSession;
}

export interface AgentRuntimeService {
  readonly runtimeId: RuntimeId;
  readonly status: AgentRuntimeStatus;
  subscribe(listener: (event: AgentRuntimeEvent) => void): () => void;
  start(options: AgentRuntimeStartOptions): Promise<void>;
  createSession(title: string): Promise<string>;
  listModels(): Promise<RuntimeModelCatalog>;
  prompt(
    sessionId: string,
    prompt: string,
    system?: string,
    model?: RuntimeModelRef,
    attachments?: ImageAttachmentInput[],
  ): Promise<void>;
  promptText(sessionId: string, prompt: string, system?: string, model?: RuntimeModelRef): Promise<string>;
  promptStructured(
    sessionId: string,
    prompt: string,
    schema: Record<string, unknown>,
    system?: string,
    model?: RuntimeModelRef,
  ): Promise<unknown>;
  respondPermission(
    sessionId: string,
    requestId: string,
    reply: AgentRuntimePermissionReply,
  ): Promise<boolean>;
  respondQuestion?(
    sessionId: string,
    requestId: string,
    answers: Record<string, string[]>,
    reject?: boolean,
  ): Promise<boolean>;
  /** Inject a follow-up into the active turn, interrupting its current work. */
  steer?(
    sessionId: string,
    prompt: string,
    attachments?: ImageAttachmentInput[],
    model?: RuntimeModelRef,
  ): Promise<boolean>;
  /** Rejoin a persisted conversation after the runtime process is restarted. */
  resumeSession?(sessionId: string): Promise<void>;
  abort(sessionId: string): Promise<boolean>;
  stop(): Promise<void>;
}

export interface AgentRuntimeFactory {
  inspectAll(): Promise<RuntimeInventory>;
  createService(target: RuntimeTarget): AgentRuntimeService;
  supportsConversationResume?(target: RuntimeTarget): boolean;
  /** Runtime-specific boundary for reusing one provider session across targets. */
  canReuseConversation?(previous: RuntimeTarget, next: RuntimeTarget): boolean;
}

export class RuntimeStructuredOutputError extends Error {}

/** Error thrown by a runtime service after it has normalized a native failure. */
export class AgentRuntimeError extends Error {
  readonly runtimeError: RuntimeError;

  constructor(runtimeError: RuntimeError) {
    super(runtimeError.message);
    this.name = "AgentRuntimeError";
    this.runtimeError = runtimeError;
  }
}

export function runtimeErrorFromUnknown(error: unknown): RuntimeError | undefined {
  return error instanceof AgentRuntimeError ? error.runtimeError : undefined;
}

export function defaultRuntimeTarget(): RuntimeTarget {
  return {
    runtimeId: "opencode",
    profileId: null,
    model: null,
    reasoningEffort: null,
  };
}

export function runtimeTargetKey(target: RuntimeTarget): string {
  return [
    target.runtimeId,
    target.profileId ?? "default",
    target.model?.providerId ?? "default",
    target.model?.modelId ?? "default",
    target.reasoningEffort ?? "default",
  ].join(":");
}

/** Provider sessions belong to a runtime/profile, not to one model choice.
 * Models may change per prompt (ADR 0007). Do not infer incompatibility from
 * model names; runtime-specific compatibility constraints belong here.
 */
export function canReuseConversationTarget(previous: RuntimeTarget, next: RuntimeTarget): boolean {
  return previous.runtimeId === next.runtimeId
    && (previous.profileId || null) === (next.profileId || null);
}
