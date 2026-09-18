import type {
  AgentRun,
  MemoryInterview,
  RuntimeInventory,
  RuntimeTarget,
  SavedProject,
  TaskRecord,
} from "../../shared/ipc.js";
import { runtimeDisplayName } from "../../shared/runtime-labels.js";
import { isTransportFailure } from "../../shared/transport.js";
import { DEFAULT_RUNTIME_TARGET } from "./composer-intent-store.js";

export type MemoryStage = "idle" | "discovering" | "preview" | "planning" | "asking" | "thinking" | "synthesizing" | "candidates";

export type ComposerMode = "desk" | "new-task" | "memory-answer" | "follow-up" | "restart" | "disabled";

export function currentMemoryQuestion(interview: MemoryInterview | null): MemoryInterview["turns"][number] | null {
  const current = interview?.turns.at(-1);
  return current?.answer === null ? current : null;
}

export function taskRuntimeTarget(task: TaskRecord | null): RuntimeTarget | null {
  if (!task) return null;
  if (task.runtimeTarget) return task.runtimeTarget;
  return { ...DEFAULT_RUNTIME_TARGET, model: task.model ?? null };
}

export function getComposerMode(
  project: SavedProject | null,
  task: TaskRecord | null,
  memoryStage: MemoryStage,
  floorOpen = false,
): ComposerMode {
  if (!project) return "disabled";
  if (memoryStage === "asking") return "memory-answer";
  if (floorOpen) return memoryStage === "idle" ? "desk" : "disabled";
  if (!task) return memoryStage === "idle" ? "new-task" : "disabled";
  if (["running", "needs_permission", "needs_input", "checking", "delivery_review"].includes(task.status)) return "follow-up";
  if (["ready_to_run", "needs_attention"].includes(task.status)) return "restart";
  return "disabled";
}

export function composerPlaceholder(
  mode: ComposerMode,
  question: MemoryInterview["turns"][number] | null,
  modelState: "idle" | "loading" | "ready" | "error",
  task: TaskRecord | null,
  runtimeInventory: RuntimeInventory | null,
  latestRun: AgentRun | null = null,
  deskThread = false,
): string {
  if (mode === "desk") {
    if (modelState === "loading") return "Loading models…";
    // With a desk thread the message continues the same conversation.
    return deskThread ? "Ask the Manager for a change or send a follow-up" : "Talk to the project Manager";
  }
  if (mode === "new-task") return modelState === "loading" ? "Loading models…" : "Do anything";
  if (mode === "memory-answer") return question ? "Answer by typing or speaking" : "Answer the kickoff question";
  if (mode === "follow-up") {
    if (task?.conversation && taskRuntimeTarget(task)?.runtimeId !== task.conversation.runtimeId) {
      return `Send to continue on ${runtimeDisplayName(taskRuntimeTarget(task)?.runtimeId)}`;
    }
    return "Ask for a change or send a follow-up";
  }
  if (mode === "restart") {
    if (!task) return "Add an instruction to continue";
    const failed = latestRun != null && ["failed", "stopped", "stale", "needs_attention"].includes(latestRun.status);
    if (failed && latestRun.issue && isTransportFailure(latestRun.issue)) {
      return "Switch the model if the channel is down, then send to retry";
    }
    if (failed) return "Send a follow-up to retry — or abandon this task from Agent actions";
    const conversation = task.conversation;
    const effectiveRuntime = taskRuntimeTarget(task)?.runtimeId ?? "opencode";
    if (!conversation) return "Add an instruction to continue";
    const resumeCapability = runtimeInventory?.runtimes.find((candidate) => candidate.id === effectiveRuntime)?.supportsConversationResume;
    const resumable = conversation.runtimeId === effectiveRuntime && (resumeCapability ?? true);
    if (resumable) return "Continue the conversation — your message goes to the same Agent session";
    return "Start a new run — the task contract will be rebuilt with a context brief from the previous conversation";
  }
  return "This task is not accepting messages";
}
