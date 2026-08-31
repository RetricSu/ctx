import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { normalizeClaudeUsage, normalizeCodexUsage, normalizeGrokUsage, normalizeKimiUsage, UsageService } from "./usage-service.js";

test("does not read experimental credentials or call private sources by default", async () => {
  let fetchCalls = 0;
  const service = new UsageService({
    homeDir: "/ctx-test-no-home",
    codexHome: "/ctx-test-no-codex",
    codexBinaryPath: "/ctx-test-no-codex-bin",
    deepSeekApiKey: "",
    kimiApiKey: "",
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error("unexpected usage request");
    },
  });

  const snapshot = await service.read();
  assert.equal(fetchCalls, 0);
  assert.equal(snapshot.providers.find((provider) => provider.id === "claude")?.status, "unsupported");
  assert.equal(snapshot.providers.find((provider) => provider.id === "grok")?.status, "unsupported");
  assert.equal(snapshot.providers.find((provider) => provider.id === "kimi")?.status, "no-credentials");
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

test("normalizes Kimi Code subscription windows, not account balance", () => {
  const snapshot = normalizeKimiUsage({
    user: { membership: { level: "LEVEL_INTERMEDIATE" } },
    usage: {
      limit: "100",
      used: "28",
      remaining: "72",
      resetTime: "2026-09-05T00:30:59.234526Z",
    },
    limits: [{
      window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
      detail: { limit: "100", remaining: "95", resetTime: "2026-09-01T02:30:59.234526Z" },
    }],
    subType: "TYPE_PURCHASE",
  }, "2026-09-01T00:00:00.000Z");

  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.source, "official-api");
  assert.equal(snapshot.plan, "Intermediate");
  assert.equal(snapshot.balance, null);
  assert.deepEqual(snapshot.windows.map((window) => ({
    label: window.label,
    usedPercent: window.usedPercent,
    windowDurationMinutes: window.windowDurationMinutes,
  })), [
    { label: "5-hour window", usedPercent: 5, windowDurationMinutes: 300 },
    { label: "Weekly window", usedPercent: 28, windowDurationMinutes: null },
  ]);
  assert.equal(snapshot.windows[0]?.resetsAt, 1_788_229_859);
  assert.equal(snapshot.windows[1]?.resetsAt, 1_788_568_259);
});

test("treats an unrecognized Kimi payload as a schema change", () => {
  const snapshot = normalizeKimiUsage({ user: { membership: { level: "LEVEL_INTERMEDIATE" } } }, "2026-09-01T00:00:00.000Z");
  assert.equal(snapshot.status, "schema-changed");
  assert.equal(snapshot.windows.length, 0);
  assert.equal(snapshot.balance, null);
});

test("reads Kimi subscription usage from OpenCode kimi-for-coding credentials", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-kimi-usage-"));
  await mkdir(path.join(homeDir, ".local", "share", "opencode"), { recursive: true });
  await writeFile(path.join(homeDir, ".local", "share", "opencode", "auth.json"), JSON.stringify({
    "kimi-for-coding": { type: "api", key: "kimi-test-key" },
  }));
  let requested: string | null = null;
  const service = new UsageService({
    homeDir,
    codexHome: path.join(homeDir, ".codex"),
    codexBinaryPath: path.join(homeDir, "missing-codex"),
    deepSeekApiKey: "",
    kimiApiKey: "",
    fetchImpl: async (url) => {
      requested = String(url);
      return new Response(JSON.stringify({
        usage: { limit: 100, used: 40, resetTime: "2026-09-05T00:00:00Z" },
        limits: [{
          window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
          detail: { limit: 100, used: 10, resetTime: "2026-09-01T03:00:00Z" },
        }],
      }), { headers: { "Content-Type": "application/json" } });
    },
  });

  const snapshot = await service.read();
  const kimi = snapshot.providers.find((provider) => provider.id === "kimi");
  assert.equal(requested, "https://api.kimi.com/coding/v1/usages");
  assert.equal(kimi?.status, "ready");
  assert.equal(kimi?.windows[0]?.label, "5-hour window");
  assert.equal(kimi?.windows[0]?.usedPercent, 10);
  assert.equal(kimi?.windows[1]?.label, "Weekly window");
  assert.equal(kimi?.windows[1]?.usedPercent, 40);
  assert.equal(kimi?.balance, null);
});
