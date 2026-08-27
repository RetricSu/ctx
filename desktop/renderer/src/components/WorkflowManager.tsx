import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { Archive, ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import type {
  AgentDefinition,
  SaveWorkflowInput,
  WorkflowDefinition,
  WorkflowStepDefinition,
} from "../../../shared/ipc.js";

interface WorkflowManagerProps {
  open: boolean;
  workflows: WorkflowDefinition[];
  agents: AgentDefinition[];
  onClose(): void;
  onSave(input: SaveWorkflowInput): Promise<void>;
  onArchive(id: string): Promise<void>;
}

export function WorkflowManager(props: WorkflowManagerProps): ReactElement | null {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SaveWorkflowInput | null>(null);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);

  useEffect(() => {
    if (!props.open) return;
    const selected = props.workflows.find((workflow) => workflow.id === selectedId) ?? props.workflows[0] ?? null;
    setSelectedId(selected?.id ?? null);
    setDraft(selected ? editable(selected) : null);
    setIssue(null);
  }, [props.open, props.workflows]);

  if (!props.open) return null;
  const selected = props.workflows.find((workflow) => workflow.id === selectedId) ?? null;
  const choose = (workflow: WorkflowDefinition) => {
    setSelectedId(workflow.id);
    setDraft(editable(workflow));
    setIssue(null);
  };
  const createCopy = () => {
    const source = props.workflows.find((workflow) => workflow.status === "active") ?? props.workflows[0];
    setSelectedId(null);
    if (!source) {
      setDraft(null);
    } else {
      const { id: _id, ...copy } = editable(source);
      setDraft({ ...copy, name: `${source.name} copy` });
    }
    setIssue(null);
  };
  const act = async (operation: () => Promise<void>) => {
    setBusy(true);
    setIssue(null);
    try { await operation(); } catch (error) { setIssue(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); }
  };

  return (
    <div className="agent-manager-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}>
      <section className="agent-manager workflow-manager" role="dialog" aria-modal="true" aria-label="Manage linear playbooks">
        <header><div><small>Protected orchestration</small><h2>Playbooks</h2></div><button className="icon-button" type="button" onClick={props.onClose} aria-label="Close playbook manager"><X size={18} /></button></header>
        <div className="agent-manager-body">
          <aside className="agent-roster-list">
            <button className="agent-add-button" type="button" onClick={createCopy}><Plus size={16} />New playbook</button>
            {props.workflows.map((workflow) => <button key={workflow.id} type="button" className={`${workflow.id === selectedId ? "is-selected" : ""}${workflow.status === "archived" ? " is-archived" : ""}`} onClick={() => choose(workflow)}><span><strong>{workflow.name}</strong><small>v{workflow.version} · {workflow.status}</small></span></button>)}
          </aside>
          {draft ? (
            <form className="agent-editor workflow-editor" onSubmit={(event) => { event.preventDefault(); void act(() => props.onSave(draft)); }}>
              <div className="agent-field-grid">
                <label><span>Name</span><input value={draft.name} maxLength={100} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
                <label><span>Transition limit</span><input type="number" min={draft.steps.length} max={64} value={draft.maxTransitions} onChange={(event) => setDraft({ ...draft, maxTransitions: Number(event.target.value) })} /></label>
                <label className="span-two"><span>Description</span><input value={draft.description} maxLength={800} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
              </div>
              <div className="workflow-step-list">
                {draft.steps.map((step, index) => (
                  <WorkflowStepRow
                    key={`${step.id}-${index}`}
                    step={step}
                    agents={props.agents}
                    onChange={(updated) => setDraft({ ...draft, steps: draft.steps.map((item, itemIndex) => itemIndex === index ? updated : item) })}
                    onMove={(direction) => {
                      const target = index + direction;
                      if (target < 0 || target >= draft.steps.length) return;
                      const steps = [...draft.steps];
                      [steps[index], steps[target]] = [steps[target]!, steps[index]!];
                      setDraft({ ...draft, steps });
                    }}
                    onRemove={() => setDraft({ ...draft, steps: draft.steps.filter((_, itemIndex) => itemIndex !== index) })}
                  />
                ))}
              </div>
              {issue ? <p className="agent-form-issue">{issue}</p> : null}
              <footer><div>{selected?.status === "active" ? <button className="button-quiet" type="button" disabled={busy} onClick={() => void act(() => props.onArchive(selected.id))}><Archive size={15} />Archive</button> : null}</div><button className="button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : selected ? "Save new version" : "Create playbook"}</button></footer>
            </form>
          ) : <div className="agent-editor"><p>No protected playbook is available.</p></div>}
        </div>
      </section>
    </div>
  );
}

function WorkflowStepRow(props: {
  step: WorkflowStepDefinition;
  agents: AgentDefinition[];
  onChange(step: WorkflowStepDefinition): void;
  onMove(direction: -1 | 1): void;
  onRemove(): void;
}): ReactElement {
  const step = props.step;
  return (
    <article className={`workflow-step-editor is-${step.kind}`}>
      <div className="workflow-step-controls"><span>{step.kind.replace("_", " ")}</span><button type="button" onClick={() => props.onMove(-1)} aria-label="Move step up"><ArrowUp size={14} /></button><button type="button" onClick={() => props.onMove(1)} aria-label="Move step down"><ArrowDown size={14} /></button><button type="button" onClick={props.onRemove} aria-label="Remove step"><Trash2 size={14} /></button></div>
      <input value={step.label} maxLength={100} onChange={(event) => props.onChange({ ...step, label: event.target.value })} />
      {step.kind === "agent" ? <>
        <select value={step.agentId} onChange={(event) => props.onChange({ ...step, agentId: event.target.value })}>{props.agents.filter((agent) => agent.status === "active").map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select>
        <textarea rows={2} value={step.instructions} maxLength={4000} onChange={(event) => props.onChange({ ...step, instructions: event.target.value })} />
        <label>Attempts <input type="number" min={1} max={3} value={step.maxAttempts} onChange={(event) => props.onChange({ ...step, maxAttempts: Number(event.target.value) })} /></label>
      </> : <small>{step.action.replaceAll("_", " ")}</small>}
    </article>
  );
}

function editable(workflow: WorkflowDefinition): SaveWorkflowInput {
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    trigger: workflow.trigger,
    steps: structuredClone(workflow.steps),
    maxTransitions: workflow.maxTransitions,
  };
}
