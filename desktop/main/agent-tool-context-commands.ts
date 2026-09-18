import type {
  CandidateRecord,
  ContextAnchorDraft,
  ContextClaimLifecycle,
  ContextClaimPolicy,
  ContextClaimType,
  ContextEdgeDraft,
  ProjectContextSnapshot,
} from "../shared/ipc.js";
import type { ToolContext, ToolDefinition } from "./agent-tools.js";
import { optionalEnum, optionalNullableText } from "./agent-tool-parse.js";

export const LIST_CONTEXT_NAME = "list_context";
export const LIST_CONTEXT_DESCRIPTION = "List accepted Context claims, statuses, and validation diagnostics for this task worktree.";

export const LIST_CANDIDATES_NAME = "list_candidates";
export const LIST_CANDIDATES_DESCRIPTION = "List discovered context candidates for this task.";

export const PROTECT_CANDIDATE_NAME = "protect_candidate";
export const PROTECT_CANDIDATE_DESCRIPTION = "Accept a pending candidate as a permanent project Context claim. Requires human approval.";

export const USE_CANDIDATE_FOR_TASK_NAME = "use_candidate_for_task";
export const USE_CANDIDATE_FOR_TASK_DESCRIPTION = "Adopt a candidate for this task only without adding it to permanent project Context. Requires human approval.";

export const IGNORE_CANDIDATE_NAME = "ignore_candidate";
export const IGNORE_CANDIDATE_DESCRIPTION = "Ignore a candidate so it is not added to Context or this task. Requires human approval.";

export const VERIFY_CLAIM_NAME = "verify_claim";
export const VERIFY_CLAIM_DESCRIPTION = "Verify a Context claim in this task's worktree to resolve impacts. Requires human approval.";

export const SAVE_CLAIM_NAME = "save_claim";
export const SAVE_CLAIM_DESCRIPTION = "Create or update a Context claim in this task's worktree. Requires human approval.";

export const DELETE_CLAIM_NAME = "delete_claim";
export const DELETE_CLAIM_DESCRIPTION = "Delete a Context claim from this task's worktree. Requires human approval.";

export interface ListContextInput {
  query?: string | null;
}

export interface ListCandidatesInput {
  query?: string | null;
  decision?: string | null;
}

export interface ProtectCandidateInput {
  candidateId: string;
}

export interface UseCandidateForTaskInput {
  candidateId: string;
}

export interface IgnoreCandidateInput {
  candidateId: string;
}

export interface VerifyClaimInput {
  claimId: string;
}

export interface SaveClaimInput {
  id: string;
  claim: string;
  type?: ContextClaimType;
  lifecycle?: ContextClaimLifecycle;
  policy?: ContextClaimPolicy;
  why?: string | null;
  owner?: string | null;
  anchors?: string | ContextAnchorDraft[] | undefined;
  edges?: string | ContextEdgeDraft[] | undefined;
  tags?: string | string[] | undefined;
  previousId?: string | null;
}

export interface DeleteClaimInput {
  claimId: string;
}

export function listContextTool(
  execute: (input: ListContextInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: LIST_CONTEXT_NAME,
    description: LIST_CONTEXT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Optional filter on claim id or text." },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseListContextInput,
    execute: (input, context) => execute(input as ListContextInput, context),
    pi: {
      label: "List Context",
      promptSnippet: "List accepted Context claims in the worktree",
      promptGuidelines: [
        "Use list_context to inspect current accepted claims, policy, and validation status.",
      ],
    },
  };
}

export function parseListContextInput(input: unknown): ListContextInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  return {
    query: optionalNullableText(record.query, "query"),
  };
}

export function listCandidatesTool(
  execute: (input: ListCandidatesInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: LIST_CANDIDATES_NAME,
    description: LIST_CANDIDATES_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Optional filter on candidate claim text or id." },
        decision: {
          type: "string",
          enum: ["all", "pending", "protected", "task_only", "ignored"],
          description: "Optional filter by candidate status: all, pending, protected, task_only, ignored.",
        },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseListCandidatesInput,
    execute: (input, context) => execute(input as ListCandidatesInput, context),
    pi: {
      label: "List Candidates",
      promptSnippet: "List discovered candidates for this task",
      promptGuidelines: [
        "Use list_candidates to inspect candidates discovered for this task.",
      ],
    },
  };
}

export function parseListCandidatesInput(input: unknown): ListCandidatesInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  return {
    query: optionalNullableText(record.query, "query"),
    decision: optionalNullableText(record.decision, "decision"),
  };
}

export function protectCandidateTool(
  execute: (input: ProtectCandidateInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: PROTECT_CANDIDATE_NAME,
    description: PROTECT_CANDIDATE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        candidateId: { type: "string", description: "Candidate id to protect as an accepted claim." },
      },
      required: ["candidateId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseProtectCandidateInput,
    execute: (input, context) => execute(input as ProtectCandidateInput, context),
    pi: {
      label: "Protect Candidate",
      promptSnippet: "Accept a candidate as permanent Context (requires human approval)",
      promptGuidelines: [
        "Use protect_candidate only when the candidate should become a permanent project Context claim.",
      ],
    },
  };
}

export function parseProtectCandidateInput(input: unknown): ProtectCandidateInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const candidateId = typeof record.candidateId === "string" && record.candidateId.trim()
    ? record.candidateId.trim()
    : undefined;
  if (!candidateId) throw new Error("candidateId required");
  return { candidateId };
}

export function useCandidateForTaskTool(
  execute: (input: UseCandidateForTaskInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: USE_CANDIDATE_FOR_TASK_NAME,
    description: USE_CANDIDATE_FOR_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        candidateId: { type: "string", description: "Candidate id to mark as task-only context." },
      },
      required: ["candidateId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseUseCandidateForTaskInput,
    execute: (input, context) => execute(input as UseCandidateForTaskInput, context),
    pi: {
      label: "Use Candidate for Task",
      promptSnippet: "Mark a candidate as task-only (requires human approval)",
      promptGuidelines: [
        "Use use_candidate_for_task when a candidate is relevant to this task only.",
      ],
    },
  };
}

export function parseUseCandidateForTaskInput(input: unknown): UseCandidateForTaskInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const candidateId = typeof record.candidateId === "string" && record.candidateId.trim()
    ? record.candidateId.trim()
    : undefined;
  if (!candidateId) throw new Error("candidateId required");
  return { candidateId };
}

export function ignoreCandidateTool(
  execute: (input: IgnoreCandidateInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: IGNORE_CANDIDATE_NAME,
    description: IGNORE_CANDIDATE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        candidateId: { type: "string", description: "Candidate id to ignore." },
      },
      required: ["candidateId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseIgnoreCandidateInput,
    execute: (input, context) => execute(input as IgnoreCandidateInput, context),
    pi: {
      label: "Ignore Candidate",
      promptSnippet: "Ignore a candidate (requires human approval)",
      promptGuidelines: [
        "Use ignore_candidate to dismiss an irrelevant candidate.",
      ],
    },
  };
}

export function parseIgnoreCandidateInput(input: unknown): IgnoreCandidateInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const candidateId = typeof record.candidateId === "string" && record.candidateId.trim()
    ? record.candidateId.trim()
    : undefined;
  if (!candidateId) throw new Error("candidateId required");
  return { candidateId };
}

export function verifyClaimTool(
  execute: (input: VerifyClaimInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: VERIFY_CLAIM_NAME,
    description: VERIFY_CLAIM_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        claimId: { type: "string", description: "Claim id to verify against current worktree files." },
      },
      required: ["claimId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseVerifyClaimInput,
    execute: (input, context) => execute(input as VerifyClaimInput, context),
    pi: {
      label: "Verify Claim",
      promptSnippet: "Verify a claim in the worktree (requires human approval)",
      promptGuidelines: [
        "Use verify_claim to resolve impacts on a claim after inspecting evidence.",
      ],
    },
  };
}

export function parseVerifyClaimInput(input: unknown): VerifyClaimInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const claimId = typeof record.claimId === "string" && record.claimId.trim()
    ? record.claimId.trim()
    : undefined;
  if (!claimId) throw new Error("claimId required");
  return { claimId };
}

export function saveClaimTool(
  execute: (input: SaveClaimInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: SAVE_CLAIM_NAME,
    description: SAVE_CLAIM_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "Claim id, for example product.deterministic-core." },
        claim: { type: "string", description: "Single declarative statement of truth." },
        type: {
          type: "string",
          enum: ["decision", "constraint", "architecture_fact"],
          description: "Claim type: decision, constraint, or architecture_fact. Default architecture_fact.",
        },
        lifecycle: {
          type: "string",
          enum: ["active", "superseded", "revoked"],
          description: "Lifecycle: active, superseded, or revoked. Default active.",
        },
        policy: {
          type: "string",
          enum: ["blocking", "advisory"],
          description: "Policy: blocking or advisory. Default advisory.",
        },
        why: { type: "string", description: "Rationale for this claim." },
        owner: { type: "string", description: "Owner or domain steward." },
        anchors: { type: "string", description: "Evidence file paths (comma or newline separated)." },
        edges: { type: "string", description: "Relationship edges, for example depends_on:repo.identity." },
        tags: { type: "string", description: "Comma-separated tags." },
        previousId: { type: "string", description: "Previous claim id if renaming." },
      },
      required: ["id", "claim"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseSaveClaimInput,
    execute: (input, context) => execute(input as SaveClaimInput, context),
    pi: {
      label: "Save Claim",
      promptSnippet: "Create or update a Context claim (requires human approval)",
      promptGuidelines: [
        "Use save_claim to author or update a Context claim in the task worktree.",
      ],
    },
  };
}

export function parseSaveClaimInput(input: unknown): SaveClaimInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : undefined;
  if (!id) throw new Error("id required");
  const claim = typeof record.claim === "string" && record.claim.trim() ? record.claim.trim() : undefined;
  if (!claim) throw new Error("claim required");
  const type = optionalEnum(record.type, ["decision", "constraint", "architecture_fact"] as const, "type") ?? "architecture_fact";
  const lifecycle = optionalEnum(record.lifecycle, ["active", "superseded", "revoked"] as const, "lifecycle") ?? "active";
  const policy = optionalEnum(record.policy, ["blocking", "advisory"] as const, "policy") ?? "advisory";
  const why = optionalNullableText(record.why, "why");
  const owner = optionalNullableText(record.owner, "owner");
  const previousId = optionalNullableText(record.previousId, "previousId");
  let anchors: string | ContextAnchorDraft[] | undefined;
  if (Array.isArray(record.anchors)) {
    anchors = parseAnchorList(record.anchors);
  } else if (typeof record.anchors === "string") {
    anchors = record.anchors;
  }
  let edges: string | ContextEdgeDraft[] | undefined;
  if (Array.isArray(record.edges)) {
    edges = parseEdgeList(record.edges);
  } else if (typeof record.edges === "string") {
    edges = record.edges;
  }
  let tags: string | string[] | undefined;
  if (Array.isArray(record.tags)) {
    tags = record.tags.filter((t): t is string => typeof t === "string" && Boolean(t.trim())).map((t) => t.trim());
  } else if (typeof record.tags === "string") {
    tags = record.tags;
  }
  return {
    id,
    claim,
    type,
    lifecycle,
    policy,
    why,
    owner,
    ...(anchors !== undefined ? { anchors } : {}),
    ...(edges !== undefined ? { edges } : {}),
    ...(tags !== undefined ? { tags } : {}),
    previousId,
  };
}

export function deleteClaimTool(
  execute: (input: DeleteClaimInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: DELETE_CLAIM_NAME,
    description: DELETE_CLAIM_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        claimId: { type: "string", description: "Claim id to delete." },
      },
      required: ["claimId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseDeleteClaimInput,
    execute: (input, context) => execute(input as DeleteClaimInput, context),
    pi: {
      label: "Delete Claim",
      promptSnippet: "Delete a Context claim (requires human approval)",
      promptGuidelines: [
        "Use delete_claim to remove a claim that is no longer valid.",
      ],
    },
  };
}

export function parseDeleteClaimInput(input: unknown): DeleteClaimInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const claimId = typeof record.claimId === "string" && record.claimId.trim()
    ? record.claimId.trim()
    : undefined;
  if (!claimId) throw new Error("claimId required");
  return { claimId };
}

export function parseAnchorString(value: string): ContextAnchorDraft[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parseAnchorList(parsed);
    } catch {
      // fallback
    }
  }
  return trimmed.split(/[\n,]/).map((item) => item.trim()).filter(Boolean).map((p) => ({
    path: p,
    watch: "file" as const,
    lineStart: null,
    lineEnd: null,
    note: null,
  }));
}

export function parseAnchorList(items: unknown[]): ContextAnchorDraft[] {
  return items.flatMap((item): ContextAnchorDraft[] => {
    if (!item) return [];
    if (typeof item === "string" && item.trim()) {
      return [{ path: item.trim(), watch: "file", lineStart: null, lineEnd: null, note: null }];
    }
    if (typeof item === "object" && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      if (typeof rec.path !== "string" || !rec.path.trim()) return [];
      const watch = rec.watch === "none" || rec.watch === "file" || rec.watch === "lines" ? rec.watch : "file";
      const lineStart = typeof rec.lineStart === "number" ? rec.lineStart : typeof rec.line_start === "number" ? rec.line_start : null;
      const lineEnd = typeof rec.lineEnd === "number" ? rec.lineEnd : typeof rec.line_end === "number" ? rec.line_end : null;
      const note = typeof rec.note === "string" && rec.note.trim() ? rec.note.trim() : null;
      return [{ path: rec.path.trim(), watch, lineStart, lineEnd, note }];
    }
    return [];
  });
}

export function parseEdgeString(value: string): ContextEdgeDraft[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parseEdgeList(parsed);
    } catch {
      // fallback
    }
  }
  return trimmed.split(/[\n,]/).map((item) => item.trim()).filter(Boolean).flatMap((entry): ContextEdgeDraft[] => {
    const colon = entry.indexOf(":");
    if (colon > 0) {
      const typeStr = entry.slice(0, colon).trim();
      const target = entry.slice(colon + 1).trim();
      const validTypes = ["depends_on", "derived_from", "supersedes", "implements", "constrains", "relates_to", "contradicts"] as const;
      if (validTypes.includes(typeStr as (typeof validTypes)[number]) && target) {
        return [{ type: typeStr as (typeof validTypes)[number], target, note: null }];
      }
    }
    return [];
  });
}

export function parseEdgeList(items: unknown[]): ContextEdgeDraft[] {
  const validTypes = new Set(["depends_on", "derived_from", "supersedes", "implements", "constrains", "relates_to", "contradicts"]);
  return items.flatMap((item): ContextEdgeDraft[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const rec = item as Record<string, unknown>;
    if (typeof rec.target !== "string" || !rec.target.trim()) return [];
    if (typeof rec.type !== "string" || !validTypes.has(rec.type)) return [];
    const note = typeof rec.note === "string" && rec.note.trim() ? rec.note.trim() : null;
    return [{ type: rec.type as ContextEdgeDraft["type"], target: rec.target.trim(), note }];
  });
}

export function formatContextList(snapshot: ProjectContextSnapshot, query: string | null = null): string {
  let nodes = snapshot.nodes;
  if (query) {
    const needle = query.toLowerCase();
    nodes = nodes.filter((node) => node.id.toLowerCase().includes(needle) || node.claim.toLowerCase().includes(needle));
  }
  if (nodes.length === 0) {
    return query ? `No matching Context claims for "${query}".` : "No Context claims found in this worktree.";
  }
  const lines = nodes.map((node) => {
    const healthBadge = node.health !== "clean" ? ` [${node.health}]` : "";
    return `- ${node.id} [${node.type}/${node.lifecycle}/${node.policy}]${healthBadge}: ${node.claim}`;
  });
  const diagCount = snapshot.diagnostics.length;
  const header = `Context claims (${snapshot.counts.active} active, ${snapshot.counts.impacted} impacted${diagCount > 0 ? `, ${diagCount} diagnostics` : ""}):`;
  return [header, ...lines].join("\n");
}

export function formatCandidateList(
  candidates: CandidateRecord[],
  query: string | null = null,
  decision: string | null = null,
): string {
  let list = candidates;
  if (decision && decision !== "all") {
    list = list.filter((cand) => cand.decision === decision);
  }
  if (query) {
    const needle = query.toLowerCase();
    list = list.filter((cand) => cand.id.toLowerCase().includes(needle) || cand.claim.toLowerCase().includes(needle));
  }
  if (list.length === 0) {
    return query || decision ? "No matching candidates." : "No candidates found for this task.";
  }
  const lines = list.map((cand) => {
    const target = cand.acceptedClaimId ? ` -> ${cand.acceptedClaimId}` : "";
    const evidence = cand.evidence ? ` (${cand.evidence.path}:${cand.evidence.lineStart}-${cand.evidence.lineEnd})` : "";
    return `- ${cand.id} [${cand.decision}${target}]: ${cand.claim}${evidence}`;
  });
  return [`Candidates (${list.length} shown, ${candidates.length} total):`, ...lines].join("\n");
}
