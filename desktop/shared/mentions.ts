import type { AgentMention } from "./ipc.js";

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
}

const MENTION_PATTERN = /@([\p{L}\p{N}_.-]+)/gu;
const FENCE_PATTERN = /^\s*(`{3,}|~{3,})/;
const INLINE_CODE_PATTERN = /`+[^`\n]*`+/g;

/**
 * Raw `@token` texts found outside fenced code blocks and inline code spans.
 * Tokens are a conservative charset (letters, digits, `_`, `-`, `.`), so Agent
 * names with spaces must be mentioned through the composer chips, not typed.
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
      tokens.push(match[1]!);
    }
  }
  return tokens;
}

/**
 * Resolve tokens against the active roster, excluding the task owner. Exact id
 * wins; otherwise a unique case-insensitive name match. Ambiguous or unknown
 * tokens never spawn anything.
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
  const seenAgents = new Set<string>();
  const seenTokens = new Set<string>();
  for (const token of tokens) {
    const key = token.toLowerCase();
    if (seenTokens.has(key)) continue;
    seenTokens.add(key);
    const byId = candidates.find((agent) => agent.id === token) ?? null;
    const byName = candidates.filter((agent) => agent.name.toLowerCase() === key);
    const match = byId ?? (byName.length === 1 ? byName[0]! : null);
    if (!match) {
      unresolved.push(token);
      continue;
    }
    if (seenAgents.has(match.id)) continue;
    if (mentions.length >= MENTION_LIMIT) {
      dropped.push(token);
      continue;
    }
    seenAgents.add(match.id);
    mentions.push({ agentId: match.id, name: match.name });
  }
  return { mentions, unresolved, dropped };
}

export function parseMentions(
  text: string,
  roster: readonly MentionRosterEntry[],
  excludeAgentId?: string | null,
): MentionResolution {
  return resolveMentionTokens(extractMentionTokens(text), roster, excludeAgentId);
}
