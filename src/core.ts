import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  CLAIM_STATUSES,
  CLAIM_TYPES,
  ContextClaim,
  ContextEdge,
  DEFAULT_HARD_EDGE_TYPES,
  Diagnostic,
  EDGE_TYPES,
  EdgeType,
  Impact,
  LoadedClaim,
  RelevantClaim,
  ValidationResult,
} from "./types.js";
import {
  isSafeRepoRelativePath,
  normalizeRepoPath,
  relativeToRepo,
  resolveRepoPath,
} from "./path-utils.js";

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

export function ctxDir(repoRoot: string): string {
  return path.join(repoRoot, ".ctx");
}

export function claimsDir(repoRoot: string): string {
  return path.join(ctxDir(repoRoot), "claims");
}

export function initializeProject(repoRoot: string): void {
  fs.mkdirSync(claimsDir(repoRoot), { recursive: true });
  fs.mkdirSync(path.join(ctxDir(repoRoot), "candidates"), { recursive: true });
  fs.mkdirSync(path.join(ctxDir(repoRoot), "cache"), { recursive: true });

  writeIfMissing(
    path.join(ctxDir(repoRoot), "config.json"),
    `${JSON.stringify(
      {
        schema_version: 1,
        claims_dir: ".ctx/claims",
        hard_edge_types: [...DEFAULT_HARD_EDGE_TYPES],
      },
      null,
      2,
    )}\n`,
  );

  writeIfMissing(path.join(ctxDir(repoRoot), "cache", ".gitignore"), "*\n!.gitignore\n");
}

export function loadClaims(repoRoot: string): { claims: LoadedClaim[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const dir = claimsDir(repoRoot);

  if (!fs.existsSync(dir)) {
    return {
      claims: [],
      diagnostics: [
        {
          level: "error",
          code: "ctx_missing",
          message: "No .ctx/claims directory found. Run ctx init first.",
        },
      ],
    };
  }

  const claims: LoadedClaim[] = [];

  for (const filePath of walkJsonFiles(dir)) {
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      if (isRecord(raw)) {
        claims.push({ claim: raw as unknown as ContextClaim, file_path: filePath });
      } else {
        diagnostics.push({
          level: "error",
          code: "claim_not_object",
          message: "Claim file must contain a JSON object.",
          file_path: filePath,
        });
      }
    } catch (error) {
      diagnostics.push({
        level: "error",
        code: "invalid_json",
        message: error instanceof Error ? error.message : String(error),
        file_path: filePath,
      });
    }
  }

  return { claims, diagnostics };
}

export function validateProject(repoRoot: string): ValidationResult {
  const loaded = loadClaims(repoRoot);
  const diagnostics = [...loaded.diagnostics];

  for (const loadedClaim of loaded.claims) {
    diagnostics.push(...validateClaimShape(loadedClaim.claim, loadedClaim.file_path));
    diagnostics.push(...validateAnchors(repoRoot, loadedClaim));
  }

  diagnostics.push(...validateGraph(loaded.claims));

  return {
    repo_root: repoRoot,
    claims: loaded.claims,
    diagnostics,
  };
}

export function addClaim(repoRoot: string, inputFile: string): string {
  const inputPath = path.resolve(inputFile);
  const raw = JSON.parse(fs.readFileSync(inputPath, "utf8")) as unknown;
  if (!isRecord(raw) || typeof raw.id !== "string" || !ID_PATTERN.test(raw.id)) {
    throw new Error("Input claim must be a JSON object with a valid id.");
  }

  initializeProject(repoRoot);
  const destination = path.join(claimsDir(repoRoot), `${raw.id}.json`);
  if (fs.existsSync(destination)) {
    throw new Error(`Claim already exists: ${relativeToRepo(repoRoot, destination)}`);
  }

  fs.writeFileSync(destination, `${JSON.stringify(raw, null, 2)}\n`);
  return destination;
}

export function buildGraph(claims: LoadedClaim[]): {
  nodes: ContextClaim[];
  edges: Array<ContextEdge & { source: string }>;
} {
  const nodes = claims.map((loaded) => loaded.claim);
  const edges = claims.flatMap((loaded) =>
    (loaded.claim.edges ?? []).map((edge) => ({ ...edge, source: loaded.claim.id })),
  );

  return { nodes, edges };
}

export function impactedClaims(
  claims: LoadedClaim[],
  changedFiles: string[],
  hardEdgeTypes: readonly EdgeType[] = DEFAULT_HARD_EDGE_TYPES,
): Impact[] {
  const normalizedChanged = new Set(changedFiles.map(normalizeRepoPath));
  const impacts = new Map<string, Impact>();

  for (const loaded of claims) {
    for (const anchor of loaded.claim.anchors ?? []) {
      const anchorPath = normalizeRepoPath(anchor.path);
      if (normalizedChanged.has(anchorPath)) {
        impacts.set(loaded.claim.id, {
          claim_id: loaded.claim.id,
          reason: "anchor_changed",
          changed_path: anchorPath,
        });
        break;
      }
    }
  }

  const hard = new Set<EdgeType>(hardEdgeTypes);
  const reverseDependencies = new Map<string, string[]>();
  for (const loaded of claims) {
    for (const edge of loaded.claim.edges ?? []) {
      if (!hard.has(edge.type)) {
        continue;
      }

      const dependents = reverseDependencies.get(edge.target) ?? [];
      dependents.push(loaded.claim.id);
      reverseDependencies.set(edge.target, dependents);
    }
  }

  const queue = [...impacts.keys()];
  for (let index = 0; index < queue.length; index += 1) {
    const impactedId = queue[index];
    if (!impactedId) {
      continue;
    }

    for (const dependent of reverseDependencies.get(impactedId) ?? []) {
      if (impacts.has(dependent)) {
        continue;
      }

      impacts.set(dependent, {
        claim_id: dependent,
        reason: "dependency_impacted",
        via: impactedId,
      });
      queue.push(dependent);
    }
  }

  return [...impacts.values()].sort((a, b) => a.claim_id.localeCompare(b.claim_id));
}

export function relevantClaims(claims: LoadedClaim[], input: string, limit = 10): RelevantClaim[] {
  const query = normalizeRepoPath(input.trim());
  const queryLower = query.toLowerCase();
  const queryTokens = queryLower.split(/[^a-z0-9._/-]+/).filter(Boolean);
  const matches: RelevantClaim[] = [];

  for (const loaded of claims) {
    const reasons: string[] = [];
    let score = 0;

    for (const anchor of loaded.claim.anchors ?? []) {
      const anchorPath = normalizeRepoPath(anchor.path);
      if (anchorPath === query) {
        score += 100;
        reasons.push(`anchor:${anchorPath}`);
      } else if (query && anchorPath.startsWith(`${query}/`)) {
        score += 70;
        reasons.push(`under:${query}`);
      } else if (sameDirectory(anchorPath, query)) {
        score += 35;
        reasons.push(`same-dir:${path.posix.dirname(anchorPath)}`);
      }
    }

    const haystack = [
      loaded.claim.id,
      loaded.claim.type,
      loaded.claim.status,
      loaded.claim.claim,
      loaded.claim.why ?? "",
      ...(loaded.claim.tags ?? []),
    ]
      .join(" ")
      .toLowerCase();

    for (const token of queryTokens) {
      if (token.length >= 3 && haystack.includes(token)) {
        score += 10;
        reasons.push(`text:${token}`);
      }
    }

    if (score > 0) {
      matches.push({ claim: loaded.claim, score, reasons: [...new Set(reasons)] });
    }
  }

  return matches.sort((a, b) => b.score - a.score || a.claim.id.localeCompare(b.claim.id)).slice(0, limit);
}

export function diagnosticCounts(diagnostics: Diagnostic[]): { errors: number; warnings: number } {
  return {
    errors: diagnostics.filter((diagnostic) => diagnostic.level === "error").length,
    warnings: diagnostics.filter((diagnostic) => diagnostic.level === "warning").length,
  };
}

export function hasErrors(diagnostics: Diagnostic[]): boolean {
  return diagnosticCounts(diagnostics).errors > 0;
}

export function sha256Text(text: string): string {
  return `sha256:${crypto.createHash("sha256").update(text).digest("hex")}`;
}

function validateClaimShape(claim: ContextClaim, filePath: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const claimId = typeof claim.id === "string" ? claim.id : undefined;

  if (claim.schema_version !== 1) {
    diagnostics.push(error("schema_version", "schema_version must be 1.", claimId, filePath));
  }

  if (typeof claim.id !== "string" || !ID_PATTERN.test(claim.id)) {
    diagnostics.push(error("invalid_id", "id must match /^[a-z0-9][a-z0-9._-]*$/.", claimId, filePath));
  }

  if (!isOneOf(claim.type, CLAIM_TYPES)) {
    diagnostics.push(error("invalid_type", `type must be one of: ${CLAIM_TYPES.join(", ")}.`, claimId, filePath));
  }

  if (!isOneOf(claim.status, CLAIM_STATUSES)) {
    diagnostics.push(
      error("invalid_status", `status must be one of: ${CLAIM_STATUSES.join(", ")}.`, claimId, filePath),
    );
  }

  if (typeof claim.claim !== "string" || claim.claim.trim().length === 0) {
    diagnostics.push(error("invalid_claim", "claim must be a non-empty string.", claimId, filePath));
  }

  if (!Array.isArray(claim.anchors)) {
    diagnostics.push(error("invalid_anchors", "anchors must be an array.", claimId, filePath));
  } else if (claim.status === "current" && claim.anchors.length === 0) {
    diagnostics.push(error("missing_anchor", "current claims must have at least one anchor.", claimId, filePath));
  }

  for (const edge of claim.edges ?? []) {
    if (!isRecord(edge)) {
      diagnostics.push(error("invalid_edge", "edge must be an object.", claimId, filePath));
      continue;
    }

    if (!isOneOf(edge.type, EDGE_TYPES)) {
      diagnostics.push(error("invalid_edge_type", `edge type must be one of: ${EDGE_TYPES.join(", ")}.`, claimId, filePath));
    }

    if (typeof edge.target !== "string" || !ID_PATTERN.test(edge.target)) {
      diagnostics.push(error("invalid_edge_target", "edge target must be a valid claim id.", claimId, filePath));
    }
  }

  return diagnostics;
}

function validateAnchors(repoRoot: string, loaded: LoadedClaim): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  if (!Array.isArray(loaded.claim.anchors)) {
    return diagnostics;
  }

  for (const anchor of loaded.claim.anchors) {
    if (!isRecord(anchor) || anchor.kind !== "file") {
      diagnostics.push(error("invalid_anchor", "only file anchors are supported in v1.", loaded.claim.id, loaded.file_path));
      continue;
    }

    if (typeof anchor.path !== "string" || !isSafeRepoRelativePath(anchor.path)) {
      diagnostics.push(
        error("invalid_anchor_path", "anchor.path must be a safe repo-relative path.", loaded.claim.id, loaded.file_path),
      );
      continue;
    }

    const absolute = resolveRepoPath(repoRoot, anchor.path);
    if (!fs.existsSync(absolute)) {
      const level = loaded.claim.status === "current" ? "error" : "warning";
      diagnostics.push({
        level,
        code: "anchor_missing",
        message: `Anchor file does not exist: ${normalizeRepoPath(anchor.path)}`,
        claim_id: loaded.claim.id,
        file_path: loaded.file_path,
      });
      continue;
    }

    if (!validateLineNumbers(anchor.line_start, anchor.line_end)) {
      diagnostics.push(error("invalid_anchor_lines", "anchor line_start/line_end must be positive integers.", loaded.claim.id, loaded.file_path));
      continue;
    }

    if (anchor.snippet_hash) {
      if (!anchor.line_start) {
        diagnostics.push(
          error("snippet_hash_without_lines", "snippet_hash requires line_start and optional line_end.", loaded.claim.id, loaded.file_path),
        );
        continue;
      }

      const snippet = readLineRange(absolute, anchor.line_start, anchor.line_end ?? anchor.line_start);
      const actual = sha256Text(snippet);
      if (actual !== anchor.snippet_hash) {
        diagnostics.push({
          level: "error",
          code: "snippet_hash_mismatch",
          message: `Snippet hash mismatch for ${normalizeRepoPath(anchor.path)}. Expected ${anchor.snippet_hash}, got ${actual}.`,
          claim_id: loaded.claim.id,
          file_path: loaded.file_path,
        });
      }
    }
  }

  return diagnostics;
}

function validateGraph(claims: LoadedClaim[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const ids = new Map<string, LoadedClaim>();

  for (const loaded of claims) {
    if (typeof loaded.claim.id !== "string") {
      continue;
    }

    const previous = ids.get(loaded.claim.id);
    if (previous) {
      diagnostics.push({
        level: "error",
        code: "duplicate_id",
        message: `Duplicate claim id also found at ${previous.file_path}.`,
        claim_id: loaded.claim.id,
        file_path: loaded.file_path,
      });
    }
    ids.set(loaded.claim.id, loaded);
  }

  for (const loaded of claims) {
    for (const edge of loaded.claim.edges ?? []) {
      if (isRecord(edge) && typeof edge.target === "string" && !ids.has(edge.target)) {
        diagnostics.push(error("missing_edge_target", `Missing edge target: ${edge.target}`, loaded.claim.id, loaded.file_path));
      }
    }
  }

  diagnostics.push(...detectHardEdgeCycles(claims));
  return diagnostics;
}

function detectHardEdgeCycles(claims: LoadedClaim[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const hard = new Set<EdgeType>(DEFAULT_HARD_EDGE_TYPES);
  const adjacency = new Map<string, string[]>();

  for (const loaded of claims) {
    adjacency.set(
      loaded.claim.id,
      (loaded.claim.edges ?? [])
        .filter((edge) => hard.has(edge.type))
        .map((edge) => edge.target),
    );
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();

  function visit(id: string, stack: string[]): void {
    if (visited.has(id)) {
      return;
    }

    if (visiting.has(id)) {
      const cycleStart = stack.indexOf(id);
      const cycle = [...stack.slice(cycleStart), id].join(" -> ");
      diagnostics.push({
        level: "error",
        code: "hard_edge_cycle",
        message: `Hard dependency cycle detected: ${cycle}`,
        claim_id: id,
      });
      return;
    }

    visiting.add(id);
    for (const next of adjacency.get(id) ?? []) {
      if (adjacency.has(next)) {
        visit(next, [...stack, id]);
      }
    }
    visiting.delete(id);
    visited.add(id);
  }

  for (const id of adjacency.keys()) {
    visit(id, []);
  }

  return diagnostics;
}

function walkJsonFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkJsonFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

function writeIfMissing(filePath: string, content: string): void {
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, content);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends readonly string[]>(value: unknown, values: T): value is T[number] {
  return typeof value === "string" && values.includes(value);
}

function error(code: string, message: string, claimId?: string, filePath?: string): Diagnostic {
  const diagnostic: Diagnostic = {
    level: "error",
    code,
    message,
  };
  if (claimId !== undefined) {
    diagnostic.claim_id = claimId;
  }
  if (filePath !== undefined) {
    diagnostic.file_path = filePath;
  }
  return diagnostic;
}

function validateLineNumbers(start?: number, end?: number): boolean {
  if (start === undefined && end === undefined) {
    return true;
  }

  if (start === undefined || !Number.isInteger(start) || start < 1) {
    return false;
  }

  if (end === undefined) {
    return true;
  }

  return Number.isInteger(end) && end >= start;
}

function readLineRange(filePath: string, lineStart: number, lineEnd: number): string {
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  return lines.slice(lineStart - 1, lineEnd).join("\n");
}

function sameDirectory(left: string, right: string): boolean {
  if (!left || !right || !right.includes("/")) {
    return false;
  }

  return path.posix.dirname(left) === path.posix.dirname(right);
}
