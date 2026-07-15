export const CLAIM_TYPES = [
  "decision",
  "constraint",
  "architecture_fact",
] as const;

export type ClaimType = (typeof CLAIM_TYPES)[number];

export const CLAIM_LIFECYCLES = [
  "active",
  "superseded",
  "revoked",
] as const;

export type ClaimLifecycle = (typeof CLAIM_LIFECYCLES)[number];

export const CLAIM_POLICIES = [
  "blocking",
  "advisory",
] as const;

export type ClaimPolicy = (typeof CLAIM_POLICIES)[number];

export const ANCHOR_WATCH_MODES = [
  "none",
  "file",
  "lines",
] as const;

export type AnchorWatchMode = (typeof ANCHOR_WATCH_MODES)[number];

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
  watch: AnchorWatchMode;
  line_start?: number;
  line_end?: number;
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
  lifecycle: ClaimLifecycle;
  policy: ClaimPolicy;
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

export interface ClaimVerification {
  policy: ClaimPolicy;
  claim_hash: string;
  semantic_hash: string;
  anchors: Record<string, string>;
  dependencies: Record<string, string>;
}

export interface VerificationLock {
  schema_version: 1;
  claims: Record<string, ClaimVerification>;
}

export const IMPACT_REASONS = [
  "unverified",
  "claim_missing",
  "claim_changed",
  "anchor_unverified",
  "anchor_changed",
  "dependency_unverified",
  "dependency_changed",
  "dependency_impacted",
] as const;

export type ImpactReason = (typeof IMPACT_REASONS)[number];

export interface ImpactCause {
  reason: ImpactReason;
  anchor?: string;
  via?: string;
}

export interface ClaimImpact {
  claim_id: string;
  policy: ClaimPolicy;
  causes: ImpactCause[];
}

export interface ProjectState extends ValidationResult {
  impacts: ClaimImpact[];
}

export interface DiffImpact {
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
