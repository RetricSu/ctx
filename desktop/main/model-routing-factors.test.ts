import assert from "node:assert/strict";
import test from "node:test";
import type { UsageProviderSnapshot } from "../shared/ipc.js";
import {
  limitingUsageWindow,
  MODEL_ROUTING_FACTORS,
  routingFactorForTarget,
  usageProviderIdForTarget,
} from "./model-routing-factors.js";

test("model routing factors have unique ranks and explicit identities", () => {
  assert.equal(new Set(MODEL_ROUTING_FACTORS.map((item) => `${item.providerId}/${item.modelId}`)).size, MODEL_ROUTING_FACTORS.length);
  assert.equal(new Set(MODEL_ROUTING_FACTORS.map((item) => item.intelligenceRank)).size, MODEL_ROUTING_FACTORS.length);
  assert.equal(new Set(MODEL_ROUTING_FACTORS.map((item) => item.consumptionRank)).size, MODEL_ROUTING_FACTORS.length);
  assert.equal(Math.min(...MODEL_ROUTING_FACTORS.map((item) => item.intelligenceRank)), 1);
  assert.equal(Math.min(...MODEL_ROUTING_FACTORS.map((item) => item.consumptionRank)), 1);
});

test("routing factors map runtime targets without guessing unknown models", () => {
  const codex = {
    runtimeId: "codex" as const,
    profileId: null,
    model: { providerId: null, modelId: "gpt-5.6-sol" },
    reasoningEffort: "high",
  };
  assert.equal(routingFactorForTarget(codex)?.intelligenceRank, 4);
  assert.equal(usageProviderIdForTarget(codex), "codex");
  assert.equal(routingFactorForTarget({ ...codex, model: { providerId: null, modelId: "future-model" } }), null);
  assert.equal(usageProviderIdForTarget({
    runtimeId: "pi",
    profileId: null,
    model: { providerId: "anthropic", modelId: "future-claude" },
    reasoningEffort: null,
  }), "claude");
});

test("limitingUsageWindow chooses the most-consumed window", () => {
  const provider = {
    windows: [
      { id: "short", label: "5 hours", usedPercent: 35, resetsAt: 1_800_000_000, windowDurationMinutes: 300 },
      { id: "long", label: "Weekly", usedPercent: 72, resetsAt: 1_800_100_000, windowDurationMinutes: 10_080 },
    ],
  } as UsageProviderSnapshot;
  assert.deepEqual(limitingUsageWindow(provider), {
    remainingPercent: 28,
    limitingWindow: "Weekly",
    resetsAt: 1_800_100_000,
  });
});
