import { canChangeTaskAccessMode, canChangeTaskOwner, canChangeTaskRuntime } from "../../shared/ipc.js";
import type { TaskStatus } from "../../shared/ipc.js";

/**
 * How far the model catalog load has gotten. This drives only the Model
 * <select> inside the runtime picker — it must never lock the whole picker,
 * otherwise a slow or failed catalog fetch makes the Runtime/Profile controls
 * unusable for no reason.
 */
export type ComposerModelState = "idle" | "loading" | "ready" | "error";

/**
 * The single source of truth for "what can the human change on this composer
 * right now". Each picker (access / owner / runtime) maps one field to its own
 * lock reason, so the previously scattered `accessDisabled` / `agentDisabled` /
 * `runtimeDisabled` inline booleans collapse into one derived object.
 *
 * `runtimeLocked` is a *policy* lock (desk is live / task busy / task status
 * forbids a runtime change). It deliberately does NOT include model-catalog
 * loading, which is surfaced separately as `modelLoading` / `modelError` so the
 * runtime picker stays usable while models are loading.
 */
export interface ComposerAvailability {
  /** Whole composer input is locked (can't type / send / submit). */
  composerLocked: boolean;
  /** Access (approval) picker locked. */
  accessLocked: boolean;
  /** Owner (agent / squad) picker locked. */
  ownerLocked: boolean;
  /** Runtime + profile picker locked by policy. */
  runtimeLocked: boolean;
  /** Model catalog still loading: only the Model select is busy. */
  modelLoading: boolean;
  /** Model catalog failed: the Model select offers a retry, Runtime/Profile stay usable. */
  modelError: boolean;
  /** Start now / Todo toggle locked (new-task mode only). */
  startNowLocked: boolean;
}

export interface ComposerAvailabilityInput {
  /** Task status, or null when composing a brand-new task (nothing is locked by status). */
  taskStatus: TaskStatus | null;
  selectedTaskBusy: boolean;
  deskLive: boolean;
  modelState: ComposerModelState;
  /** True when a memory kickoff interview is in progress (locks access + owner). */
  memoryLocked: boolean;
  composerLocked: boolean;
}

export function resolveComposerAvailability(input: ComposerAvailabilityInput): ComposerAvailability {
  const accessAllowed = input.taskStatus === null || canChangeTaskAccessMode(input.taskStatus);
  const ownerAllowed = input.taskStatus === null || canChangeTaskOwner(input.taskStatus);
  const runtimeAllowed = input.taskStatus === null || canChangeTaskRuntime(input.taskStatus);
  return {
    composerLocked: input.composerLocked,
    accessLocked: input.selectedTaskBusy || input.memoryLocked || !accessAllowed,
    ownerLocked: input.selectedTaskBusy || input.memoryLocked || !ownerAllowed,
    runtimeLocked: input.deskLive || input.selectedTaskBusy || !runtimeAllowed,
    modelLoading: input.modelState === "loading",
    modelError: input.modelState === "error",
    startNowLocked: input.composerLocked,
  };
}
