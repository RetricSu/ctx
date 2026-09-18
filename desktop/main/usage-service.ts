import { randomBytes } from "node:crypto";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { parse } from "smol-toml";
import type {
  UsageBalance,
  UsageConsumption,
  UsageProfileSnapshot,
  UsageProviderId,
  UsageProviderSnapshot,
  UsageProviderStatus,
  UsageSnapshot,
  UsageSource,
  UsageWindow,
} from "../shared/ipc.js";
import { resolveRuntimeBinary, runtimeProcessEnvironment } from "./runtime-binary.js";

const execFileAsync = promisify(execFile);
const CODEX_USAGE_ENDPOINT = "https://chatgpt.com/backend-api/wham/usage";
const CLAUDE_USAGE_ENDPOINT = "https://api.anthropic.com/api/oauth/usage";
const GROK_USAGE_ENDPOINT = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
const GROK_OAUTH_TOKEN_ENDPOINT = "https://auth.x.ai/oauth2/token";
const GROK_OAUTH_CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
const GROK_TOKEN_REFRESH_SKEW_SECONDS = 300;
const KIMI_USAGE_ENDPOINT = "https://api.kimi.com/coding/v1/usages";
const OPENCODE_GO_USAGE_ENDPOINT = "https://opencode.ai/zen/go/v1/usage";
const GEMINI_CODE_ASSIST_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist";
const GEMINI_USER_QUOTA_SUMMARY_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary";
const GEMINI_USER_QUOTA_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota";
const GEMINI_AVAILABLE_MODELS_ENDPOINT = "https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels";
const GEMINI_OAUTH_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GEMINI_ANTIGRAVITY_OAUTH_CLIENT_ID = "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com";
const GEMINI_ANTIGRAVITY_OAUTH_CLIENT_SECRET = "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";
const GEMINI_CLI_OAUTH_CLIENT_ID = "681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com";
const GEMINI_CLI_OAUTH_CLIENT_SECRET = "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";
const GEMINI_TOKEN_REFRESH_SKEW_SECONDS = 300;
const CURSOR_USAGE_SUMMARY_ENDPOINT = "https://cursor.com/api/usage-summary";
const CURSOR_TOKEN_MIN_REMAINING_SECONDS = 60;
const CURSOR_SESSION_COOKIE_NAME = "WorkosCursorSessionToken";
const CONFIGURABLE_USAGE_PROVIDERS = new Set<UsageProviderId>(["grok", "kimi", "deepseek", "opencode", "gemini", "cursor"]);
const GROK_TOKEN_KEYS = ["key", "access_token", "accessToken", "token"];

// Codex profile support matrix:
// - missing/empty model_provider  -> ChatGPT account, one shared app-server card
// - any model_provider set        -> API/custom key, no remaining-quota endpoint
const CODEX_CHATGPT_DEFAULT_MESSAGE = "ChatGPT account limits are shown above.";
const CODEX_CHATGPT_SHARED_MESSAGE = "Shares the default ChatGPT account limits.";
const CODEX_CHATGPT_UNAVAILABLE_MESSAGE = "ChatGPT account limits are currently unavailable.";
const CODEX_API_PROFILE_MESSAGE = "No remaining-quota API for API-key models; per-profile limits are unavailable.";
const CODEX_API_DEFAULT_MESSAGE = "Default Codex profile uses an API provider; no remaining-quota API is available.";
const CODEX_PROFILE_UNREADABLE_MESSAGE = "Profile config could not be read; per-profile limits are unavailable.";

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
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  now?: () => Date;
}

interface UsageReadOptions {
  includeExperimental?: boolean;
}

interface ProviderDefinition {
  id: UsageProviderId;
  label: string;
  mark: string;
  experimental: boolean;
}

interface JsonRpcResponse {
  id?: number | string;
  result?: unknown;
  error?: { code?: number; message?: string };
}

interface PendingRpcRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
}

interface UsageRequestOptions {
  method?: "GET" | "POST";
  body?: string;
}

interface GrokAuthFile {
  filePath: string;
  document: Record<string, unknown>;
  entryPath: string[];
  entry: Record<string, unknown>;
  tokenKey: string;
  clientId: string;
  principalType: string | null;
  principalId: string | null;
  refreshable: boolean;
}

interface LocatedGrokAuthEntry {
  path: string[];
  entry: Record<string, unknown>;
  tokenKey: string;
}

interface GrokCredential {
  token: string;
  refreshToken: string | null;
  expiresAt: number | null;
  authFile: GrokAuthFile | null;
}

interface GeminiCredential {
  token: string;
  source: "configured" | "file" | "env";
  refreshToken: string | null;
}

interface GrokTokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  expires_at?: unknown;
}

class UsageReadError extends Error {
  constructor(
    readonly kind: UsageProviderStatus,
    message: string,
  ) {
    super(message);
    this.name = "UsageReadError";
  }
}

const PROVIDERS: Record<UsageProviderId, ProviderDefinition> = {
  codex: { id: "codex", label: "Codex", mark: "C", experimental: false },
  claude: { id: "claude", label: "Claude", mark: "Cl", experimental: true },
  grok: { id: "grok", label: "Grok", mark: "G", experimental: false },
  kimi: { id: "kimi", label: "Kimi", mark: "K", experimental: false },
  deepseek: { id: "deepseek", label: "DeepSeek", mark: "DS", experimental: false },
  opencode: { id: "opencode", label: "OpenCode", mark: "O", experimental: false },
  gemini: { id: "gemini", label: "Gemini", mark: "Ge", experimental: false },
  cursor: { id: "cursor", label: "Cursor", mark: "Cu", experimental: false },
};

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
  private readonly configuredSecrets: Partial<Record<UsageProviderId, string>>;
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly now: () => Date;
  private grokRefreshPromise: Promise<GrokCredential | null> | null = null;
  private geminiRefreshPromise: Promise<string | null> | null = null;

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
    this.configuredSecrets = { ...(options.configuredSecrets ?? {}) };
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 5_000;
    this.now = options.now ?? (() => new Date());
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
    const includeExperimental = options.includeExperimental === true;
    const providers = await Promise.all([
      this.readCodex(includeExperimental),
      includeExperimental
        ? this.readClaude()
        : Promise.resolve(this.experimentalDisabled(PROVIDERS.claude)),
      this.readGrok(),
      this.readKimi(),
      this.readDeepSeek(),
      this.readOpenCode(),
      this.readGemini(),
      this.readCursor(),
    ]);
    return {
      fetchedAt: this.now().toISOString(),
      providers,
    };
  }

  private async readCodex(includeExperimental: boolean): Promise<UsageProviderSnapshot> {
    const classification = await classifyCodexProfiles(this.codexHome);
    if (!classification.defaultIsChatGPT) {
      // The default profile itself uses an API/custom provider, so the
      // ChatGPT account card does not represent this profile's quota. When
      // config.toml exists but cannot be parsed, do not claim an API provider.
      return this.ready(PROVIDERS.codex, {
        status: "unsupported",
        message: classification.defaultUnreadable ? CODEX_PROFILE_UNREADABLE_MESSAGE : CODEX_API_DEFAULT_MESSAGE,
        profiles: classification.profiles,
      });
    }
    const base = await this.readCodexAccount(includeExperimental);
    if (base.status !== "ready") {
      // The ChatGPT account card failed; do not leave ChatGPT profiles
      // claiming their limits are shown above.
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
    const credential = await this.readGrokCredential();
    if (!credential) {
      return this.noCredentials(PROVIDERS.grok, "Paste a Grok token, or sign in with Grok CLI.");
    }
    try {
      const value = await this.fetchGrokUsage(credential.token);
      const parsed = normalizeGrokUsage(value, this.timestamp());
      if (parsed.status !== "ready") {
        return this.schemaChanged(PROVIDERS.grok, "Grok usage response changed.", false);
      }
      return parsed;
    } catch (error) {
      if (errorStatus(error) === "auth-expired") {
        const authCredential = credential.authFile ? credential : await this.readGrokAuthCredential();
        const refreshed = authCredential?.authFile?.refreshable && authCredential.refreshToken
          ? await this.refreshGrokCredential(authCredential)
          : authCredential;
        if (refreshed && refreshed.token !== credential.token) {
          try {
            const value = await this.fetchGrokUsage(refreshed.token);
            const parsed = normalizeGrokUsage(value, this.timestamp());
            if (parsed.status !== "ready") {
              return this.schemaChanged(PROVIDERS.grok, "Grok usage response changed.", false);
            }
            return parsed;
          } catch (retryError) {
            return this.errorSnapshot(PROVIDERS.grok, retryError, "Grok usage is unavailable.", false);
          }
        }
      }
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
    const credential = await this.readGeminiCredential();
    if (!credential) {
      return this.noCredentials(PROVIDERS.gemini, "Paste a Gemini token, or sign in with Gemini CLI or Antigravity.");
    }
    try {
      return await this.fetchGeminiUsage(credential.token);
    } catch (error) {
      if (errorStatus(error) === "auth-expired" && credential.source === "file" && credential.refreshToken) {
        const refreshedToken = await this.refreshGeminiToken();
        if (refreshedToken && refreshedToken !== credential.token) {
          try {
            return await this.fetchGeminiUsage(refreshedToken);
          } catch (retryError) {
            return this.errorSnapshot(PROVIDERS.gemini, retryError, "Gemini usage is unavailable.", false);
          }
        }
      }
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

  private async readGeminiCredential(): Promise<GeminiCredential | null> {
    const configured = this.configuredSecrets.gemini ?? this.geminiApiKey;
    if (configured) {
      return { token: configured, source: "configured", refreshToken: null };
    }

    const credPath = path.join(this.homeDir, ".gemini", "oauth_creds.json");
    const record = await readJsonRecord(credPath);
    if (record) {
      const accessToken = stringByKeys(record, ["access_token", "accessToken", "token"]);
      const refreshToken = stringByKeys(record, ["refresh_token", "refreshToken"]);
      const rawExpirySec = epochSeconds(valueAtKeys(record, ["expiry_date", "expiryDate", "expires_at", "expiresAt"]));
      const nowSec = Math.floor(this.now().getTime() / 1_000);
      const isExpired = rawExpirySec !== null && rawExpirySec <= nowSec + GEMINI_TOKEN_REFRESH_SKEW_SECONDS;

      if (accessToken && !isExpired) {
        return { token: accessToken, source: "file", refreshToken };
      }
      if (refreshToken) {
        const refreshed = await this.refreshGeminiToken();
        if (refreshed) return { token: refreshed, source: "file", refreshToken };
      }
      if (accessToken) {
        return { token: accessToken, source: "file", refreshToken };
      }
    }

    const envKey = await readEnvFileKey(path.join(this.homeDir, ".gemini", ".env"), ["GEMINI_TOKEN", "GEMINI_API_KEY"]);
    if (envKey) {
      return { token: envKey, source: "env", refreshToken: null };
    }

    return null;
  }

  private refreshGeminiToken(): Promise<string | null> {
    if (this.geminiRefreshPromise) return this.geminiRefreshPromise;
    const promise = this.performGeminiTokenRefresh();
    this.geminiRefreshPromise = promise;
    void promise.then(
      () => {
        if (this.geminiRefreshPromise === promise) this.geminiRefreshPromise = null;
      },
      () => {
        if (this.geminiRefreshPromise === promise) this.geminiRefreshPromise = null;
      },
    );
    return promise;
  }

  private async performGeminiTokenRefresh(): Promise<string | null> {
    const filePath = path.join(this.homeDir, ".gemini", "oauth_creds.json");
    const record = await readJsonRecord(filePath);
    if (!record) return null;
    const refreshToken = stringByKeys(record, ["refresh_token", "refreshToken"]);
    if (!refreshToken) return null;

    const envClientId = process.env.GEMINI_OAUTH_CLIENT_ID?.trim();
    const envClientSecret = process.env.GEMINI_OAUTH_CLIENT_SECRET?.trim();

    const candidates: Array<{ clientId: string; clientSecret: string }> = [];
    if (envClientId && envClientSecret) {
      candidates.push({ clientId: envClientId, clientSecret: envClientSecret });
    }
    candidates.push(
      { clientId: GEMINI_ANTIGRAVITY_OAUTH_CLIENT_ID, clientSecret: GEMINI_ANTIGRAVITY_OAUTH_CLIENT_SECRET },
      { clientId: GEMINI_CLI_OAUTH_CLIENT_ID, clientSecret: GEMINI_CLI_OAUTH_CLIENT_SECRET },
    );

    for (const client of candidates) {
      try {
        const params = new URLSearchParams({
          client_id: client.clientId,
          client_secret: client.clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        });
        const value = await this.fetchJson(GEMINI_OAUTH_TOKEN_ENDPOINT, {
          "Content-Type": "application/x-www-form-urlencoded",
        }, {
          method: "POST",
          body: params.toString(),
        });
        const responseRecord = isRecord(value) ? value : {};
        const token = typeof responseRecord.access_token === "string" ? responseRecord.access_token.trim() : "";
        if (!token) continue;
        const nextRefreshToken = typeof responseRecord.refresh_token === "string" && responseRecord.refresh_token.trim()
          ? responseRecord.refresh_token.trim()
          : refreshToken;
        const expiresIn = parseFiniteNumber(responseRecord.expires_in);
        const expiryMs = expiresIn !== null && expiresIn >= 0
          ? this.now().getTime() + expiresIn * 1_000
          : null;
        const updatedEntry: Record<string, unknown> = {
          ...record,
          access_token: token,
          refresh_token: nextRefreshToken,
          ...(expiryMs !== null ? { expiry_date: expiryMs } : {}),
          ...(typeof responseRecord.id_token === "string" ? { id_token: responseRecord.id_token } : {}),
        };
        await writeJsonAtomically(filePath, updatedEntry);
        return token;
      } catch {
        continue;
      }
    }
    return null;
  }

  private async readGrokCredential(): Promise<GrokCredential | null> {
    const configured = this.configuredSecrets.grok ?? this.grokApiKey;
    const configuredCredential = configured ? {
      token: configured,
      refreshToken: null,
      expiresAt: grokCredentialExpiry({}, configured),
      authFile: null,
    } : null;
    const configuredExpiry = configuredCredential?.expiresAt ?? null;
    const now = Math.floor(this.now().getTime() / 1_000);
    if (configuredCredential && (configuredExpiry === null || configuredExpiry > now + GROK_TOKEN_REFRESH_SKEW_SECONDS)) {
      return configuredCredential;
    }

    const credential = await this.readGrokAuthCredential();
    if (credential) {
      const refreshed = await this.refreshGrokCredentialIfNeeded(credential);
      if (refreshed) return refreshed;
      const expired = credential.expiresAt !== null && credential.expiresAt <= now;
      if (!configuredCredential || !expired) return credential;
    }
    return configuredCredential;
  }

  private async readGrokAuthCredential(): Promise<GrokCredential | null> {
    const authFile = await this.readGrokAuthFile();
    if (!authFile) return null;
    const token = stringByKeys(authFile.entry, GROK_TOKEN_KEYS) ?? "";
    if (!token) return null;
    return {
      token,
      refreshToken: stringByKeys(authFile.entry, ["refresh_token", "refreshToken"]),
      expiresAt: grokCredentialExpiry(authFile.entry, token),
      authFile,
    };
  }

  private async readGrokAuthFile(): Promise<GrokAuthFile | null> {
    const filePath = path.join(this.homeDir, ".grok", "auth.json");
    const document = await readJsonRecord(filePath);
    const located = findGrokAuthEntry(document);
    if (!document || !located) return null;
    const issuer = stringByKeys(located.entry, ["oidc_issuer", "oidcIssuer", "issuer"]);
    const authMode = stringByKeys(located.entry, ["auth_mode", "authMode"])?.toLowerCase();
    return {
      filePath,
      document,
      entryPath: located.path,
      entry: located.entry,
      tokenKey: located.tokenKey,
      clientId: stringByKeys(located.entry, ["oidc_client_id", "oidcClientId", "client_id", "clientId"])
        ?? grokClientIdFromScope(located.path)
        ?? GROK_OAUTH_CLIENT_ID,
      principalType: stringByKeys(located.entry, ["principal_type", "principalType"]),
      principalId: stringByKeys(located.entry, ["principal_id", "principalId"]),
      refreshable: Boolean(stringByKeys(located.entry, ["refresh_token", "refreshToken"]))
        && (!issuer || isXaiIssuer(issuer))
        && authMode !== "api_key",
    };
  }

  private async refreshGrokCredentialIfNeeded(credential: GrokCredential): Promise<GrokCredential | null> {
    const authFile = credential.authFile;
    if (!authFile?.refreshable || !credential.refreshToken || credential.expiresAt === null) return credential;
    const now = Math.floor(this.now().getTime() / 1_000);
    if (credential.expiresAt > now + GROK_TOKEN_REFRESH_SKEW_SECONDS) return credential;
    return this.refreshGrokCredential(credential);
  }

  private refreshGrokCredential(credential: GrokCredential): Promise<GrokCredential | null> {
    if (this.grokRefreshPromise) return this.grokRefreshPromise;
    const promise = this.performGrokCredentialRefresh(credential);
    this.grokRefreshPromise = promise;
    void promise.then(
      () => {
        if (this.grokRefreshPromise === promise) this.grokRefreshPromise = null;
      },
      () => {
        if (this.grokRefreshPromise === promise) this.grokRefreshPromise = null;
      },
    );
    return promise;
  }

  private async performGrokCredentialRefresh(credential: GrokCredential): Promise<GrokCredential | null> {
    const authFile = credential.authFile;
    const refreshToken = credential.refreshToken;
    if (!authFile?.refreshable || !refreshToken) return null;
    try {
      const params = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: authFile.clientId,
      });
      if (authFile.principalType) params.set("principal_type", authFile.principalType);
      if (authFile.principalId) params.set("principal_id", authFile.principalId);
      const value = await this.fetchJson(GROK_OAUTH_TOKEN_ENDPOINT, {
        "Content-Type": "application/x-www-form-urlencoded",
      }, {
        method: "POST",
        body: params.toString(),
      });
      const responseRecord = isRecord(value) ? value : {};
      const response = responseRecord as GrokTokenResponse;
      const token = typeof response.access_token === "string" ? response.access_token.trim() : "";
      if (!token) return null;
      const nextRefreshToken = typeof response.refresh_token === "string" && response.refresh_token.trim()
        ? response.refresh_token.trim()
        : refreshToken;
      const expiresIn = parseFiniteNumber(response.expires_in);
      const expiresAt = epochSeconds(valueAtKeys(responseRecord, ["expires_at", "expiresAt"]))
        ?? (expiresIn !== null && expiresIn >= 0
          ? Math.floor(this.now().getTime() / 1_000) + Math.floor(expiresIn)
          : credential.expiresAt);
      const updatedEntry: Record<string, unknown> = {
        ...authFile.entry,
        [authFile.tokenKey]: token,
        refresh_token: nextRefreshToken,
        ...(expiresAt === null ? {} : { expires_at: new Date(expiresAt * 1_000).toISOString() }),
      };
      const updatedDocument = replaceRecordAtPath(authFile.document, authFile.entryPath, updatedEntry);
      await writeJsonAtomically(authFile.filePath, updatedDocument);
      return {
        token,
        refreshToken: nextRefreshToken,
        expiresAt,
        authFile: {
          ...authFile,
          document: updatedDocument,
          entry: updatedEntry,
        },
      };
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

  private async fetchJson(url: string, headers: Record<string, string>, options: UsageRequestOptions = {}): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        ...(options.method ? { method: options.method } : {}),
        ...(options.body === undefined ? {} : { body: options.body }),
        headers: {
          Accept: "application/json",
          ...headers,
        },
        signal: controller.signal,
      });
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

export function normalizeCodexUsage(
  rateLimitsValue: unknown,
  usageValue: unknown,
  fetchedAt: string,
  source: UsageSource = "app-server",
  experimental = false,
): UsageProviderSnapshot {
  const provider = PROVIDERS.codex;
  const windows = normalizeNamedWindows(mergeCodexRateLimits(rateLimitsValue), [
    ["primary", "Current window"],
    ["secondary", "Weekly window"],
    ["primary_window", "Current window"],
    ["secondary_window", "Weekly window"],
  ]);
  const consumption = normalizeConsumption(usageValue);
  return {
    id: provider.id,
    label: provider.label,
    mark: provider.mark,
    status: windows.length > 0 || consumption ? "ready" : "schema-changed",
    plan: null,
    windows,
    consumption,
    balance: null,
    source,
    confidence: "reported",
    fetchedAt,
    message: windows.length > 0 ? "Live account limits" : "Codex usage response changed.",
    experimental,
  };
}

export interface CodexProfileClassification {
  /** True when config.toml is missing or has no model_provider (ChatGPT account). */
  defaultIsChatGPT: boolean;
  /** True when config.toml exists but could not be parsed (fail-closed, not API). */
  defaultUnreadable: boolean;
  profiles: UsageProfileSnapshot[];
}

/**
 * Classifies every $CODEX_HOME profile by its model_provider. Only the
 * provider id and its display name are extracted; api_key/env_key/base_url
 * values from the profile toml never leave this function.
 */
export async function classifyCodexProfiles(codexHome: string): Promise<CodexProfileClassification> {
  const entries = await readdir(codexHome, { withFileTypes: true }).catch(() => []);
  const profileIds = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".config.toml") && entry.name !== "config.toml")
    .map((entry) => entry.name.slice(0, -".config.toml".length))
    .filter((name) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name))
    .sort((left, right) => left.localeCompare(right));

  const defaultRead = await readCodexProfileToml(path.join(codexHome, "config.toml"));
  const defaultProvider = defaultRead.ok ? codexModelProvider(defaultRead.config) : null;
  const defaultIsChatGPT = defaultRead.ok
    ? defaultProvider === null
    // An unreadable config.toml must not be shown with ChatGPT windows;
    // treat it as an API/unknown profile and fail closed.
    : defaultRead.missing;

  const profiles: UsageProfileSnapshot[] = [
    classifyCodexProfile("", "Default", defaultRead, true),
  ];
  for (const id of profileIds) {
    const read = await readCodexProfileToml(path.join(codexHome, `${id}.config.toml`));
    profiles.push(classifyCodexProfile(id, id, read, false));
  }
  const defaultUnreadable = !defaultRead.ok && !defaultRead.missing;
  return { defaultIsChatGPT, defaultUnreadable, profiles };
}

function classifyCodexProfile(
  id: string,
  label: string,
  read: CodexProfileTomlRead,
  isDefault: boolean,
): UsageProfileSnapshot {
  if (!read.ok) {
    // A missing config.toml is the default ChatGPT account; only an existing
    // but unreadable config fails closed as API/unknown.
    if (read.missing && isDefault) {
      return {
        id,
        label,
        scope: "chatgpt",
        status: "ready",
        message: CODEX_CHATGPT_DEFAULT_MESSAGE,
        providerName: null,
      };
    }
    return {
      id,
      label,
      scope: "api",
      status: "unsupported",
      message: CODEX_PROFILE_UNREADABLE_MESSAGE,
      providerName: null,
    };
  }
  const provider = codexModelProvider(read.config);
  if (provider === null) {
    return {
      id,
      label,
      scope: "chatgpt",
      status: "ready",
      message: isDefault ? CODEX_CHATGPT_DEFAULT_MESSAGE : CODEX_CHATGPT_SHARED_MESSAGE,
      providerName: null,
    };
  }
  return {
    id,
    label,
    scope: "api",
    status: "unsupported",
    message: isDefault ? CODEX_API_DEFAULT_MESSAGE : CODEX_API_PROFILE_MESSAGE,
    providerName: codexProviderName(read.config, provider),
  };
}

type CodexProfileTomlRead =
  | { ok: true; config: Record<string, unknown> }
  | { ok: false; missing: boolean };

async function readCodexProfileToml(filePath: string): Promise<CodexProfileTomlRead> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch {
    return { ok: false, missing: true };
  }
  try {
    const parsed = parse(raw) as unknown;
    return { ok: true, config: isRecord(parsed) ? parsed : {} };
  } catch {
    return { ok: false, missing: false };
  }
}

function codexModelProvider(config: Record<string, unknown>): string | null {
  const value = config.model_provider;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function codexProviderName(config: Record<string, unknown>, providerId: string): string | null {
  const providers = isRecord(config.model_providers) ? config.model_providers : null;
  const provider = providers ? providers[providerId] : null;
  const name = isRecord(provider) ? provider.name : null;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

export function normalizeClaudeUsage(value: unknown, fetchedAt: string): UsageProviderSnapshot {
  const provider = PROVIDERS.claude;
  const outer = isRecord(value) ? value : {};
  const root = unwrapUsageRecord(value);
  const windows = normalizeDiscoveredWindows(root);
  const plan = stringByKeys(root, ["subscriptionType", "subscription_type", "plan"])
    ?? stringByKeys(outer, ["subscriptionType", "subscription_type", "plan"]);
  return {
    id: provider.id,
    label: provider.label,
    mark: provider.mark,
    status: windows.length > 0 ? "ready" : "schema-changed",
    plan,
    windows,
    consumption: null,
    balance: null,
    source: "private-api",
    confidence: "reported",
    fetchedAt,
    message: windows.length > 0 ? "OAuth usage (experimental)" : "Claude usage response changed.",
    experimental: true,
  };
}

export function normalizeGrokUsage(value: unknown, fetchedAt: string): UsageProviderSnapshot {
  const provider = PROVIDERS.grok;
  const root = unwrapUsageRecord(value);
  const config = recordByKeys(root, ["config"]) ?? root;
  const monthlyLimit = numberByKeys(config, ["monthlyLimit", "monthly_limit"]);
  const used = numberByKeys(config, ["used", "creditUsed", "credit_used"]);
  const creditPercent = numberByKeys(config, ["creditUsagePercent", "credit_usage_percent", "usedPercent", "used_percent"])
    ?? numberByKeys(root, ["creditUsagePercent", "credit_usage_percent", "usedPercent", "used_percent"])
    ?? grokProductPercent(config);
  const currentPeriod = recordByKeys(config, ["currentPeriod", "current_period"])
    ?? recordByKeys(root, ["currentPeriod", "current_period"]);
  let usedPercent = monthlyLimit !== null && used !== null && monthlyLimit > 0
    ? clampPercent(used / monthlyLimit * 100)
    : percentValue(creditPercent);
  const start = epochSeconds(
    valueAtKeys(currentPeriod ?? {}, ["start"])
      ?? config.billingPeriodStart
      ?? config.billing_period_start,
  );
  const reset = epochSeconds(
    config.billingPeriodEnd
      ?? config.billing_period_end
      ?? currentPeriod?.end
      ?? currentPeriod?.resetAt
      ?? currentPeriod?.reset_at,
  );
  const durationMinutes = start !== null && reset !== null && reset > start
    ? (reset - start) / 60
    : null;
  const recognizedQuota = monthlyLimit !== null && used !== null;
  if (usedPercent === null && !recognizedQuota && currentPeriod) usedPercent = 0;
  const windows = usedPercent === null
    ? []
    : [{
        id: grokWindowId(currentPeriod, durationMinutes),
        label: windowLabelWithDuration("Monthly credits", durationMinutes),
        usedPercent,
        resetsAt: reset,
        windowDurationMinutes: durationMinutes,
      }];
  const plan = stringByKeys(root, ["plan", "planName", "plan_name"])
    ?? stringByKeys(config, ["plan", "planName", "plan_name"]);
  const ready = windows.length > 0 || recognizedQuota;
  return {
    id: provider.id,
    label: provider.label,
    mark: provider.mark,
    status: ready ? "ready" : "schema-changed",
    plan,
    windows,
    consumption: null,
    balance: null,
    source: "private-api",
    confidence: "reported",
    fetchedAt,
    message: windows.length > 0
      ? "Grok subscription"
      : ready
        ? "No monthly credit quota this period."
        : "Grok usage response changed.",
    experimental: false,
  };
}

function grokProductPercent(config: Record<string, unknown>): number | null {
  for (const entry of arrayByKeys(config, ["productUsage", "product_usage"])) {
    if (!isRecord(entry)) continue;
    const percent = numberByKeys(entry, ["usagePercent", "usage_percent", "usedPercent", "used_percent"]);
    if (percent !== null) return percent;
  }
  return null;
}

function grokWindowId(currentPeriod: Record<string, unknown> | null, durationMinutes: number | null): string {
  const type = currentPeriod ? stringByKeys(currentPeriod, ["type"]) : null;
  if (type && /WEEKLY/i.test(type)) return "weekly";
  if (durationMinutes !== null && Math.abs(durationMinutes - 10_080) < 1) return "weekly";
  return "monthly";
}

export function normalizeKimiUsage(value: unknown, fetchedAt: string): UsageProviderSnapshot {
  const provider = PROVIDERS.kimi;
  const root = isRecord(value) ? value : {};
  const windows: UsageWindow[] = [];
  const limits = arrayByKeys(root, ["limits"]);
  limits.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    const detail = isRecord(entry.detail) ? entry.detail : entry;
    const windowRecord = isRecord(entry.window) ? entry.window : {};
    const durationMinutes = kimiDurationMinutes(windowRecord, entry, detail);
    const label = stringByKeys(entry, ["name", "title", "scope"])
      ?? stringByKeys(detail, ["name", "title", "scope"])
      ?? "Current window";
    const window = kimiSubscriptionWindow(detail, "limit-" + index, label, durationMinutes);
    if (window) windows.push(window);
  });
  const usage = isRecord(root.usage) ? root.usage : null;
  if (usage) {
    const summary = kimiSubscriptionWindow(
      usage,
      "weekly",
      stringByKeys(usage, ["name", "title"]) ?? "Weekly window",
      null,
    );
    if (summary && !windows.some((window) => window.usedPercent === summary.usedPercent && window.resetsAt === summary.resetsAt)) {
      windows.push(summary);
    }
  }
  const user = isRecord(root.user) ? root.user : null;
  const membership = user && isRecord(user.membership) ? user.membership : null;
  const plan = humanizeKimiPlan(
    (membership ? stringByKeys(membership, ["level"]) : null) ?? stringByKeys(root, ["subType", "plan"]),
  );
  return {
    id: provider.id,
    label: provider.label,
    mark: provider.mark,
    status: windows.length > 0 ? "ready" : "schema-changed",
    plan,
    windows,
    consumption: null,
    balance: null,
    source: "official-api",
    confidence: "reported",
    fetchedAt,
    message: windows.length > 0 ? "Kimi Code subscription" : "Kimi usage response changed.",
    experimental: false,
  };
}

export function normalizeOpenCodeGoUsage(value: unknown, fetchedAt: string): UsageProviderSnapshot {
  const provider = PROVIDERS.opencode;
  const root = isRecord(value) ? value : {};
  const usage = isRecord(root.usage) ? root.usage : root;
  const windows: UsageWindow[] = [];
  const specs: Array<[string, string, number | null]> = [
    ["rolling", "Current window", 300],
    ["weekly", "Weekly window", 10_080],
    ["monthly", "Monthly window", null],
  ];
  for (const [id, label, durationMinutes] of specs) {
    const record = isRecord(usage[id]) ? usage[id] : null;
    if (!record) continue;
    const percent = numberByKeys(record, ["percent", "usedPercent", "used_percent", "utilization"]);
    const resetsAt = epochSeconds(valueAtKeys(record, ["resetsAt", "resets_at", "resetAt", "reset_at", "resetTime", "reset_time"]));
    if (percent === null && resetsAt === null) continue;
    windows.push({
      id,
      label: windowLabelWithDuration(label, durationMinutes),
      usedPercent: percent === null ? null : clampPercent(percent),
      resetsAt,
      windowDurationMinutes: durationMinutes,
    });
  }
  return {
    id: provider.id,
    label: provider.label,
    mark: provider.mark,
    status: windows.length > 0 ? "ready" : "schema-changed",
    plan: "Go",
    windows,
    consumption: null,
    balance: null,
    source: "official-api",
    confidence: "reported",
    fetchedAt,
    message: windows.length > 0 ? "OpenCode Go subscription" : "OpenCode Go usage response changed.",
    experimental: false,
  };
}

interface GeminiQuotaBucket {
  modelId: string;
  displayName: string | null;
  remainingFraction: number | null;
  resetTime: string | null;
}

function extractGeminiSummaryWindows(value: unknown): UsageWindow[] {
  const root = unwrapUsageRecord(value);
  if (!isRecord(root)) return [];

  const groups = arrayByKeys(root, ["groups"]);
  const windows: UsageWindow[] = [];
  for (const groupValue of groups) {
    if (!isRecord(groupValue)) continue;
    const groupName = stringByKeys(groupValue, ["displayName", "display_name", "name"]);
    if (!groupName) continue;

    for (const bucketValue of arrayByKeys(groupValue, ["buckets"])) {
      if (!isRecord(bucketValue)) continue;
      const remainingFraction = numberByKeys(bucketValue, ["remainingFraction", "remaining_fraction", "fraction"]);
      const resetTime = stringByKeys(bucketValue, ["resetTime", "reset_time", "resetsAt", "resets_at"]);
      if (remainingFraction === null && resetTime === null) continue;

      const bucketId = stringByKeys(bucketValue, ["bucketId", "bucket_id", "id"]);
      const windowName = stringByKeys(bucketValue, ["window"]);
      const displayName = stringByKeys(bucketValue, ["displayName", "display_name", "label"]);
      windows.push({
        id: bucketId ?? `${groupName}-${windowName ?? windows.length}`,
        label: `${geminiGroupLabel(groupName)} · ${geminiWindowLabel(windowName, displayName)}`,
        usedPercent: remainingFraction === null
          ? null
          : clampPercent(Math.round((1 - remainingFraction) * 100)),
        resetsAt: epochSeconds(resetTime),
        windowDurationMinutes: geminiWindowDurationMinutes(windowName),
      });
    }
  }
  return windows;
}

function geminiGroupLabel(value: string): string {
  const normalized = value.replace(/\s+models?$/i, "").trim();
  return normalized.replace(/\s+and\s+/i, " & ");
}

function geminiWindowLabel(windowName: string | null, displayName: string | null): string {
  if (windowName?.toLowerCase() === "5h") return "5 hours";
  if (windowName?.toLowerCase() === "weekly") return "Weekly";
  return displayName?.replace(/\s+remaining$/i, "").trim() || "Limit";
}

function geminiWindowDurationMinutes(windowName: string | null): number | null {
  if (windowName?.toLowerCase() === "5h") return 5 * 60;
  if (windowName?.toLowerCase() === "weekly") return 7 * 24 * 60;
  return null;
}

function extractGeminiBuckets(value: unknown): GeminiQuotaBucket[] {
  const buckets: GeminiQuotaBucket[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (isRecord(item)) {
        const modelId = stringByKeys(item, ["modelId", "model_id", "id", "name"]);
        if (modelId) {
          buckets.push({
            modelId,
            displayName: stringByKeys(item, ["displayName", "display_name", "label"]),
            remainingFraction: numberByKeys(item, ["remainingFraction", "remaining_fraction", "fraction"]),
            resetTime: stringByKeys(item, ["resetTime", "reset_time", "resetsAt", "resets_at"]),
          });
        }
      }
    }
    return buckets;
  }
  const root = unwrapUsageRecord(value);
  if (!isRecord(root)) return buckets;

  const rawBuckets = arrayByKeys(root, ["buckets"]);
  if (rawBuckets.length > 0) {
    for (const item of rawBuckets) {
      if (isRecord(item)) {
        const modelId = stringByKeys(item, ["modelId", "model_id", "id", "name"]);
        if (modelId) {
          buckets.push({
            modelId,
            displayName: stringByKeys(item, ["displayName", "display_name", "label"]),
            remainingFraction: numberByKeys(item, ["remainingFraction", "remaining_fraction", "fraction"]),
            resetTime: stringByKeys(item, ["resetTime", "reset_time", "resetsAt", "resets_at"]),
          });
        }
      }
    }
    return buckets;
  }

  const rawModels = recordByKeys(root, ["models"]);
  if (rawModels) {
    for (const [modelId, item] of Object.entries(rawModels)) {
      if (isRecord(item)) {
        const quotaInfo = recordByKeys(item, ["quotaInfo", "quota_info"]) ?? item;
        buckets.push({
          modelId,
          displayName: stringByKeys(item, ["displayName", "display_name", "label"]),
          remainingFraction: numberByKeys(quotaInfo, ["remainingFraction", "remaining_fraction", "fraction"]),
          resetTime: stringByKeys(quotaInfo, ["resetTime", "reset_time", "resetsAt", "resets_at"]),
        });
      }
    }
    return buckets;
  }

  return buckets;
}

export function normalizeGeminiUsage(
  quotaValue: unknown,
  codeAssistValue: unknown,
  fetchedAt: string,
): UsageProviderSnapshot {
  const provider = PROVIDERS.gemini;
  const codeAssistRecord = isRecord(codeAssistValue) ? codeAssistValue : {};
  const paidTier = isRecord(codeAssistRecord.paidTier) ? codeAssistRecord.paidTier : null;
  const currentTier = isRecord(codeAssistRecord.currentTier) ? codeAssistRecord.currentTier : null;
  const planInfo = isRecord(codeAssistRecord.planInfo) ? codeAssistRecord.planInfo : null;
  const plan = stringByKeys(paidTier ?? {}, ["name"])
    ?? stringByKeys(currentTier ?? {}, ["name"])
    ?? stringByKeys(planInfo ?? {}, ["planType", "plan_type"])
    ?? (stringByKeys(currentTier ?? {}, ["id"]) === "standard-tier" ? "Paid" : stringByKeys(currentTier ?? {}, ["id"]) === "free-tier" ? "Free" : null);

  const summaryWindows = extractGeminiSummaryWindows(quotaValue);
  if (summaryWindows.length > 0) {
    return {
      id: provider.id,
      label: provider.label,
      mark: provider.mark,
      status: "ready",
      plan,
      windows: summaryWindows,
      consumption: null,
      balance: null,
      source: "official-api",
      confidence: "reported",
      fetchedAt,
      message: "Gemini subscription",
      experimental: false,
    };
  }

  const buckets = extractGeminiBuckets(quotaValue);
  const windows: UsageWindow[] = [];

  const groups: Array<{
    id: string;
    label: string;
    predicate: (bucket: GeminiQuotaBucket) => boolean;
  }> = [
    {
      id: "gemini-pro",
      label: "Gemini Pro",
      predicate: (b) => {
        const lower = b.modelId.toLowerCase();
        return lower.includes("pro") && !lower.includes("flash");
      },
    },
    {
      id: "gemini-flash",
      label: "Gemini Flash",
      predicate: (b) => {
        const lower = b.modelId.toLowerCase();
        return lower.includes("flash") && !lower.includes("lite");
      },
    },
    {
      id: "gemini-flash-lite",
      label: "Gemini Flash Lite",
      predicate: (b) => {
        const lower = b.modelId.toLowerCase();
        return lower.includes("lite");
      },
    },
    {
      id: "claude-and-others",
      label: "Claude & other models",
      predicate: (b) => {
        const lower = b.modelId.toLowerCase();
        return lower.includes("claude") || lower.includes("gpt");
      },
    },
  ];

  for (const group of groups) {
    const matching = buckets.filter((b) => group.predicate(b) && (b.remainingFraction !== null || b.resetTime !== null));
    if (matching.length === 0) continue;

    let best = matching[0]!;
    for (const b of matching) {
      if (b.remainingFraction !== null) {
        if (best.remainingFraction === null || b.remainingFraction < best.remainingFraction) {
          best = b;
        }
      }
    }

    const usedPercent = best.remainingFraction !== null
      ? clampPercent(Math.round((1 - best.remainingFraction) * 100))
      : null;
    const resetsAt = epochSeconds(best.resetTime);
    windows.push({
      id: group.id,
      label: group.label,
      usedPercent,
      resetsAt,
      windowDurationMinutes: null,
    });
  }

  if (windows.length === 0 && buckets.length > 0) {
    const valid = buckets.filter((b) => b.remainingFraction !== null || b.resetTime !== null);
    valid.sort((a, b) => {
      const aVal = a.remainingFraction ?? 1;
      const bVal = b.remainingFraction ?? 1;
      return aVal - bVal;
    });
    for (const b of valid.slice(0, 4)) {
      const usedPercent = b.remainingFraction !== null
        ? clampPercent(Math.round((1 - b.remainingFraction) * 100))
        : null;
      windows.push({
        id: b.modelId,
        label: b.displayName ?? b.modelId,
        usedPercent,
        resetsAt: epochSeconds(b.resetTime),
        windowDurationMinutes: null,
      });
    }
  }

  return {
    id: provider.id,
    label: provider.label,
    mark: provider.mark,
    status: windows.length > 0 ? "ready" : "schema-changed",
    plan,
    windows,
    consumption: null,
    balance: null,
    source: "official-api",
    confidence: "reported",
    fetchedAt,
    message: windows.length > 0 ? "Gemini subscription" : "Gemini usage response changed.",
    experimental: false,
  };
}

export function normalizeCursorUsage(value: unknown, fetchedAt: string): UsageProviderSnapshot {
  const provider = PROVIDERS.cursor;
  const root = isRecord(value) ? value : {};
  const individual = recordByKeys(root, ["individualUsage", "individual_usage"]) ?? {};
  const planUsage = recordByKeys(individual, ["plan"]) ?? {};
  const onDemand = recordByKeys(individual, ["onDemand", "on_demand"]);
  const membershipType = stringByKeys(root, ["membershipType", "membership_type"]);
  const plan = cursorPlanLabel(membershipType);
  const resetsAt = epochSeconds(valueAtKeys(root, ["billingCycleEnd", "billing_cycle_end"]));

  const autoPercent = percentValue(numberByKeys(planUsage, ["autoPercentUsed", "auto_percent_used"]));
  const apiPercent = percentValue(numberByKeys(planUsage, ["apiPercentUsed", "api_percent_used"]));
  const totalPercentRaw = numberByKeys(planUsage, ["totalPercentUsed", "total_percent_used"]);
  const used = numberByKeys(planUsage, ["used"]);
  const limit = numberByKeys(planUsage, ["limit"]);

  let totalPercent = percentValue(totalPercentRaw);
  if (totalPercent === null && autoPercent !== null && apiPercent !== null) {
    totalPercent = percentValue((autoPercent + apiPercent) / 2);
  } else if (totalPercent === null && autoPercent !== null) {
    totalPercent = autoPercent;
  } else if (totalPercent === null && apiPercent !== null) {
    totalPercent = apiPercent;
  } else if (totalPercent === null && used !== null && limit !== null && limit > 0) {
    totalPercent = percentValue((used / limit) * 100);
  }

  const windows: UsageWindow[] = [];
  if (totalPercent !== null) {
    windows.push({
      id: "cursor-total",
      label: "Total",
      usedPercent: totalPercent,
      resetsAt,
      windowDurationMinutes: null,
    });
  }
  if (autoPercent !== null) {
    windows.push({
      id: "cursor-auto",
      label: "Auto+Composer",
      usedPercent: autoPercent,
      resetsAt,
      windowDurationMinutes: null,
    });
  }
  if (apiPercent !== null) {
    windows.push({
      id: "cursor-api",
      label: "API",
      usedPercent: apiPercent,
      resetsAt,
      windowDurationMinutes: null,
    });
  }

  let consumption: UsageConsumption | null = null;
  if (onDemand) {
    const onDemandUsedCents = numberByKeys(onDemand, ["used"]);
    if (onDemandUsedCents !== null) {
      const onDemandLimitCents = numberByKeys(onDemand, ["limit"]);
      consumption = {
        periodLabel: onDemandLimitCents !== null && onDemandLimitCents > 0
          ? "On-demand"
          : "On-demand usage",
        totalTokens: null,
        estimatedCost: onDemandUsedCents / 100,
        currency: "USD",
        source: "account",
      };
    }
  }

  const ready = windows.length > 0;
  return {
    id: provider.id,
    label: provider.label,
    mark: provider.mark,
    status: ready ? "ready" : "schema-changed",
    plan,
    windows,
    consumption,
    balance: null,
    source: "private-api",
    confidence: "reported",
    fetchedAt,
    message: ready ? "Cursor subscription" : "Cursor usage response changed.",
    experimental: false,
  };
}

function cursorPlanLabel(membershipType: string | null): string | null {
  if (!membershipType) return null;
  switch (membershipType.trim().toLowerCase()) {
    case "pro":
    case "pro_student":
      return "Pro";
    case "pro_plus":
      return "Pro+";
    case "ultra":
      return "Ultra";
    case "free":
      return "Free";
    case "free_trial":
      return "Pro Trial";
    case "team":
      return "Team";
    case "enterprise":
      return "Enterprise";
    case "hobby":
      return "Hobby";
    case "express":
      return "Start";
    default:
      return membershipType.trim();
  }
}

function cursorStateDbPath(homeDir: string): string {
  if (process.platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", "Cursor", "User", "globalStorage", "state.vscdb");
  }
  if (process.platform === "win32") {
    return path.join(homeDir, "AppData", "Roaming", "Cursor", "User", "globalStorage", "state.vscdb");
  }
  return path.join(homeDir, ".config", "Cursor", "User", "globalStorage", "state.vscdb");
}

export function cursorCookieHeaderFromSecret(secret: string): string | null {
  const trimmed = secret.trim();
  if (!trimmed) return null;
  const withoutPrefix = trimmed.replace(/^Cookie:\s*/i, "").trim();
  if (!withoutPrefix) return null;
  // Pasted Cookie header or session cookie name → use as Cookie header as-is.
  if (
    /WorkosCursorSessionToken/i.test(withoutPrefix)
    || /(?:^|;\s*)[\w-]*session[\w-]*=/i.test(withoutPrefix)
  ) {
    return withoutPrefix;
  }
  if (looksLikeJwt(withoutPrefix)) {
    const fromJwt = cursorCookieHeaderFromJwt(withoutPrefix);
    if (fromJwt) return fromJwt;
  }
  // Bare session value userId::jwt without the cookie name.
  if (withoutPrefix.includes("::") || withoutPrefix.includes("%3A%3A")) {
    return CURSOR_SESSION_COOKIE_NAME + "=" + withoutPrefix;
  }
  return CURSOR_SESSION_COOKIE_NAME + "=" + withoutPrefix;
}

export function cursorCookieHeaderFromJwt(jwt: string): string | null {
  const token = jwt.trim();
  if (!looksLikeJwt(token)) return null;
  const userId = cursorUserIdFromJwt(token);
  if (!userId) return null;
  return CURSOR_SESSION_COOKIE_NAME + "=" + userId + "%3A%3A" + token;
}

function looksLikeJwt(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 3 && parts.every((part) => part.length > 0);
}

function cursorUserIdFromJwt(jwt: string): string | null {
  const payload = decodeJwtPayload(jwt);
  if (!payload) return null;
  const subject = typeof payload.sub === "string" ? payload.sub.trim() : "";
  if (!subject) return null;
  const segments = subject.split("|").filter(Boolean);
  const userId = segments[segments.length - 1] ?? "";
  if (!userId || !/^[A-Za-z0-9._-]+$/.test(userId)) return null;
  return userId;
}

function isUsableCursorJwt(jwt: string, now: Date): boolean {
  if (!looksLikeJwt(jwt)) return false;
  const payload = decodeJwtPayload(jwt);
  if (!payload) return false;
  if (!cursorUserIdFromJwt(jwt)) return false;
  const exp = typeof payload.exp === "number" ? payload.exp : Number(payload.exp);
  if (!Number.isFinite(exp)) return false;
  return exp > Math.floor(now.getTime() / 1_000) + CURSOR_TOKEN_MIN_REMAINING_SECONDS;
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  try {
    const normalized = parts[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const json = Buffer.from(padded, "base64").toString("utf8");
    const value = JSON.parse(json) as unknown;
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

async function readCodexAppServer(
  binaryPath: string,
  environment: NodeJS.ProcessEnv,
  requestTimeoutMs: number,
): Promise<{ rateLimits: unknown; usage: unknown }> {
  const client = new JsonRpcLineClient(binaryPath, environment, requestTimeoutMs);
  await client.start();
  try {
    await client.request("initialize", {
      clientInfo: { name: "ctx-usage", title: "Ctx Usage", version: "0.1.0" },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    client.notify("initialized");
    const rateLimits = await client.request("account/rateLimits/read");
    let usage: unknown = null;
    try {
      usage = await client.request("account/usage/read");
    } catch {
      // Rate limits remain useful when account activity is not available.
    }
    return { rateLimits, usage };
  } finally {
    await client.stop();
  }
}

class JsonRpcLineClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = "";
  private stderrTail = "";
  private requestId = 0;
  private closed = false;
  private readonly pending = new Map<number, PendingRpcRequest>();

  constructor(
    private readonly binaryPath: string,
    private readonly environment: NodeJS.ProcessEnv,
    private readonly requestTimeoutMs: number,
  ) {}

  async start(): Promise<void> {
    this.child = spawn(this.binaryPath, ["app-server", "--listen", "stdio://"], {
      env: this.environment,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.consume(chunk));
    this.child.stderr.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-1_500);
    });
    this.child.once("error", (error) => this.fail(new UsageReadError("unsupported", error.message)));
    this.child.once("exit", (code, signal) => {
      if (!this.closed) {
        const detail = this.stderrTail.trim();
        const suffix = detail ? " " + detail : "";
        this.fail(new UsageReadError(
          "unsupported",
          "Codex app-server exited (" + (signal ?? code ?? "unknown") + ")." + suffix,
        ));
      }
    });
  }

  request(method: string, params?: unknown): Promise<unknown> {
    const child = this.child;
    if (!child || this.closed) return Promise.reject(new UsageReadError("unsupported", "Codex app-server is not running."));
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new UsageReadError("network-error", "Codex " + method + " request timed out."));
      }, this.requestTimeoutMs);
      timeout.unref();
      this.pending.set(id, { resolve, reject, timeout });
      try {
        child.stdin.write(JSON.stringify({ method, id, ...(params === undefined ? {} : { params }) }) + "\n");
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    if (!this.child || this.closed) return;
    try {
      this.child.stdin.write(JSON.stringify({ method, ...(params === undefined ? {} : { params }) }) + "\n");
    } catch {
      // The request that follows will report the connection failure.
    }
  }

  async stop(): Promise<void> {
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new UsageReadError("network-error", "Codex usage connection closed."));
    }
    this.pending.clear();
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.stdin.end();
    child.kill("SIGTERM");
    const graceful = await Promise.race([
      exited.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)),
    ]);
    if (!graceful && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }

  private consume(chunk: string): void {
    this.stdoutBuffer += chunk;
    for (;;) {
      const newline = this.stdoutBuffer.indexOf("\n");
      if (newline < 0) return;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (!line) continue;
      try {
        const value = JSON.parse(line) as JsonRpcResponse;
        if (typeof value.id !== "number") continue;
        const pending = this.pending.get(value.id);
        if (!pending) continue;
        this.pending.delete(value.id);
        clearTimeout(pending.timeout);
        if (value.error) {
          const message = value.error.message ?? "Codex account request failed.";
          const kind = /method|not found|unsupported/i.test(message) ? "unsupported" : /auth|login|credential|token/i.test(message) ? "auth-expired" : "network-error";
          pending.reject(new UsageReadError(kind, message));
        } else {
          pending.resolve(value.result);
        }
      } catch {
        // Ignore non-JSON diagnostics; stderr carries the server detail.
      }
    }
  }

  private fail(error: UsageReadError): void {
    if (this.closed) return;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

export async function loadConfiguredUsageSecrets(filePath: string): Promise<Partial<Record<UsageProviderId, string>>> {
  const record = await readJsonRecord(filePath);
  if (!record) return {};
  const secrets: Partial<Record<UsageProviderId, string>> = {};
  for (const id of CONFIGURABLE_USAGE_PROVIDERS) {
    if (typeof record[id] === "string" && record[id].trim()) secrets[id] = record[id].trim();
  }
  return secrets;
}

export async function saveConfiguredUsageSecrets(
  filePath: string,
  secrets: Partial<Record<UsageProviderId, string>>,
): Promise<void> {
  const payload: Record<string, string> = {};
  for (const id of CONFIGURABLE_USAGE_PROVIDERS) {
    const secret = secrets[id];
    if (secret?.trim()) payload[id] = secret.trim();
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 });
}

async function readJsonRecord(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await readFile(filePath, "utf8")) as unknown;
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

async function readEnvFileKey(filePath: string, keys: string[]): Promise<string | null> {
  try {
    const content = await readFile(filePath, "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      if (keys.includes(k)) {
        const v = trimmed.slice(eqIdx + 1).trim();
        const unquoted = v.replace(/^["']|["']$/g, "");
        if (unquoted) return unquoted;
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function writeJsonAtomically(filePath: string, value: Record<string, unknown>): Promise<void> {
  const temporary = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value), { encoding: "utf8", mode: 0o600 });
    await rename(temporary, filePath);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

function findGrokAuthEntry(value: unknown, path: string[] = []): LocatedGrokAuthEntry | null {
  if (!isRecord(value)) return null;
  const tokenKey = GROK_TOKEN_KEYS.find((key) => typeof value[key] === "string" && value[key].trim());
  if (tokenKey) return { path, entry: value, tokenKey };
  for (const [key, child] of Object.entries(value)) {
    const found = findGrokAuthEntry(child, [...path, key]);
    if (found) return found;
  }
  return null;
}

function grokCredentialExpiry(entry: Record<string, unknown>, token: string): number | null {
  return epochSeconds(valueAtKeys(entry, ["expires_at", "expiresAt", "expires", "expired"]))
    ?? jwtExpirySeconds(token);
}

function jwtExpirySeconds(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
    return isRecord(value) ? parseFiniteNumber(value.exp) : null;
  } catch {
    return null;
  }
}

function grokClientIdFromScope(path: string[]): string | null {
  const scope = [...path].reverse().find((part) => part.includes("::"));
  if (!scope) return null;
  const separator = scope.lastIndexOf("::");
  const clientId = scope.slice(separator + 2).trim();
  return clientId && clientId !== "api_key" ? clientId : null;
}

function isXaiIssuer(value: string): boolean {
  return value.replace(/\/+$/, "") === "https://auth.x.ai";
}

function replaceRecordAtPath(
  root: Record<string, unknown>,
  path: string[],
  replacement: Record<string, unknown>,
  index = 0,
): Record<string, unknown> {
  const key = path[index];
  if (key === undefined) return replacement;
  const child = root[key];
  if (!isRecord(child)) return root;
  return {
    ...root,
    [key]: replaceRecordAtPath(child, path, replacement, index + 1),
  };
}

function normalizeNamedWindows(value: unknown, names: Array<[string, string]>): UsageWindow[] {
  const root = unwrapUsageRecord(value);
  const windows: UsageWindow[] = [];
  const seen = new Set<string>();
  for (const [id, label] of names) {
    const record = recordByKeys(root, [id]);
    if (!record || seen.has(id)) continue;
    const window = normalizeWindow(record, id, label);
    if (window) {
      windows.push(window);
      seen.add(id);
    }
  }
  const additional = valueAtKeys(root, ["additionalRateLimits", "additional_rate_limits"]);
  if (Array.isArray(additional)) {
    additional.forEach((entry, index) => {
      const record = isRecord(entry) ? entry : null;
      const window = record ? normalizeWindow(record, "additional-" + index, stringByKeys(record, ["label", "name"]) ?? "Additional window") : null;
      if (window) windows.push(window);
    });
  }
  return windows;
}

function normalizeDiscoveredWindows(value: unknown): UsageWindow[] {
  const root = unwrapUsageRecord(value);
  const windows: UsageWindow[] = [];
  const visit = (record: Record<string, unknown>, prefix: string, depth: number) => {
    if (depth > 3) return;
    for (const [key, child] of Object.entries(record)) {
      if (!isRecord(child)) continue;
      const id = prefix ? prefix + "-" + key : key;
      const candidate = normalizeWindow(child, id, humanizeWindowLabel(key));
      if (candidate) {
        windows.push(candidate);
        continue;
      }
      visit(child, id, depth + 1);
    }
  };
  visit(root, "", 0);
  return windows;
}

function normalizeWindow(value: Record<string, unknown>, id: string, label: string): UsageWindow | null {
  const rawPercent = numberByKeys(value, [
    "usedPercent",
    "used_percent",
    "utilization",
    "percentage",
    "percent",
    "creditUsagePercent",
    "credit_usage_percent",
  ]);
  const usedPercent = percentValue(rawPercent);
  const resetsAt = epochSeconds(valueAtKeys(value, [
    "resetsAt",
    "resets_at",
    "resetAt",
    "reset_at",
    "resetTime",
    "reset_time",
    "end",
  ]));
  const duration = numberByKeys(value, [
    "windowDurationMins",
    "window_duration_mins",
    "windowDurationMinutes",
    "window_duration_minutes",
  ]);
  const durationSeconds = numberByKeys(value, [
    "windowDurationSeconds",
    "window_duration_seconds",
    "limitWindowSeconds",
    "limit_window_seconds",
  ]);
  const windowDurationMinutes = duration ?? (durationSeconds === null ? null : durationSeconds / 60);
  if (usedPercent === null && resetsAt === null && windowDurationMinutes === null) return null;
  return {
    id,
    label: windowLabelWithDuration(label, windowDurationMinutes),
    usedPercent,
    resetsAt,
    windowDurationMinutes,
  };
}

function normalizeConsumption(value: unknown): UsageConsumption | null {
  if (!isRecord(value)) return null;
  const root = unwrapUsageRecord(value);
  const direct = tokenNumbers(root);
  const bucketArray = arrayByKeys(root, ["daily", "days", "dailyUsage", "daily_usage", "buckets", "data"]);
  const bucketTotals = bucketArray
    .map((entry) => isRecord(entry) ? tokenNumbers(entry) : null)
    .filter((entry): entry is TokenNumbers => entry !== null);
  const totals = direct.totalTokens !== null
    ? direct
    : bucketTotals.length > 0
      ? sumTokenNumbers(bucketTotals)
      : null;
  if (!totals || (totals.totalTokens === null && totals.estimatedCost === null)) return null;
  return {
    periodLabel: stringByKeys(root, ["periodLabel", "period_label", "period"]) ?? "Recent account activity",
    totalTokens: totals.totalTokens,
    estimatedCost: totals.estimatedCost,
    currency: stringByKeys(root, ["currency", "costCurrency", "cost_currency"]) ?? null,
    source: "account",
  };
}

interface TokenNumbers {
  totalTokens: number | null;
  estimatedCost: number | null;
}

function tokenNumbers(value: Record<string, unknown>): TokenNumbers {
  const total = numberByKeys(value, ["totalTokens", "total_tokens", "tokens", "tokenCount", "token_count"]);
  const input = numberByKeys(value, ["inputTokens", "input_tokens", "promptTokens", "prompt_tokens"]);
  const output = numberByKeys(value, ["outputTokens", "output_tokens", "completionTokens", "completion_tokens"]);
  const estimatedCost = numberByKeys(value, ["estimatedCost", "estimated_cost", "cost"]);
  return {
    totalTokens: total ?? (input === null && output === null ? null : (input ?? 0) + (output ?? 0)),
    estimatedCost,
  };
}

function sumTokenNumbers(values: TokenNumbers[]): TokenNumbers {
  let totalTokens = 0;
  let hasTokens = false;
  let estimatedCost = 0;
  let hasCost = false;
  for (const value of values) {
    if (value.totalTokens !== null) {
      totalTokens += value.totalTokens;
      hasTokens = true;
    }
    if (value.estimatedCost !== null) {
      estimatedCost += value.estimatedCost;
      hasCost = true;
    }
  }
  return {
    totalTokens: hasTokens ? totalTokens : null,
    estimatedCost: hasCost ? estimatedCost : null,
  };
}

function kimiSubscriptionWindow(
  value: Record<string, unknown>,
  id: string,
  label: string,
  durationMinutes: number | null,
): UsageWindow | null {
  const limit = numberByKeys(value, ["limit"]);
  let used = numberByKeys(value, ["used"]);
  const remaining = numberByKeys(value, ["remaining"]);
  if (used === null && remaining !== null && limit !== null) used = limit - remaining;
  const usedPercent = limit !== null && limit > 0 && used !== null
    ? clampPercent(Math.round(used / limit * 100))
    : percentValue(numberByKeys(value, ["usedPercent", "used_percent", "utilization", "percentage"]));
  const resetsAt = epochSeconds(valueAtKeys(value, [
    "resetTime",
    "reset_time",
    "resetAt",
    "reset_at",
    "resetsAt",
    "resets_at",
  ]));
  if (usedPercent === null && resetsAt === null && durationMinutes === null) return null;
  return {
    id,
    label: windowLabelWithDuration(label, durationMinutes),
    usedPercent,
    resetsAt,
    windowDurationMinutes: durationMinutes,
  };
}

function kimiDurationMinutes(...records: Record<string, unknown>[]): number | null {
  for (const record of records) {
    const duration = numberByKeys(record, ["duration"]);
    if (duration === null) continue;
    const unit = stringByKeys(record, ["timeUnit", "time_unit"]) ?? "";
    if (/HOUR/i.test(unit)) return duration * 60;
    if (/DAY/i.test(unit)) return duration * 1_440;
    return duration;
  }
  return null;
}

function humanizeKimiPlan(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.replace(/^(LEVEL|TYPE)_/i, "").replaceAll("_", " ").trim();
  if (!trimmed) return null;
  return trimmed.toLowerCase().replace(/\b\w/g, (character) => character.toUpperCase());
}

function normalizeDeepSeekBalance(value: unknown): UsageBalance | null {
  const root = unwrapUsageRecord(value);
  const balances = arrayByKeys(root, ["balance_infos", "balanceInfos"]);
  const first = balances.find(isRecord) ?? root;
  const amount = numberByKeys(first, ["total_balance", "totalBalance", "balance", "amount"]);
  if (amount === null) return null;
  return {
    amount,
    currency: stringByKeys(first, ["currency", "currencyCode", "currency_code"]) ?? "CNY",
  };
}

function mergeCodexRateLimits(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const nested = recordByKeys(value, ["rate_limit", "rateLimit"]);
  return nested ? { ...value, ...nested } : value;
}

function unwrapUsageRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  return recordByKeys(value, ["rateLimits", "rate_limits", "usage", "data"]) ?? value;
}

function recordByKeys(value: Record<string, unknown>, keys: string[]): Record<string, unknown> | null {
  for (const key of keys) {
    if (isRecord(value[key])) return value[key];
  }
  return null;
}

function arrayByKeys(value: Record<string, unknown>, keys: string[]): unknown[] {
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function valueAtKeys(value: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (value[key] !== undefined && value[key] !== null) return value[key];
  }
  return undefined;
}

function numberByKeys(value: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const parsed = parseFiniteNumber(value[key]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function parseFiniteNumber(value: unknown, depth = 0): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  if (depth < 2 && isRecord(value)) return parseFiniteNumber(value.val ?? value.value, depth + 1);
  return null;
}

function stringByKeys(value: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
  }
  return null;
}

function findStringByKeys(value: unknown, keys: string[], depth = 0): string | null {
  if (depth > 8 || value === null || value === undefined) return null;
  if (isRecord(value)) {
    for (const key of keys) {
      if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
    }
    for (const child of Object.values(value)) {
      const found = findStringByKeys(child, keys, depth + 1);
      if (found) return found;
    }
  } else if (Array.isArray(value)) {
    for (const child of value) {
      const found = findStringByKeys(child, keys, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function epochSeconds(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 10_000_000_000 ? Math.round(value / 1_000) : Math.round(value);
  }
  if (typeof value !== "string" || !value.trim()) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return epochSeconds(numeric);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.round(parsed / 1_000) : null;
}

function percentValue(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return clampPercent(value);
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function humanizeWindowLabel(value: string): string {
  return value
    .replaceAll("_", " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function windowLabelWithDuration(label: string, durationMinutes: number | null): string {
  if (durationMinutes === null || durationMinutes <= 0) return label;
  if (Math.abs(durationMinutes - 300) < 1) return "5-hour window";
  if (Math.abs(durationMinutes - 10_080) < 1) return "Weekly window";
  if (durationMinutes >= 1_440 && durationMinutes % 1_440 === 0) {
    return Math.round(durationMinutes / 1_440) + "-day window";
  }
  return label;
}

function errorStatus(error: unknown): UsageProviderStatus {
  if (error instanceof UsageReadError) return error.kind;
  const message = error instanceof Error ? error.message : String(error);
  if (/not found|no such file|not installed/i.test(message)) return "unsupported";
  if (/auth|login|credential|token|sign in/i.test(message)) return "auth-expired";
  return "network-error";
}

function statusMessage(status: UsageProviderStatus, fallback: string): string {
  if (status === "auth-expired") return "Sign in again to refresh this provider.";
  if (status === "unsupported") return fallback;
  if (status === "schema-changed") return "The provider response needs an adapter update.";
  if (status === "network-error") return "Could not refresh this provider.";
  return fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
