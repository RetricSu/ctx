import { isAgentRunInProgress, type AgentRun, type RuntimeTarget } from "../../../shared/ipc.js";
import { runtimeDisplayName } from "../../../shared/runtime-labels.js";
import type { TaskTimelineItem } from "../task-timeline.js";

/** True when a status message is a provider/server reconnect notice, not a task-status chip. */
export function isReconnectStatus(message: string): boolean {
  return /Provider connection lost|Provider connection restored|Reconnecting in \d+s \(attempt \d+\/\d+\)|Reconnecting the provider channel/i.test(message);
}

/**
 * Determines whether the latest reconnect notice should still be rendered.
 * A reconnect chip is superseded (and hidden) if the run is no longer in
 * progress (e.g. failed, stopped, completed, idle) or if a later error event
 * occurred on the same run.
 */
export function shouldShowReconnectNotice(input: {
  run?: AgentRun | null;
  timeline: readonly TaskTimelineItem[];
  noticeId?: string | null;
  itemIndex?: number;
  runId?: string | null;
}): boolean {
  if (input.run && !isAgentRunInProgress(input.run.status)) return false;
  const itemIndex = input.itemIndex ?? (input.noticeId ? input.timeline.findIndex((item) => item.id === input.noticeId) : -1);
  const startIndex = itemIndex >= 0 ? itemIndex + 1 : 0;
  for (let i = startIndex; i < input.timeline.length; i++) {
    const candidate = input.timeline[i]!;
    if (candidate.kind === "run" && candidate.event.kind === "error") {
      const matchesError = !input.runId || Boolean(candidate.event.runId && candidate.event.runId === input.runId);
      if (matchesError) return false;
    }
  }
  return true;
}

export interface ReconnectStatusView {
  restored: boolean;
  delaySeconds: number | null;
  attempt: number | null;
  total: number | null;
  detail: string | null;
}

/** Human-readable destination for a reconnect notice, based on the run snapshot. */
export function reconnectTargetLabel(target: RuntimeTarget | null | undefined): string | null {
  if (!target) return null;
  const runtime = runtimeDisplayName(target.runtimeId);
  const providerId = target.model?.providerId?.trim();
  if (!providerId) return runtime;
  return `${reconnectProviderName(providerId)} via ${runtime}`;
}

function reconnectProviderName(providerId: string): string {
  const knownNames: Record<string, string> = {
    anthropic: "Anthropic",
    cursor: "Cursor",
    deepseek: "DeepSeek",
    gemini: "Gemini",
    github: "GitHub",
    "github-copilot": "GitHub Copilot",
    kimi: "Kimi",
    "kimi-coding": "Kimi Coding",
    moonshot: "Moonshot",
    openai: "OpenAI",
    openrouter: "OpenRouter",
    tokenapi: "Token API",
    xai: "xAI",
  };
  return knownNames[providerId.toLowerCase()]
    ?? providerId.replaceAll(/[-_]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

/** Pull countdown / attempt / reason out of the stored reconnect status line. */
export function parseReconnectStatus(message: string): ReconnectStatusView {
  const text = message.replace(/\s+/g, " ").trim();
  if (/Provider connection restored/i.test(text)) {
    return { restored: true, delaySeconds: null, attempt: null, total: null, detail: null };
  }

  const delayMatch = text.match(/Reconnecting in (\d+)s/i);
  const pairMatch = text.match(/\(attempt\s+(\d+)\s*\/\s*(\d+)\)/i);
  const soloMatch = pairMatch ? null : text.match(/\(attempt\s+(\d+)\)/i);
  const slashMatch = pairMatch ? null : text.match(/Reconnecting(?:\s+in\s+\d+s)?(?:\.\.\.|…)?[^\d]{0,24}(\d+)\s*\/\s*(\d+)/i);

  return {
    restored: false,
    delaySeconds: delayMatch ? Number(delayMatch[1]) : null,
    attempt: pairMatch ? Number(pairMatch[1]) : soloMatch ? Number(soloMatch[1]) : slashMatch ? Number(slashMatch[1]) : null,
    total: pairMatch ? Number(pairMatch[2]) : slashMatch ? Number(slashMatch[2]) : null,
    detail: cleanReconnectDetail(text),
  };
}

function cleanReconnectDetail(text: string): string | null {
  const detail = text
    .replace(/Provider connection lost\.?/ig, "")
    .replace(/Reconnecting the provider channel/ig, "")
    .replace(/Reconnecting in \d+s/ig, "")
    .replace(/\(attempt\s+\d+(?:\s*\/\s*\d+)?\)/ig, "")
    .replace(/\bReconnecting(?:\.\.\.|…)?/ig, "")
    .replace(/\b\d+\s*\/\s*\d+\b/, "")
    .replace(/[—–]+/g, " ")
    .replace(/[()]/g, " ")
    .replace(/^[.\s,:;–—…-]+/, "")
    .replace(/[.\s,:;–—…-]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return detail || null;
}
