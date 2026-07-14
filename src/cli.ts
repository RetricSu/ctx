#!/usr/bin/env node
import path from "node:path";
import {
  addClaim,
  buildGraph,
  diagnosticCounts,
  hasErrors,
  impactedClaims,
  initializeProject,
  relevantClaims,
  validateProject,
} from "./core.js";
import { findRepoRoot, gitChangedFiles } from "./git.js";
import { Diagnostic, Impact, ValidationResult } from "./types.js";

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

  const result = validateProject(repoRoot);
  printDiagnostics(result.diagnostics);
  if (hasErrors(result.diagnostics)) {
    process.exitCode = 1;
  }
}

function runCheck(repoRoot: string, args: string[]): void {
  const result = validateProject(repoRoot);
  if (args.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printCheckSummary(result);
  }

  if (hasErrors(result.diagnostics)) {
    process.exitCode = 1;
  }
}

function runStatus(repoRoot: string, args: string[]): void {
  const result = validateProject(repoRoot);
  if (args.includes("--json")) {
    console.log(JSON.stringify(statusSummary(result), null, 2));
  } else {
    printStatus(result);
  }

  if (hasErrors(result.diagnostics)) {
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
      console.log(`- ${node.id} [${node.type}/${node.status}] ${node.claim}`);
    }
  }

  if (hasErrors(result.diagnostics)) {
    printDiagnostics(result.diagnostics);
    process.exitCode = 1;
  }
}

function runRelevant(repoRoot: string, args: string[]): void {
  const target = args[0];
  if (!target) {
    throw new Error("Usage: ctx relevant <path-or-query> [--json]");
  }

  const result = validateProject(repoRoot);
  const matches = relevantClaims(result.claims, target);

  if (args.includes("--json")) {
    console.log(JSON.stringify({ target, matches }, null, 2));
  } else if (matches.length === 0) {
    console.log(`No relevant accepted claims found for ${target}.`);
  } else {
    console.log(`Relevant claims for ${target}:`);
    for (const match of matches) {
      console.log(`- ${match.claim.id} (${match.score}) ${match.claim.claim}`);
      if (match.claim.why) {
        console.log(`  why: ${match.claim.why}`);
      }
      console.log(`  reasons: ${match.reasons.join(", ")}`);
    }
  }

  if (hasErrors(result.diagnostics)) {
    printDiagnostics(result.diagnostics);
    process.exitCode = 1;
  }
}

function runDiff(repoRoot: string, args: string[]): void {
  const range = args.find((arg) => !arg.startsWith("-"));
  const result = validateProject(repoRoot);
  const changedFiles = gitChangedFiles(repoRoot, range);
  const impacts = impactedClaims(result.claims, changedFiles);

  if (args.includes("--json")) {
    console.log(JSON.stringify({ range: range ?? "HEAD", changed_files: changedFiles, impacts }, null, 2));
  } else {
    console.log(`Changed files (${changedFiles.length})${range ? ` for ${range}` : ""}:`);
    for (const file of changedFiles) {
      console.log(`- ${file}`);
    }

    if (impacts.length === 0) {
      console.log("No accepted claims impacted.");
    } else {
      console.log(`Impacted claims (${impacts.length}):`);
      for (const impact of impacts) {
        console.log(formatImpact(impact));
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
  ctx check [--json]
  ctx status [--json]
  ctx graph [--json]
  ctx relevant <path-or-query> [--json]
  ctx diff [range] [--json]
`);
}

function printCheckSummary(result: ValidationResult): void {
  const counts = diagnosticCounts(result.diagnostics);
  console.log(`Checked ${result.claims.length} claims in ${path.join(result.repo_root, ".ctx")}`);
  console.log(`${counts.errors} errors, ${counts.warnings} warnings`);
  printDiagnostics(result.diagnostics);
}

function printStatus(result: ValidationResult): void {
  const summary = statusSummary(result);
  console.log(`Claims: ${result.claims.length}`);
  for (const [status, count] of Object.entries(summary.statuses)) {
    console.log(`- ${status}: ${count}`);
  }
  printDiagnostics(result.diagnostics);
}

function statusSummary(result: ValidationResult): {
  statuses: Record<string, number>;
  diagnostics: { errors: number; warnings: number };
} {
  const statuses: Record<string, number> = {};
  for (const loaded of result.claims) {
    statuses[loaded.claim.status] = (statuses[loaded.claim.status] ?? 0) + 1;
  }

  return {
    statuses,
    diagnostics: diagnosticCounts(result.diagnostics),
  };
}

function printDiagnostics(diagnostics: Diagnostic[]): void {
  for (const diagnostic of diagnostics) {
    const location = diagnostic.claim_id ? ` ${diagnostic.claim_id}` : "";
    const file = diagnostic.file_path ? ` (${diagnostic.file_path})` : "";
    console.log(`[${diagnostic.level}] ${diagnostic.code}${location}: ${diagnostic.message}${file}`);
  }
}

function formatImpact(impact: Impact): string {
  if (impact.reason === "anchor_changed") {
    return `- ${impact.claim_id}: anchor changed (${impact.changed_path})`;
  }

  return `- ${impact.claim_id}: dependency impacted via ${impact.via}`;
}

void main();

