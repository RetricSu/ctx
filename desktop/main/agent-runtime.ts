import type {
  RuntimeId,
  RuntimeInventory,
  ImageAttachmentInput,
  RuntimeModelCatalog,
  RuntimeModelRef,
  RuntimeTarget,
  AgentWorkspaceMode,
  TaskAccessMode,
  TaskPermissionRequest,
} from "../shared/ipc.js";

export type AgentRuntimeMode = "candidate" | "implementation" | "review" | "test";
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
  | { kind: "permission-replied"; sessionId: string; requestId: string; reply: string }
  | { kind: "session-status"; sessionId: string; status: string }
  | { kind: "idle"; sessionId: string }
  | { kind: "error"; sessionId?: string; message: string }
  | { kind: "raw"; type: string; sessionId?: string };

export interface AgentRuntimeStartOptions {
  cwd: string;
  mode: AgentRuntimeMode;
  accessMode?: TaskAccessMode;
  workspaceMode?: AgentWorkspaceMode;
  target: RuntimeTarget;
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
  abort(sessionId: string): Promise<boolean>;
  stop(): Promise<void>;
}

export interface AgentRuntimeFactory {
  inspectAll(): Promise<RuntimeInventory>;
  createService(target: RuntimeTarget): AgentRuntimeService;
}

export class RuntimeStructuredOutputError extends Error {}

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
