import assert from "node:assert/strict";
import test from "node:test";
import type { UsageProviderSnapshot } from "../../../shared/ipc.js";
import { hasUsageData, partitionUsageProviders } from "./UsagePanel.js";

function provider(
  partial: Partial<UsageProviderSnapshot> & Pick<UsageProviderSnapshot, "id">,
): UsageProviderSnapshot {
  return {
    label: partial.id,
    mark: "X",
    status: "no-credentials",
    plan: null,
    windows: [],
    consumption: null,
    balance: null,
    source: null,
    confidence: "unavailable",
    fetchedAt: null,
    message: "",
    experimental: false,
    ...partial,
  };
}

test("usage panel lists providers with data before providers without", () => {
  const claude = provider({ id: "claude" });
  const grok = provider({
    id: "grok",
    status: "ready",
    windows: [{ id: "week", label: "Weekly", usedPercent: 61, resetsAt: null, windowDurationMinutes: null }],
  });
  const kimi = provider({ id: "kimi" });
  const codex = provider({
    id: "codex",
    status: "ready",
    balance: { amount: 12, currency: "USD" },
  });

  assert.equal(hasUsageData(claude), false);
  assert.equal(hasUsageData(grok), true);
  assert.deepEqual(
    partitionUsageProviders([claude, grok, kimi, codex]),
    { found: [grok, codex], missing: [claude, kimi] },
  );
});
