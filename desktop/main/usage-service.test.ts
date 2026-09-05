import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { classifyCodexProfiles, normalizeClaudeUsage, normalizeCodexUsage, normalizeGrokUsage, normalizeKimiUsage, normalizeOpenCodeGoUsage, UsageService } from "./usage-service.js";

test("classifies Codex profiles: missing model_provider shares the ChatGPT account", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-codex-profiles-share-"));
  const codexHome = path.join(root, ".codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "work.config.toml"), 'model = "gpt-5.5"\n');

  const classification = await classifyCodexProfiles(codexHome);

  assert.equal(classification.defaultIsChatGPT, true);
  assert.deepEqual(classification.profiles, [
    {
      id: "",
      label: "Default",
      scope: "chatgpt",
      status: "ready",
      message: "ChatGPT account limits are shown above.",
      providerName: null,
    },
    {
      id: "work",
      label: "work",
      scope: "chatgpt",
      status: "ready",
      message: "Shares the default ChatGPT account limits.",
      providerName: null,
    },
  ]);
});

test("classifies a model_provider profile as API unsupported without leaking secrets", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-codex-profiles-api-"));
  const codexHome = path.join(root, ".codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "relay.config.toml"), [
    'model = "gpt-5.5"',
    'model_provider = "tokenapi"',
    "[model_providers.tokenapi]",
    'name = "Token API"',
    'base_url = "https://api.example.invalid/v1"',
    'api_key = "sk-live-secret-value"',
    'env_key = "OPENAI_API_KEY"',
  ].join("\n"));

  const classification = await classifyCodexProfiles(codexHome);
  const relay = classification.profiles.find((profile) => profile.id === "relay");

  assert.equal(classification.defaultIsChatGPT, true);
  assert.equal(relay?.scope, "api");
  assert.equal(relay?.status, "unsupported");
  assert.equal(relay?.providerName, "Token API");
  assert.match(relay?.message ?? "", /no remaining-quota API/i);
  const serialized = JSON.stringify(classification);
  assert.doesNotMatch(serialized, /sk-live-secret-value/);
  assert.doesNotMatch(serialized, /api\.example\.invalid/);
  assert.doesNotMatch(serialized, /OPENAI_API_KEY/);
  assert.doesNotMatch(serialized, /api_key/);
});

test("treats a default config.toml with model_provider as API, not ChatGPT", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-codex-profiles-default-api-"));
  const codexHome = path.join(root, ".codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "config.toml"), [
    'model_provider = "openai"',
    "[model_providers.openai]",
    'name = "OpenAI"',
    'api_key = "sk-default-secret"',
  ].join("\n"));

  const classification = await classifyCodexProfiles(codexHome);
  const profile = classification.profiles[0];

  assert.equal(classification.defaultIsChatGPT, false);
  assert.equal(profile?.scope, "api");
  assert.equal(profile?.status, "unsupported");
  assert.match(profile?.message ?? "", /no remaining-quota API/i);
  assert.equal(profile?.providerName, "OpenAI");
  assert.doesNotMatch(JSON.stringify(classification), /sk-default-secret/);
});

test("treats an unreadable profile config as unsupported", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-codex-profiles-broken-"));
  const codexHome = path.join(root, ".codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "broken.config.toml"), "model_provider = [unclosed\n");

  const classification = await classifyCodexProfiles(codexHome);
  const broken = classification.profiles.find((profile) => profile.id === "broken");

  assert.equal(broken?.status, "unsupported");
  assert.match(broken?.message ?? "", /could not be read/i);
});

test("reads Codex ChatGPT windows through one app-server and never per profile", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-codex-profiles-read-"));
  const codexHome = path.join(root, ".codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "work.config.toml"), 'model = "gpt-5.5"\n');
  await writeFile(path.join(codexHome, "relay.config.toml"), [
    'model_provider = "tokenapi"',
    "[model_providers.tokenapi]",
    'name = "Token API"',
    'api_key = "sk-relay-secret"',
  ].join("\n"));
  const binaryPath = path.join(root, "fake-codex");
  const spawnLog = path.join(root, "spawns.log");
  await writeFile(binaryPath, fakeCodexAppServerBinary(spawnLog));
  await chmod(binaryPath, 0o755);
  let fetchCalls = 0;
  const service = new UsageService({
    homeDir: root,
    codexHome,
    codexBinaryPath: binaryPath,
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
  const codex = snapshot.providers.find((provider) => provider.id === "codex");

  assert.equal(codex?.status, "ready");
  assert.equal(codex?.windows[0]?.usedPercent, 24);
  assert.equal(fetchCalls, 0);
  const spawns = (await readFile(spawnLog, "utf8")).trim().split("\n").filter(Boolean);
  assert.equal(spawns.length, 1);
  assert.deepEqual(codex?.profiles?.map((profile) => ({
    id: profile.id,
    scope: profile.scope,
    status: profile.status,
  })), [
    { id: "", scope: "chatgpt", status: "ready" },
    { id: "relay", scope: "api", status: "unsupported" },
    { id: "work", scope: "chatgpt", status: "ready" },
  ]);
  assert.doesNotMatch(JSON.stringify(snapshot), /sk-relay-secret/);
});

test("skips ChatGPT windows and app-server when the default config uses an API provider", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-codex-profiles-default-api-read-"));
  const codexHome = path.join(root, ".codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "config.toml"), [
    'model_provider = "openai"',
    "[model_providers.openai]",
    'name = "OpenAI"',
    'api_key = "sk-default-secret"',
  ].join("\n"));
  const binaryPath = path.join(root, "fake-codex");
  const spawnLog = path.join(root, "spawns.log");
  await writeFile(binaryPath, fakeCodexAppServerBinary(spawnLog));
  await chmod(binaryPath, 0o755);
  let fetchCalls = 0;
  const service = new UsageService({
    homeDir: root,
    codexHome,
    codexBinaryPath: binaryPath,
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
  const codex = snapshot.providers.find((provider) => provider.id === "codex");

  assert.equal(codex?.status, "unsupported");
  assert.match(codex?.message ?? "", /no remaining-quota API/i);
  assert.equal(codex?.windows.length, 0);
  assert.equal(fetchCalls, 0);
  assert.equal(existsSync(spawnLog), false);
  assert.doesNotMatch(JSON.stringify(snapshot), /sk-default-secret/);
});

test("keeps profile classification when the ChatGPT app-server is unavailable", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-codex-profiles-offline-"));
  const codexHome = path.join(root, ".codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "relay.config.toml"), 'model_provider = "tokenapi"\n');
  const service = new UsageService({
    homeDir: root,
    codexHome,
    codexBinaryPath: path.join(root, "missing-codex"),
    deepSeekApiKey: "",
    kimiApiKey: "",
    grokApiKey: "",
    openCodeApiKey: "",
    fetchImpl: async () => {
      throw new Error("unexpected usage request");
    },
  });

  const snapshot = await service.read();
  const codex = snapshot.providers.find((provider) => provider.id === "codex");

  assert.equal(codex?.status, "unsupported");
  assert.deepEqual(codex?.profiles?.map((profile) => ({ scope: profile.scope, status: profile.status })), [
    { scope: "chatgpt", status: "unsupported" },
    { scope: "api", status: "unsupported" },
  ]);
  const chatgpt = codex?.profiles?.find((profile) => profile.scope === "chatgpt");
  assert.equal(chatgpt?.message, "ChatGPT account limits are currently unavailable.");
  assert.doesNotMatch(chatgpt?.message ?? "", /shown above/);
});

test("does not claim an API provider when the default config.toml is unreadable", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-codex-profiles-default-broken-"));
  const codexHome = path.join(root, ".codex");
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "config.toml"), "model_provider = [unclosed\n");
  await writeFile(path.join(codexHome, "relay.config.toml"), 'model_provider = "tokenapi"\n');
  const binaryPath = path.join(root, "fake-codex");
  const spawnLog = path.join(root, "spawns.log");
  await writeFile(binaryPath, fakeCodexAppServerBinary(spawnLog));
  await chmod(binaryPath, 0o755);
  let fetchCalls = 0;
  const service = new UsageService({
    homeDir: root,
    codexHome,
    codexBinaryPath: binaryPath,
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
  const codex = snapshot.providers.find((provider) => provider.id === "codex");
  const defaultProfile = codex?.profiles?.find((profile) => profile.id === "");

  assert.equal(codex?.status, "unsupported");
  assert.match(codex?.message ?? "", /could not be read/i);
  assert.doesNotMatch(codex?.message ?? "", /API provider/);
  assert.equal(defaultProfile?.scope, "api");
  assert.equal(defaultProfile?.status, "unsupported");
  assert.match(defaultProfile?.message ?? "", /could not be read/i);
  assert.doesNotMatch(defaultProfile?.message ?? "", /API provider/);
  assert.equal(codex?.windows.length, 0);
  assert.equal(fetchCalls, 0);
  assert.equal(existsSync(spawnLog), false);
});

function fakeCodexAppServerBinary(spawnLog: string): string {
  return `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
fs.appendFileSync(${JSON.stringify(spawnLog)}, "spawn\\n");
const reply = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return reply(message.id, { capabilities: {} });
  if (message.method === "account/rateLimits/read") {
    return reply(message.id, { rateLimits: { primary: { usedPercent: 24, windowDurationMins: 300, resetsAt: 1_800_000_000 } } });
  }
  if (message.id !== undefined) reply(message.id, {});
});
`;
}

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

test("normalizes Codex private-api windows nested under rate_limit", () => {
  const snapshot = normalizeCodexUsage({
    plan_type: "plus",
    rate_limit: {
      allowed: true,
      primary_window: {
        used_percent: 0,
        limit_window_seconds: 18_000,
        reset_at: 1_800_000_000,
      },
      secondary_window: {
        used_percent: 95,
        limit_window_seconds: 604_800,
        reset_at: 1_800_500_000,
      },
    },
  }, null, "2026-08-31T00:00:00.000Z", "private-api", true);

  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.experimental, true);
  assert.deepEqual(snapshot.windows.map((window) => ({
    id: window.id,
    label: window.label,
    usedPercent: window.usedPercent,
    windowDurationMinutes: window.windowDurationMinutes,
  })), [
    { id: "primary_window", label: "5-hour window", usedPercent: 0, windowDurationMinutes: 300 },
    { id: "secondary_window", label: "Weekly window", usedPercent: 95, windowDurationMinutes: 10_080 },
  ]);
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

test("treats a Grok weekly credits reset as 0%, not a schema change", () => {
  const snapshot = normalizeGrokUsage({
    config: {
      currentPeriod: {
        type: "USAGE_PERIOD_TYPE_WEEKLY",
        start: "2026-08-29T01:42:51.532025+00:00",
        end: "2026-09-05T01:42:51.532025+00:00",
      },
      onDemandCap: { val: 0 },
      onDemandUsed: { val: 0 },
      isUnifiedBillingUser: true,
      prepaidBalance: { val: 0 },
      topUpMethod: "TOP_UP_METHOD_SAVED_PAYMENT_METHOD",
      billingPeriodStart: "2026-08-29T01:42:51.532025+00:00",
      billingPeriodEnd: "2026-09-05T01:42:51.532025+00:00",
    },
  }, "2026-08-31T00:00:00.000Z");
  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.windows[0]?.id, "weekly");
  assert.equal(snapshot.windows[0]?.label, "Weekly window");
  assert.equal(snapshot.windows[0]?.usedPercent, 0);
  assert.equal(snapshot.windows[0]?.resetsAt, 1_788_572_572);
  assert.equal(snapshot.windows[0]?.windowDurationMinutes, 10_080);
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

test("refreshes an expired Grok CLI token and persists the rotated credential", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-grok-refresh-"));
  const grokDir = path.join(homeDir, ".grok");
  const authPath = path.join(grokDir, "auth.json");
  await mkdir(grokDir, { recursive: true });
  await writeFile(authPath, JSON.stringify({
    "https://auth.x.ai::test-client": {
      key: "old-grok-token",
      refresh_token: "old-refresh-token",
      expires_at: "2026-09-01T00:01:00.000Z",
      oidc_issuer: "https://auth.x.ai",
      oidc_client_id: "test-client",
    },
  }));
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const service = new UsageService({
    homeDir,
    codexHome: path.join(homeDir, ".codex"),
    codexBinaryPath: path.join(homeDir, "missing-codex"),
    deepSeekApiKey: "",
    kimiApiKey: "",
    grokApiKey: "",
    openCodeApiKey: "",
    now: () => new Date("2026-09-01T00:00:00.000Z"),
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init: init ?? {} });
      if (String(url) === "https://auth.x.ai/oauth2/token") {
        return new Response(JSON.stringify({
          access_token: "new-grok-token",
          refresh_token: "new-refresh-token",
          expires_in: 3_600,
        }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        config: { monthlyLimit: 100, used: 22, billingPeriodEnd: 1_800_000_000 },
      }), { headers: { "Content-Type": "application/json" } });
    },
  });

  const snapshot = await service.read();
  const grok = snapshot.providers.find((provider) => provider.id === "grok");
  assert.equal(grok?.status, "ready");
  assert.equal(requests.length, 2);
  assert.equal(requests[0]?.url, "https://auth.x.ai/oauth2/token");
  assert.equal(requests[0]?.init.method, "POST");
  assert.match(String(requests[0]?.init.body), /grant_type=refresh_token/);
  assert.match(String(requests[0]?.init.body), /refresh_token=old-refresh-token/);
  assert.match(String(requests[0]?.init.body), /client_id=test-client/);
  assert.equal(requests[1]?.url, "https://cli-chat-proxy.grok.com/v1/billing?format=credits");
  assert.equal(new Headers(requests[1]?.init.headers).get("x-xai-token-auth"), "xai-grok-cli");
  assert.equal(new Headers(requests[1]?.init.headers).get("authorization"), "Bearer new-grok-token");

  const persisted = JSON.parse(await readFile(authPath, "utf8")) as Record<string, Record<string, unknown>>;
  const entry = persisted["https://auth.x.ai::test-client"];
  assert.equal(entry?.key, "new-grok-token");
  assert.equal(entry?.refresh_token, "new-refresh-token");
  assert.equal(entry?.expires_at, "2026-09-01T01:00:00.000Z");
});

test("refreshes a Grok CLI token after the billing endpoint rejects it", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-grok-retry-"));
  const grokDir = path.join(homeDir, ".grok");
  await mkdir(grokDir, { recursive: true });
  await writeFile(path.join(grokDir, "auth.json"), JSON.stringify({
    "https://auth.x.ai::test-client": {
      key: "old-grok-token",
      refresh_token: "old-refresh-token",
      oidc_issuer: "https://auth.x.ai",
      oidc_client_id: "test-client",
    },
  }));
  const requestedTokens: string[] = [];
  const service = new UsageService({
    homeDir,
    codexHome: path.join(homeDir, ".codex"),
    codexBinaryPath: path.join(homeDir, "missing-codex"),
    deepSeekApiKey: "",
    kimiApiKey: "",
    grokApiKey: "",
    openCodeApiKey: "",
    fetchImpl: async (url, init) => {
      if (String(url) === "https://auth.x.ai/oauth2/token") {
        return new Response(JSON.stringify({ access_token: "new-grok-token", expires_in: 3_600 }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      const authorization = new Headers(init?.headers).get("authorization") ?? "";
      requestedTokens.push(authorization);
      if (requestedTokens.length === 1) return new Response(null, { status: 401 });
      return new Response(JSON.stringify({
        config: { monthlyLimit: 100, used: 22, billingPeriodEnd: 1_800_000_000 },
      }), { headers: { "Content-Type": "application/json" } });
    },
  });

  const snapshot = await service.read();
  const grok = snapshot.providers.find((provider) => provider.id === "grok");
  assert.equal(grok?.status, "ready");
  assert.deepEqual(requestedTokens, ["Bearer old-grok-token", "Bearer new-grok-token"]);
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
