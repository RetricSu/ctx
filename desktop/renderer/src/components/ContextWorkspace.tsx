import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  CircleAlert,
  List,
  Plus,
  RefreshCw,
  Search,
  Waypoints,
  X,
} from "lucide-react";
import type {
  ContextClaimDraft,
  ContextClaimType,
  ContextEdgeType,
  ContextGraphEdge,
  ContextGraphNode,
  ProjectContextSnapshot,
  SaveProjectClaimInput,
  DeleteProjectClaimInput,
} from "../../../shared/ipc.js";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails.js";

interface ContextWorkspaceProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  showTrigger?: boolean;
  initialView?: ContextView;
  snapshot: ProjectContextSnapshot | null;
  loading: boolean;
  busy: boolean;
  readOnly: boolean;
  projectName: string;
  needsAttention: boolean;
  onReload(): void;
  onSave(input: SaveProjectClaimInput): Promise<void>;
  onDelete(input: DeleteProjectClaimInput): Promise<void>;
  onVerify(claimId: string): Promise<void>;
}

type ContextPane = "list" | "detail" | "edit";
type ContextView = "list" | "graph";

export function ContextWorkspace(props: ContextWorkspaceProps): ReactElement {
  const panelRef = useRef<HTMLDetailsElement>(null);
  const showTrigger = props.showTrigger ?? true;
  useDismissibleDetails(panelRef);
  const [pane, setPane] = useState<ContextPane>("list");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ContextClaimDraft | null>(null);
  const [view, setViewState] = useState<ContextView>(props.initialView ?? readContextView);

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
  const highlightIds = useMemo(() => (query.trim() ? new Set(nodes.map((node) => node.id)) : null), [nodes, query]);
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
  const setView = (next: ContextView) => {
    setViewState(next);
    try {
      window.localStorage.setItem(CONTEXT_VIEW_KEY, next);
    } catch {
      // Storage is best-effort; the toggle still works for the session.
    }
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
  const remove = async () => {
    if (!selected || !props.snapshot) return;
    try {
      await props.onDelete({
        repoId: props.snapshot.repoId,
        claimId: selected.id,
        expectedFileHash: selected.fileHash,
      });
    } catch {
      return;
    }
    setSelectedId(null);
    setDraft(null);
    setPane("list");
  };

  return (
    <details
      className={`context-control${showTrigger ? "" : " is-panel-only"}`}
      ref={panelRef}
      open={props.open}
      onToggle={(event) => props.onOpenChange(event.currentTarget.open)}
    >
      {showTrigger ? (
        <summary
          aria-label={`${props.projectName} Context${props.needsAttention || status.tone === "attention" ? ", needs attention" : ""}`}
          title={`${props.projectName} Context`}
        >
          <Waypoints size={16} />
          {props.needsAttention || status.tone === "attention" ? <i aria-hidden="true" /> : null}
        </summary>
      ) : <summary className="context-control-hidden-trigger" aria-hidden="true" tabIndex={-1} />}

      <section className="context-control-panel" aria-label="Project context">
        <header className="context-control-heading">
          {pane === "list" ? (
            <>
              <span className="context-control-avatar"><Waypoints size={17} /></span>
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
            view={view}
            highlightIds={highlightIds}
            onQuery={setQuery}
            onView={setView}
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
              {...(!props.readOnly && selected ? { onDelete: () => void remove() } : {})}
            />
          </div>
        ) : selected ? (
          <div className="context-control-body">
            <ClaimInspector
              node={selected}
              diagnostics={props.snapshot?.diagnostics.filter((diagnostic) => diagnostic.claimId === selected.id) ?? []}
              busy={props.busy}
              readOnly={props.readOnly}
              onEdit={beginEdit}
              onDelete={() => void remove()}
              onVerify={() => { void props.onVerify(selected.id).catch(() => undefined); }}
            />
          </div>
        ) : (
          <div className="context-inspector-empty"><Waypoints size={22} /><p>Select a claim to inspect its evidence.</p></div>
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
  view: ContextView;
  highlightIds: ReadonlySet<string> | null;
  onQuery(value: string): void;
  onView(view: ContextView): void;
  onReload(): void;
  onCreate(): void;
  onSelect(id: string): void;
}): ReactElement {
  const totalVisible = props.groups.review.length + props.groups.verified.length + props.groups.inactive.length;
  const hasAnyClaims = (props.snapshot?.nodes.length ?? 0) > 0;
  const invalidCount = props.snapshot?.nodes.filter((node) => node.health === "invalid").length ?? 0;
  const showEmpty = !props.loading && props.snapshot !== null && (props.view === "list" ? totalVisible === 0 : !hasAnyClaims);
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
                : invalidCount > 0
                  ? `${invalidCount} claim${invalidCount === 1 ? "" : "s"} have missing or invalid evidence.`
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
        <div className="context-view-toggle" role="group" aria-label="Context view">
          <button type="button" className={props.view === "list" ? "is-active" : ""} aria-pressed={props.view === "list"} onClick={() => props.onView("list")}>
            <List size={13} /> List
          </button>
          <button type="button" className={props.view === "graph" ? "is-active" : ""} aria-pressed={props.view === "graph"} onClick={() => props.onView("graph")}>
            <Waypoints size={13} /> Graph
          </button>
        </div>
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
        {showEmpty ? (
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
        {props.view === "graph" && props.snapshot && hasAnyClaims ? (
          <ClaimGraph
            nodes={props.snapshot.nodes}
            edges={props.snapshot.edges}
            highlightIds={props.highlightIds}
            onSelect={props.onSelect}
          />
        ) : null}
        {props.view === "list" && props.snapshot && totalVisible > 0 ? (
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

function ClaimGraph(props: {
  nodes: ContextGraphNode[];
  edges: ContextGraphEdge[];
  highlightIds: ReadonlySet<string> | null;
  onSelect(id: string): void;
}): ReactElement {
  const layout = useMemo(() => layoutClaimGraph(props.nodes), [props.nodes]);
  let edgeOrdinal = 0;
  const drawableEdges = props.edges.flatMap((edge, index) => {
    if (edge.source === edge.target) return [];
    const source = layout.placements.get(edge.source);
    const target = layout.placements.get(edge.target);
    if (!source || !target) return [];
    const labelT = 0.5 + ((edgeOrdinal % 3) - 1) * 0.16;
    edgeOrdinal += 1;
    return [{ edge, index, geometry: edgeGeometry(source, target, layout, labelT) }];
  });
  const edgeTypes = [...new Set(drawableEdges.map((item) => item.edge.type))];
  return (
    <div className="context-graph-scroll">
      <svg className="claim-graph" viewBox={`0 0 ${layout.width} ${layout.height}`} role="group" aria-label="Claim relationship graph">
        <defs>
          {edgeTypes.map((type) => (
            <marker key={type} id={`claim-edge-arrow-${type}`} viewBox="0 0 8 8" refX={7} refY={4} markerWidth={6.5} markerHeight={6.5} orient="auto-start-reverse">
              <path d="M 0 0 L 8 4 L 0 8 z" fill={EDGE_TYPE_COLORS[type]} />
            </marker>
          ))}
        </defs>
        {layout.lanes.map((lane) => (
          <g key={lane.type}>
            <rect x={lane.x + 3} y={GRAPH_HEADER - 2} width={lane.w - 6} height={layout.height - GRAPH_HEADER - 4} rx={9} fill={CLAIM_TYPE_COLORS[lane.type]} fillOpacity={0.035} />
            <rect x={lane.x + 3} y={4} width={lane.w - 6} height={23} rx={8} fill={CLAIM_TYPE_COLORS[lane.type]} fillOpacity={0.1} />
            <text className="claim-lane-label" x={lane.x + lane.w / 2} y={19} textAnchor="middle" fill={CLAIM_TYPE_COLORS[lane.type]}>
              {`${claimTypeLabel(lane.type)} · ${lane.count}`.toUpperCase()}
            </text>
          </g>
        ))}
        {drawableEdges.map(({ edge, index, geometry }) => {
          const dimmed = props.highlightIds !== null && (!props.highlightIds.has(edge.source) || !props.highlightIds.has(edge.target));
          return (
            <g key={`${edge.source}-${edge.target}-${index}`} className={dimmed ? "claim-graph-edge is-dim" : "claim-graph-edge"}>
              <title>{`${edge.source} ${edge.type.replaceAll("_", " ")} ${edge.target}${edge.note ? ` — ${edge.note}` : ""}`}</title>
              <path d={geometry.d} stroke={EDGE_TYPE_COLORS[edge.type]} markerEnd={`url(#claim-edge-arrow-${edge.type})`} />
            </g>
          );
        })}
        {props.nodes.map((node) => {
          const place = layout.placements.get(node.id);
          if (!place) return null;
          const title = claimTitle(node.id);
          const titleLines = wrapText(title, Math.max(8, Math.floor((place.w - 26) / 5.6)), 2);
          const claimLines = wrapText(node.claim, Math.max(10, Math.floor((place.w - 26) / 4.9)), 2);
          const dimmed = props.highlightIds !== null && !props.highlightIds.has(node.id);
          const className = [
            "claim-graph-node",
            node.health === "impacted" ? "is-review" : "",
            node.health === "invalid" ? "is-invalid" : "",
            node.health === "inactive" ? "is-inactive" : "",
            dimmed ? "is-dim" : "",
          ].filter(Boolean).join(" ");
          return (
            <g
              key={node.id}
              className={className}
              transform={`translate(${place.x} ${place.y})`}
              role="button"
              tabIndex={0}
              aria-label={`${title}. ${node.claim}`}
              onClick={() => props.onSelect(node.id)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                props.onSelect(node.id);
              }}
            >
              <title>{`${node.id}\n${node.claim}${node.why ? `\nWhy: ${node.why}` : ""}`}</title>
              <rect className="node-card" width={place.w} height={place.h} rx={9} />
              <rect width={3.5} height={place.h - 16} x={4.5} y={8} rx={1.75} fill={CLAIM_TYPE_COLORS[node.type]} />
              <text className="node-title" x={13} y={16}>
                {titleLines.map((line, lineIndex) => <tspan key={lineIndex} x={13} dy={lineIndex === 0 ? 0 : 11}>{line}</tspan>)}
              </text>
              <text className="node-claim" x={13} y={42}>
                {claimLines.map((line, lineIndex) => <tspan key={lineIndex} x={13} dy={lineIndex === 0 ? 0 : 10}>{line}</tspan>)}
              </text>
              <circle className={`node-health-dot health-${node.health}`} cx={16} cy={place.h - 12} r={3} />
              <text className="node-meta" x={23} y={place.h - 9}>{nodeHealthLabel(node.health)}</text>
              {node.policy === "blocking" ? <text className="node-policy" x={place.w - 7} y={place.h - 9} textAnchor="end">BLOCKING</text> : null}
            </g>
          );
        })}
        {drawableEdges.map(({ edge, index, geometry }) => {
          const dimmed = props.highlightIds !== null && (!props.highlightIds.has(edge.source) || !props.highlightIds.has(edge.target));
          return (
            <text
              key={`label-${edge.source}-${edge.target}-${index}`}
              className={dimmed ? "claim-graph-edge-label is-dim" : "claim-graph-edge-label"}
              x={geometry.labelX}
              y={geometry.labelY}
              textAnchor="middle"
              pointerEvents="none"
              fill={EDGE_TYPE_COLORS[edge.type]}
            >{edge.type.replaceAll("_", " ")}</text>
          );
        })}
      </svg>
      <div className="context-graph-legend">
        {layout.lanes.map((lane) => (
          <span key={lane.type}><i className="legend-dot" style={{ background: CLAIM_TYPE_COLORS[lane.type] }} />{claimTypeLabel(lane.type)}</span>
        ))}
        {edgeTypes.map((type) => (
          <span key={type}><i className="legend-line" style={{ borderColor: EDGE_TYPE_COLORS[type] }} />{type.replaceAll("_", " ")}</span>
        ))}
        {drawableEdges.length === 0 ? <span className="legend-hint">No relationships yet — link claims from the editor.</span> : null}
      </div>
    </div>
  );
}

function ClaimInspector(props: {
  node: ContextGraphNode;
  diagnostics: ProjectContextSnapshot["diagnostics"];
  busy: boolean;
  readOnly: boolean;
  onEdit(): void;
  onDelete(): void;
  onVerify(): void;
}): ReactElement {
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
      {node.causes.length > 0 || props.diagnostics.length > 0 ? (
        <section>
          <h3>Needs attention</h3>
          {props.diagnostics.map((diagnostic, index) => (
            <p className="claim-cause" key={`diagnostic-${index}`}><CircleAlert size={14} />{diagnostic.message}</p>
          ))}
          {node.causes.map((cause, index) => <p className="claim-cause" key={`cause-${index}`}><CircleAlert size={14} />{cause.reason.replaceAll("_", " ")}{cause.anchor ? ` · ${cause.anchor}` : ""}{cause.via ? ` · via ${cause.via}` : ""}</p>)}
        </section>
      ) : null}
      <div className="context-inspector-actions">
        {!props.readOnly ? <ClaimDeleteControl busy={props.busy} onDelete={props.onDelete} /> : null}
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
  onDelete?(): void;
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
      <div className="context-inspector-actions">{props.onDelete ? <ClaimDeleteControl busy={props.busy} onDelete={props.onDelete} /> : null}<button className="button-secondary" type="button" onClick={props.onCancel}>Cancel</button><button className="button-primary" type="submit" disabled={props.busy}>Save claim</button></div>
    </form>
  );
}

function ClaimDeleteControl(props: { busy: boolean; onDelete(): void }): ReactElement {
  const [confirming, setConfirming] = useState(false);
  return (
    <span className="claim-delete-control">
      {confirming ? (
        <span className="claim-delete-confirm">
          <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={props.onDelete}>Delete claim</button>
          <button className="button-quiet" type="button" disabled={props.busy} onClick={() => setConfirming(false)}>Keep</button>
        </span>
      ) : (
        <button className="button-quiet is-danger" type="button" disabled={props.busy} onClick={() => setConfirming(true)}>Delete</button>
      )}
    </span>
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

const CONTEXT_VIEW_KEY = "ctx-desktop:context-view";

function readContextView(): ContextView {
  try {
    return window.localStorage.getItem(CONTEXT_VIEW_KEY) === "graph" ? "graph" : "list";
  } catch {
    return "list";
  }
}

const GRAPH_WIDTH = 420;
const GRAPH_HEADER = 34;
const GRAPH_TOP_PAD = 8;
const GRAPH_BOTTOM_PAD = 14;
const GRAPH_NODE_H = 74;
const GRAPH_NODE_GAP = 12;
const GRAPH_NODE_PAD_X = 10;

const CLAIM_TYPE_COLORS: Record<ContextClaimType, string> = {
  decision: "#4f46e5",
  constraint: "#c2410c",
  architecture_fact: "#0f766e",
};

const EDGE_TYPE_COLORS: Record<ContextEdgeType, string> = {
  depends_on: "#4f46e5",
  derived_from: "#7c3aed",
  supersedes: "#64748b",
  implements: "#26835d",
  constrains: "#b45309",
  relates_to: "#9a9b9d",
  contradicts: "#be3e37",
};

interface ClaimPlacement {
  x: number;
  y: number;
  w: number;
  h: number;
  lane: number;
}

interface ClaimGraphLayout {
  width: number;
  height: number;
  lanes: { type: ContextClaimType; x: number; w: number; count: number }[];
  placements: Map<string, ClaimPlacement>;
}

function layoutClaimGraph(nodes: ContextGraphNode[]): ClaimGraphLayout {
  const laneTypes = (["decision", "constraint", "architecture_fact"] as ContextClaimType[])
    .filter((type) => nodes.some((node) => node.type === type));
  const effectiveLanes = laneTypes.length > 0 ? laneTypes : (["decision"] as ContextClaimType[]);
  const laneWidth = GRAPH_WIDTH / effectiveLanes.length;
  const nodeWidth = laneWidth - GRAPH_NODE_PAD_X * 2;
  const placements = new Map<string, ClaimPlacement>();
  const lanes = effectiveLanes.map((type, lane) => {
    const laneNodes = nodes.filter((node) => node.type === type).sort(compareGraphNodes);
    laneNodes.forEach((node, index) => {
      placements.set(node.id, {
        x: lane * laneWidth + GRAPH_NODE_PAD_X,
        y: GRAPH_HEADER + GRAPH_TOP_PAD + index * (GRAPH_NODE_H + GRAPH_NODE_GAP),
        w: nodeWidth,
        h: GRAPH_NODE_H,
        lane,
      });
    });
    return { type, x: lane * laneWidth, w: laneWidth, count: laneNodes.length };
  });
  const maxRows = Math.max(1, ...lanes.map((lane) => lane.count));
  const height = GRAPH_HEADER + GRAPH_TOP_PAD + maxRows * (GRAPH_NODE_H + GRAPH_NODE_GAP) - GRAPH_NODE_GAP + GRAPH_BOTTOM_PAD;
  return { width: GRAPH_WIDTH, height, lanes, placements };
}

function compareGraphNodes(left: ContextGraphNode, right: ContextGraphNode): number {
  const rank = (node: ContextGraphNode) => (node.health === "impacted" || node.health === "invalid" ? 0 : node.health === "inactive" ? 2 : 1);
  const rankDiff = rank(left) - rank(right);
  if (rankDiff !== 0) return rankDiff;
  if (left.policy !== right.policy) return left.policy === "blocking" ? -1 : 1;
  return left.id.localeCompare(right.id);
}

function edgeGeometry(source: ClaimPlacement, target: ClaimPlacement, layout: ClaimGraphLayout, labelT = 0.5): { d: string; labelX: number; labelY: number } {
  const sy = source.y + source.h / 2;
  const ty = target.y + target.h / 2;
  let x1: number;
  let x2: number;
  let c1x: number;
  let c2x: number;
  if (target.lane > source.lane) {
    x1 = source.x + source.w;
    x2 = target.x;
    const dx = Math.min(90, Math.max(26, (x2 - x1) * 0.5));
    c1x = x1 + dx;
    c2x = x2 - dx;
  } else if (target.lane < source.lane) {
    x1 = source.x;
    x2 = target.x + target.w;
    const dx = Math.min(90, Math.max(26, (x1 - x2) * 0.5));
    c1x = x1 - dx;
    c2x = x2 + dx;
  } else {
    const rightRoom = layout.width - (source.x + source.w);
    const leftRoom = source.x;
    const goRight = rightRoom >= leftRoom;
    const bulge = Math.min(16, Math.max(5, (goRight ? rightRoom : leftRoom) - 4)) * (goRight ? 1 : -1);
    x1 = goRight ? source.x + source.w : source.x;
    x2 = goRight ? target.x + target.w : target.x;
    c1x = x1 + bulge;
    c2x = x2 + bulge;
  }
  const mt = 1 - labelT;
  const labelX = mt * mt * mt * x1 + 3 * mt * mt * labelT * c1x + 3 * mt * labelT * labelT * c2x + labelT * labelT * labelT * x2;
  return {
    d: `M ${x1} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${x2} ${ty}`,
    labelX: Math.min(layout.width - 30, Math.max(30, labelX)),
    labelY: mt * mt * mt * sy + 3 * mt * mt * labelT * sy + 3 * mt * labelT * labelT * ty + labelT * labelT * labelT * ty - 4,
  };
}

function nodeHealthLabel(health: ContextGraphNode["health"]): string {
  if (health === "impacted") return "Review";
  if (health === "invalid") return "Invalid";
  if (health === "inactive") return "Inactive";
  return "Verified";
}

function claimTitle(id: string): string {
  const tail = id.split(".").pop() ?? id;
  const words = tail.split(/[-_]+/).filter(Boolean);
  if (words.length === 0) return id;
  return words.map((word) => (word[0] ?? "").toUpperCase() + word.slice(1)).join(" ");
}

function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= maxChars) {
      line = candidate;
      continue;
    }
    if (lines.length === maxLines - 1) return [...lines, truncateText(candidate, maxChars)];
    if (line) lines.push(line);
    line = truncateText(word, maxChars);
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

function truncateText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function emptyClaim(): ContextClaimDraft {
  return { id: "", type: "decision", lifecycle: "active", policy: "blocking", claim: "", why: null, owner: null, anchors: [], edges: [], tags: [] };
}

function cloneClaim(node: ContextGraphNode): ContextClaimDraft {
  return { id: node.id, type: node.type, lifecycle: node.lifecycle, policy: node.policy, claim: node.claim, why: node.why, owner: node.owner, anchors: node.anchors.map((anchor) => ({ ...anchor })), edges: node.edges.map((edge) => ({ ...edge })), tags: [...node.tags] };
}

function contextStatus(snapshot: ProjectContextSnapshot | null): { tone: "attention" | "empty" | "ready"; label: string } {
  if (!snapshot || snapshot.counts.total === 0) return { tone: "empty", label: "Empty" };
  const invalid = snapshot.nodes.some((node) => node.health === "invalid")
    || snapshot.diagnostics.some((diagnostic) => diagnostic.level === "error");
  if (invalid || snapshot.counts.impacted > 0 || snapshot.counts.blockingImpacted > 0) {
    return { tone: "attention", label: "Needs review" };
  }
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
