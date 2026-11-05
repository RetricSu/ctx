import {
  taskFloorBand,
  taskRosterOwner,
  type AgentDefinition,
  type AgentRunStatus,
  type AgentSquad,
  type RosterOwner,
  type RuntimeTarget,
  type TaskFloorBand,
  type TaskRecord,
  type UsageBalance,
  type UsageConsumption,
  type UsageProfileSnapshot,
  type UsageProviderId,
  type UsageProviderSnapshot,
  type UsageSnapshot,
  type UsageWindow,
} from "../shared/ipc.js";
import {
  limitingUsageWindow,
  MODEL_ROUTING_FACTORS,
  MODEL_ROUTING_FACTORS_VERSION,
  routingFactorForTarget,
  usageProviderIdForTarget,
} from "./model-routing-factors.js";

export const LIST_TOOL_NAME_MAX = 40;
export const LIST_TOOL_TITLE_MAX = 72;

export type ListableAgent = Pick<AgentDefinition, "id" | "name" | "description" | "status" | "workspaceMode" | "accessCeiling" | "runtimeDefaults">;
export type ListableSquad = Pick<AgentSquad, "id" | "name" | "description" | "status" | "leaderAgentId" | "memberAgentIds">;
export type ListableTask = Pick<TaskRecord, "id" | "repoId" | "title" | "status" | "ownerAgentId" | "owner" | "createdAt"> &
  Partial<Pick<TaskRecord, "updatedAt" | "statusChangedAt">>;

const USAGE_TOOL_MESSAGE_MAX = 80;

export function formatAgentList(options: {
  agents: ListableAgent[];
  defaultOwner: RosterOwner;
  currentAgentId: string;
  query: string | null;
  includeArchived: boolean;
  limit: number;
}): string {
  const matched = options.agents.filter((agent) => {
    if (!options.includeArchived && agent.status !== "active") return false;
    return matchesQuery(options.query, [agent.id, agent.name, agent.description]);
  });
  const shown = matched.slice(0, options.limit);
  const header = formatListHeader({
    noun: "Agents",
    shown: shown.length,
    matched: matched.length,
    query: options.query,
    empty: options.includeArchived ? "No Agents." : "No active Agents.",
    suffix: ` · default ${options.defaultOwner.type}:${options.defaultOwner.id}`,
  });
  if (shown.length === 0) return header;
  const rows = shown.map((agent) => {
    const flags = [
      compactRuntime(agent.runtimeDefaults),
      agent.status === "archived" ? "archived" : null,
      options.defaultOwner.type === "agent" && options.defaultOwner.id === agent.id ? "default" : null,
      agent.id === options.currentAgentId ? "current" : null,
    ].filter(Boolean);
    return [
      agent.id,
      compactText(agent.name, LIST_TOOL_NAME_MAX),
      `${agent.workspaceMode === "read_write" ? "rw" : "ro"}/${agent.accessCeiling}`,
      ...flags,
    ].join("  ");
  });
  return [header, ...rows].join("\n");
}

export interface FormatInspectAgentOptions {
  agent: AgentDefinition;
  defaultOwner?: RosterOwner | null;
  currentAgentId?: string | null;
}

export function formatInspectAgent(
  optionsOrAgent: FormatInspectAgentOptions | AgentDefinition,
): string {
  const options = "agent" in optionsOrAgent && optionsOrAgent.agent
    ? (optionsOrAgent as FormatInspectAgentOptions)
    : { agent: optionsOrAgent as AgentDefinition };
  const { agent, defaultOwner, currentAgentId } = options;

  const flags = [
    defaultOwner?.type === "agent" && defaultOwner.id === agent.id ? "default" : null,
    currentAgentId && agent.id === currentAgentId ? "current" : null,
  ].filter(Boolean);

  const header = [
    agent.id,
    agent.name,
    agent.status,
    `${agent.workspaceMode === "read_write" ? "rw" : "ro"}/${agent.accessCeiling}`,
    ...flags,
  ].join("  ");

  const desc = agent.description.trim() || "-";
  const descBlock = desc.includes("\n") ? `Description:\n${desc}` : `Description: ${desc}`;

  const runtimeLines = formatInspectRuntimeDefaults(agent.runtimeDefaults);
  const continuityLine = `Learned collaboration: ${agent.continuityEnabled === false ? "disabled" : "enabled"}`;

  const instructions = agent.instructions.trim() || "-";
  const outputContract = agent.outputContract.trim() || "-";

  return [
    header,
    descBlock,
    runtimeLines,
    continuityLine,
    `Instructions:\n${instructions}`,
    `Output contract:\n${outputContract}`,
  ].join("\n\n");
}

function formatInspectRuntimeDefaults(target: RuntimeTarget | null): string {
  if (!target) {
    return [
      "Runtime defaults: inherit",
      "  runtimeId: inherit",
      "  profileId: -",
      "  providerId: -",
      "  modelId: -",
      "  reasoningEffort: -",
    ].join("\n");
  }
  return [
    "Runtime defaults:",
    `  runtimeId: ${target.runtimeId}`,
    `  profileId: ${target.profileId ?? "-"}`,
    `  providerId: ${target.model?.providerId ?? "-"}`,
    `  modelId: ${target.model?.modelId ?? "-"}`,
    `  reasoningEffort: ${target.reasoningEffort ?? "-"}`,
  ].join("\n");
}

export function formatSquadList(options: {
  squads: ListableSquad[];
  defaultOwner: RosterOwner;
  query: string | null;
  includeArchived: boolean;
  limit: number;
}): string {
  const matched = options.squads.filter((squad) => {
    if (!options.includeArchived && squad.status !== "active") return false;
    return matchesQuery(options.query, [squad.id, squad.name, squad.description, squad.leaderAgentId, ...squad.memberAgentIds]);
  });
  const shown = matched.slice(0, options.limit);
  const header = formatListHeader({
    noun: "Squads",
    shown: shown.length,
    matched: matched.length,
    query: options.query,
    empty: options.includeArchived ? "No squads." : "No active Squads.",
    suffix: ` · default ${options.defaultOwner.type}:${options.defaultOwner.id}`,
  });
  if (shown.length === 0) return header;
  const rows = shown.map((squad) => {
    const flags = [
      squad.status === "archived" ? "archived" : null,
      options.defaultOwner.type === "squad" && options.defaultOwner.id === squad.id ? "default" : null,
    ].filter(Boolean);
    return [
      squad.id,
      compactText(squad.name, LIST_TOOL_NAME_MAX),
      `leader=${squad.leaderAgentId}`,
      `members=${squad.memberAgentIds.join(",")}`,
      ...flags,
    ].join("  ");
  });
  return [header, ...rows].join("\n");
}

export function formatTaskList(options: {
  tasks: ListableTask[];
  currentTaskId: string;
  currentRepoId: string;
  query: string | null;
  includeFinished: boolean;
  limit: number;
}): string {
  const inProject = options.tasks.filter((task) => task.repoId === options.currentRepoId);
  const active = inProject.filter((task) => !isFinishedTaskStatus(task.status) && task.status !== "ready_to_run");
  const queued = inProject.filter((task) => task.status === "ready_to_run");
  const finished = inProject.filter((task) => isFinishedTaskStatus(task.status));
  const compareRecency = (left: ListableTask, right: ListableTask) => {
    const leftTime = left.updatedAt ?? left.statusChangedAt ?? left.createdAt ?? "";
    const rightTime = right.updatedAt ?? right.statusChangedAt ?? right.createdAt ?? "";
    if (!leftTime || !rightTime || leftTime === rightTime) return 0;
    return rightTime.localeCompare(leftTime);
  };
  active.sort(compareRecency);
  queued.sort(compareRecency);
  finished.sort(compareRecency);
  const ordered = options.includeFinished ? [...active, ...queued, ...finished] : [...active, ...queued];
  const matched = ordered.filter((task) => {
    const owner = taskRosterOwner(task);
    return matchesQuery(options.query, [task.id, task.title, task.status, owner.type, owner.id]);
  });
  const shown = matched.slice(0, options.limit);
  const header = formatListHeader({
    noun: "Tasks",
    shown: shown.length,
    matched: matched.length,
    query: options.query,
    empty: options.includeFinished ? "No tasks in this project." : "No open tasks in this project.",
    suffix: " in this project",
  });
  if (shown.length === 0) return header;
  const rows = shown.map((task) => {
    const owner = taskRosterOwner(task);
    return [
      task.id,
      task.status,
      `${owner.type}:${owner.id}`,
      compactText(task.title, LIST_TOOL_TITLE_MAX),
      ...(task.id === options.currentTaskId ? ["this"] : []),
    ].join("  ");
  });
  return [header, ...rows].join("\n");
}

export function formatInspectFloor(options: {
  tasks: Array<Pick<TaskRecord, "repoId" | "status">>;
  currentRepoId: string;
}): string {
  const counts: Record<TaskFloorBand, number> = {
    delivery: 0,
    unblock: 0,
    repair: 0,
    running: 0,
    queued: 0,
  };
  let open = 0;
  for (const task of options.tasks) {
    if (task.repoId !== options.currentRepoId) continue;
    const band = taskFloorBand(task.status);
    if (!band) continue;
    counts[band] += 1;
    open += 1;
  }
  if (open === 0) return "No open tasks in this project.";
  return [
    `Floor ${open} open in this project`,
    `delivery ${counts.delivery}  unblock ${counts.unblock}  repair ${counts.repair}  running ${counts.running}  queued ${counts.queued}`,
  ].join("\n");
}

export function formatInspectTask(options: {
  task: ListableTask;
  live: boolean;
  latestMainRun: { status: AgentRunStatus; issue: string | null } | null;
  now: string;
}): string {
  const owner = taskRosterOwner(options.task);
  const band = taskFloorBand(options.task.status);
  const rawIssue = options.latestMainRun?.issue?.trim() ?? "";
  const issue = rawIssue ? compactText(rawIssue, LIST_TOOL_TITLE_MAX) : null;
  return [
    options.task.id,
    options.task.status,
    `${owner.type}:${owner.id}`,
    compactText(options.task.title, LIST_TOOL_TITLE_MAX),
    `band=${band ?? "-"}`,
    options.live ? "live" : "not-live",
    `age=${compactAge(options.task.createdAt, options.now)}`,
    `main=${options.latestMainRun?.status ?? "-"}`,
    ...(issue ? [`issue=${issue}`] : []),
  ].join("  ");
}

export function formatUsageSnapshot(snapshot: UsageSnapshot, providerId: UsageProviderId | null = null): string {
  const providers = providerId
    ? snapshot.providers.filter((provider) => provider.id === providerId)
    : snapshot.providers;
  if (providers.length === 0) {
    return providerId ? `No matching provider: ${providerId}.` : "No usage providers.";
  }
  return providers.map(formatUsageProviderLine).join("\n");
}

export function formatAgentUsage(agent: AgentDefinition, snapshot: UsageSnapshot): string {
  const target = agent.runtimeDefaults;
  const usageProviderId = usageProviderIdForTarget(target);
  const provider = usageProviderId
    ? snapshot.providers.find((item) => item.id === usageProviderId) ?? null
    : null;
  const limiting = limitingUsageWindow(provider);
  const factor = routingFactorForTarget(target);
  return JSON.stringify({
    agentId: agent.id,
    agentName: agent.name,
    runtime: target
      ? {
          runtimeId: target.runtimeId,
          profileId: target.profileId,
          providerId: target.model?.providerId ?? null,
          modelId: target.model?.modelId ?? null,
          reasoningEffort: target.reasoningEffort,
          source: "agent-default",
        }
      : null,
    routingFactors: factor
      ? { intelligenceRank: factor.intelligenceRank, consumptionRank: factor.consumptionRank }
      : null,
    usage: provider
      ? {
          providerId: provider.id,
          scope: "shared-provider-account",
          status: provider.status,
          remainingPercent: limiting.remainingPercent,
          limitingWindow: limiting.limitingWindow,
          resetsAt: epochSecondsToIso(limiting.resetsAt),
          windows: provider.windows.map((window) => ({
            label: window.label,
            usedPercent: window.usedPercent,
            remainingPercent: window.usedPercent === null ? null : Math.max(0, Math.min(100, 100 - window.usedPercent)),
            resetsAt: epochSecondsToIso(window.resetsAt),
          })),
          balance: provider.balance,
          fetchedAt: provider.fetchedAt,
          stale: provider.stale === true,
          source: provider.source,
          confidence: provider.confidence,
          message: provider.message,
        }
      : null,
    note: target
      ? usageProviderId
        ? "Usage is shared provider-account capacity, not consumption attributable to this Agent."
        : "No usage provider mapping is defined for this Agent's model."
      : "This Agent inherits its runtime; no Agent-specific model can be inspected without task context.",
  }, null, 2);
}

export function formatModelRoutingFactors(snapshot: UsageSnapshot): string {
  const providers = new Map(snapshot.providers.map((provider) => [provider.id, provider]));
  return JSON.stringify({
    rankingVersion: MODEL_ROUTING_FACTORS_VERSION,
    rankMeaning: {
      intelligenceRank: "1 is strongest general intelligence",
      consumptionRank: "1 is slowest consumption / most economical",
    },
    fetchedAt: snapshot.fetchedAt,
    models: MODEL_ROUTING_FACTORS.map((factor) => {
      const provider = providers.get(factor.usageProviderId) ?? null;
      const limiting = limitingUsageWindow(provider);
      return {
        providerId: factor.providerId,
        modelId: factor.modelId,
        intelligenceRank: factor.intelligenceRank,
        consumptionRank: factor.consumptionRank,
        usageProviderId: factor.usageProviderId,
        usageStatus: provider?.status ?? "unsupported",
        remainingPercent: limiting.remainingPercent,
        limitingWindow: limiting.limitingWindow,
        resetsAt: epochSecondsToIso(limiting.resetsAt),
        stale: provider?.stale === true,
        usageFetchedAt: provider?.fetchedAt ?? null,
      };
    }),
  }, null, 2);
}

function epochSecondsToIso(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  return new Date(value * 1_000).toISOString();
}

function formatUsageProviderLine(provider: UsageProviderSnapshot): string {
  const parts = [
    provider.id,
    compactText(provider.label, LIST_TOOL_NAME_MAX),
    provider.status,
  ];
  if (provider.status !== "ready") {
    const message = compactText(provider.message, USAGE_TOOL_MESSAGE_MAX);
    if (message) parts.push(message);
    const profiles = compactUsageProfiles(provider.profiles);
    if (profiles) parts.push(profiles);
    if (provider.experimental) parts.push("experimental");
    return parts.join("  ");
  }
  if (provider.plan) parts.push(compactText(provider.plan, 24));
  const windows = provider.windows.map(compactUsageWindow).filter((item): item is string => item !== null);
  if (windows.length > 0) parts.push(windows.join(" "));
  const balance = compactUsageBalance(provider.balance);
  if (balance) parts.push(balance);
  const consumption = compactUsageConsumption(provider.consumption);
  if (consumption) parts.push(consumption);
  const profiles = compactUsageProfiles(provider.profiles);
  if (profiles) parts.push(profiles);
  if (provider.experimental) parts.push("experimental");
  return parts.join("  ");
}

function compactUsageWindow(window: UsageWindow): string | null {
  if (window.usedPercent === null) return null;
  const label = window.label.replace(/\s+window$/i, "").replace(/\s+/g, " ").trim() || window.id;
  return `${label}=${Math.round(window.usedPercent)}%`;
}

function compactUsageProfiles(profiles: UsageProfileSnapshot[] | undefined): string | null {
  if (!profiles || profiles.length === 0) return null;
  const entries = profiles.map((profile) => {
    const label = profile.label || "Default";
    const scope = profile.scope === "chatgpt" ? "chatgpt" : "api";
    const suffix = profile.status === "ready" ? "" : `:${profile.status}`;
    const provider = profile.providerName ? `(${compactText(profile.providerName, 24)})` : "";
    return `${label}=${scope}${suffix}${provider}`;
  });
  return `profiles ${entries.join("  ")}`;
}

function compactUsageBalance(balance: UsageBalance | null): string | null {
  if (!balance) return null;
  return `bal=${formatUsageAmount(balance.amount)} ${balance.currency}`;
}

function compactUsageConsumption(consumption: UsageConsumption | null): string | null {
  if (!consumption) return null;
  const amount = consumption.totalTokens !== null
    ? `${formatUsageTokenCount(consumption.totalTokens)}tok`
    : consumption.estimatedCost !== null
      ? `${formatUsageAmount(consumption.estimatedCost)}${consumption.currency ? ` ${consumption.currency}` : ""}`
      : null;
  if (!amount) return null;
  const period = consumption.periodLabel.replace(/\s+/g, " ").trim();
  return period ? `${amount}/${compactText(period, 24)}` : amount;
}

function formatUsageAmount(value: number): string {
  if (!Number.isFinite(value)) return "n/a";
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function formatUsageTokenCount(value: number): string {
  if (!Number.isFinite(value)) return "n/a";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

function formatListHeader(options: {
  noun: string;
  shown: number;
  matched: number;
  query: string | null;
  empty: string;
  suffix: string;
}): string {
  if (options.matched === 0) return options.query ? `No matching ${options.noun}.` : options.empty;
  const count = options.shown < options.matched
    ? `showing ${options.shown}/${options.matched}`
    : String(options.matched);
  const hint = options.shown < options.matched ? " · pass query or raise limit" : "";
  return `${options.noun} ${count}${options.suffix}${hint}`;
}

function matchesQuery(query: string | null, parts: Array<string | null | undefined>): boolean {
  if (!query) return true;
  const needle = query.toLocaleLowerCase();
  return parts.some((part) => part?.toLocaleLowerCase().includes(needle));
}

function compactText(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function compactAge(createdAt: string, now: string): string {
  const start = Date.parse(createdAt);
  const end = Date.parse(now);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "0s";
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function compactRuntime(target: RuntimeTarget | null): string | null {
  if (!target) return null;
  const bits = [target.runtimeId, target.profileId, target.model?.modelId, target.reasoningEffort].filter(Boolean);
  return bits.length > 0 ? `rt=${bits.join("/")}` : null;
}

function isFinishedTaskStatus(status: TaskRecord["status"]): boolean {
  return status === "accepted" || status === "abandoned";
}
