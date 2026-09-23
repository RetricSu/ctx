import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  classifyCodexProfiles,
  cursorCookieHeaderFromJwt,
  cursorCookieHeaderFromSecret,
  normalizeClaudeUsage,
  normalizeCodexUsage,
  normalizeCursorUsage,
  normalizeGeminiUsage,
  normalizeGrokUsage,
  normalizeKimiUsage,
  normalizeOpenCodeGoUsage,
  loadUsageSnapshot,
  saveUsageSnapshot,
  UsageService,
} from "./usage-service.js";
import type { UsageSnapshot } from "../shared/ipc.js";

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
  assert.equal(snapshot.providers.find((provider) => provider.id === "cursor")?.status, "no-credentials");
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

test("renews an expired Grok CLI token and atomically writes rotated credentials", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-grok-expired-"));
  const grokDir = path.join(homeDir, ".grok");
  const authPath = path.join(grokDir, "auth.json");
  await mkdir(grokDir, { recursive: true });
  const rawAuth = JSON.stringify({
    "https://auth.x.ai::test-client": {
      key: "expired-grok-token",
      refresh_token: "test-refresh-token",
      expires_at: "2026-08-31T00:00:00.000Z",
      oidc_issuer: "https://auth.x.ai",
      oidc_client_id: "test-client",
    },
  });
  await writeFile(authPath, rawAuth, "utf8");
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
        assert.match(String(init?.body), /grant_type=refresh_token/);
        assert.match(String(init?.body), /refresh_token=test-refresh-token/);
        return new Response(JSON.stringify({
          access_token: "renewed-grok-token",
          refresh_token: "rotated-refresh-token",
          expires_in: 21_600,
        }), { headers: { "Content-Type": "application/json" } });
      }
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer renewed-grok-token");
      return new Response(JSON.stringify({
        config: { monthlyLimit: 100, used: 15, billingPeriodEnd: 1_800_000_000 },
      }), { headers: { "Content-Type": "application/json" } });
    },
  });

  const snapshot = await service.read();
  const grok = snapshot.providers.find((provider) => provider.id === "grok");
  assert.equal(grok?.status, "ready");
  assert.equal(requests.length, 2);

  const persisted = JSON.parse(await readFile(authPath, "utf8")) as Record<string, Record<string, unknown>>;
  const entry = persisted["https://auth.x.ai::test-client"];
  assert.equal(entry?.key, "renewed-grok-token");
  assert.equal(entry?.refresh_token, "rotated-refresh-token");
  assert.equal(entry?.expires_at, "2026-09-01T06:00:00.000Z");
});

test("renews and retries once when Grok billing rejects a cached token", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-grok-401-"));
  const grokDir = path.join(homeDir, ".grok");
  await mkdir(grokDir, { recursive: true });
  const rawAuth = JSON.stringify({
    "https://auth.x.ai::test-client": {
      key: "old-grok-token",
      refresh_token: "old-refresh-token",
      oidc_issuer: "https://auth.x.ai",
      oidc_client_id: "test-client",
    },
  });
  await writeFile(path.join(grokDir, "auth.json"), rawAuth, "utf8");
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const service = new UsageService({
    homeDir,
    codexHome: path.join(homeDir, ".codex"),
    codexBinaryPath: path.join(homeDir, "missing-codex"),
    deepSeekApiKey: "",
    kimiApiKey: "",
    grokApiKey: "",
    openCodeApiKey: "",
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init: init ?? {} });
      if (String(url) === "https://auth.x.ai/oauth2/token") {
        return new Response(JSON.stringify({ access_token: "new-grok-token", expires_in: 21_600 }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      if (new Headers(init?.headers).get("authorization") === "Bearer old-grok-token") {
        return new Response(null, { status: 401 });
      }
      return new Response(JSON.stringify({
        config: { monthlyLimit: 100, used: 31, billingPeriodEnd: 1_800_000_000 },
      }), { headers: { "Content-Type": "application/json" } });
    },
  });

  const snapshot = await service.read();
  const grok = snapshot.providers.find((provider) => provider.id === "grok");
  assert.equal(grok?.status, "ready");
  assert.equal(requests.length, 3);
  assert.equal(requests[0]?.url, "https://cli-chat-proxy.grok.com/v1/billing?format=credits");
  assert.equal(requests[1]?.url, "https://auth.x.ai/oauth2/token");
  assert.equal(requests[2]?.url, "https://cli-chat-proxy.grok.com/v1/billing?format=credits");
  const persisted = JSON.parse(await readFile(path.join(grokDir, "auth.json"), "utf8")) as Record<string, Record<string, unknown>>;
  assert.equal(persisted["https://auth.x.ai::test-client"]?.key, "new-grok-token");
  assert.equal(persisted["https://auth.x.ai::test-client"]?.refresh_token, "old-refresh-token");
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

test("normalizes Gemini subscription buckets from retrieveUserQuota", () => {
  const codeAssist = {
    paidTier: { id: "g1-pro-tier", name: "Google AI Pro" },
    cloudaicompanionProject: "aicode-consumers",
  };
  const quota = {
    buckets: [
      { modelId: "gemini-2.5-pro", remainingFraction: 0.8, resetTime: "2026-09-09T05:00:00.000Z" },
      { modelId: "gemini-3.1-pro-high", remainingFraction: 0.85, resetTime: "2026-09-09T05:00:00.000Z" },
      { modelId: "gemini-3.6-flash-high", remainingFraction: 0.95, resetTime: "2026-09-09T05:00:00.000Z" },
      { modelId: "gemini-3.1-flash-lite", remainingFraction: 1.0, resetTime: "2026-09-09T05:00:00.000Z" },
      { modelId: "claude-sonnet-4-6", remainingFraction: 0.7, resetTime: "2026-09-09T05:00:00.000Z" },
    ],
  };
  const snapshot = normalizeGeminiUsage(quota, codeAssist, "2026-09-09T00:00:00.000Z");

  assert.equal(snapshot.id, "gemini");
  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.plan, "Google AI Pro");
  assert.equal(snapshot.source, "official-api");
  assert.deepEqual(snapshot.windows.map((w) => ({
    id: w.id,
    label: w.label,
    usedPercent: w.usedPercent,
  })), [
    { id: "gemini-pro", label: "Gemini Pro", usedPercent: 20 },
    { id: "gemini-flash", label: "Gemini Flash", usedPercent: 5 },
    { id: "gemini-flash-lite", label: "Gemini Flash Lite", usedPercent: 0 },
    { id: "claude-and-others", label: "Claude & other models", usedPercent: 30 },
  ]);
  assert.equal(snapshot.windows[0]?.resetsAt, 1_788_930_000);
});

test("normalizes Gemini shared quota windows from retrieveUserQuotaSummary", () => {
  const codeAssist = {
    paidTier: { id: "g1-pro-tier", name: "Google AI Pro" },
  };
  const summary = {
    groups: [
      {
        displayName: "Gemini Models",
        buckets: [
          {
            bucketId: "gemini-weekly",
            displayName: "Weekly Limit Remaining",
            window: "weekly",
            remainingFraction: 0.8168893,
            resetTime: "2026-09-22T08:45:00Z",
          },
          {
            bucketId: "gemini-5h",
            displayName: "Five Hour Limit Remaining",
            window: "5h",
            remainingFraction: 0.75,
            resetTime: "2026-09-17T18:41:13Z",
          },
        ],
      },
      {
        displayName: "Claude and GPT models",
        buckets: [
          {
            bucketId: "3p-weekly",
            window: "weekly",
            remainingFraction: 0.9,
            resetTime: "2026-09-24T02:36:12Z",
          },
        ],
      },
    ],
  };

  const snapshot = normalizeGeminiUsage(summary, codeAssist, "2026-09-17T12:00:00.000Z");

  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.plan, "Google AI Pro");
  assert.deepEqual(snapshot.windows.map((window) => ({
    id: window.id,
    label: window.label,
    usedPercent: window.usedPercent,
    windowDurationMinutes: window.windowDurationMinutes,
  })), [
    { id: "gemini-weekly", label: "Gemini · Weekly", usedPercent: 18, windowDurationMinutes: 10_080 },
    { id: "gemini-5h", label: "Gemini · 5 hours", usedPercent: 25, windowDurationMinutes: 300 },
    { id: "3p-weekly", label: "Claude & GPT · Weekly", usedPercent: 10, windowDurationMinutes: 10_080 },
  ]);
});

test("normalizes Gemini subscription models from fetchAvailableModels", () => {
  const codeAssist = {
    currentTier: { id: "standard-tier", name: "Antigravity" },
  };
  const models = {
    models: {
      "gemini-pro-agent": {
        displayName: "Gemini Pro",
        quotaInfo: { remainingFraction: 0.75, resetTime: "2026-09-09T06:00:00Z" },
      },
      "gemini-3-flash": {
        displayName: "Gemini Flash",
        quotaInfo: { remainingFraction: 0.9, resetTime: "2026-09-09T06:00:00Z" },
      },
    },
  };
  const snapshot = normalizeGeminiUsage(models, codeAssist, "2026-09-09T00:00:00.000Z");

  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.plan, "Antigravity");
  assert.deepEqual(snapshot.windows.map((w) => ({
    id: w.id,
    label: w.label,
    usedPercent: w.usedPercent,
  })), [
    { id: "gemini-pro", label: "Gemini Pro", usedPercent: 25 },
    { id: "gemini-flash", label: "Gemini Flash", usedPercent: 10 },
  ]);
});

test("treats an unrecognized Gemini payload as a schema change", () => {
  const snapshot = normalizeGeminiUsage({ unexpected: {} }, {}, "2026-09-09T00:00:00.000Z");
  assert.equal(snapshot.status, "schema-changed");
  assert.equal(snapshot.windows.length, 0);
  assert.equal(snapshot.message, "Gemini usage response changed.");
});

test("reads Gemini usage from a pasted token", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-pasted-"));
  let requestedToken: string | null = null;
  const service = new UsageService({
    homeDir,
    fetchImpl: async (url, init) => {
      const headers = new Headers(init?.headers);
      requestedToken = headers.get("authorization");
      if (String(url).includes("loadCodeAssist")) {
        return new Response(JSON.stringify({
          paidTier: { name: "Google AI Pro" },
          cloudaicompanionProject: "aicode-consumers",
        }), { headers: { "Content-Type": "application/json" } });
      }
      if (String(url).includes("retrieveUserQuota")) {
        return new Response(JSON.stringify({
          buckets: [
            { modelId: "gemini-2.5-pro", remainingFraction: 0.9, resetTime: "2026-09-09T05:00:00Z" },
          ],
        }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(null, { status: 404 });
    },
  });
  await service.setConfiguredSecret("gemini", "pasted-gemini-token");

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((p) => p.id === "gemini");

  assert.equal(requestedToken, "Bearer pasted-gemini-token");
  assert.equal(gemini?.status, "ready");
  assert.equal(gemini?.plan, "Google AI Pro");
  assert.equal(gemini?.windows[0]?.id, "gemini-pro");
  assert.equal(gemini?.windows[0]?.usedPercent, 10);
});

test("reads the active Antigravity Tools account quota without calling Google", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-antigravity-tools-"));
  const toolsHome = path.join(homeDir, ".antigravity_tools");
  const accountId = "account-a";
  await mkdir(path.join(toolsHome, "accounts"), { recursive: true });
  await writeFile(path.join(toolsHome, "accounts.json"), JSON.stringify({
    current_account_id: accountId,
    accounts: [{ id: accountId }],
  }));
  await writeFile(path.join(toolsHome, "accounts", `${accountId}.json`), JSON.stringify({
    id: accountId,
    quota: {
      last_updated: 1_790_202_908,
      models: [
        {
          name: "gemini-3.1-pro-high",
          display_name: "Gemini 3.1 Pro (High)",
          percentage: 89,
          reset_time: "2026-09-24T03:30:13Z",
        },
        {
          name: "gemini-3.7-flash-high",
          display_name: "Gemini 3.7 Flash (High)",
          percentage: 76,
          reset_time: "2026-09-24T03:30:13Z",
        },
      ],
    },
  }));
  const service = new UsageService({
    homeDir,
    codexBinaryPath: path.join(homeDir, "missing-codex"),
    fetchImpl: async () => {
      throw new Error("Antigravity Tools quota should not make a network request");
    },
  });

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((provider) => provider.id === "gemini");
  assert.equal(gemini?.status, "ready");
  assert.equal(gemini?.plan, "Antigravity Tools");
  assert.equal(gemini?.source, "local");
  assert.equal(gemini?.fetchedAt, "2026-09-23T22:35:08.000Z");
  assert.deepEqual(gemini?.windows.map((window) => [window.id, window.usedPercent]), [
    ["gemini-pro", 11],
    ["gemini-flash", 24],
  ]);
});

test("prefers Gemini quota summary over legacy per-model quota", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-summary-"));
  const requests: string[] = [];
  const service = new UsageService({
    homeDir,
    fetchImpl: async (url) => {
      requests.push(String(url));
      if (String(url).includes("loadCodeAssist")) {
        return new Response(JSON.stringify({
          paidTier: { name: "Google AI Pro" },
        }), { headers: { "Content-Type": "application/json" } });
      }
      if (String(url).includes("retrieveUserQuotaSummary")) {
        return new Response(JSON.stringify({
          groups: [{
            displayName: "Gemini Models",
            buckets: [{
              bucketId: "gemini-weekly",
              window: "weekly",
              remainingFraction: 0.82,
              resetTime: "2026-09-22T08:45:00Z",
            }],
          }],
        }), { headers: { "Content-Type": "application/json" } });
      }
      throw new Error("legacy quota endpoint should not be called");
    },
  });
  await service.setConfiguredSecret("gemini", "test-token");

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((provider) => provider.id === "gemini");

  assert.equal(gemini?.status, "ready");
  assert.equal(gemini?.windows[0]?.id, "gemini-weekly");
  assert.equal(gemini?.windows[0]?.usedPercent, 18);
  assert.equal(requests.some((url) => url.endsWith("retrieveUserQuotaSummary")), true);
  assert.equal(requests.some((url) => url.endsWith("retrieveUserQuota")), false);
  assert.equal(requests.some((url) => url.includes("fetchAvailableModels")), false);
});

test("reads Gemini usage from ~/.gemini/oauth_creds.json", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-oauth-"));
  const geminiDir = path.join(homeDir, ".gemini");
  await mkdir(geminiDir, { recursive: true });
  await writeFile(path.join(geminiDir, "oauth_creds.json"), JSON.stringify({
    access_token: "stored-gemini-access-token",
    expiry_date: Date.now() + 3600 * 1000,
  }));

  let requestedToken: string | null = null;
  const service = new UsageService({
    homeDir,
    fetchImpl: async (url, init) => {
      const headers = new Headers(init?.headers);
      requestedToken = headers.get("authorization");
      if (String(url).includes("loadCodeAssist")) {
        return new Response(JSON.stringify({
          paidTier: { name: "Google AI Pro" },
        }), { headers: { "Content-Type": "application/json" } });
      }
      if (String(url).includes("retrieveUserQuota")) {
        return new Response(JSON.stringify({
          buckets: [
            { modelId: "gemini-2.5-pro", remainingFraction: 0.7, resetTime: "2026-09-09T05:00:00Z" },
          ],
        }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(null, { status: 404 });
    },
  });

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((p) => p.id === "gemini");

  assert.equal(requestedToken, "Bearer stored-gemini-access-token");
  assert.equal(gemini?.status, "ready");
  assert.equal(gemini?.windows[0]?.usedPercent, 30);
});

test("reports auth-expired for an expired Gemini OAuth token and never refreshes or writes oauth_creds.json", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-expired-"));
  const geminiDir = path.join(homeDir, ".gemini");
  await mkdir(geminiDir, { recursive: true });
  const credPath = path.join(geminiDir, "oauth_creds.json");
  const rawCreds = JSON.stringify({
    access_token: "expired-token",
    refresh_token: "test-refresh-token",
    expiry_date: 1_000,
  });
  await writeFile(credPath, rawCreds, "utf8");

  const requests: Array<{ url: string; init: RequestInit }> = [];
  const service = new UsageService({
    homeDir,
    now: () => new Date("2026-09-09T00:00:00.000Z"),
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init: init ?? {} });
      return new Response(null, { status: 500 });
    },
  });

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((p) => p.id === "gemini");

  assert.equal(gemini?.status, "auth-expired");
  assert.equal(requests.length, 0);

  const persisted = await readFile(credPath, "utf8");
  assert.equal(persisted, rawCreds);
});

test("falls back to fetchAvailableModels when retrieveUserQuota fails", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-fallback-"));
  const service = new UsageService({
    homeDir,
    fetchImpl: async (url) => {
      if (String(url).includes("loadCodeAssist")) {
        return new Response(JSON.stringify({
          currentTier: { id: "standard-tier" },
        }), { headers: { "Content-Type": "application/json" } });
      }
      if (String(url).includes("retrieveUserQuota")) {
        return new Response(JSON.stringify({ error: { code: 403, message: "PERMISSION_DENIED" } }), { status: 403 });
      }
      if (String(url).includes("fetchAvailableModels")) {
        return new Response(JSON.stringify({
          models: {
            "gemini-3-flash": {
              displayName: "Gemini Flash",
              quotaInfo: { remainingFraction: 0.92, resetTime: "2026-09-09T05:00:00Z" },
            },
          },
        }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(null, { status: 404 });
    },
  });
  await service.setConfiguredSecret("gemini", "test-token");

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((p) => p.id === "gemini");

  assert.equal(gemini?.status, "ready");
  assert.equal(gemini?.windows[0]?.id, "gemini-flash");
  assert.equal(gemini?.windows[0]?.usedPercent, 8);
});

test("returns no-credentials for Gemini when credentials are missing", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-empty-"));
  const service = new UsageService({
    homeDir,
    geminiApiKey: "",
    geminiToken: "",
  });

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((p) => p.id === "gemini");
  assert.equal(gemini?.status, "no-credentials");
});

test("does not silently fall back to ~/.gemini/oauth_creds.json when configured token expires", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-no-switch-"));
  const geminiDir = path.join(homeDir, ".gemini");
  await mkdir(geminiDir, { recursive: true });
  await writeFile(path.join(geminiDir, "oauth_creds.json"), JSON.stringify({
    access_token: "account-b-token",
    refresh_token: "account-b-refresh-token",
    expiry_date: Date.now() + 3600 * 1000,
  }));

  const requestedTokens: string[] = [];
  const service = new UsageService({
    homeDir,
    fetchImpl: async (_url, init) => {
      const headers = new Headers(init?.headers);
      const auth = headers.get("authorization");
      if (auth) requestedTokens.push(auth);
      return new Response(JSON.stringify({ error: { code: 401, message: "UNAUTHENTICATED" } }), { status: 401 });
    },
  });
  await service.setConfiguredSecret("gemini", "expired-account-a-token");

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((p) => p.id === "gemini");

  assert.equal(gemini?.status, "auth-expired");
  assert.deepEqual(requestedTokens, ["Bearer expired-account-a-token"]);
});

test("reports network-error on connection failures instead of schema-changed", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-gemini-network-error-"));
  const service = new UsageService({
    homeDir,
    fetchImpl: async () => {
      throw new Error("fetch failed: connect ECONNREFUSED");
    },
  });
  await service.setConfiguredSecret("gemini", "valid-token");

  const snapshot = await service.read();
  const gemini = snapshot.providers.find((p) => p.id === "gemini");

  assert.equal(gemini?.status, "network-error");
  assert.equal(gemini?.windows.length, 0);
});

function makeTestJwt(sub = "auth0|user_123", exp = Math.floor(Date.now() / 1_000) + 3_600): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub, exp })).toString("base64url");
  return `${header}.${payload}.signature`;
}

test("normalizes Cursor subscription usage windows and on-demand consumption", () => {
  const snapshot = normalizeCursorUsage(
    {
      membershipType: "pro",
      billingCycleEnd: "2026-04-15T00:00:00.000Z",
      individualUsage: {
        plan: {
          autoPercentUsed: 45.5,
          apiPercentUsed: 12.0,
          totalPercentUsed: 28.75,
          used: 50,
          limit: 100,
        },
        onDemand: {
          used: 1250,
          limit: 5000,
        },
      },
    },
    "2026-03-31T00:00:00.000Z",
  );

  assert.equal(snapshot.id, "cursor");
  assert.equal(snapshot.label, "Cursor");
  assert.equal(snapshot.mark, "Cu");
  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.plan, "Pro");
  assert.equal(snapshot.source, "private-api");
  assert.equal(snapshot.experimental, false);
  assert.equal(snapshot.message, "Cursor subscription");
  assert.deepEqual(snapshot.windows, [
    {
      id: "cursor-total",
      label: "Total",
      usedPercent: 28.75,
      resetsAt: 1776211200,
      windowDurationMinutes: null,
    },
    {
      id: "cursor-auto",
      label: "Auto+Composer",
      usedPercent: 45.5,
      resetsAt: 1776211200,
      windowDurationMinutes: null,
    },
    {
      id: "cursor-api",
      label: "API",
      usedPercent: 12,
      resetsAt: 1776211200,
      windowDurationMinutes: null,
    },
  ]);
  assert.deepEqual(snapshot.consumption, {
    periodLabel: "On-demand",
    totalTokens: null,
    estimatedCost: 12.5,
    currency: "USD",
    source: "account",
  });
});

test("treats an unrecognized Cursor payload as a schema change", () => {
  const snapshot = normalizeCursorUsage({ unexpected: true }, "2026-03-31T00:00:00.000Z");
  assert.equal(snapshot.id, "cursor");
  assert.equal(snapshot.status, "schema-changed");
  assert.equal(snapshot.windows.length, 0);
  assert.equal(snapshot.message, "Cursor usage response changed.");
});

test("returns no-credentials for Cursor when credentials are missing", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-cursor-empty-"));
  let fetchCalls = 0;
  const service = new UsageService({
    homeDir,
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error("unexpected fetch");
    },
  });

  const snapshot = await service.read();
  const cursor = snapshot.providers.find((p) => p.id === "cursor");

  assert.equal(cursor?.status, "no-credentials");
  assert.equal(cursor?.experimental, false);
  assert.equal(fetchCalls, 0);
});

test("reads Cursor usage from pasted cookie or JWT with Cookie header", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-cursor-pasted-"));
  const requestedHeaders: Headers[] = [];
  const service = new UsageService({
    homeDir,
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://cursor.com/api/usage-summary");
      const headers = new Headers(init?.headers);
      requestedHeaders.push(headers);
      return new Response(JSON.stringify({
        membershipType: "pro_plus",
        billingCycleEnd: 1776211200,
        individualUsage: {
          plan: {
            autoPercentUsed: 20,
            apiPercentUsed: 10,
            totalPercentUsed: 15,
          },
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  // Test pasted cookie string
  await service.setConfiguredSecret("cursor", "WorkosCursorSessionToken=user_123%3A%3Apasted_token");
  const snapshot1 = await service.read();
  const cursor1 = snapshot1.providers.find((p) => p.id === "cursor");
  assert.equal(cursor1?.status, "ready");
  assert.equal(cursor1?.plan, "Pro+");
  assert.equal(requestedHeaders[0]?.get("cookie"), "WorkosCursorSessionToken=user_123%3A%3Apasted_token");

  // Test pasted JWT
  const jwt = makeTestJwt("auth0|user_456");
  await service.setConfiguredSecret("cursor", jwt);
  const snapshot2 = await service.read();
  const cursor2 = snapshot2.providers.find((p) => p.id === "cursor");
  assert.equal(cursor2?.status, "ready");
  assert.equal(requestedHeaders[1]?.get("cookie"), `WorkosCursorSessionToken=user_456%3A%3A${jwt}`);
});

test("does not fall back to local Cursor state.vscdb when configured secret is present", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-cursor-no-fallback-"));
  const cursorDir = process.platform === "darwin"
    ? path.join(homeDir, "Library", "Application Support", "Cursor", "User", "globalStorage")
    : process.platform === "win32"
      ? path.join(homeDir, "AppData", "Roaming", "Cursor", "User", "globalStorage")
      : path.join(homeDir, ".config", "Cursor", "User", "globalStorage");
  await mkdir(cursorDir, { recursive: true });

  const localJwt = makeTestJwt("auth0|local_user_789");
  const dbPath = path.join(cursorDir, "state.vscdb");
  execFileSync("sqlite3", [
    dbPath,
    `CREATE TABLE ItemTable (key TEXT, value TEXT); INSERT INTO ItemTable VALUES ('cursorAuth/accessToken', '${localJwt}');`,
  ]);

  const requestedCookies: string[] = [];
  const service = new UsageService({
    homeDir,
    fetchImpl: async (_url, init) => {
      const headers = new Headers(init?.headers);
      const cookie = headers.get("cookie");
      if (cookie) requestedCookies.push(cookie);
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
    },
  });
  await service.setConfiguredSecret("cursor", "WorkosCursorSessionToken=expired_configured_token");

  const snapshot = await service.read();
  const cursor = snapshot.providers.find((p) => p.id === "cursor");

  assert.equal(cursor?.status, "auth-expired");
  assert.deepEqual(requestedCookies, ["WorkosCursorSessionToken=expired_configured_token"]);
});

test("reads Cursor usage from local state.vscdb when no secret is configured", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-cursor-local-db-"));
  const cursorDir = process.platform === "darwin"
    ? path.join(homeDir, "Library", "Application Support", "Cursor", "User", "globalStorage")
    : process.platform === "win32"
      ? path.join(homeDir, "AppData", "Roaming", "Cursor", "User", "globalStorage")
      : path.join(homeDir, ".config", "Cursor", "User", "globalStorage");
  await mkdir(cursorDir, { recursive: true });

  const localJwt = makeTestJwt("auth0|local_user_456");
  const dbPath = path.join(cursorDir, "state.vscdb");
  execFileSync("sqlite3", [
    dbPath,
    `CREATE TABLE ItemTable (key TEXT, value TEXT); INSERT INTO ItemTable VALUES ('cursorAuth/accessToken', '${localJwt}');`,
  ]);

  const requestedCookies: string[] = [];
  const service = new UsageService({
    homeDir,
    fetchImpl: async (_url, init) => {
      const headers = new Headers(init?.headers);
      const cookie = headers.get("cookie");
      if (cookie) requestedCookies.push(cookie);
      return new Response(JSON.stringify({
        membershipType: "pro",
        individualUsage: {
          plan: {
            totalPercentUsed: 50,
          },
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  const snapshot = await service.read();
  const cursor = snapshot.providers.find((p) => p.id === "cursor");

  assert.equal(cursor?.status, "ready");
  assert.deepEqual(requestedCookies, [`WorkosCursorSessionToken=local_user_456%3A%3A${localJwt}`]);
});

test("cursorCookieHeaderFromSecret formats various secret shapes", () => {
  assert.equal(
    cursorCookieHeaderFromSecret("WorkosCursorSessionToken=foo"),
    "WorkosCursorSessionToken=foo",
  );
  assert.equal(
    cursorCookieHeaderFromSecret("Cookie: WorkosCursorSessionToken=bar"),
    "WorkosCursorSessionToken=bar",
  );
  assert.equal(
    cursorCookieHeaderFromSecret("user_123::token_abc"),
    "WorkosCursorSessionToken=user_123::token_abc",
  );
  assert.equal(
    cursorCookieHeaderFromSecret("user_123%3A%3Atoken_abc"),
    "WorkosCursorSessionToken=user_123%3A%3Atoken_abc",
  );
  const jwt = makeTestJwt("auth0|user_777");
  assert.equal(
    cursorCookieHeaderFromSecret(jwt),
    `WorkosCursorSessionToken=user_777%3A%3A${jwt}`,
  );
  assert.equal(cursorCookieHeaderFromSecret("   "), null);
});

test("snapshot() does not trigger fetchImpl", () => {
  let fetched = false;
  const service = new UsageService({
    fetchImpl: async () => {
      fetched = true;
      throw new Error("fetchImpl should not be called");
    },
  });
  const snapshot = service.snapshot();
  assert.equal(fetched, false);
  assert.deepEqual(snapshot.providers, []);
});

test("first refresh writes memory and disk; second refresh with a network-error keeps previous numbers and marks stale", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-usage-stale-"));
  const snapshotPath = path.join(homeDir, "usage-snapshot.json");
  let grokFails = false;
  let deepSeekBalance = 10;

  const service = new UsageService({
    homeDir,
    snapshotPath,
    deepSeekApiKey: "test-deepseek-key",
    configuredSecrets: {
      grok: "test-grok-token",
    },
    fetchImpl: async (url) => {
      const urlStr = String(url);
      if (urlStr.includes("api.deepseek.com")) {
        return new Response(JSON.stringify({
          is_available: true,
          balance_infos: [{ currency: "CNY", total_balance: String(deepSeekBalance) }],
        }), { headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("cli-chat-proxy.grok.com")) {
        if (grokFails) throw new TypeError("fetch failed");
        return new Response(JSON.stringify({
          config: { monthlyLimit: 100, used: 22 },
        }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(null, { status: 404 });
    },
  });

  // First refresh
  const snap1 = await service.refresh();
  const grok1 = snap1.providers.find((p) => p.id === "grok");
  const deepseek1 = snap1.providers.find((p) => p.id === "deepseek");
  assert.equal(grok1?.status, "ready");
  assert.equal(grok1?.windows[0]?.usedPercent, 22);
  assert.equal(grok1?.stale, false);
  assert.equal(deepseek1?.balance?.amount, 10);
  assert.equal(deepseek1?.stale, false);

  // Check disk
  const disk1 = await loadUsageSnapshot(snapshotPath);
  assert.ok(disk1);
  assert.equal(disk1.providers.find((p) => p.id === "grok")?.windows[0]?.usedPercent, 22);
  assert.equal(disk1.providers.find((p) => p.id === "grok")?.stale, false);

  // Second refresh: Grok fails with network-error, DeepSeek gets updated balance
  grokFails = true;
  deepSeekBalance = 15;

  const snap2 = await service.refresh();
  const grok2 = snap2.providers.find((p) => p.id === "grok");
  const deepseek2 = snap2.providers.find((p) => p.id === "deepseek");
  assert.equal(grok2?.status, "ready");
  assert.equal(grok2?.windows[0]?.usedPercent, 22);
  assert.equal(grok2?.stale, true);
  assert.equal(deepseek2?.balance?.amount, 15);
  assert.equal(deepseek2?.stale, false);

  // Check disk after second refresh
  const disk2 = await loadUsageSnapshot(snapshotPath);
  assert.ok(disk2);
  assert.equal(disk2.providers.find((p) => p.id === "grok")?.stale, true);
  assert.equal(disk2.providers.find((p) => p.id === "deepseek")?.balance?.amount, 15);
});

test("concurrent refresh() calls coalesce to a single network cycle", async () => {
  let grokFetchCount = 0;
  const service = new UsageService({
    configuredSecrets: {
      grok: "test-grok-token",
    },
    fetchImpl: async (url) => {
      if (String(url).includes("cli-chat-proxy.grok.com")) {
        grokFetchCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return new Response(JSON.stringify({
          config: { monthlyLimit: 100, used: 42 },
        }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(null, { status: 404 });
    },
  });

  const [res1, res2, res3] = await Promise.all([
    service.refresh(),
    service.refresh(),
    service.refresh(),
  ]);

  assert.equal(grokFetchCount, 1);
  assert.equal(res1, res2);
  assert.equal(res2, res3);
  assert.equal(res1.providers.find((p) => p.id === "grok")?.windows[0]?.usedPercent, 42);
});

test("disk snapshot roundtrip contains no secret fields", async () => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "ctx-snapshot-secret-"));
  const snapshotPath = path.join(homeDir, "usage-snapshot.json");
  const sampleSnapshot: UsageSnapshot = {
    fetchedAt: "2026-09-01T12:00:00.000Z",
    providers: [
      {
        id: "deepseek",
        label: "DeepSeek",
        mark: "D",
        status: "ready",
        plan: null,
        windows: [],
        consumption: null,
        balance: { amount: 25.5, currency: "CNY" },
        source: "official-api",
        confidence: "reported",
        fetchedAt: "2026-09-01T12:00:00.000Z",
        message: "Account balance",
        experimental: false,
        stale: false,
      },
    ],
  };

  await saveUsageSnapshot(snapshotPath, sampleSnapshot);
  const rawContent = await readFile(snapshotPath, "utf8");

  assert.doesNotMatch(rawContent, /"token"/i);
  assert.doesNotMatch(rawContent, /"secret"/i);
  assert.doesNotMatch(rawContent, /"cookie"/i);
  assert.doesNotMatch(rawContent, /"key"/i);
  assert.doesNotMatch(rawContent, /"password"/i);

  const reloaded = await loadUsageSnapshot(snapshotPath);
  assert.deepEqual(reloaded, sampleSnapshot);
});

test("refreshProvider serializes behind an in-flight refresh() and preserves single-writer consistency", async () => {
  let grokResolve: () => void = () => undefined;
  const grokBlocked = new Promise<void>((resolve) => {
    grokResolve = resolve;
  });

  const service = new UsageService({
    deepSeekApiKey: "initial-key",
    configuredSecrets: {
      grok: "grok-token",
    },
    fetchImpl: async (url) => {
      const urlStr = String(url);
      if (urlStr.includes("cli-chat-proxy.grok.com")) {
        await grokBlocked;
        return new Response(JSON.stringify({ config: { monthlyLimit: 100, used: 10 } }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.includes("api.deepseek.com")) {
        return new Response(JSON.stringify({
          is_available: true,
          balance_infos: [{ currency: "CNY", total_balance: "50" }],
        }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(null, { status: 404 });
    },
  });

  // Start full refresh which hangs on Grok
  const fullRefreshPromise = service.refresh();

  // Concurrently refresh DeepSeek via refreshProvider
  const providerRefreshPromise = service.refreshProvider("deepseek");

  // Release the grok fetch so full refresh can complete
  grokResolve();

  const [fullResult, providerResult] = await Promise.all([fullRefreshPromise, providerRefreshPromise]);

  assert.equal(fullResult.providers.find((p) => p.id === "grok")?.windows[0]?.usedPercent, 10);
  assert.equal(providerResult.id, "deepseek");
  assert.equal(providerResult.balance?.amount, 50);

  // Final snapshot reflects both
  const finalSnapshot = service.snapshot();
  assert.equal(finalSnapshot.providers.find((p) => p.id === "grok")?.windows[0]?.usedPercent, 10);
  assert.equal(finalSnapshot.providers.find((p) => p.id === "deepseek")?.balance?.amount, 50);
});
