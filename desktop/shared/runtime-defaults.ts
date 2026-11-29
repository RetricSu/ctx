import type { RuntimeId, RuntimeTarget } from "./ipc.js";

export const RUNTIME_IDS: RuntimeId[] = ["opencode", "codex", "pi", "omp", "dsh", "agy"];

export function omittedRuntimeField(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && !value.trim());
}

export function optionalNullableText(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`${label} must be text`);
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function parseRuntimeDefaults(record: Record<string, unknown>): RuntimeTarget | null {
  if (
    omittedRuntimeField(record.runtimeId)
    && omittedRuntimeField(record.providerId)
    && omittedRuntimeField(record.modelId)
    && omittedRuntimeField(record.profileId)
    && omittedRuntimeField(record.reasoningEffort)
  ) return null;
  if (typeof record.runtimeId !== "string" || !RUNTIME_IDS.includes(record.runtimeId.toLowerCase() as RuntimeId)) {
    throw new Error("runtimeId must be opencode, codex, pi, omp, dsh, or agy");
  }
  const runtimeId = record.runtimeId.toLowerCase() as RuntimeId;
  const profileId = optionalNullableText(record.profileId, "profileId");
  const reasoningEffort = optionalNullableText(record.reasoningEffort, "reasoningEffort");
  if (runtimeId === "omp" && profileId) throw new Error("Oh My Pi does not support custom profiles");
  if (omittedRuntimeField(record.modelId) && omittedRuntimeField(record.providerId)) {
    return { runtimeId, profileId, model: null, reasoningEffort };
  }
  if (typeof record.modelId !== "string" || !record.modelId.trim()) throw new Error("modelId required when setting a provider or model");
  if ((runtimeId === "opencode" || runtimeId === "pi" || runtimeId === "omp") && typeof record.providerId !== "string") {
    if (runtimeId === "omp") throw new Error("Oh My Pi models require providerId");
    throw new Error("OpenCode and Pi models require providerId");
  }
  if (record.providerId !== undefined && record.providerId !== null && typeof record.providerId !== "string") {
    throw new Error("providerId must be text");
  }
  return {
    runtimeId,
    profileId,
    model: {
      providerId: typeof record.providerId === "string" ? record.providerId : null,
      modelId: record.modelId.trim(),
    },
    reasoningEffort,
  };
}
