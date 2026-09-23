import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  UsageProviderId,
  UsageProviderSnapshot,
  UsageSnapshot,
} from "../shared/ipc.js";
import { resolveRuntimeBinary, runtimeProcessEnvironment } from "./runtime-binary.js";
import {
  CONFIGURABLE_USAGE_PROVIDERS,
  CODEX_API_DEFAULT_MESSAGE,
  CODEX_CHATGPT_UNAVAILABLE_MESSAGE,
  CODEX_PROFILE_UNREADABLE_MESSAGE,
  GROK_TOKEN_KEYS,
  PROVIDERS,
  UsageReadError,
  classifyCodexProfiles,
  cursorCookieHeaderFromJwt,
  cursorCookieHeaderFromSecret,
  cursorStateDbPath,
  epochSeconds,
  errorStatus,
  findGrokAuthEntry,
  findStringByKeys,
  grokCredentialExpiry,
  isRecord,
  isUsableCursorJwt,
  loadUsageSnapshotSync,
  normalizeClaudeUsage,
  normalizeCodexUsage,
  normalizeCursorUsage,
  normalizeDeepSeekBalance,
  normalizeGeminiUsage,
  normalizeGrokUsage,
  normalizeKimiUsage,
  normalizeOpenCodeGoUsage,
  readCodexAppServer,
  readEnvFileKey,
  readJsonRecord,
  saveConfiguredUsageSecrets,
  saveUsageSnapshot,
  sanitizeUsageSnapshot,
  statusMessage,
  stringByKeys,
  valueAtKeys,
  writeJsonAtomically,
  type ProviderDefinition,
} from "./usage-helpers.js";

export {
  classifyCodexProfiles,
  cursorCookieHeaderFromJwt,
  cursorCookieHeaderFromSecret,
  loadConfiguredUsageSecrets,
  loadUsageSnapshot,
  loadUsageSnapshotSync,
  normalizeClaudeUsage,
  normalizeCodexUsage,
  normalizeCursorUsage,
  normalizeGeminiUsage,
  normalizeGrokUsage,
  normalizeKimiUsage,
  normalizeOpenCodeGoUsage,
  saveConfiguredUsageSecrets,
  saveUsageSnapshot,
  sanitizeUsageSnapshot,
  type CodexProfileClassification,
} from "./usage-helpers.js";

const execFileAsync = promisify(execFile);
const CODEX_USAGE_ENDPOINT = "https://chatgpt.com/backend-api/wham/usage";
const CLAUDE_USAGE_ENDPOINT = "https://api.anthropic.com/api/oauth/usage";
const GROK_USAGE_ENDPOINT = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
const KIMI_USAGE_ENDPOINT = "https://api.kimi.com/coding/v1/usages";
const OPENCODE_GO_USAGE_ENDPOINT = "https://opencode.ai/zen/go/v1/usage";
const GEMINI_CODE_ASSIST_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist";
const GEMINI_USER_QUOTA_SUMMARY_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary";
const GEMINI_USER_QUOTA_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota";
const GEMINI_AVAILABLE_MODELS_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels";
const CURSOR_USAGE_SUMMARY_ENDPOINT = "https://cursor.com/api/usage-summary";

interface UsageServiceOptions {
  homeDir?: string;
  codexHome?: string;
  codexBinaryPath?: string;
  deepSeekApiKey?: string;
  kimiApiKey?: string;
  grokApiKey?: string;
  openCodeApiKey?: string;
  geminiApiKey?: string;
  geminiToken?: string;
  configuredSecrets?: Partial<Record<UsageProviderId, string>>;
  credentialsPath?: string;
  snapshotPath?: string;
  initialSnapshot?: UsageSnapshot | null;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  now?: () => Date;
  refreshIntervalMs?: number;
}

interface UsageReadOptions {
  includeExperimental?: boolean;
}

interface UsageRequestOptions {
  method?: "GET" | "POST";
  body?: string;
}

interface GrokAuthFile {
  filePath: string;
  document: Record<string, unknown>;
  entry: Record<string, unknown>;
  tokenKey: string;
}

interface GrokCredential {
  token: string;
  expired: boolean;
  authFile: GrokAuthFile | null;
}

interface GeminiCredential {
  token: string;
  source: "configured" | "file" | "env";
  expired: boolean;
}

export class UsageService {
  private readonly homeDir: string;
  private readonly codexHome: string;
  private readonly codexBinaryPath: string;
  private readonly deepSeekApiKey: string | null;
  private readonly kimiApiKey: string | null;
  private readonly grokApiKey: string | null;
  private readonly openCodeApiKey: string | null;
  private readonly geminiApiKey: string | null;
  private readonly credentialsPath: string | null;
  private readonly snapshotPath: string | null;
  private readonly refreshIntervalMs: number;
  private readonly configuredSecrets: Partial<Record<UsageProviderId, string>>;
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly now: () => Date;

  private currentSnapshot: UsageSnapshot | null;
  private refreshPromise: Promise<UsageSnapshot> | null = null;
  private loopTimer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private readonly listeners = new Set<(payload: { snapshot: UsageSnapshot; refreshing: boolean }) => void>();

  constructor(options: UsageServiceOptions = {}) {
    this.homeDir = options.homeDir ?? os.homedir();
    this.codexHome = options.codexHome
      ?? process.env.CODEX_HOME?.trim()
      ?? path.join(this.homeDir, ".codex");
    this.codexBinaryPath = options.codexBinaryPath ?? "codex";
    this.deepSeekApiKey = options.deepSeekApiKey ?? process.env.DEEPSEEK_API_KEY?.trim() ?? null;
    this.kimiApiKey = options.kimiApiKey ?? process.env.KIMI_API_KEY?.trim() ?? process.env.KIMI_CODE_API_KEY?.trim() ?? null;
    this.grokApiKey = options.grokApiKey ?? process.env.GROK_API_KEY?.trim() ?? process.env.XAI_API_KEY?.trim() ?? null;
    this.openCodeApiKey = options.openCodeApiKey ?? process.env.OPENCODE_API_KEY?.trim() ?? process.env.OPENCODE_GO_API_KEY?.trim() ?? null;
    this.geminiApiKey = options.geminiApiKey ?? options.geminiToken ?? process.env.GEMINI_API_KEY?.trim() ?? process.env.GEMINI_TOKEN?.trim() ?? null;
    this.credentialsPath = options.credentialsPath ?? null;
    this.snapshotPath = options.snapshotPath ?? null;
    this.refreshIntervalMs = options.refreshIntervalMs ?? 10 * 60 * 1_000;
    this.configuredSecrets = { ...(options.configuredSecrets ?? {}) };
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 5_000;
    this.now = options.now ?? (() => new Date());

    if (options.initialSnapshot) {
      this.currentSnapshot = sanitizeUsageSnapshot(options.initialSnapshot);
    } else if (this.snapshotPath) {
      this.currentSnapshot = loadUsageSnapshotSync(this.snapshotPath);
    } else {
      this.currentSnapshot = null;
    }
  }

  snapshot(options: { includeExperimental?: boolean } = {}): UsageSnapshot {
    const base = this.currentSnapshot ?? {
      fetchedAt: this.now().toISOString(),
      providers: [],
    };
    const includeExperimental = options.includeExperimental === true;
    if (!includeExperimental) {
      return {
        ...base,
        providers: base.providers.map((p) =>
          p.experimental
            ? {
                ...p,
                status: "unsupported",
                windows: [],
                consumption: null,
                balance: null,
                message: "Experimental source is off. Enable it to read this provider.",
              }
            : p,
        ),
      };
    }
    return base;
  }

  isStale(staleThresholdMs = 10 * 60 * 1_000): boolean {
    if (!this.currentSnapshot) return true;
    const fetchedTime = Date.parse(this.currentSnapshot.fetchedAt);
    if (Number.isNaN(fetchedTime)) return true;
    return this.now().getTime() - fetchedTime >= staleThresholdMs;
  }

  start(options?: { intervalMs?: number }): void {
    if (this.isRunning) return;
    this.isRunning = true;
    const interval = options?.intervalMs ?? this.refreshIntervalMs;
    this.scheduleNextLoop(interval);
    if (!this.currentSnapshot || this.isStale()) {
      void this.refresh().catch(() => undefined);
    }
  }

  stop(): void {
    this.isRunning = false;
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
  }

  private scheduleNextLoop(baseIntervalMs: number): void {
    if (!this.isRunning) return;
    // 10 min ± 20% jitter: between 0.8 * base and 1.2 * base
    const jitter = 0.8 + 0.4 * Math.random();
    const delay = Math.round(baseIntervalMs * jitter);
    this.loopTimer = setTimeout(() => {
      if (!this.isRunning) return;
      this.refresh()
        .catch(() => undefined)
        .finally(() => {
          if (this.isRunning) this.scheduleNextLoop(baseIntervalMs);
        });
    }, delay);
    if (typeof this.loopTimer.unref === "function") {
      this.loopTimer.unref();
    }
  }

  onEvent(listener: (payload: { snapshot: UsageSnapshot; refreshing: boolean }) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitEvent(refreshing: boolean): void {
    const payload = {
      snapshot: this.snapshot({ includeExperimental: true }),
      refreshing,
    };
    for (const listener of this.listeners) {
      try {
        listener(payload);
      } catch {
        // protection against listener errors
      }
    }
  }

  refresh(): Promise<UsageSnapshot> {
    if (this.refreshPromise) return this.refreshPromise;
    const promise = this.performRefresh();
    this.refreshPromise = promise;
    void promise.finally(() => {
      if (this.refreshPromise === promise) this.refreshPromise = null;
    });
    return promise;
  }

  private async performRefresh(): Promise<UsageSnapshot> {
    this.emitEvent(true);
    try {
      const previousMap = new Map<UsageProviderId, UsageProviderSnapshot>();
      if (this.currentSnapshot) {
        for (const p of this.currentSnapshot.providers) {
          previousMap.set(p.id, p);
        }
      }

      const readFns: Array<{ id: UsageProviderId; run: () => Promise<UsageProviderSnapshot> }> = [
        { id: "codex", run: () => this.readCodex(true) },
        { id: "claude", run: () => this.readClaude() },
        { id: "grok", run: () => this.readGrok() },
        { id: "kimi", run: () => this.readKimi() },
        { id: "deepseek", run: () => this.readDeepSeek() },
        { id: "opencode", run: () => this.readOpenCode() },
        { id: "gemini", run: () => this.readGemini() },
        { id: "cursor", run: () => this.readCursor() },
      ];

      const results = await Promise.all(
        readFns.map(async ({ id, run }) => {
          const previous = previousMap.get(id);
          try {
            const fresh = await run();
            return this.reconcileProvider(fresh, previous);
          } catch (error) {
            const errorSnap = this.errorSnapshot(PROVIDERS[id], error, `${PROVIDERS[id].label} usage is unavailable.`);
            return this.reconcileProvider(errorSnap, previous);
          }
        }),
      );

      const snapshot: UsageSnapshot = {
        fetchedAt: this.now().toISOString(),
        providers: results,
      };
      this.currentSnapshot = sanitizeUsageSnapshot(snapshot);
      if (this.snapshotPath) {
        await saveUsageSnapshot(this.snapshotPath, this.currentSnapshot).catch(() => undefined);
      }
      return this.currentSnapshot;
    } finally {
      this.emitEvent(false);
    }
  }

  private reconcileProvider(fresh: UsageProviderSnapshot, previous?: UsageProviderSnapshot): UsageProviderSnapshot {
    const hasNumbers = previous && (previous.windows.length > 0 || previous.balance !== null || previous.consumption !== null);
    if (fresh.status === "network-error" && hasNumbers) {
      return {
        ...previous,
        stale: true,
      };
    }
    if (fresh.status === "ready") {
      return {
        ...fresh,
        stale: false,
      };
    }
    return {
      ...fresh,
      stale: false,
    };
  }

  async refreshProvider(providerId: UsageProviderId): Promise<UsageProviderSnapshot> {
    if (this.refreshPromise) {
      await this.refreshPromise.catch(() => undefined);
    }
    const promise = this.performRefreshProvider(providerId);
    this.refreshPromise = promise.then(() => this.currentSnapshot ?? this.snapshot());
    void this.refreshPromise.finally(() => {
      this.refreshPromise = null;
    });
    return promise;
  }

  private async performRefreshProvider(providerId: UsageProviderId): Promise<UsageProviderSnapshot> {
    this.emitEvent(true);
    try {
      let fresh: UsageProviderSnapshot;
      switch (providerId) {
        case "codex": fresh = await this.readCodex(true); break;
        case "claude": fresh = await this.readClaude(); break;
        case "grok": fresh = await this.readGrok(); break;
        case "kimi": fresh = await this.readKimi(); break;
        case "deepseek": fresh = await this.readDeepSeek(); break;
        case "opencode": fresh = await this.readOpenCode(); break;
        case "gemini": fresh = await this.readGemini(); break;
        case "cursor": fresh = await this.readCursor(); break;
        default: fresh = this.noCredentials(PROVIDERS[providerId], "Unknown provider.");
      }
      const previous = this.currentSnapshot?.providers.find((p) => p.id === providerId);
      const reconciled = this.reconcileProvider(fresh, previous);

      if (this.currentSnapshot) {
        const providers = this.currentSnapshot.providers.map((p) => (p.id === providerId ? reconciled : p));
        if (!providers.some((p) => p.id === providerId)) {
          providers.push(reconciled);
        }
        this.currentSnapshot = sanitizeUsageSnapshot({
          ...this.currentSnapshot,
          providers,
        });
      } else {
        this.currentSnapshot = sanitizeUsageSnapshot({
          fetchedAt: this.now().toISOString(),
          providers: [reconciled],
        });
      }
      if (this.snapshotPath) {
        await saveUsageSnapshot(this.snapshotPath, this.currentSnapshot).catch(() => undefined);
      }
      return reconciled;
    } finally {
      this.emitEvent(false);
    }
  }

  async setConfiguredSecret(providerId: UsageProviderId, secret: string | null): Promise<void> {
    if (!CONFIGURABLE_USAGE_PROVIDERS.has(providerId)) {
      throw new Error("This provider cannot be connected with a pasted key.");
    }
    const trimmed = secret?.trim() ?? "";
    if (trimmed) this.configuredSecrets[providerId] = trimmed;
    else delete this.configuredSecrets[providerId];
    if (this.credentialsPath) await saveConfiguredUsageSecrets(this.credentialsPath, this.configuredSecrets);
  }

  async read(options: UsageReadOptions = {}): Promise<UsageSnapshot> {
    await this.refresh();
    return this.snapshot(options);
  }

  private async readCodex(includeExperimental: boolean): Promise<UsageProviderSnapshot> {
    const classification = await classifyCodexProfiles(this.codexHome);
    if (!classification.defaultIsChatGPT) {
      return this.ready(PROVIDERS.codex, {
        status: "unsupported",
        message: classification.defaultUnreadable ? CODEX_PROFILE_UNREADABLE_MESSAGE : CODEX_API_DEFAULT_MESSAGE,
        profiles: classification.profiles,
      });
    }
    const base = await this.readCodexAccount(includeExperimental);
    if (base.status !== "ready") {
      return {
        ...base,
        profiles: classification.profiles.map((profile) =>
          profile.scope === "chatgpt"
            ? { ...profile, status: base.status, message: CODEX_CHATGPT_UNAVAILABLE_MESSAGE }
            : profile,
        ),
      };
    }
    return { ...base, profiles: classification.profiles };
  }

  private async readCodexAccount(includeExperimental: boolean): Promise<UsageProviderSnapshot> {
    let appServerError: unknown = null;
    try {
      const resolved = await resolveRuntimeBinary(this.codexBinaryPath, { homeDir: this.homeDir });
      const environment = await runtimeProcessEnvironment(resolved.binaryPath, { homeDir: this.homeDir });
      const response = await readCodexAppServer(resolved.binaryPath, environment, this.requestTimeoutMs);
      const parsed = normalizeCodexUsage(response.rateLimits, response.usage, this.timestamp());
      if (parsed.windows.length > 0 || parsed.consumption) return parsed;
      appServerError = new UsageReadError("schema-changed", "Codex returned no account usage windows.");
    } catch (error) {
      appServerError = error;
    }

    if (!includeExperimental) {
      return this.errorSnapshot(
        PROVIDERS.codex,
        appServerError ?? new UsageReadError("no-credentials", "Sign in to Codex to read account limits."),
        "Codex CLI is not signed in or is unavailable.",
      );
    }

    const token = await this.readTokenFile(path.join(this.codexHome, "auth.json"), [
      "access_token",
      "accessToken",
      "token",
    ]);
    if (token) {
      try {
        const value = await this.fetchJson(CODEX_USAGE_ENDPOINT, {
          Authorization: "Bearer " + token,
        });
        const parsed = normalizeCodexUsage(value, null, this.timestamp(), "private-api", true);
        if (parsed.windows.length > 0 || parsed.consumption) return parsed;
        return this.schemaChanged(PROVIDERS.codex, "Codex usage response changed.", true);
      } catch (error) {
        return this.errorSnapshot(PROVIDERS.codex, error, "Codex usage is unavailable.", true);
      }
    }

    return this.errorSnapshot(
      PROVIDERS.codex,
      appServerError ?? new UsageReadError("no-credentials", "Sign in to Codex to read account limits."),
      "Codex CLI is not signed in or is unavailable.",
    );
  }

  private async readClaude(): Promise<UsageProviderSnapshot> {
    const token = await this.readClaudeToken();
    if (!token) {
      return this.noCredentials(PROVIDERS.claude, "Claude Code credentials were not found.");
    }
    try {
      const value = await this.fetchJson(CLAUDE_USAGE_ENDPOINT, {
        Authorization: "Bearer " + token,
        "anthropic-beta": "oauth-2025-04-20",
      });
      const parsed = normalizeClaudeUsage(value, this.timestamp());
      if (parsed.windows.length === 0) {
        return this.schemaChanged(PROVIDERS.claude, "Claude usage response changed.", true);
      }
      return parsed;
    } catch (error) {
      return this.errorSnapshot(PROVIDERS.claude, error, "Claude usage is unavailable.");
    }
  }

  private async readGrok(): Promise<UsageProviderSnapshot> {
    let credential = await this.readGrokCredential();
    if (!credential) {
      return this.noCredentials(PROVIDERS.grok, "Paste a Grok token, or sign in with Grok CLI.");
    }
    if (credential.expired) {
      credential = await this.refreshGrokCredential(credential);
      if (!credential) {
        return this.ready(PROVIDERS.grok, {
          status: "auth-expired",
          message: "Automatic renewal failed. Sign in once with Grok CLI, or paste a token.",
        });
      }
    }
    try {
      let value: unknown;
      try {
        value = await this.fetchGrokUsage(credential.token);
      } catch (error) {
        if (errorStatus(error) !== "auth-expired") throw error;
        const refreshed = await this.refreshGrokCredential(credential);
        if (!refreshed) throw error;
        credential = refreshed;
        value = await this.fetchGrokUsage(credential.token);
      }
      const parsed = normalizeGrokUsage(value, this.timestamp());
      if (parsed.status !== "ready") {
        return this.schemaChanged(PROVIDERS.grok, "Grok usage response changed.", false);
      }
      return parsed;
    } catch (error) {
      return this.errorSnapshot(PROVIDERS.grok, error, "Grok usage is unavailable.");
    }
  }

  private async readKimi(): Promise<UsageProviderSnapshot> {
    const token = await this.readKimiToken();
    if (!token) {
      return this.noCredentials(PROVIDERS.kimi, "Kimi Code credentials were not found.");
    }
    try {
      const value = await this.fetchJson(KIMI_USAGE_ENDPOINT, {
        Authorization: "Bearer " + token,
      });
      const parsed = normalizeKimiUsage(value, this.timestamp());
      if (parsed.windows.length === 0) {
        return this.schemaChanged(PROVIDERS.kimi, "Kimi usage response changed.", false);
      }
      return parsed;
    } catch (error) {
      return this.errorSnapshot(PROVIDERS.kimi, error, "Kimi usage is unavailable.");
    }
  }

  private async readOpenCode(): Promise<UsageProviderSnapshot> {
    const token = await this.readOpenCodeGoToken();
    if (!token) {
      return this.noCredentials(PROVIDERS.opencode, "Paste an OpenCode Go API key, or connect OpenCode Go.");
    }
    try {
      const value = await this.fetchJson(OPENCODE_GO_USAGE_ENDPOINT, {
        Authorization: "Bearer " + token,
      });
      const parsed = normalizeOpenCodeGoUsage(value, this.timestamp());
      if (parsed.windows.length === 0) {
        return this.schemaChanged(PROVIDERS.opencode, "OpenCode Go usage response changed.", false);
      }
      return parsed;
    } catch (error) {
      return this.errorSnapshot(PROVIDERS.opencode, error, "OpenCode Go usage is unavailable.");
    }
  }

  private async readDeepSeek(): Promise<UsageProviderSnapshot> {
    const token = this.configuredSecrets.deepseek ?? this.deepSeekApiKey;
    if (!token) {
      return this.noCredentials(PROVIDERS.deepseek, "Paste a DeepSeek API key.");
    }
    try {
      const value = await this.fetchJson("https://api.deepseek.com/user/balance", {
        Authorization: "Bearer " + token,
      });
      const balance = normalizeDeepSeekBalance(value);
      if (!balance) {
        return this.schemaChanged(PROVIDERS.deepseek, "DeepSeek balance response changed.", false);
      }
      return this.ready(PROVIDERS.deepseek, {
        balance,
        source: "official-api",
        confidence: "reported",
        fetchedAt: this.timestamp(),
        message: "Account balance",
      });
    } catch (error) {
      return this.errorSnapshot(PROVIDERS.deepseek, error, "DeepSeek balance is unavailable.");
    }
  }

  private async readGemini(): Promise<UsageProviderSnapshot> {
    if (!(this.configuredSecrets.gemini ?? this.geminiApiKey)) {
      const antigravityTools = await this.readAntigravityToolsUsage();
      if (antigravityTools) return antigravityTools;
    }

    const credential = await this.readGeminiCredential();
    if (!credential) {
      return this.noCredentials(PROVIDERS.gemini, "Paste a Gemini token, or sign in with Gemini CLI or Antigravity.");
    }
    if (credential.expired) {
      return this.ready(PROVIDERS.gemini, {
        status: "auth-expired",
        message: "Sign in with Gemini CLI or Antigravity to refresh, or paste a token.",
      });
    }
    try {
      return await this.fetchGeminiUsage(credential.token);
    } catch (error) {
      return this.errorSnapshot(PROVIDERS.gemini, error, "Gemini usage is unavailable.");
    }
  }

  private async readCursor(): Promise<UsageProviderSnapshot> {
    const cookieHeader = await this.readCursorCookieHeader();
    if (!cookieHeader) {
      return this.noCredentials(PROVIDERS.cursor, "Paste a Cursor cookie or JWT, or sign in with the Cursor app.");
    }
    try {
      const data = await this.fetchJson(CURSOR_USAGE_SUMMARY_ENDPOINT, {
        Cookie: cookieHeader,
      });
      const parsed = normalizeCursorUsage(data, this.timestamp());
      if (parsed.windows.length === 0) {
        return this.schemaChanged(PROVIDERS.cursor, "Cursor usage response changed.", false);
      }
      return parsed;
    } catch (error) {
      return this.errorSnapshot(PROVIDERS.cursor, error, "Cursor usage is unavailable.", false);
    }
  }

  private async readCursorCookieHeader(): Promise<string | null> {
    const configured = this.configuredSecrets.cursor?.trim();
    if (configured) {
      return cursorCookieHeaderFromSecret(configured);
    }
    const localToken = await this.readCursorAccessTokenFromStateDb();
    if (!localToken) return null;
    return cursorCookieHeaderFromJwt(localToken);
  }

  private async readCursorAccessTokenFromStateDb(): Promise<string | null> {
    const dbPath = cursorStateDbPath(this.homeDir);
    try {
      const result = await execFileAsync("sqlite3", [
        dbPath,
        "SELECT value FROM ItemTable WHERE key = 'cursorAuth/accessToken' LIMIT 1;",
      ], {
        timeout: 2_000,
        encoding: "utf8",
        maxBuffer: 256 * 1024,
      });
      const token = String(result.stdout).trim();
      if (!token) return null;
      if (!isUsableCursorJwt(token, this.now())) return null;
      return token;
    } catch {
      return null;
    }
  }

  private async fetchGeminiUsage(token: string): Promise<UsageProviderSnapshot> {
    let codeAssistData: unknown = null;
    let projectId: string | null = null;
    try {
      codeAssistData = await this.fetchJson(
        GEMINI_CODE_ASSIST_ENDPOINT,
        {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          "User-Agent": "antigravity",
        },
        {
          method: "POST",
          body: JSON.stringify({
            metadata: {
              ideType: "ANTIGRAVITY",
              platform: "PLATFORM_UNSPECIFIED",
              pluginType: "GEMINI",
            },
          }),
        },
      );
      if (isRecord(codeAssistData)) {
        const rawProject = codeAssistData.cloudaicompanionProject;
        if (typeof rawProject === "string" && rawProject.trim()) {
          projectId = rawProject.trim();
        } else if (isRecord(rawProject)) {
          projectId = stringByKeys(rawProject, ["id", "projectId"]);
        }
      }
    } catch (error) {
      if (errorStatus(error) === "network-error" || errorStatus(error) === "auth-expired") {
        throw error;
      }
    }

    try {
      const summaryData = await this.fetchJson(
        GEMINI_USER_QUOTA_SUMMARY_ENDPOINT,
        {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          "User-Agent": "antigravity",
        },
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      const parsed = normalizeGeminiUsage(summaryData, codeAssistData, this.timestamp());
      if (parsed.windows.length > 0) return parsed;
    } catch (error) {
      if (errorStatus(error) === "network-error") throw error;
    }

    let quotaError: unknown = null;
    try {
      const quotaData = await this.fetchJson(
        GEMINI_USER_QUOTA_ENDPOINT,
        {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          "User-Agent": "antigravity",
        },
        {
          method: "POST",
          body: JSON.stringify(projectId ? { project: projectId } : {}),
        },
      );
      const parsed = normalizeGeminiUsage(quotaData, codeAssistData, this.timestamp());
      if (parsed.windows.length > 0) return parsed;
    } catch (error) {
      if (errorStatus(error) === "network-error") {
        throw error;
      }
      quotaError = error;
    }

    try {
      const modelsData = await this.fetchJson(
        GEMINI_AVAILABLE_MODELS_ENDPOINT,
        {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          "User-Agent": "antigravity",
        },
        {
          method: "POST",
          body: JSON.stringify(projectId ? { project: projectId } : {}),
        },
      );
      const parsed = normalizeGeminiUsage(modelsData, codeAssistData, this.timestamp());
      if (parsed.windows.length > 0) return parsed;
    } catch (error) {
      if (errorStatus(error) === "network-error" || errorStatus(error) === "auth-expired") {
        throw error;
      }
      if (quotaError) throw quotaError;
    }

    return this.schemaChanged(PROVIDERS.gemini, "Gemini usage response changed.", false);
  }

  private async readAntigravityToolsUsage(): Promise<UsageProviderSnapshot | null> {
    const toolsHome = path.join(this.homeDir, ".antigravity_tools");
    const index = await readJsonRecord(path.join(toolsHome, "accounts.json"));
    if (!index) return null;

    let accountId = stringByKeys(index, ["current_account_id", "currentAccountId"]);
    if (!accountId && Array.isArray(index.accounts)) {
      for (const candidate of index.accounts) {
        if (!isRecord(candidate)) continue;
        accountId = stringByKeys(candidate, ["id"]);
        if (accountId) break;
      }
    }
    if (!accountId || path.basename(accountId) !== accountId || !/^[A-Za-z0-9._-]+$/.test(accountId)) {
      return null;
    }

    const account = await readJsonRecord(path.join(toolsHome, "accounts", `${accountId}.json`));
    const quota = account && isRecord(account.quota) ? account.quota : null;
    if (!quota || !Array.isArray(quota.models)) return null;

    const buckets: Array<Record<string, unknown>> = [];
    for (const model of quota.models) {
      if (!isRecord(model)) continue;
      const modelId = stringByKeys(model, ["name", "modelId", "model_id"]);
      const rawPercentage = model.percentage;
      const percentage = typeof rawPercentage === "number"
        ? rawPercentage
        : typeof rawPercentage === "string"
          ? Number(rawPercentage)
          : Number.NaN;
      if (!modelId || !Number.isFinite(percentage)) continue;
      buckets.push({
        modelId,
        displayName: stringByKeys(model, ["display_name", "displayName"]),
        remainingFraction: Math.max(0, Math.min(100, percentage)) / 100,
        resetTime: stringByKeys(model, ["reset_time", "resetTime"]),
      });
    }
    if (buckets.length === 0) return null;

    const updatedAt = epochSeconds(valueAtKeys(quota, ["last_updated", "lastUpdated"]));
    const fetchedAt = updatedAt === null ? this.timestamp() : new Date(updatedAt * 1_000).toISOString();
    return {
      ...normalizeGeminiUsage(
        { buckets },
        { planInfo: { planType: "Antigravity Tools" } },
        fetchedAt,
      ),
      source: "local",
      message: "Antigravity Tools quota snapshot",
    };
  }

  private async readGeminiCredential(): Promise<GeminiCredential | null> {
    const configured = this.configuredSecrets.gemini ?? this.geminiApiKey;
    if (configured) {
      return { token: configured, source: "configured", expired: false };
    }

    const credPath = path.join(this.homeDir, ".gemini", "oauth_creds.json");
    const record = await readJsonRecord(credPath);
    if (record) {
      const accessToken = stringByKeys(record, ["access_token", "accessToken", "token"]);
      const rawExpirySec = epochSeconds(valueAtKeys(record, ["expiry_date", "expiryDate", "expires_at", "expiresAt"]));
      const nowSec = Math.floor(this.now().getTime() / 1_000);
      const isExpired = rawExpirySec !== null && rawExpirySec <= nowSec;
      if (accessToken) {
        return { token: accessToken, source: "file", expired: isExpired };
      }
    }

    const envKey = await readEnvFileKey(path.join(this.homeDir, ".gemini", ".env"), ["GEMINI_TOKEN", "GEMINI_API_KEY"]);
    if (envKey) {
      return { token: envKey, source: "env", expired: false };
    }

    return null;
  }

  private async readGrokCredential(): Promise<GrokCredential | null> {
    const configured = this.configuredSecrets.grok ?? this.grokApiKey;
    if (configured) {
      const expiresAt = grokCredentialExpiry({}, configured);
      const now = Math.floor(this.now().getTime() / 1_000);
      const expired = expiresAt !== null && expiresAt <= now;
      return { token: configured, expired, authFile: null };
    }

    const authFile = await this.readGrokAuthFile();
    if (!authFile) return null;
    const token = stringByKeys(authFile.entry, GROK_TOKEN_KEYS) ?? "";
    if (!token) return null;
    const expiresAt = grokCredentialExpiry(authFile.entry, token);
    const now = Math.floor(this.now().getTime() / 1_000);
    const expired = expiresAt !== null && expiresAt <= now;
    return { token, expired, authFile };
  }

  private async readGrokAuthFile(): Promise<GrokAuthFile | null> {
    const filePath = path.join(this.homeDir, ".grok", "auth.json");
    const document = await readJsonRecord(filePath);
    const located = findGrokAuthEntry(document);
    if (!document || !located) return null;
    return {
      filePath,
      document,
      entry: located.entry,
      tokenKey: located.tokenKey,
    };
  }

  private async refreshGrokCredential(credential: GrokCredential): Promise<GrokCredential | null> {
    const authFile = credential.authFile;
    if (!authFile) return null;
    const issuer = stringByKeys(authFile.entry, ["oidc_issuer", "issuer"]);
    const clientId = stringByKeys(authFile.entry, ["oidc_client_id", "client_id", "clientId"]);
    const refreshToken = stringByKeys(authFile.entry, ["refresh_token", "refreshToken"]);
    if (issuer !== "https://auth.x.ai" || !clientId || !refreshToken) return null;

    try {
      const form = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: refreshToken,
      });
      const value = await this.fetchJson(
        "https://auth.x.ai/oauth2/token",
        { "Content-Type": "application/x-www-form-urlencoded" },
        { method: "POST", body: form.toString() },
      );
      if (!isRecord(value)) return null;
      const accessToken = stringByKeys(value, ["access_token", "accessToken"]);
      if (!accessToken) return null;
      const nextRefreshToken = stringByKeys(value, ["refresh_token", "refreshToken"]) ?? refreshToken;
      const expiresIn = Number(value.expires_in);
      const lifetimeSeconds = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 21_600;
      const expiresAt = new Date(this.now().getTime() + lifetimeSeconds * 1_000);
      authFile.entry[authFile.tokenKey] = accessToken;
      authFile.entry.refresh_token = nextRefreshToken;
      authFile.entry.create_time = this.timestamp();
      authFile.entry.expires_at = expiresAt.toISOString();
      await writeJsonAtomically(authFile.filePath, authFile.document);
      return { token: accessToken, expired: false, authFile };
    } catch {
      return null;
    }
  }

  private async fetchGrokUsage(token: string): Promise<unknown> {
    return this.fetchJson(GROK_USAGE_ENDPOINT, {
      Authorization: "Bearer " + token,
      "X-XAI-Token-Auth": "xai-grok-cli",
    });
  }

  private async readOpenCodeGoToken(): Promise<string | null> {
    const configured = this.configuredSecrets.opencode ?? this.openCodeApiKey;
    if (configured) return configured;
    return this.readOpenCodeProviderSecret("opencode-go", ["key", "api_key", "access_token", "token"]);
  }

  private async readKimiToken(): Promise<string | null> {
    if (this.configuredSecrets.kimi) return this.configuredSecrets.kimi;
    if (this.kimiApiKey) return this.kimiApiKey;
    const fromOpenCode = await this.readOpenCodeProviderSecret("kimi-for-coding", ["key", "api_key", "access_token", "token"]);
    if (fromOpenCode) return fromOpenCode;
    return this.readTokenFile(path.join(this.homeDir, ".kimi", "credentials", "kimi-code.json"), [
      "access_token",
      "accessToken",
      "token",
      "key",
    ]);
  }

  private async readClaudeToken(): Promise<string | null> {
    const credentialPath = path.join(this.homeDir, ".claude", ".credentials.json");
    const file = await readJsonRecord(credentialPath);
    const fileToken = findStringByKeys(file, ["accessToken", "access_token", "oauthToken", "token"]);
    if (fileToken) return fileToken;
    if (process.platform !== "darwin") return null;
    try {
      const result = await execFileAsync("security", [
        "find-generic-password",
        "-s",
        "Claude Code-credentials",
        "-w",
      ], {
        timeout: 2_000,
        encoding: "utf8",
        maxBuffer: 128 * 1024,
      });
      const raw = String(result.stdout).trim();
      if (!raw) return null;
      try {
        return findStringByKeys(JSON.parse(raw) as unknown, ["accessToken", "access_token", "oauthToken", "token"]) ?? raw;
      } catch {
        return raw;
      }
    } catch {
      return null;
    }
  }

  private async readOpenCodeProviderSecret(providerKey: string, keys: string[]): Promise<string | null> {
    const auth = await readJsonRecord(path.join(this.homeDir, ".local", "share", "opencode", "auth.json"));
    const record = auth && isRecord(auth[providerKey]) ? auth[providerKey] : null;
    return findStringByKeys(record, keys);
  }

  private async readTokenFile(filePath: string, keys: string[]): Promise<string | null> {
    return findStringByKeys(await readJsonRecord(filePath), keys);
  }

  private async fetchJson(
    url: string,
    headers: Record<string, string>,
    options: UsageRequestOptions = {},
  ): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const requestInit: RequestInit = {
        ...(options.method ? { method: options.method } : {}),
        ...(options.body === undefined ? {} : { body: options.body }),
        headers: {
          Accept: "application/json",
          ...headers,
        },
        signal: controller.signal,
      };
      const response = await this.fetchImpl(url, requestInit);
      if (response.status === 401 || response.status === 403) {
        throw new UsageReadError("auth-expired", "Provider authentication expired.");
      }
      if (!response.ok) {
        throw new UsageReadError("network-error", "Provider returned HTTP " + response.status + ".");
      }
      try {
        return await response.json();
      } catch {
        throw new UsageReadError("schema-changed", "Provider returned invalid JSON.");
      }
    } catch (error) {
      if (error instanceof UsageReadError) throw error;
      throw new UsageReadError(
        "network-error",
        error instanceof Error && error.name === "AbortError"
          ? "Provider request timed out."
          : "Could not reach provider.",
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private timestamp(): string {
    return this.now().toISOString();
  }

  private ready(
    provider: ProviderDefinition,
    overrides: Partial<UsageProviderSnapshot>,
  ): UsageProviderSnapshot {
    return {
      id: provider.id,
      label: provider.label,
      mark: provider.mark,
      status: "ready",
      plan: null,
      windows: [],
      consumption: null,
      balance: null,
      source: null,
      confidence: "unavailable",
      fetchedAt: null,
      message: "",
      experimental: provider.experimental,
      stale: false,
      ...overrides,
    };
  }

  private noCredentials(provider: ProviderDefinition, message: string): UsageProviderSnapshot {
    return this.ready(provider, {
      status: "no-credentials",
      message,
      experimental: provider.experimental,
    });
  }

  private unsupported(provider: ProviderDefinition, message: string): UsageProviderSnapshot {
    return this.ready(provider, {
      status: "unsupported",
      message,
      experimental: provider.experimental,
    });
  }

  private experimentalDisabled(provider: ProviderDefinition): UsageProviderSnapshot {
    return this.unsupported(provider, "Experimental source is off. Enable it to read this provider.");
  }

  private schemaChanged(provider: ProviderDefinition, message: string, experimental: boolean): UsageProviderSnapshot {
    return this.ready(provider, {
      status: "schema-changed",
      message,
      experimental,
    });
  }

  private errorSnapshot(
    provider: ProviderDefinition,
    error: unknown,
    fallbackMessage: string,
    experimental = provider.experimental,
  ): UsageProviderSnapshot {
    const status = errorStatus(error);
    return this.ready(provider, {
      status,
      message: statusMessage(status, fallbackMessage),
      experimental,
    });
  }
}
