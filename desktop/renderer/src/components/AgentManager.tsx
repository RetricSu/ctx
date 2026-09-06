import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Archive, Check, Plus, Search, Trash2, X } from "lucide-react";
import type {
  AgentContinuityEntry,
  AgentDefinition,
  AgentEditableFields,
  AgentSquad,
  CreateSquadInput,
  ImageAttachmentMimeType,
  RosterOwner,
  RuntimeInventory,
  RuntimeTarget,
  SquadEditableFields,
  TaskAccessMode,
  UpdateSquadInput,
} from "../../../shared/ipc.js";
import { MAX_AGENT_AVATAR_BYTES, rosterOwnersEqual } from "../../../shared/ipc.js";
import { RuntimeTargetFields, useRuntimeModelCatalog } from "./RuntimeTargetPicker.js";
import { AgentAvatarMark, type AgentMarkSource } from "./agent-glyphs.js";
import { imageMimeTypeForFile } from "../composer-files.js";

interface AgentManagerProps {
  open: boolean;
  agents: AgentDefinition[];
  defaultAgentId: string | null;
  repoId: string | null;
  runtimeInventory: RuntimeInventory | null;
  onClose(): void;
  onCreate(input: AgentEditableFields): Promise<void>;
  onUpdate(input: AgentDefinition): Promise<void>;
  onArchive(agentId: string): Promise<void>;
  onSetDefault(agentId: string): Promise<void>;
  onSetAvatar?(agentId: string, input: { mimeType: ImageAttachmentMimeType; data: Uint8Array }): Promise<void>;
  onClearAvatar?(agentId: string): Promise<void>;
  squads?: AgentSquad[];
  defaultOwner?: RosterOwner | null;
  onCreateSquad?(input: CreateSquadInput): Promise<void>;
  onUpdateSquad?(input: UpdateSquadInput): Promise<void>;
  onArchiveSquad?(squadId: string): Promise<void>;
  onSetDefaultOwner?(owner: RosterOwner): Promise<void>;
  startOn?: { kind: "agent" | "squad"; id: string | null };
}

const EMPTY_SQUAD: SquadEditableFields = {
  name: "",
  description: "",
  icon: "sparkles",
  color: "#27856f",
  leaderAgentId: "",
  memberAgentIds: [],
};

const EMPTY_AGENT: AgentEditableFields = {
  name: "",
  description: "",
  instructions: "Inspect current evidence and complete the assigned responsibility carefully.",
  outputContract: "Return the result, evidence inspected, checks performed, and unresolved risks.",
  icon: "sparkles",
  color: "#5b6ee1",
  workspaceMode: "read_write",
  accessCeiling: "ask",
  runtimeDefaults: null,
};

export function AgentManager(props: AgentManagerProps): ReactElement | null {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedKind, setSelectedKind] = useState<"agent" | "squad">("agent");
  const [draft, setDraft] = useState<AgentEditableFields>(EMPTY_AGENT);
  const [squadDraft, setSquadDraft] = useState<SquadEditableFields>(EMPTY_SQUAD);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [continuity, setContinuity] = useState<AgentContinuityEntry[]>([]);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const squads = props.squads ?? [];
  const selected = selectedKind === "agent" ? props.agents.find((agent) => agent.id === selectedId) ?? null : null;
  const selectedSquad = selectedKind === "squad" ? squads.find((squad) => squad.id === selectedId) ?? null : null;
  const defaultOwner = props.defaultOwner ?? (props.defaultAgentId ? { type: "agent" as const, id: props.defaultAgentId } : null);
  const rosterAgents = sortArchivedLast(props.agents).filter((agent) => matchesRosterQuery(query, agent.name, agent.description, agent.workspaceMode));
  const rosterSquads = sortArchivedLast(squads).filter((squad) => matchesRosterQuery(query, squad.name, squad.description));
  const showSquads = Boolean(props.onCreateSquad) || squads.length > 0;
  const creatingAgent = selectedKind === "agent" && selectedId === null;
  const creatingSquad = selectedKind === "squad" && selectedId === null;
  const filtering = query.trim().length > 0;
  const noMatches = filtering && rosterAgents.length === 0 && (!showSquads || rosterSquads.length === 0);
  const availableSquadAgents = props.agents.filter((agent) => agent.status === "active" && !squadDraft.memberAgentIds.includes(agent.id));

  useEffect(() => {
    if (!props.open) return;
    setIssue(null);
    setQuery("");
    if (props.startOn?.kind === "squad") {
      const squad = (props.squads ?? []).find((item) => item.id === props.startOn?.id) ?? null;
      setSelectedKind("squad");
      setSelectedId(squad?.id ?? null);
      setSquadDraft(squad ? editableSquad(squad) : EMPTY_SQUAD);
      setDraft(EMPTY_AGENT);
      return;
    }
    const next = props.agents.find((agent) => agent.id === selectedId) ?? props.agents[0] ?? null;
    setSelectedKind("agent");
    setSelectedId(next?.id ?? null);
    setDraft(next ? editable(next) : EMPTY_AGENT);
    setSquadDraft(EMPTY_SQUAD);
  }, [props.open]);

  useEffect(() => {
    if (!props.open || !selectedId || selectedKind !== "agent") {
      setContinuity([]);
      return;
    }
    let cancelled = false;
    void window.ctxDesktop?.listAgentContinuity(selectedId).then((entries) => {
      if (!cancelled) setContinuity(entries);
    }).catch((error) => {
      if (!cancelled) setIssue(error instanceof Error ? error.message : String(error));
    });
    return () => { cancelled = true; };
  }, [props.open, selectedId, selectedKind]);

  if (!props.open) return null;

  const choose = (agent: AgentDefinition | null) => {
    setSelectedKind("agent");
    setSelectedId(agent?.id ?? null);
    setDraft(agent ? editable(agent) : EMPTY_AGENT);
    setSquadDraft(EMPTY_SQUAD);
    setIssue(null);
  };

  const chooseSquad = (squad: AgentSquad | null) => {
    setSelectedKind("squad");
    setSelectedId(squad?.id ?? null);
    setSquadDraft(squad ? editableSquad(squad) : EMPTY_SQUAD);
    setIssue(null);
  };

  const act = async (operation: () => Promise<void>) => {
    setBusy(true);
    setIssue(null);
    try {
      await operation();
    } catch (error) {
      setIssue(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="agent-manager-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}>
      <section className="agent-manager" role="dialog" aria-modal="true" aria-label="Manage personal Agents">
        <header>
          <div><small>Personal team</small><h2>Agents</h2></div>
          <button className="icon-button" type="button" onClick={props.onClose} aria-label="Close Agent manager"><X size={18} /></button>
        </header>
        <div className="agent-manager-body">
          <aside className="agent-roster-list">
            <label className="agent-roster-search">
              <Search size={15} />
              <input type="search" value={query} placeholder="Search" aria-label="Search" onChange={(event) => setQuery(event.target.value)} />
            </label>
            <div className="agent-roster-groups">
            <section className="agent-roster-section">
              <header className="agent-roster-heading">
                <span>Agents</span>
                <button className={`icon-button compact${creatingAgent ? " is-selected" : ""}`} type="button" aria-label="New Agent" onClick={() => choose(null)}><Plus size={14} /></button>
              </header>
              {!filtering && rosterAgents.length === 0 ? <p className="agent-roster-empty">No agents yet</p> : null}
              {rosterAgents.map((agent) => (
                <RosterItem
                  key={agent.id}
                  agent={agent}
                  name={agent.name}
                  meta={agent.status === "archived" ? "Archived" : formatWorkspaceMode(agent.workspaceMode)}
                  selected={selectedKind === "agent" && agent.id === selectedId}
                  archived={agent.status === "archived"}
                  isDefault={rosterOwnersEqual(defaultOwner, { type: "agent", id: agent.id })}
                  onClick={() => choose(agent)}
                />
              ))}
            </section>
            {showSquads ? (
              <section className="agent-roster-section">
                <header className="agent-roster-heading">
                  <span>Squads</span>
                  {props.onCreateSquad ? <button className={`icon-button compact${creatingSquad ? " is-selected" : ""}`} type="button" aria-label="New Squad" onClick={() => chooseSquad(null)}><Plus size={14} /></button> : null}
                </header>
                {rosterSquads.map((squad) => (
                  <RosterItem
                    key={squad.id}
                    name={squad.name}
                    meta={squad.status === "archived" ? "Archived" : `${squad.memberAgentIds.length} member${squad.memberAgentIds.length === 1 ? "" : "s"}`}
                    selected={selectedKind === "squad" && squad.id === selectedId}
                    archived={squad.status === "archived"}
                    isDefault={rosterOwnersEqual(defaultOwner, { type: "squad", id: squad.id })}
                    onClick={() => chooseSquad(squad)}
                  />
                ))}
              </section>
            ) : null}
            {noMatches ? <p className="agent-roster-empty">No matches</p> : null}
            </div>
          </aside>

          <form className="agent-editor" onSubmit={(event) => {
            event.preventDefault();
            void act(async () => {
              if (selectedKind === "squad") {
                if (!props.onCreateSquad || !props.onUpdateSquad) return;
                if (selectedSquad) await props.onUpdateSquad({ id: selectedSquad.id, ...squadDraft, icon: selectedSquad.icon, color: selectedSquad.color });
                else await props.onCreateSquad(squadDraft);
                return;
              }
              if (selected) await props.onUpdate({ ...selected, ...draft, icon: selected.icon, color: selected.color });
              else await props.onCreate(draft);
            });
          }}>
            <div className="agent-editor-fields">
            {selectedKind === "squad" ? (
            <div className="agent-field-grid">
              <label className="span-two"><span>Name</span><input value={squadDraft.name} maxLength={80} required onChange={(event) => setSquadDraft({ ...squadDraft, name: event.target.value })} /></label>
              <label className="span-two"><span>Description</span><input value={squadDraft.description} maxLength={600} onChange={(event) => setSquadDraft({ ...squadDraft, description: event.target.value })} /></label>
              <fieldset className="span-two squad-member-picker">
                <legend>Members</legend>
                <p>Add at least two active Agents. The leader is the only teammate the user talks to.</p>
                <div className="squad-member-chips">
                  {squadDraft.memberAgentIds.map((id) => {
                    const agent = props.agents.find((item) => item.id === id);
                    return (
                      <span key={id} className="squad-member-chip">
                        {agent?.name ?? id}
                        {id === squadDraft.leaderAgentId ? <em>Leader</em> : null}
                        <button type="button" aria-label={`Remove ${agent?.name ?? id}`} onClick={() => setSquadDraft(withSquadMembers(squadDraft, squadDraft.memberAgentIds.filter((memberId) => memberId !== id)))}><X size={12} /></button>
                      </span>
                    );
                  })}
                  {availableSquadAgents.length > 0 ? (
                    <select className="squad-member-add" value="" aria-label="Add agent" onChange={(event) => {
                      const id = event.target.value;
                      if (!id) return;
                      setSquadDraft(withSquadMembers(squadDraft, [...squadDraft.memberAgentIds, id]));
                    }}>
                      <option value="">Add…</option>
                      {availableSquadAgents.map((agent) => (
                        <option key={agent.id} value={agent.id}>{agent.name}</option>
                      ))}
                    </select>
                  ) : null}
                </div>
                <label className="squad-member-leader"><span>Leader</span>
                  <select value={squadDraft.leaderAgentId} required onChange={(event) => setSquadDraft({ ...squadDraft, leaderAgentId: event.target.value })}>
                    <option value="">Choose a leader</option>
                    {squadDraft.memberAgentIds.map((id) => {
                      const agent = props.agents.find((item) => item.id === id);
                      return <option key={id} value={id}>{agent?.name ?? id}</option>;
                    })}
                  </select>
                </label>
              </fieldset>
            </div>
            ) : (
            <div className="agent-field-grid">
              <label className="span-two"><span>Name</span><input value={draft.name} maxLength={80} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
              <div className="agent-avatar-field span-two">
                <span>Avatar</span>
                <div className="agent-avatar-controls">
                  <AgentAvatarMark agent={selected ?? draft} glyphSize={20} />
                  <input
                    ref={avatarInputRef}
                    className="sr-only"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (!file || !selected) return;
                      void act(async () => {
                        if (!props.onSetAvatar) return;
                        const mimeType = imageMimeTypeForFile(file);
                        if (!mimeType) throw new Error("Avatar must be a PNG, JPEG, WebP, or GIF image.");
                        if (file.size === 0) throw new Error("Avatar must contain image data.");
                        if (file.size > MAX_AGENT_AVATAR_BYTES) throw new Error("Avatar must be 1 MiB or smaller.");
                        await props.onSetAvatar(selected.id, { mimeType, data: new Uint8Array(await file.arrayBuffer()) });
                      });
                    }}
                  />
                  {selected ? (
                    <button className="button-secondary" type="button" disabled={busy} onClick={() => avatarInputRef.current?.click()}>
                      {selected.avatar ? "Change" : "Set"}
                    </button>
                  ) : null}
                  {selected?.avatar ? (
                    <button className="button-quiet" type="button" disabled={busy} onClick={() => void act(async () => { await props.onClearAvatar?.(selected.id); })}>
                      Clear
                    </button>
                  ) : null}
                  <small>PNG, JPEG, WebP, or GIF · up to 1 MiB · shown where this Agent speaks</small>
                </div>
              </div>
              <label className="span-two agent-field-hero"><span>Instructions</span><textarea rows={5} value={draft.instructions} maxLength={12000} required onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} /></label>
              <label className="span-two"><span>Output contract</span><textarea rows={3} value={draft.outputContract} maxLength={4000} required onChange={(event) => setDraft({ ...draft, outputContract: event.target.value })} /></label>
              <label className="span-two"><span>Description <small>optional</small></span><input value={draft.description} maxLength={600} placeholder="Shown in the team" onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
              <div className="span-two agent-field-section">Permissions</div>
              <label><span>Workspace</span><select value={draft.workspaceMode} onChange={(event) => setDraft({ ...draft, workspaceMode: event.target.value as AgentEditableFields["workspaceMode"] })}>
                <option value="read_write">Read and write</option><option value="read_only">Read only</option>
              </select></label>
              <label><span>Access ceiling</span><select value={draft.accessCeiling} onChange={(event) => setDraft({ ...draft, accessCeiling: event.target.value as TaskAccessMode })}>
                <option value="ask">Ask</option><option value="auto">Auto</option><option value="full">Full</option>
              </select></label>
              <AgentRuntimeDefaultField
                repoId={props.repoId}
                inventory={props.runtimeInventory}
                value={draft.runtimeDefaults}
                onChange={(runtimeDefaults) => setDraft({ ...draft, runtimeDefaults })}
              />
            </div>
            )}
            {selected ? (
              <section className="agent-continuity">
                <div><small>Agent continuity</small><h3>Learned collaboration</h3></div>
                <p>Run-proposed lessons stay non-authoritative until you retain them. Project facts belong in task artifacts or Context.</p>
                {continuity.length === 0 ? <small>No continuity candidates yet.</small> : (
                  <div className="continuity-list">
                    {continuity.map((entry) => (
                      <article key={entry.id} className={`continuity-entry is-${entry.status}`}>
                        <span><strong>{entry.kind.replaceAll("_", " ")}</strong><small>{entry.status} · from {entry.sourceRunId ?? "manual source"}</small></span>
                        <textarea
                          rows={2}
                          value={entry.text}
                          disabled={busy || entry.status === "dismissed"}
                          onChange={(event) => setContinuity((current) => current.map((item) => item.id === entry.id ? { ...item, text: event.target.value } : item))}
                        />
                        <div>
                          {entry.status === "candidate" ? <button type="button" className="button-secondary" disabled={busy} onClick={() => void act(async () => {
                            await window.ctxDesktop?.retainAgentContinuity(entry.id);
                            setContinuity(await window.ctxDesktop!.listAgentContinuity(selected.id));
                          })}><Check size={14} />Retain</button> : null}
                          {entry.status === "retained" ? <button type="button" className="button-secondary" disabled={busy} onClick={() => void act(async () => {
                            await window.ctxDesktop?.updateAgentContinuity({ id: entry.id, text: entry.text });
                            setContinuity(await window.ctxDesktop!.listAgentContinuity(selected.id));
                          })}>Save lesson</button> : null}
                          {entry.status !== "dismissed" ? <button type="button" className="button-quiet" disabled={busy} onClick={() => void act(async () => {
                            await window.ctxDesktop?.dismissAgentContinuity(entry.id);
                            setContinuity(await window.ctxDesktop!.listAgentContinuity(selected.id));
                          })}><Trash2 size={14} />Dismiss</button> : null}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            ) : null}
            </div>
            {issue ? <p className="agent-form-issue">{issue}</p> : null}
            <footer>
              <div>
                {selected?.status === "active" ? <button className="button-quiet" type="button" disabled={busy} onClick={() => void act(() => props.onArchive(selected.id))}><Archive size={15} />Archive</button> : null}
                {selected?.status === "active" && !rosterOwnersEqual(defaultOwner, { type: "agent", id: selected.id }) ? <button className="button-secondary" type="button" disabled={busy} onClick={() => void act(() => props.onSetDefaultOwner ? props.onSetDefaultOwner({ type: "agent", id: selected.id }) : props.onSetDefault(selected.id))}>Make default</button> : null}
                {selectedSquad?.status === "active" && props.onArchiveSquad ? <button className="button-quiet" type="button" disabled={busy} onClick={() => void act(() => props.onArchiveSquad!(selectedSquad.id))}><Archive size={15} />Archive</button> : null}
                {selectedSquad?.status === "active" && props.onSetDefaultOwner && !rosterOwnersEqual(defaultOwner, { type: "squad", id: selectedSquad.id }) ? <button className="button-secondary" type="button" disabled={busy} onClick={() => void act(() => props.onSetDefaultOwner!({ type: "squad", id: selectedSquad.id }))}>Make default</button> : null}
              </div>
              <button className="button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : selectedKind === "squad" ? (selectedSquad ? "Save Squad" : "Create Squad") : selected ? "Save Agent" : "Create Agent"}</button>
            </footer>
          </form>
        </div>
      </section>
    </div>
  );
}

function RosterItem(props: {
  agent?: AgentMarkSource;
  name: string;
  meta: string;
  selected: boolean;
  archived: boolean;
  isDefault: boolean;
  onClick(): void;
}): ReactElement {
  return (
    <button
      type="button"
      className={`agent-roster-item${props.agent ? " has-mark" : ""}${props.selected ? " is-selected" : ""}${props.archived ? " is-archived" : ""}`}
      onClick={props.onClick}
    >
      {props.agent ? <AgentAvatarMark agent={props.agent} glyphSize={20} /> : null}
      <span><strong>{props.name}</strong><small>{props.meta}</small></span>
      {props.isDefault ? <em>Default</em> : null}
    </button>
  );
}

function AgentRuntimeDefaultField(props: {
  repoId: string | null;
  inventory: RuntimeInventory | null;
  value: RuntimeTarget | null;
  onChange(value: RuntimeTarget | null): void;
}): ReactElement {
  const target = props.value ?? fallbackRuntimeTarget(props.inventory);
  const catalog = useRuntimeModelCatalog(props.repoId, target);
  return (
    <div className="agent-runtime-default">
      <RuntimeTargetFields
        runtimeInventory={props.inventory}
        runtimeTarget={target}
        modelCatalog={catalog.catalog}
        noneOption
        noneSelected={props.value == null}
        runtimeLabel="Runtime default"
        onChange={props.onChange}
        onClear={() => props.onChange(null)}
      />
      {catalog.state === "error" && props.value ? (
        <div className="agent-action-catalog-error" role="alert">
          <span>Couldn&apos;t load models for this runtime.</span>
          <button className="button-quiet" type="button" onClick={catalog.retry}>Retry</button>
        </div>
      ) : null}
      <small>{props.value
        ? "Composer still uses the user's last choice when they pick one."
        : "Used when Composer has no saved choice."}</small>
    </div>
  );
}

function fallbackRuntimeTarget(inventory: RuntimeInventory | null): RuntimeTarget {
  const runtime = inventory?.runtimes.find((candidate) => candidate.compatible) ?? inventory?.runtimes[0] ?? null;
  return {
    runtimeId: runtime?.id ?? "opencode",
    profileId: runtime?.profiles.find((profile) => profile.isDefault)?.id || null,
    model: null,
    reasoningEffort: null,
  };
}

function sortArchivedLast<T extends { status: string }>(items: T[]): T[] {
  return [...items.filter((item) => item.status !== "archived"), ...items.filter((item) => item.status === "archived")];
}

function matchesRosterQuery(query: string, ...fields: string[]): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((field) => field.toLowerCase().includes(needle));
}

function formatWorkspaceMode(mode: AgentDefinition["workspaceMode"]): string {
  return mode === "read_only" ? "Read only" : "Read and write";
}

function withSquadMembers(draft: SquadEditableFields, memberAgentIds: string[]): SquadEditableFields {
  const leaderAgentId = memberAgentIds.includes(draft.leaderAgentId) ? draft.leaderAgentId : (memberAgentIds[0] ?? "");
  return { ...draft, memberAgentIds, leaderAgentId };
}

function editableSquad(squad: AgentSquad): SquadEditableFields {
  return {
    name: squad.name,
    description: squad.description,
    icon: squad.icon,
    color: squad.color,
    leaderAgentId: squad.leaderAgentId,
    memberAgentIds: [...squad.memberAgentIds],
  };
}

function editable(agent: AgentDefinition): AgentEditableFields {
  return {
    name: agent.name,
    description: agent.description,
    instructions: agent.instructions,
    outputContract: agent.outputContract,
    icon: agent.icon,
    color: agent.color,
    workspaceMode: agent.workspaceMode,
    accessCeiling: agent.accessCeiling,
    runtimeDefaults: agent.runtimeDefaults,
  };
}
