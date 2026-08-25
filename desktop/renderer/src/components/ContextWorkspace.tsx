import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  GitFork,
  List,
  Network,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type {
  ContextClaimDraft,
  ContextEdgeType,
  ContextGraphNode,
  ProjectContextSnapshot,
  SaveProjectClaimInput,
} from "../../../shared/ipc.js";

interface ContextWorkspaceProps {
  snapshot: ProjectContextSnapshot | null;
  loading: boolean;
  busy: boolean;
  readOnly: boolean;
  onReload(): void;
  onSave(input: SaveProjectClaimInput): Promise<void>;
  onVerify(claimId: string): Promise<void>;
}

type ContextView = "graph" | "list";

export function ContextWorkspace(props: ContextWorkspaceProps): ReactElement {
  const [view, setView] = useState<ContextView>("graph");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ContextClaimDraft | null>(null);
  const [editing, setEditing] = useState(false);

  const nodes = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return props.snapshot?.nodes ?? [];
    return (props.snapshot?.nodes ?? []).filter((node) => [node.id, node.claim, node.why, ...node.tags]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(needle));
  }, [props.snapshot?.nodes, query]);
  const selected = props.snapshot?.nodes.find((node) => node.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId && props.snapshot?.nodes.some((node) => node.id === selectedId)) return;
    setSelectedId(props.snapshot?.nodes[0]?.id ?? null);
  }, [props.snapshot?.loadedAt, selectedId]);

  useEffect(() => {
    if (!editing && selected) setDraft(cloneClaim(selected));
  }, [editing, selected]);

  const beginCreate = () => {
    setSelectedId(null);
    setDraft(emptyClaim());
    setEditing(true);
  };
  const beginEdit = () => {
    if (!selected) return;
    setDraft(cloneClaim(selected));
    setEditing(true);
  };
  const cancelEdit = () => {
    setEditing(false);
    setDraft(selected ? cloneClaim(selected) : null);
  };
  const save = async () => {
    if (!draft || !props.snapshot) return;
    try {
      await props.onSave({
        repoId: props.snapshot.repoId,
        previousId: selected?.id ?? null,
        expectedFileHash: selected?.fileHash ?? null,
        claim: draft,
      });
    } catch {
      return;
    }
    setSelectedId(draft.id);
    setEditing(false);
  };

  return (
    <section className="context-workspace" aria-label="Project context">
      <header className="context-header">
        <div>
          <span className="context-eyebrow">Project context</span>
          <h1>Claims and evidence</h1>
          <p>{props.snapshot?.summary ?? "Loading the project context graph…"}</p>
        </div>
        <div className="context-header-actions">
          <button className="button-secondary" type="button" onClick={props.onReload} disabled={props.loading || props.busy}>
            <RefreshCw size={15} /> Refresh
          </button>
          <button className="button-primary" type="button" onClick={beginCreate} disabled={props.readOnly || props.busy || !props.snapshot}>
            <Plus size={15} /> New claim
          </button>
        </div>
      </header>

      {props.snapshot ? (
        <div className="context-stats" aria-label="Context status">
          <span><strong>{props.snapshot.counts.total}</strong> claims</span>
          <span><strong>{props.snapshot.counts.active}</strong> active</span>
          <span className={props.snapshot.counts.impacted > 0 ? "has-warning" : ""}><strong>{props.snapshot.counts.impacted}</strong> impacted</span>
          <span className={props.snapshot.counts.blockingImpacted > 0 ? "has-danger" : ""}><strong>{props.snapshot.counts.blockingImpacted}</strong> blocking</span>
        </div>
      ) : null}

      {props.snapshot && props.snapshot.diagnostics.length > 0 ? (
        <details className="context-diagnostics">
          <summary><CircleAlert size={14} />{props.snapshot.diagnostics.length} graph diagnostic{props.snapshot.diagnostics.length === 1 ? "" : "s"}</summary>
          <div>{props.snapshot.diagnostics.map((diagnostic, index) => <p key={`${diagnostic.code}-${index}`}><strong>{diagnostic.code}</strong>{diagnostic.message}<small>{diagnostic.filePath}</small></p>)}</div>
        </details>
      ) : null}

      <div className="context-toolbar">
        <label className="context-search">
          <Search size={15} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search claims" />
        </label>
        <div className="context-view-toggle" aria-label="Context view">
          <button className={view === "graph" ? "is-selected" : ""} type="button" onClick={() => setView("graph")}><Network size={15} /> Graph</button>
          <button className={view === "list" ? "is-selected" : ""} type="button" onClick={() => setView("list")}><List size={15} /> List</button>
        </div>
      </div>

      <div className="context-body">
        <div className="context-canvas">
          {props.loading && !props.snapshot ? <div className="context-empty">Loading context…</div> : null}
          {!props.loading && props.snapshot && nodes.length === 0 ? <div className="context-empty">No claims match this view.</div> : null}
          {props.snapshot && nodes.length > 0 && view === "graph" ? (
            <ContextGraph nodes={nodes} allNodes={props.snapshot.nodes} edges={props.snapshot.edges} selectedId={selectedId} onSelect={setSelectedId} />
          ) : null}
          {props.snapshot && nodes.length > 0 && view === "list" ? (
            <ContextList nodes={nodes} selectedId={selectedId} onSelect={setSelectedId} />
          ) : null}
        </div>

        <aside className="context-inspector" aria-label="Claim inspector">
          {editing && draft ? (
            <ClaimEditor
              draft={draft}
              claimIds={props.snapshot?.nodes.map((node) => node.id) ?? []}
              busy={props.busy}
              onChange={setDraft}
              onCancel={cancelEdit}
              onSave={() => void save()}
            />
          ) : selected ? (
            <ClaimInspector
              node={selected}
              busy={props.busy}
              readOnly={props.readOnly}
              onEdit={beginEdit}
              onVerify={() => { void props.onVerify(selected.id).catch(() => undefined); }}
            />
          ) : (
            <div className="context-inspector-empty"><GitFork size={22} /><p>Select a claim to inspect its evidence and relationships.</p></div>
          )}
        </aside>
      </div>
    </section>
  );
}

function ContextGraph(props: {
  nodes: ContextGraphNode[];
  allNodes: ContextGraphNode[];
  edges: ProjectContextSnapshot["edges"];
  selectedId: string | null;
  onSelect(id: string): void;
}): ReactElement {
  const layout = graphLayout(props.allNodes);
  const visible = new Set(props.nodes.map((node) => node.id));
  const height = Math.max(430, ...[...layout.values()].map((point) => point.y + 118));
  return (
    <div className="context-graph-scroll">
      <div className="context-graph" style={{ height }}>
        <svg viewBox={`0 0 900 ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {props.edges.filter((edge) => visible.has(edge.source) && visible.has(edge.target)).map((edge, index) => {
            const source = layout.get(edge.source);
            const target = layout.get(edge.target);
            if (!source || !target) return null;
            const x1 = source.x + 94;
            const y1 = source.y + 40;
            const x2 = target.x + 94;
            const y2 = target.y + 40;
            return <path key={`${edge.source}-${edge.target}-${index}`} d={`M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`} />;
          })}
        </svg>
        {props.nodes.map((node) => {
          const point = layout.get(node.id) ?? { x: 0, y: 0 };
          return (
            <button
              className={`context-node health-${node.health}${props.selectedId === node.id ? " is-selected" : ""}`}
              key={node.id}
              type="button"
              style={{ left: point.x, top: point.y }}
              onClick={() => props.onSelect(node.id)}
            >
              <span className="claim-meta"><i />{claimTypeLabel(node.type)}</span>
              <strong>{node.id}</strong>
              <small>{node.claim}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ContextList(props: { nodes: ContextGraphNode[]; selectedId: string | null; onSelect(id: string): void }): ReactElement {
  return (
    <div className="context-list">
      {props.nodes.map((node) => (
        <button className={props.selectedId === node.id ? "is-selected" : ""} key={node.id} type="button" onClick={() => props.onSelect(node.id)}>
          <i className={`claim-health health-${node.health}`} />
          <span><strong>{node.id}</strong><small>{node.claim}</small></span>
          <em>{claimTypeLabel(node.type)}</em>
          <ArrowRight size={15} />
        </button>
      ))}
    </div>
  );
}

function ClaimInspector(props: { node: ContextGraphNode; busy: boolean; readOnly: boolean; onEdit(): void; onVerify(): void }): ReactElement {
  const node = props.node;
  return (
    <div className="claim-inspector-copy">
      <div className="claim-inspector-heading">
        <span className={`claim-health-label health-${node.health}`}>{healthIcon(node.health)}{healthLabel(node.health)}</span>
        <span>{node.policy}</span>
      </div>
      <h2>{node.id}</h2>
      <p className="claim-statement">{node.claim}</p>
      {node.why ? <section><h3>Why</h3><p>{node.why}</p></section> : null}
      <section>
        <h3>Evidence</h3>
        {node.anchors.length > 0 ? node.anchors.map((anchor, index) => (
          <div className="claim-anchor" key={`${anchor.path}-${index}`}><code>{anchor.path}</code><small>{anchor.watch}{anchor.lineStart ? ` · L${anchor.lineStart}${anchor.lineEnd ? `–${anchor.lineEnd}` : ""}` : ""}</small></div>
        )) : <p className="context-muted">No file anchors.</p>}
      </section>
      <section>
        <h3>Relationships</h3>
        {node.edges.length > 0 ? node.edges.map((edge, index) => (
          <div className="claim-edge" key={`${edge.target}-${index}`}><span>{edge.type.replaceAll("_", " ")}</span><strong>{edge.target}</strong></div>
        )) : <p className="context-muted">No outgoing relationships.</p>}
      </section>
      {node.causes.length > 0 ? <section><h3>Needs attention</h3>{node.causes.map((cause, index) => <p className="claim-cause" key={index}><CircleAlert size={14} />{cause.reason.replaceAll("_", " ")}{cause.anchor ? ` · ${cause.anchor}` : ""}{cause.via ? ` · via ${cause.via}` : ""}</p>)}</section> : null}
      <div className="context-inspector-actions">
        <button className="button-secondary" type="button" onClick={props.onEdit} disabled={props.readOnly || props.busy}>Edit</button>
        {node.health === "impacted" ? <button className="button-primary" type="button" onClick={props.onVerify} disabled={props.readOnly || props.busy}>Verify reviewed claim</button> : null}
      </div>
      <small className="claim-file">{node.filePath}</small>
    </div>
  );
}

function ClaimEditor(props: {
  draft: ContextClaimDraft;
  claimIds: string[];
  busy: boolean;
  onChange(draft: ContextClaimDraft): void;
  onCancel(): void;
  onSave(): void;
}): ReactElement {
  const update = <K extends keyof ContextClaimDraft>(key: K, value: ContextClaimDraft[K]) => props.onChange({ ...props.draft, [key]: value });
  return (
    <form className="claim-editor" onSubmit={(event) => { event.preventDefault(); props.onSave(); }}>
      <div className="claim-editor-heading"><h2>{props.claimIds.includes(props.draft.id) ? "Edit claim" : "New claim"}</h2><button className="icon-button compact" type="button" onClick={props.onCancel} aria-label="Cancel"><X size={16} /></button></div>
      <label><span>ID</span><input required pattern="[a-z0-9][a-z0-9._-]*" value={props.draft.id} onChange={(event) => update("id", event.target.value)} /></label>
      <div className="claim-editor-grid">
        <label><span>Type</span><select value={props.draft.type} onChange={(event) => update("type", event.target.value as ContextClaimDraft["type"])}><option value="decision">Decision</option><option value="constraint">Constraint</option><option value="architecture_fact">Architecture fact</option></select></label>
        <label><span>Policy</span><select value={props.draft.policy} onChange={(event) => update("policy", event.target.value as ContextClaimDraft["policy"])}><option value="blocking">Blocking</option><option value="advisory">Advisory</option></select></label>
      </div>
      <label><span>Claim</span><textarea required rows={4} value={props.draft.claim} onChange={(event) => update("claim", event.target.value)} /></label>
      <label><span>Why</span><textarea rows={3} value={props.draft.why ?? ""} onChange={(event) => update("why", event.target.value || null)} /></label>
      <div className="claim-editor-grid">
        <label><span>Lifecycle</span><select value={props.draft.lifecycle} onChange={(event) => update("lifecycle", event.target.value as ContextClaimDraft["lifecycle"])}><option value="active">Active</option><option value="superseded">Superseded</option><option value="revoked">Revoked</option></select></label>
        <label><span>Owner</span><input value={props.draft.owner ?? ""} onChange={(event) => update("owner", event.target.value || null)} /></label>
      </div>
      <label><span>Tags <small>comma separated</small></span><input value={props.draft.tags.join(", ")} onChange={(event) => update("tags", event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean))} /></label>

      <EditorCollection title="Anchors" onAdd={() => update("anchors", [...props.draft.anchors, { path: "", watch: "file", lineStart: null, lineEnd: null, note: null }])}>
        {props.draft.anchors.map((anchor, index) => (
          <div className="claim-editor-item" key={index}>
            <div className="claim-editor-row">
              <input aria-label={`Anchor ${index + 1} path`} placeholder="src/file.ts" value={anchor.path} onChange={(event) => update("anchors", props.draft.anchors.map((item, itemIndex) => itemIndex === index ? { ...item, path: event.target.value } : item))} />
              <select aria-label={`Anchor ${index + 1} watch mode`} value={anchor.watch} onChange={(event) => update("anchors", props.draft.anchors.map((item, itemIndex) => itemIndex === index ? { ...item, watch: event.target.value as typeof item.watch, lineStart: event.target.value === "lines" ? item.lineStart : null, lineEnd: event.target.value === "lines" ? item.lineEnd : null } : item))}><option value="file">File</option><option value="lines">Lines</option><option value="none">None</option></select>
              <button className="icon-button compact" type="button" onClick={() => update("anchors", props.draft.anchors.filter((_, itemIndex) => itemIndex !== index))} aria-label="Remove anchor"><X size={14} /></button>
            </div>
            <div className={`claim-editor-detail${anchor.watch === "lines" ? " has-lines" : ""}`}>
              {anchor.watch === "lines" ? <input aria-label={`Anchor ${index + 1} start line`} type="number" min={1} placeholder="Start" value={anchor.lineStart ?? ""} onChange={(event) => update("anchors", props.draft.anchors.map((item, itemIndex) => itemIndex === index ? { ...item, lineStart: event.target.value ? Number(event.target.value) : null } : item))} /> : null}
              {anchor.watch === "lines" ? <input aria-label={`Anchor ${index + 1} end line`} type="number" min={1} placeholder="End" value={anchor.lineEnd ?? ""} onChange={(event) => update("anchors", props.draft.anchors.map((item, itemIndex) => itemIndex === index ? { ...item, lineEnd: event.target.value ? Number(event.target.value) : null } : item))} /> : null}
              <input aria-label={`Anchor ${index + 1} note`} placeholder="Evidence note (optional)" value={anchor.note ?? ""} onChange={(event) => update("anchors", props.draft.anchors.map((item, itemIndex) => itemIndex === index ? { ...item, note: event.target.value || null } : item))} />
            </div>
          </div>
        ))}
      </EditorCollection>

      <EditorCollection title="Relationships" onAdd={() => update("edges", [...props.draft.edges, { type: "relates_to", target: "", note: null }])}>
        {props.draft.edges.map((edge, index) => (
          <div className="claim-editor-item" key={index}>
            <div className="claim-editor-row">
              <select aria-label={`Relationship ${index + 1} type`} value={edge.type} onChange={(event) => update("edges", props.draft.edges.map((item, itemIndex) => itemIndex === index ? { ...item, type: event.target.value as ContextEdgeType } : item))}>{EDGE_TYPES.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}</select>
              <select aria-label={`Relationship ${index + 1} target`} value={edge.target} onChange={(event) => update("edges", props.draft.edges.map((item, itemIndex) => itemIndex === index ? { ...item, target: event.target.value } : item))}><option value="">Select claim</option>{props.claimIds.filter((id) => id !== props.draft.id).map((id) => <option key={id} value={id}>{id}</option>)}</select>
              <button className="icon-button compact" type="button" onClick={() => update("edges", props.draft.edges.filter((_, itemIndex) => itemIndex !== index))} aria-label="Remove relationship"><X size={14} /></button>
            </div>
            <input aria-label={`Relationship ${index + 1} note`} placeholder="Relationship note (optional)" value={edge.note ?? ""} onChange={(event) => update("edges", props.draft.edges.map((item, itemIndex) => itemIndex === index ? { ...item, note: event.target.value || null } : item))} />
          </div>
        ))}
      </EditorCollection>
      <div className="context-inspector-actions"><button className="button-secondary" type="button" onClick={props.onCancel}>Cancel</button><button className="button-primary" type="submit" disabled={props.busy}>Save claim</button></div>
    </form>
  );
}

function EditorCollection(props: { title: string; children: ReactElement[]; onAdd(): void }): ReactElement {
  return <fieldset className="claim-editor-collection"><legend>{props.title}</legend>{props.children}<button className="button-quiet" type="button" onClick={props.onAdd}><Plus size={14} /> Add</button></fieldset>;
}

const EDGE_TYPES: ContextEdgeType[] = ["depends_on", "derived_from", "supersedes", "implements", "constrains", "relates_to", "contradicts"];

function emptyClaim(): ContextClaimDraft {
  return { id: "", type: "decision", lifecycle: "active", policy: "blocking", claim: "", why: null, owner: null, anchors: [], edges: [], tags: [] };
}

function cloneClaim(node: ContextGraphNode): ContextClaimDraft {
  return { id: node.id, type: node.type, lifecycle: node.lifecycle, policy: node.policy, claim: node.claim, why: node.why, owner: node.owner, anchors: node.anchors.map((anchor) => ({ ...anchor })), edges: node.edges.map((edge) => ({ ...edge })), tags: [...node.tags] };
}

function graphLayout(nodes: ContextGraphNode[]): Map<string, { x: number; y: number }> {
  const columns: Record<ContextGraphNode["type"], number> = { decision: 36, constraint: 356, architecture_fact: 676 };
  const counts = { decision: 0, constraint: 0, architecture_fact: 0 };
  return new Map(nodes.map((node) => {
    const row = counts[node.type]++;
    return [node.id, { x: columns[node.type], y: 30 + row * 126 }];
  }));
}

function claimTypeLabel(type: ContextGraphNode["type"]): string {
  if (type === "architecture_fact") return "Architecture";
  return type[0]?.toUpperCase() + type.slice(1);
}

function healthLabel(health: ContextGraphNode["health"]): string {
  if (health === "impacted") return "Needs review";
  if (health === "invalid") return "Invalid";
  if (health === "inactive") return "Inactive";
  return "Verified";
}

function healthIcon(health: ContextGraphNode["health"]): ReactElement {
  return health === "clean" ? <CheckCircle2 size={14} /> : <CircleAlert size={14} />;
}
