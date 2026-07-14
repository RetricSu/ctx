export const CLAIM_TYPES = [
  "decision",
  "constraint",
  "architecture_fact",
] as const;

export type ClaimType = (typeof CLAIM_TYPES)[number];

export const CLAIM_STATUSES = [
  "current",
  "suspect",
  "stale",
  "superseded",
  "revoked",
  "orphaned",
] as const;

export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const EDGE_TYPES = [
  "depends_on",
  "derived_from",
  "supersedes",
  "implements",
  "constrains",
  "relates_to",
  "contradicts",
] as const;

export type EdgeType = (typeof EDGE_TYPES)[number];

export const DEFAULT_HARD_EDGE_TYPES = [
  "depends_on",
  "derived_from",
  "supersedes",
] as const satisfies readonly EdgeType[];

export interface FileAnchor {
  kind: "file";
  path: string;
  line_start?: number;
  line_end?: number;
  snippet_hash?: string;
  note?: string;
}

export type ContextAnchor = FileAnchor;

export interface ContextEdge {
  type: EdgeType;
  target: string;
  note?: string;
}

export interface ContextClaim {
  schema_version: 1;
  id: string;
  type: ClaimType;
  status: ClaimStatus;
  claim: string;
  why?: string;
  owner?: string;
  anchors: ContextAnchor[];
  edges?: ContextEdge[];
  tags?: string[];
}

export interface LoadedClaim {
  claim: ContextClaim;
  file_path: string;
}

export interface Diagnostic {
  level: "error" | "warning";
  code: string;
  message: string;
  claim_id?: string;
  file_path?: string;
}

export interface ValidationResult {
  repo_root: string;
  claims: LoadedClaim[];
  diagnostics: Diagnostic[];
}

export interface Impact {
  claim_id: string;
  reason: "anchor_changed" | "dependency_impacted";
  via?: string;
  changed_path?: string;
}

export interface RelevantClaim {
  claim: ContextClaim;
  score: number;
  reasons: string[];
}

