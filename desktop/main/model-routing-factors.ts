import type { RuntimeTarget, UsageProviderId, UsageProviderSnapshot } from "../shared/ipc.js";

/**
 * Human-reviewed, deterministic routing metadata.
 *
 * Rank 1 is best: intelligence rank 1 is the strongest general model;
 * consumption rank 1 is the slowest quota/cost consumer. These are deliberately
 * coarse product judgements, not live benchmarks or an automatic recommendation.
 *
 * Review basis (2026-09-22): the vendors' model-positioning and relative pricing:
 * - https://platform.openai.com/docs/models
 * - https://platform.claude.com/docs/en/models/overview
 * - https://ai.google.dev/gemini-api/docs/models
 * - https://docs.x.ai/developers/models
 *
 * Keep this file explicit and reviewable. Unknown models are returned unranked.
 */
export const MODEL_ROUTING_FACTORS_VERSION = "2026-09-22";

export interface ModelRoutingFactor {
  providerId: string;
  modelId: string;
  intelligenceRank: number;
  consumptionRank: number;
  usageProviderId: UsageProviderId;
}

export const MODEL_ROUTING_FACTORS: readonly ModelRoutingFactor[] = [
  { providerId: "anthropic", modelId: "claude-fable-5-1", intelligenceRank: 1, consumptionRank: 15, usageProviderId: "claude" },
  { providerId: "openai", modelId: "gpt-6-astra", intelligenceRank: 2, consumptionRank: 14, usageProviderId: "codex" },
  { providerId: "anthropic", modelId: "claude-opus-5", intelligenceRank: 3, consumptionRank: 13, usageProviderId: "claude" },
  { providerId: "openai", modelId: "gpt-5.6-sol", intelligenceRank: 4, consumptionRank: 12, usageProviderId: "codex" },
  { providerId: "anthropic", modelId: "claude-sonnet-5", intelligenceRank: 5, consumptionRank: 8, usageProviderId: "claude" },
  { providerId: "xai", modelId: "grok-4.6", intelligenceRank: 6, consumptionRank: 7, usageProviderId: "grok" },
  { providerId: "google", modelId: "gemini-3.1-pro-preview", intelligenceRank: 7, consumptionRank: 11, usageProviderId: "gemini" },
  { providerId: "openai", modelId: "gpt-5.6-terra", intelligenceRank: 8, consumptionRank: 9, usageProviderId: "codex" },
  { providerId: "openai", modelId: "gpt-5.5", intelligenceRank: 9, consumptionRank: 10, usageProviderId: "codex" },
  { providerId: "anthropic", modelId: "claude-sonnet-4-6", intelligenceRank: 10, consumptionRank: 6, usageProviderId: "claude" },
  { providerId: "google", modelId: "gemini-3.8-flash", intelligenceRank: 11, consumptionRank: 4, usageProviderId: "gemini" },
  { providerId: "deepseek", modelId: "deepseek-flash", intelligenceRank: 12, consumptionRank: 3, usageProviderId: "deepseek" },
  { providerId: "kimi-for-coding", modelId: "k2p7", intelligenceRank: 13, consumptionRank: 5, usageProviderId: "kimi" },
  { providerId: "openai", modelId: "gpt-5.6-luna", intelligenceRank: 14, consumptionRank: 2, usageProviderId: "codex" },
  { providerId: "anthropic", modelId: "claude-haiku-4-5-20251001", intelligenceRank: 15, consumptionRank: 1, usageProviderId: "claude" },
] as const;

const PROVIDER_ALIASES: Readonly<Record<string, string>> = {
  "anthropic-api": "anthropic",
  "google-generative-ai": "google",
  "google-vertex": "google",
  "x-ai": "xai",
  "moonshotai": "kimi-for-coding",
};

export function normalizedProviderId(providerId: string | null): string | null {
  if (!providerId) return null;
  const normalized = providerId.trim().toLowerCase();
  return PROVIDER_ALIASES[normalized] ?? normalized;
}

export function routingFactorForTarget(target: RuntimeTarget | null): ModelRoutingFactor | null {
  const modelId = target?.model?.modelId.trim().toLowerCase();
  if (!modelId) return null;
  const providerId = normalizedProviderId(target?.model?.providerId ?? null)
    ?? (target?.runtimeId === "codex" ? "openai" : target?.runtimeId === "dsh" ? "deepseek" : target?.runtimeId === "agy" ? "google" : null);
  if (!providerId) return null;
  return MODEL_ROUTING_FACTORS.find((item) => item.providerId === providerId && item.modelId === modelId) ?? null;
}

export function usageProviderIdForTarget(target: RuntimeTarget | null): UsageProviderId | null {
  if (!target) return null;
  if (target.runtimeId === "codex") return "codex";
  if (target.runtimeId === "dsh") return "deepseek";
  // Antigravity serves every model through the Gemini subscription quota.
  if (target.runtimeId === "agy") return "gemini";
  const factor = routingFactorForTarget(target);
  if (factor) return factor.usageProviderId;
  const providerId = normalizedProviderId(target.model?.providerId ?? null);
  if (providerId === "anthropic") return "claude";
  if (providerId === "openai") return "codex";
  if (providerId === "google") return "gemini";
  if (providerId === "xai") return "grok";
  if (providerId === "deepseek") return "deepseek";
  if (providerId === "kimi-for-coding") return "kimi";
  if (providerId === "opencode") return "opencode";
  return null;
}

export function limitingUsageWindow(provider: UsageProviderSnapshot | null): {
  remainingPercent: number | null;
  limitingWindow: string | null;
  resetsAt: number | null;
} {
  const windows = provider?.windows.filter((window) => window.usedPercent !== null) ?? [];
  const limiting = windows.reduce<(typeof windows)[number] | null>((current, candidate) =>
    !current || (candidate.usedPercent ?? -1) > (current.usedPercent ?? -1) ? candidate : current, null);
  return {
    remainingPercent: limiting?.usedPercent === null || limiting?.usedPercent === undefined
      ? null
      : Math.max(0, Math.min(100, 100 - limiting.usedPercent)),
    limitingWindow: limiting?.label ?? null,
    resetsAt: limiting?.resetsAt ?? null,
  };
}
