import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { normalizeClaudeUsage, normalizeCodexUsage, normalizeGrokUsage, normalizeKimiUsage, normalizeOpenCodeGoUsage, UsageService } from "./usage-service.js";

test("does not read experimental credentials or call private sources by default", async () => {
  let fetchCalls = 0;
  const service = new UsageService({
    homeDir: "/ctx-test-no-home",
    codexHome: "/ctx-test-no-codex",
    codexBinaryPath: "/ctx-test-no-codex-bin",
    deepSeekApiKey: "",
    kimiApiKey: "",
    grokApiKey: "",
    openCodeApiKey: "",
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error("unexpected usage request");
    },
  });

  const snapshot = await service.read();
  assert.equal(fetchCalls, 0);
  assert.equal(snapshot.providers.find((provider) => provider.id === "claude")?.status, "unsupported");
  assert.equal(snapshot.providers.find((provider) => provider.id === "grok")?.status, "no-credentials");
  assert.equal(snapshot.providers.find((provider) => provider.id === "kimi")?.status, "no-credentials");
  assert.equal(snapshot.providers.find((provider) => provider.id === "opencode")?.status, "no-credentials");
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

test("normalizes Grok weekly SuperGrok credits from the format=credits payload", () => {
  const snapshot = normalizeGrokUsage({
    config: {
      currentPeriod: {
        type: "USAGE_PERIOD_TYPE_WEEKLY",
        start: "2026-08-29T01:42:51.532025+00:00",
        end: "2026-09-05T01:42:51.532025+00:00",
      },
      creditUsagePercent: 57,
      productUsage: [
        { product: "GrokBuild", usagePercent: 57 },
        { product: "GrokChat" },
      ],
      billingPeriodStart: "2026-08-29T01:42:51.532025+00:00",
      billingPeriodEnd: "2026-09-05T01:42:51.532025+00:00",
    },
  }, "2026-08-31T00:00:00.000Z");

  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.windows[0]?.id, "weekly");
  assert.equal(snapshot.windows[0]?.label, "Weekly window");
  assert.equal(snapshot.windows[0]?.usedPercent, 57);
  assert.equal(snapshot.windows[0]?.resetsAt, 1_788_572_572);
  assert.equal(snapshot.windows[0]?.windowDurationMinutes, 10_080);
});

test("normalizes both current and legacy Grok billing shapes", () => {
  const current = normalizeGrokUsage({
    config: {
      monthlyLimit: { val: 100 },
      used: { val: 35 },
      billingPeriodEnd: "2026-09-01T00:00:00+00:00",
    },
  }, "2026-08-31T00:00:00.000Z");
  const bare = normalizeGrokUsage({
    config: { monthlyLimit: 100, used: 35, billingPeriodEnd: 1_800_000_000 },
  }, "2026-08-31T00:00:00.000Z");
  const legacy = normalizeGrokUsage({
    creditUsagePercent: 63,
    currentPeriod: { end: "2026-09-02T00:00:00Z" },
  }, "2026-08-31T00:00:00.000Z");

  assert.equal(current.status, "ready");
  assert.equal(current.windows[0]?.usedPercent, 35);
  assert.equal(current.windows[0]?.label, "Monthly credits");
  assert.equal(current.windows[0]?.resetsAt, 1_788_220_800);
  assert.equal(bare.status, "ready");
  assert.equal(bare.windows[0]?.usedPercent, 35);
  assert.equal(legacy.status, "ready");
  assert.equal(legacy.windows[0]?.usedPercent, 63);
});

test("treats a Grok zero monthly credit quota as ready, not a schema change", () => {
  const snapshot = normalizeGrokUsage({
    config: {
      monthlyLimit: { val: 0 },
      used: { val: 0 },
      onDemandCap: { val: 0 },
      billingPeriodEnd: "2026-09-01T00:00:00+00:00",
    },
  }, "2026-08-31T00:00:00.000Z");
  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.windows.length, 0);
  assert.equal(snapshot.message, "No monthly credit quota this period.");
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
    grokApiKey: "",
    openCodeApiKey: "",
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

test("normalizes OpenCode Go subscription windows", () => {
  const snapshot = normalizeOpenCodeGoUsage({
    usage: {
      rolling: { status: "ok", percent: 1, resetsAt: "2026-09-01T04:03:03.587Z" },
      weekly: { status: "ok", percent: 0, resetsAt: "2026-09-07T00:00:00.587Z" },
      monthly: { status: "ok", percent: 42, resetsAt: "2026-09-20T03:39:01.587Z" },
    },
  }, "2026-09-01T00:00:00.000Z");

  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.plan, "Go");
  assert.equal(snapshot.source, "official-api");
  assert.equal(snapshot.balance, null);
  assert.deepEqual(snapshot.windows.map((window) => ({
    id: window.id,
    label: window.label,
    usedPercent: window.usedPercent,
    windowDurationMinutes: window.windowDurationMinutes,
  })), [
    { id: "rolling", label: "5-hour window", usedPercent: 1, windowDurationMinutes: 300 },
    { id: "weekly", label: "Weekly window", usedPercent: 0, windowDurationMinutes: 10_080 },
    { id: "monthly", label: "Monthly window", usedPercent: 42, windowDurationMinutes: null },
  ]);
});

test("reads OpenCode Go usage from opencode-go credentials", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-opencode-usage-"));
  await mkdir(path.join(homeDir, ".local", "share", "opencode"), { recursive: true });
  await writeFile(path.join(homeDir, ".local", "share", "opencode", "auth.json"), JSON.stringify({
    "opencode-go": { type: "api", key: "sk-opencode-go-test" },
  }));
  let requested: string | null = null;
  const service = new UsageService({
    homeDir,
    codexHome: path.join(homeDir, ".codex"),
    codexBinaryPath: path.join(homeDir, "missing-codex"),
    deepSeekApiKey: "",
    kimiApiKey: "",
    grokApiKey: "",
    openCodeApiKey: "",
    fetchImpl: async (url) => {
      requested = String(url);
      return new Response(JSON.stringify({
        usage: {
          rolling: { percent: 8, resetsAt: "2026-09-01T05:00:00Z" },
          weekly: { percent: 12, resetsAt: "2026-09-07T00:00:00Z" },
          monthly: { percent: 20, resetsAt: "2026-09-20T00:00:00Z" },
        },
      }), { headers: { "Content-Type": "application/json" } });
    },
  });

  const snapshot = await service.read();
  const opencode = snapshot.providers.find((provider) => provider.id === "opencode");
  assert.equal(requested, "https://opencode.ai/zen/go/v1/usage");
  assert.equal(opencode?.status, "ready");
  assert.equal(opencode?.plan, "Go");
  assert.equal(opencode?.windows[0]?.label, "5-hour window");
  assert.equal(opencode?.windows[0]?.usedPercent, 8);
  assert.equal(opencode?.windows[2]?.usedPercent, 20);
});

test("reads Grok usage from a pasted token", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-grok-usage-"));
  let requested: string | null = null;
  const service = new UsageService({
    homeDir,
    codexHome: path.join(homeDir, ".codex"),
    codexBinaryPath: path.join(homeDir, "missing-codex"),
    deepSeekApiKey: "",
    kimiApiKey: "",
    grokApiKey: "",
    openCodeApiKey: "",
    fetchImpl: async (url) => {
      requested = String(url);
      return new Response(JSON.stringify({
        config: { monthlyLimit: 100, used: 22, billingPeriodEnd: 1_800_000_000 },
      }), { headers: { "Content-Type": "application/json" } });
    },
  });
  await service.setConfiguredSecret("grok", "grok-test-token");

  const snapshot = await service.read();
  const grok = snapshot.providers.find((provider) => provider.id === "grok");
  assert.equal(requested, "https://cli-chat-proxy.grok.com/v1/billing?format=credits");
  assert.equal(grok?.status, "ready");
  assert.equal(grok?.windows[0]?.usedPercent, 22);
  assert.equal(grok?.experimental, false);
});

test("does not treat Grok wrapped-zero monthly credits as a schema change", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-grok-zero-usage-"));
  const service = new UsageService({
    homeDir,
    codexHome: path.join(homeDir, ".codex"),
    codexBinaryPath: path.join(homeDir, "missing-codex"),
    deepSeekApiKey: "",
    kimiApiKey: "",
    grokApiKey: "",
    openCodeApiKey: "",
    fetchImpl: async () => new Response(JSON.stringify({
      config: {
        monthlyLimit: { val: 0 },
        used: { val: 0 },
        onDemandCap: { val: 0 },
        billingPeriodEnd: "2026-09-01T00:00:00+00:00",
      },
    }), { headers: { "Content-Type": "application/json" } }),
  });
  await service.setConfiguredSecret("grok", "grok-test-token");

  const snapshot = await service.read();
  const grok = snapshot.providers.find((provider) => provider.id === "grok");
  assert.equal(grok?.status, "ready");
  assert.equal(grok?.windows.length, 0);
  assert.equal(grok?.message, "No monthly credit quota this period.");
});
