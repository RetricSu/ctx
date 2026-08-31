import assert from "node:assert/strict";
import test from "node:test";
import { normalizeClaudeUsage, normalizeCodexUsage, normalizeGrokUsage, UsageService } from "./usage-service.js";

test("does not read experimental credentials or call private sources by default", async () => {
  let fetchCalls = 0;
  const service = new UsageService({
    homeDir: "/ctx-test-no-home",
    codexHome: "/ctx-test-no-codex",
    codexBinaryPath: "/ctx-test-no-codex-bin",
    deepSeekApiKey: "",
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error("unexpected usage request");
    },
  });

  const snapshot = await service.read();
  assert.equal(fetchCalls, 0);
  assert.equal(snapshot.providers.find((provider) => provider.id === "claude")?.status, "unsupported");
  assert.equal(snapshot.providers.find((provider) => provider.id === "grok")?.status, "unsupported");
});

test("normalizes Codex account windows and daily activity without mixing the two", () => {
  const snapshot = normalizeCodexUsage(
    {
      rateLimits: {
        primary: { usedPercent: 24, windowDurationMins: 300, resetsAt: 1_800_000_000 },
        secondary: { usedPercent: 41, windowDurationMins: 10_080, resetsAt: 1_800_500_000 },
      },
    },
    {
      daily: [
        { inputTokens: 100, outputTokens: 50 },
        { total_tokens: 25 },
      ],
      period: "Last 7 days",
    },
    "2026-08-31T00:00:00.000Z",
  );

  assert.equal(snapshot.status, "ready");
  assert.deepEqual(snapshot.windows.map((window) => ({
    label: window.label,
    usedPercent: window.usedPercent,
    windowDurationMinutes: window.windowDurationMinutes,
  })), [
    { label: "5-hour window", usedPercent: 24, windowDurationMinutes: 300 },
    { label: "Weekly window", usedPercent: 41, windowDurationMinutes: 10_080 },
  ]);
  assert.deepEqual(snapshot.consumption, {
    periodLabel: "Last 7 days",
    totalTokens: 175,
    estimatedCost: null,
    currency: null,
    source: "account",
  });
});

test("normalizes Claude OAuth usage windows from nested usage payloads", () => {
  const snapshot = normalizeClaudeUsage({
    usage: {
      five_hour: { utilization: 18, resets_at: "2026-09-01T03:00:00Z" },
      seven_day: { utilization: 42 },
    },
    subscriptionType: "pro",
  }, "2026-08-31T00:00:00.000Z");

  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.plan, "pro");
  assert.equal(snapshot.windows[0]?.label, "Five Hour");
  assert.equal(snapshot.windows[0]?.usedPercent, 18);
  assert.equal(snapshot.windows[1]?.label, "Seven Day");
  assert.equal(snapshot.windows[1]?.usedPercent, 42);
});

test("normalizes both current and legacy Grok billing shapes", () => {
  const current = normalizeGrokUsage({
    config: { monthlyLimit: 100, used: 35, billingPeriodEnd: 1_800_000_000 },
  }, "2026-08-31T00:00:00.000Z");
  const legacy = normalizeGrokUsage({
    creditUsagePercent: 63,
    currentPeriod: { end: "2026-09-02T00:00:00Z" },
  }, "2026-08-31T00:00:00.000Z");

  assert.equal(current.status, "ready");
  assert.equal(current.windows[0]?.usedPercent, 35);
  assert.equal(current.windows[0]?.label, "Monthly credits");
  assert.equal(legacy.status, "ready");
  assert.equal(legacy.windows[0]?.usedPercent, 63);
});

test("reports schema changes instead of showing a false zero", () => {
  const snapshot = normalizeGrokUsage({ config: { plan: "SuperGrok" } }, "2026-08-31T00:00:00.000Z");
  assert.equal(snapshot.status, "schema-changed");
  assert.equal(snapshot.windows.length, 0);
});
