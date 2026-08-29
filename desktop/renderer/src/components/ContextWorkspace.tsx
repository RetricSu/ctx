import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  CircleAlert,
  GitFork,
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
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";

interface ContextWorkspaceProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  snapshot: ProjectContextSnapshot | null;
  loading: boolean;
  busy: boolean;
  readOnly: boolean;
  projectName: string;
  needsAttention: boolean;
  onReload(): void;
  onSave(input: SaveProjectClaimInput): Promise<void>;
  onVerify(claimId: string): Promise<void>;
}

type ContextPane = "list" | "detail" | "edit";

export function ContextWorkspace(props: ContextWorkspaceProps): ReactElement {
  const panelRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(panelRef);
  const [pane, setPane] = useState<ContextPane>("list");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ContextClaimDraft | null>(null);

  const nodes = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const all = props.snapshot?.nodes ?? [];
    if (!needle) return all;
    return all.filter((node) => [node.id, node.claim, node.why, ...node.tags]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(needle));
  }, [props.snapshot?.nodes, query]);
  const groups = useMemo(() => groupClaims(nodes), [nodes]);
  const selected = props.snapshot?.nodes.find((node) => node.id === selectedId) ?? null;
  const status = contextStatus(props.snapshot);

  useEffect(() => {
    if (panelRef.current && panelRef.current.open !== props.open) panelRef.current.open = props.open;
  }, [props.open]);

  useEffect(() => {
    if (props.open) return;
    setPane("list");
    setQuery("");
    setDraft(null);
  }, [props.open]);

  useEffect(() => {
    if (selectedId && props.snapshot?.nodes.some((node) => node.id === selectedId)) return;
    setSelectedId(null);
    if (pane !== "edit") setPane("list");
  }, [pane, props.snapshot?.loadedAt, selectedId]);

  const openClaim = (id: string) => {
    setSelectedId(id);
    setDraft(null);
    setPane("detail");
  };
  const beginCreate = () => {
    setSelectedId(null);
    setDraft(emptyClaim());
    setPane("edit");
  };
  const beginEdit = () => {
    if (!selected) return;
    setDraft(cloneClaim(selected));
    setPane("edit");
  };
  const backToList = () => {
    setPane("list");
    setDraft(null);
  };
  const cancelEdit = () => {
    if (selected) {
      setDraft(null);
      setPane("detail");
      return;
    }
    backToList();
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
    setDraft(null);
    setPane("detail");
  };

  return (
    <details
      className="context-control"
      ref={panelRef}
      open={props.open}
      onToggle={(event) => props.onOpenChange(event.currentTarget.open)}
    >
      <summary
        aria-label={`${props.projectName} Context${props.needsAttention || status.tone === "attention" ? ", needs attention" : ""}`}
        title={`${props.projectName} Context`}
      >
        <Network size={16} />
        {props.needsAttention || status.tone === "attention" ? <i aria-hidden="true" /> : null}
      </summary>

      <section className="context-control-panel" aria-label="Project context">
        <header className="context-control-heading">
          {pane === "list" ? (
            <>
              <span className="context-control-avatar"><Network size={17} /></span>
              <span>
                <small>Project context</small>
                <strong>{props.projectName}</strong>
              </span>
              <span className={`context-control-status is-${status.tone}`}>{status.label}</span>
            </>
          ) : (
            <>
              <button className="icon-button compact context-back" type="button" onClick={backToList} aria-label="Back to claims">
                <ChevronLeft size={16} />
              </button>
              <span>
                <small>{pane === "edit" ? (selected ? "Edit claim" : "New claim") : "Claim"}</small>
                <strong>{pane === "edit" && !selected ? "Protect a decision" : selected?.id ?? "Claim"}</strong>
              </span>
            </>
          )}
        </header>

        {pane === "list" ? (
          <ListPane
            snapshot={props.snapshot}
            loading={props.loading}
            busy={props.busy}
            readOnly={props.readOnly}
            query={query}
            groups={groups}
            onQuery={setQuery}
            onReload={props.onReload}
            onCreate={beginCreate}
            onSelect={openClaim}
          />
        ) : pane === "edit" && draft ? (
          <div className="context-control-body">
            <ClaimEditor
              draft={draft}
              claimIds={props.snapshot?.nodes.map((node) => node.id) ?? []}
              busy={props.busy}
              onChange={setDraft}
              onCancel={cancelEdit}
              onSave={() => void save()}
            />
          </div>
        ) : selected ? (
          <div className="context-control-body">
            <ClaimInspector
              node={selected}
              busy={props.busy}
              readOnly={props.readOnly}
              onEdit={beginEdit}
              onVerify={() => { void props.onVerify(selected.id).catch(() => undefined); }}
            />
          </div>
        ) : (
          <div className="context-inspector-empty"><GitFork size={22} /><p>Select a claim to inspect its evidence.</p></div>
        )}
      </section>
    </details>
  );
}

function ListPane(props: {
  snapshot: ProjectContextSnapshot | null;
  loading: boolean;
  busy: boolean;
  readOnly: boolean;
  query: string;
  groups: ClaimGroups;
  onQuery(value: string): void;
  onReload(): void;
  onCreate(): void;
  onSelect(id: string): void;
}): ReactElement {
  const totalVisible = props.groups.review.length + props.groups.verified.length + props.groups.inactive.length;
  return (
    <>
      {props.snapshot ? (
        <p className="context-control-summary">
          {props.snapshot.counts.total === 0
            ? "No protected claims yet. Add a decision future tasks should inherit."
            : props.snapshot.counts.blockingImpacted > 0
              ? `${props.snapshot.counts.blockingImpacted} blocking claim${props.snapshot.counts.blockingImpacted === 1 ? "" : "s"} need review before CI can pass.`
              : props.snapshot.counts.impacted > 0
                ? `${props.snapshot.counts.impacted} claim${props.snapshot.counts.impacted === 1 ? "" : "s"} need review against current evidence.`
                : `${props.snapshot.counts.active} active claim${props.snapshot.counts.active === 1 ? "" : "s"} · verified against current evidence.`}
        </p>
      ) : props.loading ? (
        <p className="context-control-summary">Loading the project context graph…</p>
      ) : (
        <p className="context-control-summary">Open a project to inspect its claims.</p>
      )}

      {props.readOnly ? (
        <p className="context-control-lock">Claims stay read-only while a task is running.</p>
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
          <input value={props.query} onChange={(event) => props.onQuery(event.target.value)} placeholder="Search claims" />
        </label>
        <button className="icon-button compact" type="button" onClick={props.onReload} disabled={props.loading || props.busy} aria-label="Refresh context">
          <RefreshCw size={15} />
        </button>
        <button className="icon-button compact" type="button" onClick={props.onCreate} disabled={props.readOnly || props.busy || !props.snapshot} aria-label="New claim">
          <Plus size={15} />
        </button>
      </div>

      <div className="context-control-body">
        {props.loading && !props.snapshot ? <div className="context-empty">Loading context…</div> : null}
        {!props.loading && props.snapshot && totalVisible === 0 ? (
          <div className="context-empty">
            {props.query.trim()
              ? "No claims match this search."
              : (
                <>
                  <p>Protect the decisions that should outlive a single task.</p>
                  <button className="button-primary" type="button" onClick={props.onCreate} disabled={props.readOnly || props.busy}>
                    <Plus size={15} /> New claim
                  </button>
                </>
              )}
          </div>
        ) : null}
        {props.snapshot && totalVisible > 0 ? (
          <ContextList groups={props.groups} onSelect={props.onSelect} />
        ) : null}
      </div>
    </>
  );
}

function ContextList(props: { groups: ClaimGroups; onSelect(id: string): void }): ReactElement {
  return (
    <div className="context-list">
      <ClaimGroup title="Needs review" nodes={props.groups.review} onSelect={props.onSelect} />
      <ClaimGroup title="Verified" nodes={props.groups.verified} onSelect={props.onSelect} />
      <ClaimGroup title="Inactive" nodes={props.groups.inactive} onSelect={props.onSelect} />
    </div>
  );
}

function ClaimGroup(props: { title: string; nodes: ContextGraphNode[]; onSelect(id: string): void }): ReactElement | null {
  if (props.nodes.length === 0) return null;
  return (
    <section className="context-claim-group">
      <h3>{props.title}<span>{props.nodes.length}</span></h3>
      {props.nodes.map((node) => (
        <button key={node.id} type="button" onClick={() => props.onSelect(node.id)}>
          <i className={`claim-health health-${node.health}`} />
          <span>
            <strong>{node.id}</strong>
            <small>{node.claim}</small>
          </span>
          <em>{node.policy === "blocking" && (node.health === "impacted" || node.health === "invalid") ? "Blocking" : claimTypeLabel(node.type)}</em>
        </button>
      ))}
    </section>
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

interface ClaimGroups {
  review: ContextGraphNode[];
  verified: ContextGraphNode[];
  inactive: ContextGraphNode[];
}

function groupClaims(nodes: ContextGraphNode[]): ClaimGroups {
  const review: ContextGraphNode[] = [];
  const verified: ContextGraphNode[] = [];
  const inactive: ContextGraphNode[] = [];
  for (const node of nodes) {
    if (node.health === "impacted" || node.health === "invalid") review.push(node);
    else if (node.health === "inactive") inactive.push(node);
    else verified.push(node);
  }
  const byBlocking = (left: ContextGraphNode, right: ContextGraphNode) => {
    if (left.policy === right.policy) return left.id.localeCompare(right.id);
    return left.policy === "blocking" ? -1 : 1;
  };
  review.sort(byBlocking);
  verified.sort((left, right) => left.id.localeCompare(right.id));
  inactive.sort((left, right) => left.id.localeCompare(right.id));
  return { review, verified, inactive };
}

function emptyClaim(): ContextClaimDraft {
  return { id: "", type: "decision", lifecycle: "active", policy: "blocking", claim: "", why: null, owner: null, anchors: [], edges: [], tags: [] };
}

function cloneClaim(node: ContextGraphNode): ContextClaimDraft {
  return { id: node.id, type: node.type, lifecycle: node.lifecycle, policy: node.policy, claim: node.claim, why: node.why, owner: node.owner, anchors: node.anchors.map((anchor) => ({ ...anchor })), edges: node.edges.map((edge) => ({ ...edge })), tags: [...node.tags] };
}

function contextStatus(snapshot: ProjectContextSnapshot | null): { tone: "attention" | "empty" | "ready"; label: string } {
  if (!snapshot || snapshot.counts.total === 0) return { tone: "empty", label: "Empty" };
  if (snapshot.counts.impacted > 0 || snapshot.counts.blockingImpacted > 0) return { tone: "attention", label: "Needs review" };
  return { tone: "ready", label: `${snapshot.counts.active} verified` };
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
