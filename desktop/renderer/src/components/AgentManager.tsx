import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { Archive, Plus, X } from "lucide-react";
import type {
  AgentDefinition,
  AgentEditableFields,
  AgentRole,
  RuntimeInventory,
  TaskAccessMode,
} from "../../../shared/ipc.js";

interface AgentManagerProps {
  open: boolean;
  agents: AgentDefinition[];
  defaultAgentId: string | null;
  runtimeInventory: RuntimeInventory | null;
  onClose(): void;
  onCreate(input: AgentEditableFields): Promise<void>;
  onUpdate(input: AgentDefinition): Promise<void>;
  onArchive(agentId: string): Promise<void>;
  onSetDefault(agentId: string): Promise<void>;
}

const EMPTY_AGENT: AgentEditableFields = {
  name: "",
  description: "",
  role: "custom",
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
  const [draft, setDraft] = useState<AgentEditableFields>(EMPTY_AGENT);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const selected = props.agents.find((agent) => agent.id === selectedId) ?? null;

  useEffect(() => {
    if (!props.open) return;
    const next = props.agents.find((agent) => agent.id === selectedId) ?? props.agents[0] ?? null;
    setSelectedId(next?.id ?? null);
    setDraft(next ? editable(next) : EMPTY_AGENT);
    setIssue(null);
  }, [props.open]);

  if (!props.open) return null;

  const choose = (agent: AgentDefinition | null) => {
    setSelectedId(agent?.id ?? null);
    setDraft(agent ? editable(agent) : EMPTY_AGENT);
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
            <button className="agent-add-button" type="button" onClick={() => choose(null)}><Plus size={16} />New Agent</button>
            {props.agents.map((agent) => (
              <button
                type="button"
                key={agent.id}
                className={`${agent.id === selectedId ? "is-selected" : ""}${agent.status === "archived" ? " is-archived" : ""}`}
                onClick={() => choose(agent)}
              >
                <i style={{ background: agent.color }}>{agent.name.slice(0, 1).toUpperCase()}</i>
                <span><strong>{agent.name}</strong><small>{agent.status === "archived" ? "Archived" : agent.role}</small></span>
                {agent.id === props.defaultAgentId ? <em>Default</em> : null}
              </button>
            ))}
          </aside>

          <form className="agent-editor" onSubmit={(event) => {
            event.preventDefault();
            void act(async () => {
              if (selected) await props.onUpdate({ ...selected, ...draft });
              else await props.onCreate(draft);
            });
          }}>
            <div className="agent-editor-heading">
              <div className="agent-large-avatar" style={{ background: draft.color }}>{draft.name.slice(0, 1).toUpperCase() || "+"}</div>
              <div><small>{selected ? selected.status : "new"}</small><h3>{selected?.name || "Create an Agent"}</h3></div>
            </div>
            <div className="agent-field-grid">
              <label><span>Name</span><input value={draft.name} maxLength={80} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
              <label><span>Role</span><select value={draft.role} onChange={(event) => setDraft({ ...draft, role: event.target.value as AgentRole })}>
                <option value="generalist">Generalist</option><option value="builder">Builder</option><option value="reviewer">Reviewer</option><option value="qa">QA</option><option value="custom">Custom</option>
              </select></label>
              <label className="span-two"><span>Description</span><input value={draft.description} maxLength={600} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
              <label><span>Workspace</span><select value={draft.workspaceMode} onChange={(event) => setDraft({ ...draft, workspaceMode: event.target.value as AgentEditableFields["workspaceMode"] })}>
                <option value="read_write">Read and write</option><option value="read_only">Read only</option>
              </select></label>
              <label><span>Access ceiling</span><select value={draft.accessCeiling} onChange={(event) => setDraft({ ...draft, accessCeiling: event.target.value as TaskAccessMode })}>
                <option value="ask">Ask</option><option value="auto">Auto</option><option value="full">Full</option>
              </select></label>
              <label><span>Runtime default</span><select value={draft.runtimeDefaults?.runtimeId ?? ""} onChange={(event) => {
                const runtime = props.runtimeInventory?.runtimes.find((candidate) => candidate.id === event.target.value);
                setDraft({ ...draft, runtimeDefaults: runtime ? { runtimeId: runtime.id, profileId: runtime.profiles.find((profile) => profile.isDefault)?.id || null, model: null, reasoningEffort: null } : null });
              }}><option value="">Workspace default</option>{(props.runtimeInventory?.runtimes ?? []).map((runtime) => <option key={runtime.id} value={runtime.id} disabled={!runtime.compatible}>{runtime.label}</option>)}</select></label>
              <label><span>Color</span><input type="color" value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.target.value })} /></label>
              <label className="span-two"><span>Role instructions</span><textarea rows={5} value={draft.instructions} maxLength={12000} required onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} /></label>
              <label className="span-two"><span>Output contract</span><textarea rows={3} value={draft.outputContract} maxLength={4000} required onChange={(event) => setDraft({ ...draft, outputContract: event.target.value })} /></label>
            </div>
            {issue ? <p className="agent-form-issue">{issue}</p> : null}
            <footer>
              <div>
                {selected?.status === "active" ? <button className="button-quiet" type="button" disabled={busy} onClick={() => void act(() => props.onArchive(selected.id))}><Archive size={15} />Archive</button> : null}
                {selected?.status === "active" && selected.id !== props.defaultAgentId ? <button className="button-secondary" type="button" disabled={busy} onClick={() => void act(() => props.onSetDefault(selected.id))}>Make default</button> : null}
              </div>
              <button className="button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : selected ? "Save Agent" : "Create Agent"}</button>
            </footer>
          </form>
        </div>
      </section>
    </div>
  );
}

function editable(agent: AgentDefinition): AgentEditableFields {
  return {
    name: agent.name,
    description: agent.description,
    role: agent.role,
    instructions: agent.instructions,
    outputContract: agent.outputContract,
    icon: agent.icon,
    color: agent.color,
    workspaceMode: agent.workspaceMode,
    accessCeiling: agent.accessCeiling,
    runtimeDefaults: agent.runtimeDefaults,
  };
}
