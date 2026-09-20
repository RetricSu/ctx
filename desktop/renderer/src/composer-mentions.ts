import type { AgentDefinition, AgentMention } from "../../shared/ipc.js";
import { MENTION_LIMIT } from "../../shared/mentions.js";

export interface MentionQuery {
  /** Index of the `@` in the textarea value. */
  start: number;
  /** Text typed after the `@` so far. */
  query: string;
}

const QUERY_PATTERN = /[\p{L}\p{N}_.-]*/uy;

/**
 * The `@token` being typed immediately before the caret, if any. `@` counts as
 * a token opener only at the start of the value or after whitespace, so email
 * addresses and code mentions do not open the menu.
 */
export function mentionQueryAt(value: string, caret: number): MentionQuery | null {
  const before = value.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1]!)) return null;
  QUERY_PATTERN.lastIndex = at + 1;
  const match = QUERY_PATTERN.exec(before);
  if (!match || match.index !== at + 1) return null;
  const query = match[0];
  if (at + 1 + query.length !== caret) return null;
  return { start: at, query };
}

/** Active roster Agents matching the query, excluding the owner and already-mentioned ids. */
export function filterMentionCandidates(
  agents: readonly AgentDefinition[],
  query: string,
  excludeIds: ReadonlySet<string>,
): AgentDefinition[] {
  const needle = query.trim().toLowerCase();
  return agents.filter((agent) => {
    if (agent.status !== "active" || excludeIds.has(agent.id)) return false;
    return !needle || agent.name.toLowerCase().includes(needle) || agent.id.toLowerCase().includes(needle);
  });
}

/** Remove the `@query` token from the textarea value after a mention was picked. */
export function stripMentionToken(value: string, token: MentionQuery, caret: number): string {
  QUERY_PATTERN.lastIndex = token.start + 1;
  const match = QUERY_PATTERN.exec(value);
  const tokenEnd = match && match.index === token.start + 1 ? token.start + 1 + match[0].length : caret;
  return `${value.slice(0, token.start)}${value.slice(Math.max(tokenEnd, caret))}`;
}

/** Toggle a structured mention chip, respecting the per-message cap. */
export function addMention(mentions: readonly AgentMention[], mention: AgentMention): AgentMention[] {
  if (mentions.some((entry) => entry.agentId === mention.agentId)) return [...mentions];
  if (mentions.length >= MENTION_LIMIT) return [...mentions];
  return [...mentions, mention];
}

export function removeMention(mentions: readonly AgentMention[], agentId: string): AgentMention[] {
  return mentions.filter((entry) => entry.agentId !== agentId);
}

export function updateMention(mentions: readonly AgentMention[], updated: AgentMention): AgentMention[] {
  return mentions.map((entry) => entry.agentId === updated.agentId ? updated : entry);
}
