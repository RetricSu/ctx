import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  ANCHOR_WATCH_MODES,
  CLAIM_LIFECYCLES,
  CLAIM_POLICIES,
  CLAIM_TYPES,
  ClaimImpact,
  ClaimPolicy,
  ClaimVerification,
  ContextClaim,
  ContextEdge,
  DEFAULT_HARD_EDGE_TYPES,
  Diagnostic,
  DiffImpact,
  EDGE_TYPES,
  EdgeType,
  FileAnchor,
  ImpactCause,
  LoadedClaim,
  ProjectState,
  RelevantClaim,
  ValidationResult,
  VerificationLock,
} from "./types.js";
import {
  isSafeRepoRelativePath,
  normalizeRepoPath,
  relativeToRepo,
  resolveRepoPath,
} from "./path-utils.js";

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
/** Chunk size for reading only the wanted lines of a file-anchor target. */
const LINE_READ_CHUNK_BYTES = 64 * 1024;
const DEFAULT_AGENT_SKILL = [
  "---",
  "name: use-ctx",
  "description: Use this repository's ctx context graph when working in a repo that contains .ctx/, especially before code changes, after code changes, or when checking whether project claims still hold.",
  "---",
  "",
  "# Use ctx",
  "",
  "When a repository contains `.ctx/`, treat ctx as the repo-local source of important project claims. It supplements source code; it does not replace reading the relevant code.",
  "",
  "## Workflow",
  "",
  "1. Before changing files, run `ctx check` to see whether the context graph is valid.",
  "2. For files you expect to touch, run `ctx relevant <path>` and read the returned claims plus their anchored evidence.",
  "3. After changes, run `ctx impact` to find claims whose watched evidence or hard dependencies changed.",
  "4. Resolve every blocking impact before handoff. Update claims when the project meaning changed; otherwise verify reviewed claims with `ctx verify <claim-id...>`.",
  "5. Run `ctx check --ci` before final handoff when the repo can run the ctx CLI.",
  "",
  "## Verification Rules",
  "",
  "- Do not run `ctx verify` for claims you did not review against current evidence.",
  "- Do not treat a clean ctx graph as proof that the implementation is correct.",
  "- If the ctx CLI is unavailable, inspect `.ctx/claims/*.json` manually and report that automated ctx checks could not run.",
].join("\n") + "\n";

export function ctxDir(repoRoot: string): string {
  return path.join(repoRoot, ".ctx");
}

export function claimsDir(repoRoot: string): string {
  return path.join(ctxDir(repoRoot), "claims");
}

export function agentSkillPath(repoRoot: string): string {
  return path.join(ctxDir(repoRoot), "agent", "SKILL.md");
}

export function lockPath(repoRoot: string): string {
  return path.join(ctxDir(repoRoot), "lock.json");
}

export function initializeProject(repoRoot: string): void {
  fs.mkdirSync(claimsDir(repoRoot), { recursive: true });
  fs.mkdirSync(path.join(ctxDir(repoRoot), "agent"), { recursive: true });
  fs.mkdirSync(path.join(ctxDir(repoRoot), "candidates"), { recursive: true });
  fs.mkdirSync(path.join(ctxDir(repoRoot), "cache"), { recursive: true });

  writeIfMissing(
    path.join(ctxDir(repoRoot), "config.json"),
    `${JSON.stringify(
      {
        schema_version: 1,
        claims_dir: ".ctx/claims",
        verification_lock: ".ctx/lock.json",
        hard_edge_types: [...DEFAULT_HARD_EDGE_TYPES],
      },
      null,
      2,
    )}\n`,
  );

  writeIfMissing(
    lockPath(repoRoot),
    `${JSON.stringify({ schema_version: 1, claims: {} }, null, 2)}\n`,
  );
  writeIfMissing(agentSkillPath(repoRoot), DEFAULT_AGENT_SKILL);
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
        diagnostics.push(error("claim_not_object", "Claim file must contain a JSON object.", undefined, filePath));
      }
    } catch (parseError) {
      diagnostics.push(
        error(
          "invalid_json",
          parseError instanceof Error ? parseError.message : String(parseError),
          undefined,
          filePath,
        ),
      );
    }
  }

  return { claims, diagnostics };
}

export function loadVerificationLock(repoRoot: string): {
  lock: VerificationLock;
  diagnostics: Diagnostic[];
} {
  const filePath = lockPath(repoRoot);
  const empty: VerificationLock = { schema_version: 1, claims: {} };

  if (!fs.existsSync(filePath)) {
    return {
      lock: empty,
      diagnostics: [error("lock_missing", "No .ctx/lock.json found. Run ctx init first.", undefined, filePath)],
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  } catch (parseError) {
    return {
      lock: empty,
      diagnostics: [
        error(
          "invalid_lock_json",
          parseError instanceof Error ? parseError.message : String(parseError),
          undefined,
          filePath,
        ),
      ],
    };
  }

  if (!isRecord(raw) || raw.schema_version !== 1 || !isRecord(raw.claims)) {
    return {
      lock: empty,
      diagnostics: [error("invalid_lock", "lock.json must contain schema_version 1 and a claims object.", undefined, filePath)],
    };
  }

  const diagnostics: Diagnostic[] = [];
  const claims: Record<string, ClaimVerification> = {};

  for (const [claimId, value] of Object.entries(raw.claims)) {
    if (!isClaimVerification(value)) {
      diagnostics.push(error("invalid_lock_entry", `Invalid verification entry for ${claimId}.`, claimId, filePath));
      continue;
    }
    claims[claimId] = value;
  }

  return { lock: { schema_version: 1, claims }, diagnostics };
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

export function inspectProject(repoRoot: string): ProjectState {
  const validation = validateProject(repoRoot);
  const loadedLock = loadVerificationLock(repoRoot);
  const diagnostics = [...validation.diagnostics, ...loadedLock.diagnostics];

  const claimIds = new Set(validation.claims.map((loaded) => loaded.claim.id));
  for (const claimId of Object.keys(loadedLock.lock.claims)) {
    if (!claimIds.has(claimId)) {
      diagnostics.push({
        level: "warning",
        code: "orphaned_lock_entry",
        message: "Verification entry has no corresponding claim.",
        claim_id: claimId,
        file_path: lockPath(repoRoot),
      });
    }
  }

  const impacts = hasErrors(diagnostics)
    ? []
    : projectImpacts(repoRoot, validation.claims, loadedLock.lock);

  return {
    ...validation,
    diagnostics,
    impacts,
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

export function validateProspectiveClaim(repoRoot: string, claim: ContextClaim): ValidationResult {
  const loaded = loadClaims(repoRoot);
  const candidateFilePath = path.join(claimsDir(repoRoot), `${claim.id}.json`);
  const claims: LoadedClaim[] = [...loaded.claims, { claim, file_path: candidateFilePath }];
  const diagnostics = [...loaded.diagnostics];

  for (const loadedClaim of claims) {
    diagnostics.push(...validateClaimShape(loadedClaim.claim, loadedClaim.file_path));
    diagnostics.push(...validateAnchors(repoRoot, loadedClaim));
  }
  diagnostics.push(...validateGraph(claims));

  return {
    repo_root: repoRoot,
    claims,
    diagnostics,
  };
}

export function addClaimObject(repoRoot: string, claim: ContextClaim): string {
  initializeProject(repoRoot);
  const destination = path.join(claimsDir(repoRoot), `${claim.id}.json`);
  if (fs.existsSync(destination)) {
    throw new Error(`Claim already exists: ${relativeToRepo(repoRoot, destination)}`);
  }

  const temporary = `${destination}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(claim, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, destination);
  return destination;
}

export function upsertClaimObject(
  repoRoot: string,
  claim: ContextClaim,
  previousId: string | null,
): string {
  initializeProject(repoRoot);
  const loaded = loadClaims(repoRoot);
  const previous = previousId === null
    ? null
    : loaded.claims.find((candidate) => candidate.claim.id === previousId) ?? null;
  if (previousId !== null && !previous) {
    throw new Error(`Claim no longer exists: ${previousId}`);
  }

  const collision = loaded.claims.find((candidate) => candidate.claim.id === claim.id);
  if (collision && collision.claim.id !== previousId) {
    throw new Error(`Claim already exists: ${claim.id}`);
  }

  const destination = path.join(claimsDir(repoRoot), `${claim.id}.json`);
  const nextClaims: LoadedClaim[] = previous
    ? loaded.claims.map((candidate) => candidate === previous
      ? { claim, file_path: destination }
      : candidate)
    : [...loaded.claims, { claim, file_path: destination }];
  const diagnostics = [...loaded.diagnostics];
  for (const loadedClaim of nextClaims) {
    diagnostics.push(...validateClaimShape(loadedClaim.claim, loadedClaim.file_path));
    diagnostics.push(...validateAnchors(repoRoot, loadedClaim));
  }
  diagnostics.push(...validateGraph(nextClaims));
  const errors = diagnostics.filter((diagnostic) => blocksClaimSave(diagnostic, claim.id));
  if (errors.length > 0) {
    throw new Error(`Cannot save claim: ${errors.map((diagnostic) => diagnostic.message).join(" ")}`);
  }

  const temporary = `${destination}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(claim, null, 2)}\n`, "utf8");
  if (!previous || previous.file_path === destination) {
    fs.renameSync(temporary, destination);
    return destination;
  }

  const backup = `${previous.file_path}.${process.pid}.bak`;
  fs.renameSync(previous.file_path, backup);
  try {
    fs.renameSync(temporary, destination);
    fs.unlinkSync(backup);
  } catch (writeError) {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    if (fs.existsSync(destination)) fs.unlinkSync(destination);
    if (fs.existsSync(backup)) fs.renameSync(backup, previous.file_path);
    throw writeError;
  }
  return destination;
}

export function deleteClaimObject(repoRoot: string, claimId: string): string {
  const loaded = loadClaims(repoRoot);
  const target = loaded.claims.find((candidate) => candidate.claim.id === claimId) ?? null;
  if (!target) {
    throw new Error(`Claim no longer exists: ${claimId}`);
  }

  const dependents = loaded.claims
    .filter((candidate) => candidate.claim.id !== claimId && claimReferences(candidate.claim, claimId))
    .map((candidate) => candidate.claim.id)
    .sort();
  if (dependents.length > 0) {
    throw new Error(`Cannot delete claim: ${dependents.join(", ")} still reference ${claimId}.`);
  }

  const contents = fs.readFileSync(target.file_path);
  fs.unlinkSync(target.file_path);
  try {
    const loadedLock = loadVerificationLock(repoRoot);
    const lockUnreadable = loadedLock.diagnostics.some((diagnostic) => (
      diagnostic.code === "invalid_lock_json" || diagnostic.code === "invalid_lock"
    ));
    if (!lockUnreadable && Object.prototype.hasOwnProperty.call(loadedLock.lock.claims, claimId)) {
      const claims = { ...loadedLock.lock.claims };
      delete claims[claimId];
      writeVerificationLock(repoRoot, { schema_version: 1, claims });
    }
  } catch (lockError) {
    fs.writeFileSync(target.file_path, contents);
    throw lockError;
  }
  return target.file_path;
}

export function verifyClaims(repoRoot: string, claimIds: string[]): string[] {
  if (claimIds.length === 0) {
    throw new Error("At least one claim id is required.");
  }

  const validation = validateProject(repoRoot);
  if (hasErrors(validation.diagnostics)) {
    throw new Error("Cannot verify claims while the context graph has validation errors.");
  }

  const loadedLock = loadVerificationLock(repoRoot);
  if (hasErrors(loadedLock.diagnostics)) {
    throw new Error("Cannot verify claims while .ctx/lock.json is invalid.");
  }

  const claimsById = new Map(validation.claims.map((loaded) => [loaded.claim.id, loaded.claim]));
  const lock: VerificationLock = {
    schema_version: 1,
    claims: { ...loadedLock.lock.claims },
  };
  const verified: string[] = [];

  for (const claimId of claimIds) {
    const claim = claimsById.get(claimId);
    if (!claim) {
      throw new Error(`Unknown claim: ${claimId}`);
    }
    const currentImpacts = projectImpacts(repoRoot, validation.claims, lock);
    const impact = currentImpacts.find((candidate) => candidate.claim_id === claimId);
    const taintedByDependency = impact?.causes.find((cause) => cause.reason === "dependency_impacted");
    if (taintedByDependency) {
      throw new Error(`Verify dependency ${taintedByDependency.via} before ${claimId}.`);
    }

    lock.claims[claimId] = createVerification(repoRoot, claim, claimsById);
    verified.push(claimId);
  }

  writeVerificationLock(repoRoot, lock);
  return verified;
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

export function changedFileImpacts(
  claims: LoadedClaim[],
  changedFiles: string[],
  hardEdgeTypes: readonly EdgeType[] = DEFAULT_HARD_EDGE_TYPES,
): DiffImpact[] {
  const normalizedChanged = new Set(changedFiles.map(normalizeRepoPath));
  const impacts = new Map<string, DiffImpact>();

  for (const loaded of claims) {
    if (loaded.claim.lifecycle !== "active") {
      continue;
    }
    for (const anchor of loaded.claim.anchors ?? []) {
      const anchorPath = normalizeRepoPath(anchor.path);
      if (anchor.watch !== "none" && normalizedChanged.has(anchorPath)) {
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
  const reverseDependencies = reverseHardDependencies(claims, hard);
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

  return [...impacts.values()].sort((left, right) => left.claim_id.localeCompare(right.claim_id));
}

export function projectImpacts(
  repoRoot: string,
  claims: LoadedClaim[],
  lock: VerificationLock,
  hardEdgeTypes: readonly EdgeType[] = DEFAULT_HARD_EDGE_TYPES,
): ClaimImpact[] {
  const hard = new Set<EdgeType>(hardEdgeTypes);
  const claimsById = new Map(claims.map((loaded) => [loaded.claim.id, loaded.claim]));
  const causesById = new Map<string, ImpactCause[]>();

  for (const loaded of claims) {
    const claim = loaded.claim;
    const snapshot = lock.claims[claim.id];
    if (claim.lifecycle !== "active") {
      if (snapshot && snapshot.claim_hash !== claimHash(claim)) {
        addImpactCause(causesById, claim.id, { reason: "claim_changed" });
      }
      continue;
    }

    if (!snapshot) {
      addImpactCause(causesById, claim.id, { reason: "unverified" });
      continue;
    }

    if (snapshot.claim_hash !== claimHash(claim)) {
      addImpactCause(causesById, claim.id, { reason: "claim_changed" });
    }

    for (const anchor of claim.anchors) {
      const key = anchorKey(anchor);
      const actualHash = anchorHash(repoRoot, anchor);
      if (!key || !actualHash) {
        continue;
      }

      const expectedHash = snapshot.anchors[key];
      if (!expectedHash) {
        addImpactCause(causesById, claim.id, { reason: "anchor_unverified", anchor: key });
      } else if (expectedHash !== actualHash) {
        addImpactCause(causesById, claim.id, { reason: "anchor_changed", anchor: key });
      }
    }

    for (const edge of claim.edges ?? []) {
      if (!hard.has(edge.type)) {
        continue;
      }

      const dependency = claimsById.get(edge.target);
      if (!dependency) {
        continue;
      }

      const expectedHash = snapshot.dependencies[edge.target];
      const actualHash = semanticHash(dependency);
      if (!expectedHash) {
        addImpactCause(causesById, claim.id, { reason: "dependency_unverified", via: edge.target });
      } else if (expectedHash !== actualHash) {
        addImpactCause(causesById, claim.id, { reason: "dependency_changed", via: edge.target });
      }
    }
  }

  for (const claimId of Object.keys(lock.claims)) {
    if (!claimsById.has(claimId)) {
      addImpactCause(causesById, claimId, { reason: "claim_missing" });
    }
  }

  const reverseDependencies = reverseHardDependencies(claims, hard);
  const queue = [...causesById.keys()];
  for (let index = 0; index < queue.length; index += 1) {
    const impactedId = queue[index];
    if (!impactedId) {
      continue;
    }

    for (const dependent of reverseDependencies.get(impactedId) ?? []) {
      const wasImpacted = causesById.has(dependent);
      addImpactCause(causesById, dependent, {
        reason: "dependency_impacted",
        via: impactedId,
      });
      if (!wasImpacted) {
        queue.push(dependent);
      }
    }
  }

  return [...causesById.entries()]
    .map(([claimId, causes]) => ({
      claim_id: claimId,
      policy: effectivePolicy(claimsById.get(claimId)?.policy, lock.claims[claimId]?.policy),
      causes: [...causes].sort(compareImpactCauses),
    }))
    .sort((left, right) => left.claim_id.localeCompare(right.claim_id));
}

export function relevantClaims(claims: LoadedClaim[], input: string, limit = 10): RelevantClaim[] {
  const query = normalizeRepoPath(input.trim());
  const queryLower = query.toLowerCase();
  const queryTokens = queryLower.split(/[^a-z0-9._/-]+/).filter(Boolean);
  const matches: RelevantClaim[] = [];

  for (const loaded of claims) {
    if (loaded.claim.lifecycle !== "active") {
      continue;
    }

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
      loaded.claim.lifecycle,
      loaded.claim.policy,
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

  return matches.sort((left, right) => right.score - left.score || left.claim.id.localeCompare(right.claim.id)).slice(0, limit);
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

function blocksClaimSave(diagnostic: Diagnostic, claimId: string): boolean {
  if (diagnostic.level !== "error") return false;
  if (diagnostic.claim_id === claimId) return true;
  if (diagnostic.code !== "hard_edge_cycle") return false;
  const cycle = diagnostic.message.replace(/^Hard dependency cycle detected: /, "").split(" -> ");
  return cycle.includes(claimId);
}

function claimReferences(claim: ContextClaim, targetId: string): boolean {
  if (!Array.isArray(claim.edges)) return false;
  return claim.edges.some((edge) => isRecord(edge) && edge.target === targetId);
}

export function sha256Text(text: string): string {
  return `sha256:${crypto.createHash("sha256").update(text).digest("hex")}`;
}

function createVerification(
  repoRoot: string,
  claim: ContextClaim,
  claimsById: ReadonlyMap<string, ContextClaim>,
): ClaimVerification {
  const anchors: Record<string, string> = {};
  for (const anchor of claim.anchors) {
    const key = anchorKey(anchor);
    const hash = anchorHash(repoRoot, anchor);
    if (key && hash) {
      anchors[key] = hash;
    }
  }

  const hard = new Set<EdgeType>(DEFAULT_HARD_EDGE_TYPES);
  const dependencies: Record<string, string> = {};
  for (const edge of claim.edges ?? []) {
    if (!hard.has(edge.type)) {
      continue;
    }
    const dependency = claimsById.get(edge.target);
    if (dependency) {
      dependencies[edge.target] = semanticHash(dependency);
    }
  }

  return {
    policy: claim.policy,
    claim_hash: claimHash(claim),
    semantic_hash: semanticHash(claim),
    anchors: sortStringRecord(anchors),
    dependencies: sortStringRecord(dependencies),
  };
}

function writeVerificationLock(repoRoot: string, lock: VerificationLock): void {
  const claims: Record<string, ClaimVerification> = {};
  for (const claimId of Object.keys(lock.claims).sort()) {
    const snapshot = lock.claims[claimId];
    if (!snapshot) {
      continue;
    }
    claims[claimId] = {
      ...snapshot,
      anchors: sortStringRecord(snapshot.anchors),
      dependencies: sortStringRecord(snapshot.dependencies),
    };
  }

  const destination = lockPath(repoRoot);
  const temporary = `${destination}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify({ schema_version: 1, claims }, null, 2)}\n`);
  fs.renameSync(temporary, destination);
}

function claimHash(claim: ContextClaim): string {
  return sha256Text(stableStringify(claim));
}

function semanticHash(claim: ContextClaim): string {
  return sha256Text(
    stableStringify({
      id: claim.id,
      type: claim.type,
      lifecycle: claim.lifecycle,
      claim: claim.claim,
      why: claim.why ?? null,
    }),
  );
}

function anchorKey(anchor: FileAnchor): string | undefined {
  const anchorPath = normalizeRepoPath(anchor.path);
  if (anchor.watch === "file") {
    return `file:${anchorPath}`;
  }
  if (anchor.watch === "lines" && anchor.line_start) {
    return `lines:${anchorPath}:${anchor.line_start}:${anchor.line_end ?? anchor.line_start}`;
  }
  return undefined;
}

function anchorHash(repoRoot: string, anchor: FileAnchor): string | undefined {
  if (anchor.watch === "none") {
    return undefined;
  }

  const absolute = resolveRepoPath(repoRoot, anchor.path);
  if (!fs.existsSync(absolute)) {
    return undefined;
  }

  if (anchor.watch === "file") {
    return sha256Text(fs.readFileSync(absolute, "utf8"));
  }

  if (anchor.watch === "lines" && anchor.line_start) {
    return sha256Text(readLineRange(absolute, anchor.line_start, anchor.line_end ?? anchor.line_start));
  }

  return undefined;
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

  if (!isOneOf(claim.lifecycle, CLAIM_LIFECYCLES)) {
    diagnostics.push(
      error("invalid_lifecycle", `lifecycle must be one of: ${CLAIM_LIFECYCLES.join(", ")}.`, claimId, filePath),
    );
  }

  if (!isOneOf(claim.policy, CLAIM_POLICIES)) {
    diagnostics.push(
      error("invalid_policy", `policy must be one of: ${CLAIM_POLICIES.join(", ")}.`, claimId, filePath),
    );
  }

  if (typeof claim.claim !== "string" || claim.claim.trim().length === 0) {
    diagnostics.push(error("invalid_claim", "claim must be a non-empty string.", claimId, filePath));
  }

  if (!Array.isArray(claim.anchors)) {
    diagnostics.push(error("invalid_anchors", "anchors must be an array.", claimId, filePath));
  } else {
    if (claim.lifecycle === "active" && claim.anchors.length === 0) {
      diagnostics.push(error("missing_anchor", "active claims must have at least one anchor.", claimId, filePath));
    }

    const hasWatchedAnchor = claim.anchors.some((anchor) =>
      isRecord(anchor) && anchor.watch !== "none" && isOneOf(anchor.watch, ANCHOR_WATCH_MODES)
    );
    if (claim.lifecycle === "active" && claim.policy === "blocking" && !hasWatchedAnchor) {
      diagnostics.push(
        error("blocking_without_watch", "blocking active claims must have at least one watched anchor.", claimId, filePath),
      );
    }
  }

  if (claim.edges !== undefined && !Array.isArray(claim.edges)) {
    diagnostics.push(error("invalid_edges", "edges must be an array when present.", claimId, filePath));
  }

  for (const edge of Array.isArray(claim.edges) ? claim.edges : []) {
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

    if (!isOneOf(anchor.watch, ANCHOR_WATCH_MODES)) {
      diagnostics.push(
        error("invalid_anchor_watch", `anchor.watch must be one of: ${ANCHOR_WATCH_MODES.join(", ")}.`, loaded.claim.id, loaded.file_path),
      );
      continue;
    }

    if (!validateLineNumbers(anchor.line_start, anchor.line_end)) {
      diagnostics.push(error("invalid_anchor_lines", "anchor line_start/line_end must be positive integers.", loaded.claim.id, loaded.file_path));
      continue;
    }

    if (anchor.watch === "lines" && anchor.line_start === undefined) {
      diagnostics.push(error("line_watch_without_lines", "watch lines requires line_start and optional line_end.", loaded.claim.id, loaded.file_path));
      continue;
    }

    const absolute = resolveRepoPath(repoRoot, anchor.path);
    if (!fs.existsSync(absolute)) {
      const level = loaded.claim.lifecycle === "active" ? "error" : "warning";
      diagnostics.push({
        level,
        code: "anchor_missing",
        message: `Anchor file does not exist: ${normalizeRepoPath(anchor.path)}`,
        claim_id: loaded.claim.id,
        file_path: loaded.file_path,
      });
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
    for (const edge of Array.isArray(loaded.claim.edges) ? loaded.claim.edges : []) {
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
      (Array.isArray(loaded.claim.edges) ? loaded.claim.edges : [])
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

function reverseHardDependencies(
  claims: LoadedClaim[],
  hardEdgeTypes: ReadonlySet<EdgeType>,
): Map<string, string[]> {
  const reverse = new Map<string, string[]>();
  for (const loaded of claims) {
    if (loaded.claim.lifecycle !== "active") {
      continue;
    }
    for (const edge of loaded.claim.edges ?? []) {
      if (!hardEdgeTypes.has(edge.type)) {
        continue;
      }
      const dependents = reverse.get(edge.target) ?? [];
      dependents.push(loaded.claim.id);
      reverse.set(edge.target, dependents);
    }
  }
  return reverse;
}

function addImpactCause(causesById: Map<string, ImpactCause[]>, claimId: string, cause: ImpactCause): void {
  const causes = causesById.get(claimId) ?? [];
  const duplicate = causes.some(
    (existing) => existing.reason === cause.reason && existing.anchor === cause.anchor && existing.via === cause.via,
  );
  if (!duplicate) {
    causes.push(cause);
    causesById.set(claimId, causes);
  }
}

function compareImpactCauses(left: ImpactCause, right: ImpactCause): number {
  return `${left.reason}:${left.anchor ?? ""}:${left.via ?? ""}`.localeCompare(
    `${right.reason}:${right.anchor ?? ""}:${right.via ?? ""}`,
  );
}

function effectivePolicy(current?: ClaimPolicy, verified?: ClaimPolicy): ClaimPolicy {
  return current === "blocking" || verified === "blocking" ? "blocking" : "advisory";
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

function isClaimVerification(value: unknown): value is ClaimVerification {
  return isRecord(value)
    && isOneOf(value.policy, CLAIM_POLICIES)
    && typeof value.claim_hash === "string"
    && typeof value.semantic_hash === "string"
    && isStringRecord(value.anchors)
    && isStringRecord(value.dependencies);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");
}

function sortStringRecord(value: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortJsonValue(value));
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortJsonValue(entry)]),
    );
  }
  return value;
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

/**
 * Text of lines `lineStart..lineEnd` joined with "\n", with the same semantics as
 * splitting the whole file: a `\r` before a newline is dropped, a trailing newline
 * adds a final empty line, and a range past the end of the file yields the lines
 * that exist. Only the bytes up to the last wanted line are read, so a lines
 * anchor does not pull an entire large file into memory to hash a few lines.
 */
function readLineRange(filePath: string, lineStart: number, lineEnd: number): string {
  const decoder = new StringDecoder("utf8");
  const pieces: string[] = [];
  let terminators = 0;
  const handle = fs.openSync(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(LINE_READ_CHUNK_BYTES);
    while (terminators < lineEnd) {
      const read = fs.readSync(handle, buffer, 0, buffer.length, null);
      if (read <= 0) break;
      const piece = decoder.write(buffer.subarray(0, read));
      pieces.push(piece);
      for (let index = piece.indexOf("\n"); index >= 0; index = piece.indexOf("\n", index + 1)) {
        terminators += 1;
      }
    }
    // Flush a character left incomplete at the end of the file, so the decoded text
    // matches decoding the whole file at once.
    pieces.push(decoder.end());
  } finally {
    fs.closeSync(handle);
  }
  return pieces.join("").split(/\r?\n/).slice(lineStart - 1, lineEnd).join("\n");
}

function sameDirectory(left: string, right: string): boolean {
  if (!left || !right || !right.includes("/")) {
    return false;
  }

  return path.posix.dirname(left) === path.posix.dirname(right);
}
