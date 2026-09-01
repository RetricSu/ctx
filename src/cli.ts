#!/usr/bin/env node
import path from "node:path";
import {
  addClaim,
  buildGraph,
  changedFileImpacts,
  deleteClaimObject,
  diagnosticCounts,
  hasErrors,
  initializeProject,
  inspectProject,
  relevantClaims,
  validateProject,
  verifyClaims,
} from "./core.js";
import { findRepoRoot, gitChangedFiles } from "./git.js";
import {
  ClaimImpact,
  Diagnostic,
  DiffImpact,
  ProjectState,
} from "./types.js";

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const repoRoot = findRepoRoot();

  try {
    switch (command) {
      case undefined:
      case "help":
      case "--help":
      case "-h":
        printHelp();
        return;
      case "init":
        initializeProject(repoRoot);
        console.log(`Initialized ctx at ${path.join(repoRoot, ".ctx")}`);
        return;
      case "add":
        runAdd(repoRoot, args);
        return;
      case "delete":
        runDelete(repoRoot, args);
        return;
      case "check":
        runCheck(repoRoot, args);
        return;
      case "status":
        runStatus(repoRoot, args);
        return;
      case "graph":
        runGraph(repoRoot, args);
        return;
      case "relevant":
        runRelevant(repoRoot, args);
        return;
      case "impact":
        runImpact(repoRoot, args);
        return;
      case "verify":
        runVerify(repoRoot, args);
        return;
      case "diff":
        runDiff(repoRoot, args);
        return;
      default:
        console.error(`Unknown command: ${command}`);
        printHelp();
        process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

function runAdd(repoRoot: string, args: string[]): void {
  const input = args[0];
  if (!input) {
    throw new Error("Usage: ctx add <claim.json>");
  }

  const destination = addClaim(repoRoot, input);
  console.log(`Added ${path.relative(repoRoot, destination)}`);

  const state = inspectProject(repoRoot);
  printDiagnostics(state.diagnostics);
  if (hasErrors(state.diagnostics)) {
    process.exitCode = 1;
  }
}

function runDelete(repoRoot: string, args: string[]): void {
  const claimId = args.find((arg) => !arg.startsWith("-"));
  if (!claimId) {
    throw new Error("Usage: ctx delete <claim-id>");
  }

  const destination = deleteClaimObject(repoRoot, claimId);
  console.log(`Deleted ${path.relative(repoRoot, destination)}`);
}

function runCheck(repoRoot: string, args: string[]): void {
  const state = inspectProject(repoRoot);
  const ci = args.includes("--ci");

  if (args.includes("--json")) {
    console.log(JSON.stringify(state, null, 2));
  } else {
    printCheckSummary(state);
  }

  if (hasErrors(state.diagnostics)) {
    process.exitCode = 1;
    return;
  }

  if (ci && state.impacts.some((impact) => impact.policy === "blocking")) {
    process.exitCode = 2;
  }
}

function runStatus(repoRoot: string, args: string[]): void {
  const state = inspectProject(repoRoot);
  if (args.includes("--json")) {
    console.log(JSON.stringify(statusSummary(state), null, 2));
  } else {
    printStatus(state);
  }

  if (hasErrors(state.diagnostics)) {
    process.exitCode = 1;
  }
}

function runGraph(repoRoot: string, args: string[]): void {
  const result = validateProject(repoRoot);
  const graph = buildGraph(result.claims);

  if (args.includes("--json")) {
    console.log(JSON.stringify(graph, null, 2));
  } else {
    console.log(`${graph.nodes.length} nodes, ${graph.edges.length} edges`);
    for (const node of graph.nodes) {
      console.log(`- ${node.id} [${node.type}/${node.lifecycle}/${node.policy}] ${node.claim}`);
    }
  }

  if (hasErrors(result.diagnostics)) {
    printDiagnostics(result.diagnostics);
    process.exitCode = 1;
  }
}

function runRelevant(repoRoot: string, args: string[]): void {
  const target = args.find((arg) => !arg.startsWith("-"));
  if (!target) {
    throw new Error("Usage: ctx relevant <path-or-query> [--json]");
  }

  const result = validateProject(repoRoot);
  const matches = relevantClaims(result.claims, target);

  if (args.includes("--json")) {
    console.log(JSON.stringify({ target, matches }, null, 2));
  } else if (matches.length === 0) {
    console.log(`No relevant active claims found for ${target}.`);
  } else {
    console.log(`Relevant claims for ${target}:`);
    for (const match of matches) {
      console.log(`- ${match.claim.id} (${match.score}) ${match.claim.claim}`);
      if (match.claim.why) {
        console.log(`  why: ${match.claim.why}`);
      }
      console.log(`  policy: ${match.claim.policy}`);
      console.log(`  reasons: ${match.reasons.join(", ")}`);
    }
  }

  if (hasErrors(result.diagnostics)) {
    printDiagnostics(result.diagnostics);
    process.exitCode = 1;
  }
}

function runImpact(repoRoot: string, args: string[]): void {
  const state = inspectProject(repoRoot);

  if (args.includes("--json")) {
    console.log(JSON.stringify({ impacts: state.impacts, diagnostics: state.diagnostics }, null, 2));
  } else {
    printDiagnostics(state.diagnostics);
    printImpacts(state.impacts);
  }

  if (hasErrors(state.diagnostics)) {
    process.exitCode = 1;
  }
}

function runVerify(repoRoot: string, args: string[]): void {
  const claimIds = args.filter((arg) => !arg.startsWith("-"));
  if (claimIds.length === 0) {
    throw new Error("Usage: ctx verify <claim-id> [claim-id ...]");
  }

  const verified = verifyClaims(repoRoot, claimIds);
  if (args.includes("--json")) {
    console.log(JSON.stringify({ verified }, null, 2));
  } else {
    for (const claimId of verified) {
      console.log(`Verified ${claimId}`);
    }
  }
}

function runDiff(repoRoot: string, args: string[]): void {
  const range = args.find((arg) => !arg.startsWith("-"));
  const result = validateProject(repoRoot);
  const changedFiles = gitChangedFiles(repoRoot, range);
  const impacts = changedFileImpacts(result.claims, changedFiles);

  if (args.includes("--json")) {
    console.log(JSON.stringify({ range: range ?? "HEAD", changed_files: changedFiles, impacts }, null, 2));
  } else {
    console.log(`Changed files (${changedFiles.length})${range ? ` for ${range}` : ""}:`);
    for (const file of changedFiles) {
      console.log(`- ${file}`);
    }

    if (impacts.length === 0) {
      console.log("No active claims connected to changed watched anchors.");
    } else {
      console.log(`Potentially affected claims (${impacts.length}):`);
      for (const impact of impacts) {
        console.log(formatDiffImpact(impact));
      }
    }
  }

  if (hasErrors(result.diagnostics)) {
    printDiagnostics(result.diagnostics);
    process.exitCode = 1;
  }
}

function printHelp(): void {
  console.log(`ctx - deterministic context graph CLI

Usage:
  ctx init
  ctx add <claim.json>
  ctx delete <claim-id>
  ctx check [--ci] [--json]
  ctx status [--json]
  ctx graph [--json]
  ctx relevant <path-or-query> [--json]
  ctx impact [--json]
  ctx verify <claim-id> [claim-id ...] [--json]
  ctx diff [range] [--json]
`);
}

function printCheckSummary(state: ProjectState): void {
  const counts = diagnosticCounts(state.diagnostics);
  const blocking = state.impacts.filter((impact) => impact.policy === "blocking").length;
  const advisory = state.impacts.length - blocking;
  console.log(`Checked ${state.claims.length} claims in ${path.join(state.repo_root, ".ctx")}`);
  console.log(`${counts.errors} errors, ${counts.warnings} warnings`);
  console.log(`${blocking} blocking impacts, ${advisory} advisory impacts`);
  printDiagnostics(state.diagnostics);
  printImpacts(state.impacts);
}

function printStatus(state: ProjectState): void {
  const summary = statusSummary(state);
  console.log(`Claims: ${state.claims.length}`);
  for (const [lifecycle, count] of Object.entries(summary.lifecycles)) {
    console.log(`- lifecycle ${lifecycle}: ${count}`);
  }
  for (const [policy, count] of Object.entries(summary.policies)) {
    console.log(`- policy ${policy}: ${count}`);
  }
  console.log(`- health clean: ${summary.health.clean}`);
  console.log(`- health impacted: ${summary.health.impacted}`);
  printDiagnostics(state.diagnostics);
}

function statusSummary(state: ProjectState): {
  lifecycles: Record<string, number>;
  policies: Record<string, number>;
  health: { clean: number; impacted: number; blocking_impacted: number };
  diagnostics: { errors: number; warnings: number };
} {
  const lifecycles: Record<string, number> = {};
  const policies: Record<string, number> = {};
  for (const loaded of state.claims) {
    lifecycles[loaded.claim.lifecycle] = (lifecycles[loaded.claim.lifecycle] ?? 0) + 1;
    policies[loaded.claim.policy] = (policies[loaded.claim.policy] ?? 0) + 1;
  }

  const active = state.claims.filter((loaded) => loaded.claim.lifecycle === "active").length;
  const impacted = state.impacts.length;
  return {
    lifecycles,
    policies,
    health: {
      clean: Math.max(0, active - impacted),
      impacted,
      blocking_impacted: state.impacts.filter((impact) => impact.policy === "blocking").length,
    },
    diagnostics: diagnosticCounts(state.diagnostics),
  };
}

function printDiagnostics(diagnostics: Diagnostic[]): void {
  for (const diagnostic of diagnostics) {
    const location = diagnostic.claim_id ? ` ${diagnostic.claim_id}` : "";
    const file = diagnostic.file_path ? ` (${diagnostic.file_path})` : "";
    console.log(`[${diagnostic.level}] ${diagnostic.code}${location}: ${diagnostic.message}${file}`);
  }
}

function printImpacts(impacts: ClaimImpact[]): void {
  if (impacts.length === 0) {
    console.log("No unresolved claim impacts.");
    return;
  }

  console.log(`Unresolved claim impacts (${impacts.length}):`);
  for (const impact of impacts) {
    console.log(`- ${impact.policy.toUpperCase()} ${impact.claim_id}`);
    for (const cause of impact.causes) {
      const detail = cause.anchor ?? cause.via;
      console.log(`  ${cause.reason}${detail ? `: ${detail}` : ""}`);
    }
  }
}

function formatDiffImpact(impact: DiffImpact): string {
  if (impact.reason === "anchor_changed") {
    return `- ${impact.claim_id}: watched anchor changed (${impact.changed_path})`;
  }

  return `- ${impact.claim_id}: hard dependency affected via ${impact.via}`;
}

void main();
