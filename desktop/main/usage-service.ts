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
  grokClientIdFromScope,
  grokCredentialExpiry,
  isRecord,
  isUsableCursorJwt,
  isXaiIssuer,
  normalizeClaudeUsage,
  normalizeCodexUsage,
  normalizeCursorUsage,
  normalizeDeepSeekBalance,
  normalizeGeminiUsage,
  normalizeGrokUsage,
  normalizeKimiUsage,
  normalizeOpenCodeGoUsage,
  parseFiniteNumber,
  readCodexAppServer,
  readEnvFileKey,
  readJsonRecord,
  replaceRecordAtPath,
  saveConfiguredUsageSecrets,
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
  normalizeClaudeUsage,
  normalizeCodexUsage,
  normalizeCursorUsage,
  normalizeGeminiUsage,
  normalizeGrokUsage,
  normalizeKimiUsage,
  normalizeOpenCodeGoUsage,
  saveConfiguredUsageSecrets,
  type CodexProfileClassification,
} from "./usage-helpers.js";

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
