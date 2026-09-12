import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentRun, AgentRunConversationInsight, RuntimeId } from "../shared/ipc.js";

export interface RunConversationFs {
  homedir: string;
  codexHome?: string;
  opencodeRoot?: string;
  readFile(filePath: string): Promise<string>;
  stat(filePath: string): Promise<{ isFile(): boolean; isDirectory(): boolean; size: number }>;
  readdir(dirPath: string): Promise<string[]>;
}

const MAX_SESSION_BYTES = 8 * 1024 * 1024;

export function nodeRunConversationFs(overrides: Partial<RunConversationFs> = {}): RunConversationFs {
  return {
    homedir: overrides.homedir ?? os.homedir(),
    readFile: overrides.readFile ?? (async (filePath) => readFile(filePath, "utf8")),
    stat: overrides.stat ?? (async (filePath) => {
      const info = await stat(filePath);
      return { isFile: () => info.isFile(), isDirectory: () => info.isDirectory(), size: info.size };
    }),
    readdir: overrides.readdir ?? ((dirPath) => readdir(dirPath)),
    ...(overrides.codexHome ? { codexHome: overrides.codexHome } : {}),
    ...(overrides.opencodeRoot ? { opencodeRoot: overrides.opencodeRoot } : {}),
  };
}

export async function inspectRunConversation(input: {
  run: Pick<AgentRun, "id" | "sessionId" | "runtimeTarget" | "startedAt">;
  eventsPath: string;
  fs: RunConversationFs;
}): Promise<AgentRunConversationInsight> {
  const conversationPath = await resolveConversationPath(input.run, input.fs);
  const usage = conversationPath ? await readSessionUsage(input.run.runtimeTarget.runtimeId, conversationPath, input.fs) : emptyUsage();
  const windowTokens = usage.windowTokens ?? windowFromModelId(input.run.runtimeTarget.model?.modelId);
  return {
    runId: input.run.id,
    usedTokens: usage.usedTokens,
    windowTokens,
    conversationPath,
    eventsPath: input.eventsPath,
  };
}

export function conversationRevealPath(insight: AgentRunConversationInsight): string {
  return insight.conversationPath ?? insight.eventsPath;
}

export function parseSessionUsage(runtimeId: RuntimeId, contents: string): { usedTokens: number | null; windowTokens: number | null } {
  if (runtimeId === "pi" || runtimeId === "omp") return parsePiSessionUsage(contents);
  if (runtimeId === "codex") return parseCodexSessionUsage(contents);
  if (runtimeId === "opencode") return parseOpenCodeSessionUsage(contents);
  return emptyUsage();
}

export function windowFromModelId(modelId: string | null | undefined): number | null {
  if (!modelId) return null;
  const match = modelId.match(/(\d+)\s*k(?:\b|$)/i);
  if (!match) return null;
  const thousands = Number(match[1]);
  if (!Number.isFinite(thousands) || thousands < 8 || thousands > 4_096) return null;
  return thousands * 1_000;
}

async function resolveConversationPath(
  run: Pick<AgentRun, "sessionId" | "runtimeTarget" | "startedAt">,
  fs: RunConversationFs,
): Promise<string | null> {
  const sessionId = run.sessionId?.trim() ?? "";
  if (!sessionId || sessionId.includes("\0")) return null;
  if (looksLikeAbsoluteFile(sessionId)) {
    return (await existingFile(sessionId, fs, fs.homedir)) ?? null;
  }
  if (run.runtimeTarget.runtimeId === "codex") {
    return findCodexSession(sessionId, run.startedAt, fs);
  }
  if (run.runtimeTarget.runtimeId === "opencode") {
    return findOpenCodeSession(sessionId, fs);
  }
  return null;
}

async function readSessionUsage(
  runtimeId: RuntimeId,
  filePath: string,
  fs: RunConversationFs,
): Promise<{ usedTokens: number | null; windowTokens: number | null }> {
  try {
    const info = await fs.stat(filePath);
    if (!info.isFile() || info.size <= 0 || info.size > MAX_SESSION_BYTES) return emptyUsage();
    const contents = await fs.readFile(filePath);
    return parseSessionUsage(runtimeId, contents);
  } catch {
    return emptyUsage();
  }
}

function parsePiSessionUsage(contents: string): { usedTokens: number | null; windowTokens: number | null } {
  let usedTokens: number | null = null;
  for (const line of jsonlRecords(contents)) {
    if (stringField(line, "type") !== "message") continue;
    const message = recordField(line, "message");
    if (!message || stringField(message, "role") !== "assistant") continue;
    const usage = recordField(message, "usage");
    if (!usage) continue;
    const total = numberField(usage, "totalTokens") ?? numberField(usage, "total_tokens");
    const input = numberField(usage, "input") ?? 0;
    const cacheRead = numberField(usage, "cacheRead") ?? numberField(usage, "cache_read") ?? 0;
    usedTokens = total ?? (input + cacheRead > 0 ? input + cacheRead : null);
  }
  return { usedTokens, windowTokens: null };
}

function parseCodexSessionUsage(contents: string): { usedTokens: number | null; windowTokens: number | null } {
  let usedTokens: number | null = null;
  let windowTokens: number | null = null;
  for (const line of jsonlRecords(contents)) {
    const payload = recordField(line, "payload") ?? line;
    const type = stringField(payload, "type") ?? stringField(line, "type");
    if (type === "task_started") {
      windowTokens = numberField(payload, "model_context_window") ?? windowTokens;
    }
    if (type !== "token_count") continue;
    const info = recordField(payload, "info") ?? payload;
    const last = recordField(info, "last_token_usage") ?? recordField(info, "lastTokenUsage");
    const total = last
      ? numberField(last, "total_tokens") ?? numberField(last, "totalTokens")
      : numberField(info, "total_tokens");
    if (total !== null) usedTokens = total;
    windowTokens = numberField(info, "model_context_window") ?? windowTokens;
  }
  return { usedTokens, windowTokens };
}

function parseOpenCodeSessionUsage(contents: string): { usedTokens: number | null; windowTokens: number | null } {
  try {
    const value = JSON.parse(contents) as unknown;
    if (!isRecord(value)) return emptyUsage();
    const tokens = recordField(value, "tokens") ?? recordField(recordField(value, "info") ?? {}, "tokens");
    if (!tokens) return emptyUsage();
    const input = numberField(tokens, "input") ?? 0;
    const cache = recordField(tokens, "cache");
    const cacheRead = cache ? numberField(cache, "read") ?? 0 : 0;
    const used = input + cacheRead;
    return { usedTokens: used > 0 ? used : numberField(tokens, "total") ?? null, windowTokens: null };
  } catch {
    return emptyUsage();
  }
}

async function findCodexSession(
  sessionId: string,
  startedAt: string | null,
  fs: RunConversationFs,
): Promise<string | null> {
  if (!isSafeSessionToken(sessionId)) return null;
  const root = fs.codexHome ?? path.join(fs.homedir, ".codex");
  for (const dir of codexSessionDirs(root, startedAt)) {
    let names: string[] = [];
    try {
      names = await fs.readdir(dir);
    } catch {
      continue;
    }
    const match = names.find((name) => name.includes(sessionId) && name.endsWith(".jsonl"));
    if (!match) continue;
    const filePath = path.join(dir, match);
    if (await existingFile(filePath, fs, root)) return filePath;
  }
  return null;
}

async function findOpenCodeSession(sessionId: string, fs: RunConversationFs): Promise<string | null> {
  if (!isSafeSessionToken(sessionId)) return null;
  const root = fs.opencodeRoot ?? path.join(fs.homedir, ".local", "share", "opencode", "storage", "session");
  let groups: string[] = [];
  try {
    groups = await fs.readdir(root);
  } catch {
    return null;
  }
  for (const group of groups) {
    if (!isSafeSessionToken(group)) continue;
    const filePath = path.join(root, group, `${sessionId}.json`);
    if (await existingFile(filePath, fs, root)) return filePath;
  }
  return null;
}

function codexSessionDirs(codexHome: string, startedAt: string | null): string[] {
  const origin = startedAt ? new Date(startedAt) : new Date();
  const dirs = new Set<string>();
  if (Number.isNaN(origin.getTime())) return [];
  for (const offset of [-1, 0, 1]) {
    const utc = new Date(origin.getTime() + offset * 86_400_000);
    dirs.add(path.join(codexHome, "sessions", utcStamp(utc, true)));
    dirs.add(path.join(codexHome, "sessions", utcStamp(utc, false)));
  }
  return [...dirs];
}

function utcStamp(date: Date, utc: boolean): string {
  const year = utc ? date.getUTCFullYear() : date.getFullYear();
  const month = String((utc ? date.getUTCMonth() : date.getMonth()) + 1).padStart(2, "0");
  const day = String(utc ? date.getUTCDate() : date.getDate()).padStart(2, "0");
  return path.join(String(year), month, day);
}

async function existingFile(filePath: string, fs: RunConversationFs, root: string): Promise<string | null> {
  if (!looksLikeAbsoluteFile(filePath) || !isPathInside(filePath, root)) return null;
  try {
    const info = await fs.stat(filePath);
    return info.isFile() ? filePath : null;
  } catch {
    return null;
  }
}

function looksLikeAbsoluteFile(filePath: string): boolean {
  return path.isAbsolute(filePath) && !filePath.includes("\0") && !filePath.split(path.sep).includes("..");
}

function isPathInside(filePath: string, root: string): boolean {
  const resolved = path.resolve(filePath);
  const resolvedRoot = path.resolve(root);
  return resolved === resolvedRoot || resolved.startsWith(resolvedRoot + path.sep);
}

function isSafeSessionToken(value: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(value) && !value.includes("..");
}

function jsonlRecords(contents: string): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  for (const line of contents.split(/\r?\n/)) {
    if (!line) continue;
    try {
      const value = JSON.parse(line) as unknown;
      if (isRecord(value)) records.push(value);
    } catch {
      continue;
    }
  }
  return records;
}

function emptyUsage(): { usedTokens: number | null; windowTokens: number | null } {
  return { usedTokens: null, windowTokens: null };
}

function recordField(value: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const field = value[key];
  return isRecord(field) ? field : null;
}

function stringField(value: Record<string, unknown>, key: string): string | null {
  const field = value[key];
  return typeof field === "string" ? field : null;
}

function numberField(value: Record<string, unknown>, key: string): number | null {
  const field = value[key];
  return typeof field === "number" && Number.isFinite(field) && field >= 0 ? field : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
