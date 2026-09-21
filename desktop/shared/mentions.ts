import type { AgentMention, RuntimeTarget } from "./ipc.js";
import { RUNTIME_IDS, parseRuntimeDefaults } from "./runtime-defaults.js";

/** Max distinct Agents that can be @-mentioned in one message. */
export const MENTION_LIMIT = 3;

export interface MentionRosterEntry {
  id: string;
  name: string;
  status?: string;
}

export interface MentionResolution {
  /** Resolved mentions, unique by agentId, capped at MENTION_LIMIT. */
  mentions: AgentMention[];
  /** Tokens that matched zero or several roster Agents. Nothing was spawned for them. */
  unresolved: string[];
  /** Resolved tokens dropped because the message already had MENTION_LIMIT distinct mentions. */
  dropped: string[];
  /** Invalid runtime/model combinations that failed validation. */
  invalid?: string[];
}

const MENTION_PATTERN = /@([\p{L}\p{N}_.-]+)(?::([^\s,;!?"'()[\]{}<>]+))?/gu;
const FENCE_PATTERN = /^\s*(`{3,}|~{3,})/;
const INLINE_CODE_PATTERN = /`+[^`\n]*`+/g;

/**
 * Raw `@token` texts found outside fenced code blocks and inline code spans.
 * Tokens are a conservative charset (letters, digits, `_`, `-`, `.`), so Agent
 * names with spaces must be mentioned through the composer chips, not typed.
 * If a suffix starting with `:` follows, and the first segment is a known
 * runtimeId, it is extracted as an override token (e.g. `Builder:pi/openai/gpt-5`).
 */
export function extractMentionTokens(text: string): string[] {
  const tokens: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLength = 0;
  for (const line of text.split("\n")) {
    const fence = FENCE_PATTERN.exec(line);
    if (fence) {
      const marker = fence[1]![0]!;
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
        fenceLength = fence[1]!.length;
      } else if (marker === fenceChar && fence[1]!.length >= fenceLength && line.slice(fence[0].length).trim() === "") {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;
    const stripped = line.replace(INLINE_CODE_PATTERN, " ");
    for (const match of stripped.matchAll(MENTION_PATTERN)) {
      // Email addresses and embedded identifiers are not invitations.
      if (match.index > 0 && /[\p{L}\p{N}_.+\-@/]/u.test(stripped[match.index - 1]!)) continue;
      const rawName = match[1]!;
      const suffix = match[2];
      if (suffix) {
        const cleanSuffix = suffix.replace(/[\p{P}\p{S}]+$/u, "");
        const slashIndex = cleanSuffix.indexOf("/");
        const candidateRuntime = (slashIndex >= 0 ? cleanSuffix.slice(0, slashIndex) : cleanSuffix).toLowerCase();
        if (RUNTIME_IDS.includes(candidateRuntime as any)) {
          tokens.push(`${rawName}:${cleanSuffix}`);
          continue;
        }
      }
      tokens.push(rawName);
    }
  }
  return tokens;
}

/**
 * Resolve tokens against the active roster, excluding the task owner. Exact id
 * wins; otherwise a unique case-insensitive name match. Ambiguous or unknown
 * tokens never spawn anything. If a valid runtime override is attached,
 * it is set on AgentMention.runtimeOverride.
 */
export function resolveMentionTokens(
  tokens: readonly string[],
  roster: readonly MentionRosterEntry[],
  excludeAgentId?: string | null,
): MentionResolution {
  const candidates = roster.filter((agent) => agent.id !== excludeAgentId && agent.status !== "archived");
  const mentions: AgentMention[] = [];
  const unresolved: string[] = [];
  const dropped: string[] = [];
  const invalid: string[] = [];
  const seenAgents = new Set<string>();
  const seenTokens = new Set<string>();
  for (const token of tokens) {
    const key = token.toLowerCase();
    if (seenTokens.has(key)) continue;
    seenTokens.add(key);

    const colonIndex = token.indexOf(":");
    let identity = token;
    let runtimeOverride: RuntimeTarget | null = null;
    let overrideError: string | null = null;

    if (colonIndex >= 0) {
      identity = token.slice(0, colonIndex);
      const suffix = token.slice(colonIndex + 1);
      const parts = suffix.split("/");
      const candidateRuntime = parts[0]?.toLowerCase();
      if (!RUNTIME_IDS.includes(candidateRuntime as any)) {
        // Not a recognized runtime id, treat as plain name without override
      } else if (parts.length > 3 || parts.some((p) => !p.trim())) {
        overrideError = `@${token} has invalid runtime override format (max 2 slash segments: :runtimeId[/providerId]/modelId)`;
      } else {
        let record: Record<string, unknown>;
        if (parts.length === 1) {
          record = { runtimeId: candidateRuntime };
        } else if (parts.length === 2) {
          record = { runtimeId: candidateRuntime, modelId: parts[1] };
        } else {
          record = { runtimeId: candidateRuntime, providerId: parts[1], modelId: parts[2] };
        }
        try {
          runtimeOverride = parseRuntimeDefaults(record);
        } catch (error) {
          overrideError = `@${token} had invalid runtime override: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    }

    const identityKey = identity.toLowerCase();
    const byId = candidates.find((agent) => agent.id === identity) ?? null;
    const byName = candidates.filter((agent) => agent.name.toLowerCase() === identityKey);
    const match = byId ?? (byName.length === 1 ? byName[0]! : null);
    if (!match) {
      unresolved.push(token);
      continue;
    }
    if (overrideError) {
      invalid.push(overrideError);
      continue;
    }
    if (seenAgents.has(match.id)) continue;
    if (mentions.length >= MENTION_LIMIT) {
      dropped.push(token);
      continue;
    }
    seenAgents.add(match.id);
    mentions.push({
      agentId: match.id,
      name: match.name,
      ...(runtimeOverride ? { runtimeOverride } : {}),
    });
  }
  return {
    mentions,
    unresolved,
    dropped,
    ...(invalid.length > 0 ? { invalid } : {}),
  };
}

export function parseMentions(
  text: string,
  roster: readonly MentionRosterEntry[],
  excludeAgentId?: string | null,
): MentionResolution {
  return resolveMentionTokens(extractMentionTokens(text), roster, excludeAgentId);
}
