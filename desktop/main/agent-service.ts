import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AgentContinuityEntry,
  AgentContinuityKind,
  AgentDefinition,
  AgentEditableFields,
  AgentPreferences,
  AgentSnapshot,
  AgentSquad,
  CreateAgentInput,
  CreateAgentContinuityInput,
  CreateSquadInput,
  ImageAttachmentMimeType,
  RosterOwner,
  RuntimeInventory,
  RuntimeTarget,
  SetAgentAvatarInput,
  SquadEditableFields,
  SquadSnapshot,
  TaskAccessMode,
  TaskRecord,
  UpdateAgentInput,
  UpdateAgentContinuityInput,
  UpdateSquadInput,
} from "../shared/ipc.js";
import { AGENT_AVATAR_MIME_TYPES, MAX_AGENT_AVATAR_BYTES, MANAGER_AGENT_ID } from "../shared/ipc.js";
import { defaultRuntimeTarget } from "./agent-runtime.js";
import { DesktopStateStore } from "./desktop-state-store.js";

export interface AgentServiceOptions {
  store: DesktopStateStore;
  now?: () => Date;
  idGenerator?: () => string;
}

export interface PreparedAgentRun {
  task: TaskRecord;
  agent: AgentDefinition;
  snapshot: AgentSnapshot;
  runtimeTarget: RuntimeTarget;
  effectiveAccessMode: TaskAccessMode;
}

export interface PrepareAgentRunInput {
  taskId: string;
  agentId: string;
  inventory: RuntimeInventory;
  runtimeOverride?: RuntimeTarget | null;
}

export interface PreparedDeskRun {
  repoId: string;
  cwd: string;
  baseHead: string;
  agent: AgentDefinition;
  snapshot: AgentSnapshot;
  runtimeTarget: RuntimeTarget;
  effectiveAccessMode: TaskAccessMode;
}

export interface PrepareDeskRunInput {
  repoId: string;
  inventory: RuntimeInventory;
  runtimeOverride?: RuntimeTarget | null;
}

export interface ContinuityCandidateDraft {
  kind: AgentContinuityKind;
  text: string;
}

export const MAX_RETAINED_CONTINUITY_ENTRIES = 12;
export const MAX_RETAINED_CONTINUITY_CHARS = 4_000;

export class AgentService {
  private readonly now: () => Date;
  private readonly idGenerator: () => string;

  constructor(
    private readonly store: DesktopStateStore,
    options: Omit<AgentServiceOptions, "store"> = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.idGenerator = options.idGenerator ?? (() => randomBytes(5).toString("hex"));
  }

  async listAgents(): Promise<AgentDefinition[]> {
    const agents = await this.store.readSection("agents");
    return Object.values(agents)
      .sort((left, right) => {
        if (left.status !== right.status) return left.status === "active" ? -1 : 1;
        return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
      });
  }

  async getPreferences(): Promise<AgentPreferences> {
    return this.store.readSection("preferences");
  }

  async listSquads(): Promise<AgentSquad[]> {
    const squads = await this.store.readSection("agentSquads");
    return Object.values(squads).sort((left, right) => {
      if (left.status !== right.status) return left.status === "active" ? -1 : 1;
      return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
    });
  }

  async createSquad(input: CreateSquadInput): Promise<AgentSquad> {
    return this.store.update((state) => {
      const fields = validateSquadFields(input, state.agents);
      let id = `squad_${this.idGenerator().replace(/[^a-zA-Z0-9_-]/g, "")}`;
      while (state.agentSquads[id]) id = `squad_${this.idGenerator().replace(/[^a-zA-Z0-9_-]/g, "")}`;
      const now = this.isoNow();
      const squad: AgentSquad = {
        id,
        ...fields,
        protocol: "leader_dispatch",
        status: "active",
        createdAt: now,
        updatedAt: now,
      };
      state.agentSquads[id] = squad;
      return structuredClone(squad);
    });
  }

  async updateSquad(input: UpdateSquadInput): Promise<AgentSquad> {
    return this.store.update((state) => {
      const current = state.agentSquads[input.id];
      if (!current) throw new Error(`Unknown squad: ${input.id}`);
      const fields = validateSquadFields(input, state.agents);
      const updated: AgentSquad = { ...current, ...fields, updatedAt: this.isoNow() };
      state.agentSquads[input.id] = updated;
      if (state.preferences.defaultOwner.type === "squad" && state.preferences.defaultOwner.id === updated.id) {
        state.preferences.defaultAgentId = updated.leaderAgentId;
      }
      return structuredClone(updated);
    });
  }

  async archiveSquad(squadId: string): Promise<AgentSquad> {
    return this.store.update((state) => {
      const current = state.agentSquads[squadId];
      if (!current) throw new Error(`Unknown squad: ${squadId}`);
      if (current.status === "archived") return structuredClone(current);
      const updated: AgentSquad = { ...current, status: "archived", updatedAt: this.isoNow() };
      state.agentSquads[squadId] = updated;
      if (state.preferences.defaultOwner.type === "squad" && state.preferences.defaultOwner.id === squadId) {
        const leader = state.agents[current.leaderAgentId];
        const fallback = leader?.status === "active"
          ? leader
          : Object.values(state.agents).find((agent) => agent.status === "active");
        if (!fallback) throw new Error("At least one active Agent must remain.");
        state.preferences.defaultOwner = { type: "agent", id: fallback.id };
        state.preferences.defaultAgentId = fallback.id;
      }
      return structuredClone(updated);
    });
  }

  async createAgent(input: CreateAgentInput): Promise<AgentDefinition> {
    const fields = validateAgentFields(input);
    return this.store.update((state) => {
      let id = `agent_${this.idGenerator().replace(/[^a-zA-Z0-9_-]/g, "")}`;
      while (state.agents[id]) id = `agent_${this.idGenerator().replace(/[^a-zA-Z0-9_-]/g, "")}`;
      const now = this.isoNow();
      const agent: AgentDefinition = {
        id,
        ...fields,
        avatar: null,
        status: "active",
        createdAt: now,
        updatedAt: now,
      };
      state.agents[id] = agent;
      return structuredClone(agent);
    });
  }

  async updateAgent(input: UpdateAgentInput): Promise<AgentDefinition> {
    const fields = validateAgentFields(input);
    return this.store.update((state) => {
      const current = state.agents[input.id];
      if (!current) throw new Error(`Unknown Agent: ${input.id}`);
      const updated: AgentDefinition = {
        ...current,
        ...fields,
        updatedAt: this.isoNow(),
      };
      state.agents[input.id] = updated;
      return structuredClone(updated);
    });
  }

  async archiveAgent(agentId: string): Promise<AgentDefinition> {
    return this.store.update((state) => {
      const current = state.agents[agentId];
      if (!current) throw new Error(`Unknown Agent: ${agentId}`);
      if (current.status === "archived") return structuredClone(current);
      const remaining = Object.values(state.agents)
        .filter((agent) => agent.status === "active" && agent.id !== agentId)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
      const replacement = remaining[0];
      if (!replacement) throw new Error("At least one active Agent must remain.");
      const updated: AgentDefinition = { ...current, status: "archived", updatedAt: this.isoNow() };
      state.agents[agentId] = updated;
      if (state.preferences.defaultAgentId === agentId) {
        state.preferences.defaultAgentId = replacement.id;
      }
      if (state.preferences.defaultOwner.type === "agent" && state.preferences.defaultOwner.id === agentId) {
        state.preferences.defaultOwner = { type: "agent", id: replacement.id };
      } else if (state.preferences.defaultOwner.type === "squad") {
        const squad = state.agentSquads[state.preferences.defaultOwner.id];
        if (!squad || squad.leaderAgentId === agentId || squad.status !== "active") {
          state.preferences.defaultOwner = { type: "agent", id: replacement.id };
          state.preferences.defaultAgentId = replacement.id;
        }
      }
      return structuredClone(updated);
    });
  }

  async setDefaultAgent(agentId: string): Promise<AgentPreferences> {
    return this.setDefaultOwner({ type: "agent", id: agentId });
  }

  async setDefaultOwner(owner: RosterOwner): Promise<AgentPreferences> {
    return this.store.update((state) => {
      if (owner.type === "agent") {
        const agent = state.agents[owner.id];
        if (!agent || agent.status !== "active") throw new Error(`Default Agent must be active: ${owner.id}`);
        state.preferences.defaultOwner = { type: "agent", id: owner.id };
        state.preferences.defaultAgentId = owner.id;
        return structuredClone(state.preferences);
      }
      const squad = assertSquadRunnable(state.agentSquads[owner.id], state.agents, owner.id);
      state.preferences.defaultOwner = { type: "squad", id: squad.id };
      state.preferences.defaultAgentId = squad.leaderAgentId;
      return structuredClone(state.preferences);
    });
  }

  async listContinuity(agentId: string): Promise<AgentContinuityEntry[]> {
    const state = await this.store.read();
    if (!state.agents[agentId]) throw new Error(`Unknown Agent: ${agentId}`);
    return Object.values(state.agentContinuity)
      .filter((entry) => entry.agentId === agentId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id))
      .map((entry) => ({
        ...structuredClone(entry),
        ...(entry.sourceTaskId && state.tasks[entry.sourceTaskId]?.title
          ? { sourceTaskTitle: state.tasks[entry.sourceTaskId]!.title }
          : {}),
      }));
  }

  async createContinuity(input: CreateAgentContinuityInput): Promise<AgentContinuityEntry> {
    const kind = validateContinuityKind(input.kind);
    const text = validateContinuityText(input.text);
    if (looksProjectSpecific(text)) {
      throw new Error("Project-specific facts belong in task artifacts or ctx candidates, not Agent continuity.");
    }
    return this.store.update((state) => {
      if (!state.agents[input.agentId]) throw new Error(`Unknown Agent: ${input.agentId}`);
      const normalizedKey = normalizeContinuityKey(text);
      const duplicate = Object.values(state.agentContinuity).some(
        (entry) => entry.agentId === input.agentId
          && entry.status === "retained"
          && normalizeContinuityKey(entry.text) === normalizedKey,
      );
      if (duplicate) throw new Error("This lesson is already retained for this Agent.");
      const now = this.isoNow();
      const id = this.uniqueId("continuity", state.agentContinuity);
      const entry: AgentContinuityEntry = {
        id,
        agentId: input.agentId,
        kind,
        text,
        sourceTaskId: null,
        sourceRunId: null,
        status: "retained",
        createdAt: now,
        decidedAt: now,
      };
      state.agentContinuity[id] = entry;
      return structuredClone(entry);
    });
  }

  async proposeContinuityCandidates(
    agentId: string,
    sourceTaskId: string,
    sourceRunId: string,
    drafts: ContinuityCandidateDraft[],
  ): Promise<AgentContinuityEntry[]> {
    return this.store.update((state) => {
      const agent = state.agents[agentId];
      if (!agent) throw new Error(`Unknown Agent: ${agentId}`);
      if (!state.tasks[sourceTaskId]) throw new Error(`Unknown task: ${sourceTaskId}`);
      const sourceRun = state.agentRuns[sourceRunId];
      if (!sourceRun || sourceRun.status !== "completed") {
        throw new Error("Continuity can only be proposed from a completed Agent Run.");
      }
      if (sourceRun.taskId !== sourceTaskId || sourceRun.agent.agentId !== agentId) {
        throw new Error("Continuity provenance does not match the source Agent Run.");
      }
      if (agent.continuityEnabled === false || sourceRun.agent.continuityEnabled === false) {
        return [];
      }
      const existing = new Set(Object.values(state.agentContinuity)
        .filter((entry) => entry.agentId === agentId)
        .map((entry) => normalizeContinuityKey(entry.text)));
      const now = this.isoNow();
      const created: AgentContinuityEntry[] = [];
      for (const draft of drafts.slice(0, 3)) {
        const kind = validateContinuityKind(draft.kind);
        const text = validateContinuityText(draft.text);
        const key = normalizeContinuityKey(text);
        if (looksProjectSpecific(text) || existing.has(key)) continue;
        const id = this.uniqueId("continuity", state.agentContinuity);
        const entry: AgentContinuityEntry = {
          id,
          agentId,
          kind,
          text,
          sourceTaskId,
          sourceRunId,
          status: "candidate",
          createdAt: now,
          decidedAt: null,
        };
        state.agentContinuity[id] = entry;
        existing.add(key);
        created.push(structuredClone(entry));
      }
      return created;
    });
  }

  async dismissContinuityCandidates(agentId: string): Promise<number> {
    return this.store.update((state) => {
      if (!state.agents[agentId]) throw new Error(`Unknown Agent: ${agentId}`);
      const now = this.isoNow();
      let dismissed = 0;
      for (const [id, entry] of Object.entries(state.agentContinuity)) {
        if (entry.agentId === agentId && entry.status === "candidate") {
          state.agentContinuity[id] = { ...entry, status: "dismissed", decidedAt: now };
          dismissed += 1;
        }
      }
      return dismissed;
    });
  }

  async retainContinuity(id: string): Promise<AgentContinuityEntry> {
    return this.decideContinuity(id, "retained");
  }

  async dismissContinuity(id: string): Promise<AgentContinuityEntry> {
    return this.decideContinuity(id, "dismissed");
  }

  async updateContinuity(input: UpdateAgentContinuityInput): Promise<AgentContinuityEntry> {
    const text = validateContinuityText(input.text);
    if (looksProjectSpecific(text)) {
      throw new Error("Project-specific facts belong in task artifacts or ctx candidates, not Agent continuity.");
    }
    return this.store.update((state) => {
      const entry = state.agentContinuity[input.id];
      if (!entry) throw new Error(`Unknown Agent continuity entry: ${input.id}`);
      if (entry.status !== "retained") throw new Error("Only retained Agent continuity can be edited.");
      const updated = { ...entry, text };
      state.agentContinuity[input.id] = updated;
      return structuredClone(updated);
    });
  }

  async prepareAgentRun(input: PrepareAgentRunInput): Promise<PreparedAgentRun> {
    const state = await this.store.read();
    const task = state.tasks[input.taskId];
    if (!task) throw new Error(`Unknown task: ${input.taskId}`);
    const agent = state.agents[input.agentId];
    if (!agent || agent.status !== "active") throw new Error(`Agent must be active: ${input.agentId}`);
    const runtimeTarget = resolveRuntimeTarget({
      task,
      agent,
      workspaceDefault: defaultRuntimeTarget(),
      workflowOverride: input.runtimeOverride ?? null,
    }, input.inventory);
    const continuity = agent.continuityEnabled === false
      ? []
      : boundedRetainedContinuity(Object.values(state.agentContinuity), agent.id);
    const snapshot = snapshotAgent(agent, this.isoNow(), continuity);
    return {
      task: structuredClone(task),
      agent: structuredClone(agent),
      snapshot,
      runtimeTarget,
      effectiveAccessMode: intersectAccessModes(task.accessMode ?? "ask", snapshot.accessCeiling),
    };
  }

  async prepareTaskRun(taskId: string, inventory: RuntimeInventory): Promise<PreparedAgentRun> {
    return this.store.update((state) => {
      const task = state.tasks[taskId];
      if (!task) throw new Error(`Unknown task: ${taskId}`);
      const agent = state.agents[task.ownerAgentId];
      if (!agent) throw new Error(`Task references an unknown Agent: ${task.ownerAgentId}`);
      if (agent.status !== "active") {
        throw new Error(`Agent ${agent.name} is archived. Choose an active Agent for a new task.`);
      }
      const runtimeTarget = resolveRuntimeTarget({
        task,
        agent,
        workspaceDefault: defaultRuntimeTarget(),
      }, inventory);
      const continuity = agent.continuityEnabled === false
        ? []
        : boundedRetainedContinuity(Object.values(state.agentContinuity), agent.id);
      const snapshot = task.agentSnapshot ?? snapshotAgent(agent, this.isoNow(), continuity);
      const effectiveAccessMode = intersectAccessModes(task.accessMode ?? "ask", snapshot.accessCeiling);
      const isSquadTask = task.owner?.type === "squad";
      const runtimeSelection: TaskRecord["runtimeSelection"] = isSquadTask && task.runtimeSelection.mode === "override"
        ? { mode: "inherit", target: null }
        : task.runtimeSelection;
      const updatedTask: TaskRecord = {
        ...task,
        runtimeSelection,
        runtimeTarget,
        agentSnapshot: snapshot,
        updatedAt: this.isoNow(),
      };
      state.tasks[taskId] = updatedTask;
      return {
        task: structuredClone(updatedTask),
        agent: structuredClone(agent),
        snapshot: structuredClone(snapshot),
        runtimeTarget: structuredClone(runtimeTarget),
        effectiveAccessMode,
      };
    });
  }

  async prepareDeskRun(input: PrepareDeskRunInput): Promise<PreparedDeskRun> {
    const state = await this.store.read();
    const repo = state.repos[input.repoId];
    if (!repo) throw new Error(`Unknown repository: ${input.repoId}`);
    const agent = state.agents[MANAGER_AGENT_ID];
    if (!agent || agent.status !== "active") throw new Error("Manager must be active.");
    const runtimeTarget = resolveInventoryRuntimeTarget(
      input.runtimeOverride ?? agent.runtimeDefaults ?? defaultRuntimeTarget(),
      input.inventory,
    );
    const continuity = agent.continuityEnabled === false
      ? []
      : boundedRetainedContinuity(Object.values(state.agentContinuity), agent.id);
    const snapshot = snapshotAgent(agent, this.isoNow(), continuity);
    return {
      repoId: input.repoId,
      cwd: repo.repoRoot,
      baseHead: repo.lastPreflight.head ?? "",
      agent: structuredClone(agent),
      snapshot,
      runtimeTarget,
      effectiveAccessMode: intersectAccessModes("auto", snapshot.accessCeiling),
    };
  }

  async setAgentAvatar(input: SetAgentAvatarInput): Promise<AgentDefinition> {
    const { agentId, mimeType, data } = input;
    const normalizedMime = validateAvatarMimeType(mimeType);
    if (!(data instanceof Uint8Array) || data.byteLength === 0) {
      throw new Error("Agent avatar bytes are required.");
    }
    if (data.byteLength > MAX_AGENT_AVATAR_BYTES) {
      throw new Error(`Agent avatar must be ${Math.floor(MAX_AGENT_AVATAR_BYTES / (1024 * 1024))} MiB or smaller.`);
    }
    if (!avatarMagicMatches(data, normalizedMime)) {
      throw new Error("Agent avatar bytes do not match the declared image type.");
    }
    const storageId = createHash("sha256").update(data).digest("hex");
    const filePath = agentAvatarPath(this.store.stateRoot, storageId);
    return this.store.update(async (state) => {
      const agent = state.agents[agentId];
      if (!agent) throw new Error(`Unknown Agent: ${agentId}`);
      await mkdir(path.dirname(filePath), { recursive: true });
      try {
        await writeFile(filePath, data, { flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const updated: AgentDefinition = {
        ...agent,
        avatar: { storageId, mimeType: normalizedMime },
        updatedAt: this.isoNow(),
      };
      state.agents[agentId] = updated;
      return structuredClone(updated);
    });
  }

  async clearAgentAvatar(agentId: string): Promise<AgentDefinition> {
    return this.store.update((state) => {
      const agent = state.agents[agentId];
      if (!agent) throw new Error(`Unknown Agent: ${agentId}`);
      const updated: AgentDefinition = { ...agent, avatar: null, updatedAt: this.isoNow() };
      state.agents[agentId] = updated;
      return structuredClone(updated);
    });
  }

  /** Reads stored avatar bytes; missing or unreadable files read as null so the UI falls back to the glyph mark. */
  async readAgentAvatar(storageId: string): Promise<Uint8Array | null> {
    if (!/^[0-9a-f]{64}$/.test(storageId)) {
      throw new Error("Agent avatar storage id has an invalid format.");
    }
    const filePath = agentAvatarPath(this.store.stateRoot, storageId);
    try {
      const info = await stat(filePath);
      if (!info.isFile() || info.size === 0 || info.size > MAX_AGENT_AVATAR_BYTES) return null;
      return new Uint8Array(await readFile(filePath));
    } catch {
      return null;
    }
  }

  private isoNow(): string {
    return this.now().toISOString();
  }

  private uniqueId(prefix: string, records: Record<string, unknown>): string {
    let id = `${prefix}_${this.idGenerator().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    while (records[id]) id = `${prefix}_${this.idGenerator().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    return id;
  }

  private decideContinuity(id: string, status: "retained" | "dismissed"): Promise<AgentContinuityEntry> {
    return this.store.update((state) => {
      const entry = state.agentContinuity[id];
      if (!entry) throw new Error(`Unknown Agent continuity entry: ${id}`);
      if (entry.status === "dismissed" || (status === "retained" && entry.status !== "candidate")) {
        throw new Error(`Agent continuity is already ${entry.status}.`);
      }
      const updated: AgentContinuityEntry = {
        ...entry,
        status,
        decidedAt: this.isoNow(),
      };
      state.agentContinuity[id] = updated;
      return structuredClone(updated);
    });
  }
}

export function snapshotSquad(
  squad: AgentSquad,
  agents: Record<string, AgentDefinition>,
  capturedAt: string,
): SquadSnapshot {
  return {
    squadId: squad.id,
    name: squad.name,
    leaderAgentId: squad.leaderAgentId,
    protocol: squad.protocol,
    capturedAt,
    members: squad.memberAgentIds.map((agentId) => {
      const agent = agents[agentId];
      if (!agent) throw new Error(`Squad ${squad.name} references an unknown Agent.`);
      return { agentId: agent.id, name: agent.name, workspaceMode: agent.workspaceMode };
    }),
  };
}

export function snapshotAgent(
  agent: AgentDefinition,
  capturedAt: string,
  continuity: AgentSnapshot["continuity"] = [],
): AgentSnapshot {
  const continuityEnabled = agent.continuityEnabled !== false;
  return {
    agentId: agent.id,
    name: agent.name,
    instructions: agent.instructions,
    outputContract: agent.outputContract,
    workspaceMode: agent.workspaceMode,
    accessCeiling: agent.accessCeiling,
    continuity: continuityEnabled ? continuity.map((entry) => ({ ...entry })) : [],
    ...(agent.continuityEnabled === false ? { continuityEnabled: false } : {}),
    capturedAt,
  };
}

export function resolveRuntimeTarget(
  input: {
    task: TaskRecord;
    agent: AgentDefinition;
    workspaceDefault: RuntimeTarget;
    workflowOverride?: RuntimeTarget | null;
  },
  inventory: RuntimeInventory,
): RuntimeTarget {
  // A squad task cannot override runtime: members use their own Agent default,
  // and the leader uses the leader's Agent default (unless a workflow override
  // like side chat is explicitly passed). An Agent-owned task that teamed up
  // ad hoc keeps its own runtime selection for the leader, while invited
  // members still inherit their own Agent defaults.
  const isSquadTask = input.task.owner?.type === "squad";
  const teamedMemberInheritsAgentDefault = (isSquadTask || input.task.squadSnapshot != null)
    && input.agent.id !== input.task.ownerAgentId;
  const target = input.workflowOverride
    ?? (teamedMemberInheritsAgentDefault
      ? input.agent.runtimeDefaults ?? input.workspaceDefault
      : (!isSquadTask && input.task.runtimeSelection.mode === "override")
        ? input.task.runtimeSelection.target
        : (isSquadTask ? input.agent.runtimeDefaults ?? input.workspaceDefault : input.task.runtimeTarget ?? input.agent.runtimeDefaults ?? input.workspaceDefault));
  if (!target) throw new Error("Task runtime override is missing a target.");
  return resolveInventoryRuntimeTarget(target, inventory);
}

export function resolveInventoryRuntimeTarget(target: RuntimeTarget, inventory: RuntimeInventory): RuntimeTarget {
  const runtime = inventory.runtimes.find((candidate) => candidate.id === target.runtimeId);
  if (!runtime) throw new Error(`Runtime ${target.runtimeId} is not available in the current inventory.`);
  if (!runtime.compatible) {
    throw new Error(runtime.issue ?? `Runtime ${runtime.label} is incompatible with this task.`);
  }
  if (target.profileId !== null && !runtime.profiles.some((profile) => profile.id === target.profileId)) {
    throw new Error(`Runtime profile ${target.profileId} is unavailable for ${runtime.label}.`);
  }
  return structuredClone(target);
}

export function boundedRetainedContinuity(
  entries: AgentContinuityEntry[],
  agentId: string,
): AgentSnapshot["continuity"] {
  const output: AgentSnapshot["continuity"] = [];
  let chars = 0;
  const retained = entries
    .filter((entry) => entry.agentId === agentId && entry.status === "retained")
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id));
  for (const entry of retained) {
    if (output.length >= MAX_RETAINED_CONTINUITY_ENTRIES) break;
    const remaining = MAX_RETAINED_CONTINUITY_CHARS - chars;
    if (remaining <= 0) break;
    const text = entry.text.slice(0, remaining);
    output.push({ id: entry.id, kind: entry.kind, text });
    chars += text.length;
  }
  return output;
}

export function intersectAccessModes(taskMode: TaskAccessMode, ceiling: TaskAccessMode): TaskAccessMode {
  const order: TaskAccessMode[] = ["ask", "auto", "full"];
  return order[Math.min(order.indexOf(taskMode), order.indexOf(ceiling))] ?? "ask";
}

function validateAvatarMimeType(value: ImageAttachmentMimeType): ImageAttachmentMimeType {
  if (!AGENT_AVATAR_MIME_TYPES.includes(value)) {
    throw new Error("Agent avatar mime type is not supported.");
  }
  return value;
}

/** Matches the declared type against the container magic bytes of the stored avatar. */
export function avatarMagicMatches(data: Uint8Array, mimeType: ImageAttachmentMimeType): boolean {
  const beginsWith = (bytes: number[]): boolean => bytes.every((byte, index) => data[index] === byte);
  switch (mimeType) {
    case "image/png":
      return data.length >= 8 && beginsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return data.length >= 3 && beginsWith([0xff, 0xd8, 0xff]);
    case "image/webp":
      return data.length >= 12
        && beginsWith([0x52, 0x49, 0x46, 0x46])
        && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50;
    case "image/gif":
      return data.length >= 6
        && beginsWith([0x47, 0x49, 0x46, 0x38])
        && (data[4] === 0x37 || data[4] === 0x39)
        && data[5] === 0x61;
  }
}

export function agentAvatarPath(stateRoot: string, storageId: string): string {
  if (!/^[0-9a-f]{64}$/.test(storageId)) {
    throw new Error("Agent avatar storage id has an invalid format.");
  }
  return path.join(stateRoot, "agent-avatars", storageId);
}

function validateAgentFields(input: AgentEditableFields): AgentEditableFields {
  const name = boundedText(input.name, "Agent name", 80, true);
  const description = boundedText(input.description, "Agent description", 600, false);
  const instructions = boundedText(input.instructions, "Agent instructions", 12_000, true);
  const outputContract = boundedText(input.outputContract, "Agent output contract", 4_000, true);
  const icon = boundedText(input.icon, "Agent icon", 40, true);
  if (!/^[a-zA-Z0-9_-]+$/.test(icon)) throw new Error("Agent icon has an invalid format.");
  if (!/^#[0-9a-fA-F]{6}$/.test(input.color)) throw new Error("Agent color must be a six-digit hex color.");
  if (input.workspaceMode !== "read_only" && input.workspaceMode !== "read_write") {
    throw new Error("Agent workspace mode is invalid.");
  }
  if (!["ask", "auto", "full"].includes(input.accessCeiling)) throw new Error("Agent access ceiling is invalid.");
  if (input.continuityEnabled !== undefined && typeof input.continuityEnabled !== "boolean") {
    throw new Error("Agent continuityEnabled must be a boolean.");
  }
  return {
    name,
    description,
    instructions,
    outputContract,
    icon,
    color: input.color.toLowerCase(),
    workspaceMode: input.workspaceMode,
    accessCeiling: input.accessCeiling,
    runtimeDefaults: input.runtimeDefaults ? structuredClone(input.runtimeDefaults) : null,
    ...(input.continuityEnabled === undefined ? {} : { continuityEnabled: input.continuityEnabled }),
  };
}

function boundedText(value: string, label: string, limit: number, required: boolean): string {
  if (typeof value !== "string") throw new Error(`${label} must be text.`);
  const normalized = value.trim();
  if (required && !normalized) throw new Error(`${label} is required.`);
  if (normalized.length > limit) throw new Error(`${label} exceeds ${limit} characters.`);
  return normalized;
}

function validateContinuityKind(value: AgentContinuityKind): AgentContinuityKind {
  if (!["collaboration_preference", "working_pattern", "role_lesson"].includes(value)) {
    throw new Error("Agent continuity kind is invalid.");
  }
  return value;
}

function validateContinuityText(value: string): string {
  return boundedText(value, "Agent continuity", 600, true);
}

function validateSquadFields(input: SquadEditableFields, agents: Record<string, AgentDefinition>): Omit<AgentSquad, "id" | "status" | "protocol" | "createdAt" | "updatedAt"> {
  const name = boundedText(input.name, "Squad name", 80, true);
  const description = boundedText(input.description, "Squad description", 600, false);
  const icon = boundedText(input.icon, "Squad icon", 40, true);
  if (!/^[a-zA-Z0-9_-]+$/.test(icon)) throw new Error("Squad icon has an invalid format.");
  if (!/^#[0-9a-fA-F]{6}$/.test(input.color)) throw new Error("Squad color must be a six-digit hex color.");
  const memberAgentIds = uniqueIds(input.memberAgentIds, "Squad members");
  if (memberAgentIds.length < 2) throw new Error("A squad needs at least two Agents.");
  const leaderAgentId = boundedText(input.leaderAgentId, "Squad leader", 80, true);
  if (!memberAgentIds.includes(leaderAgentId)) throw new Error("The squad leader must be a member.");
  for (const memberId of memberAgentIds) {
    const member = agents[memberId];
    if (!member) throw new Error(`Unknown Agent: ${memberId}`);
    if (member.status !== "active") throw new Error(`Squad members must be active: ${member.name}`);
  }
  return {
    name,
    description,
    icon,
    color: input.color.toLowerCase(),
    leaderAgentId,
    memberAgentIds,
  };
}

export function assertSquadRunnable(
  squad: AgentSquad | undefined,
  agents: Record<string, AgentDefinition>,
  squadId: string,
): AgentSquad {
  if (!squad || squad.status !== "active") throw new Error(`Squad must be active: ${squadId}`);
  const leader = agents[squad.leaderAgentId];
  if (!leader || leader.status !== "active") throw new Error(`Squad ${squad.name} needs an active leader.`);
  for (const memberId of squad.memberAgentIds) {
    const member = agents[memberId];
    if (!member || member.status !== "active") {
      throw new Error(`Squad ${squad.name} has an inactive member. Repair the squad before using it.`);
    }
  }
  return squad;
}

function uniqueIds(values: string[], label: string): string[] {
  if (!Array.isArray(values) || values.some((value) => typeof value !== "string" || !value.trim())) {
    throw new Error(`${label} must be a list of Agent ids.`);
  }
  const ids = values.map((value) => value.trim());
  if (new Set(ids).size !== ids.length) throw new Error(`${label} cannot contain duplicates.`);
  return ids;
}

function normalizeContinuityKey(text: string): string {
  return text
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.。!！;；]+$/u, "")
    .trim();
}

function looksProjectSpecific(text: string): boolean {
  return /(?:^|[\s(`"'])(?:~\/|\/(?:Users|home|var|tmp)\/|\.ctx\/|ctx\/task-|src\/|desktop\/|docs\/|package\.json\b|Cargo\.toml\b|tsconfig[\w.-]*\.json\b|[\w.-]+\.(?:ts|tsx|js|mjs|cjs|json|md|py|rs|toml|ya?ml|sh|css|html|swift|go|mm?)\b)/i.test(text)
    || /\b(?:this|the)\s+(?:repository|repo|project|codebase)\b/i.test(text)
    || /\bctx\s+(?:claim|context|impact)\b/i.test(text);
}
