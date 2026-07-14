import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  impactedClaims,
  initializeProject,
  relevantClaims,
  sha256Text,
  validateProject,
} from "./core.js";
import { ContextClaim, LoadedClaim } from "./types.js";

test("validateProject accepts the repo dogfood claims", () => {
  const repo = fixtureRepo();
  writeFile(repo, "docs/adr/0001.md", "deterministic core\n");
  writeFile(repo, "src/core.ts", "export const core = true;\n");
  initializeProject(repo);
  writeClaim(repo, {
    schema_version: 1,
    id: "product.deterministic-core",
    type: "decision",
    status: "current",
    claim: "The core must not call an LLM.",
    anchors: [
      { kind: "file", path: "docs/adr/0001.md" },
      { kind: "file", path: "src/core.ts" },
    ],
  });

  const result = validateProject(repo);
  assert.equal(result.diagnostics.filter((diagnostic) => diagnostic.level === "error").length, 0);
});

test("validateProject catches missing edge targets and hard dependency cycles", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "a\n");
  writeFile(repo, "b.md", "b\n");
  initializeProject(repo);
  writeClaim(repo, claim("a", "a.md", [{ type: "depends_on", target: "b" }]));
  writeClaim(repo, claim("b", "b.md", [{ type: "depends_on", target: "a" }]));
  writeClaim(repo, claim("c", "a.md", [{ type: "depends_on", target: "missing" }]));

  const result = validateProject(repo);
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
  assert.ok(codes.includes("hard_edge_cycle"));
  assert.ok(codes.includes("missing_edge_target"));
});

test("validateProject checks snippet hashes when line anchors are present", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "first\nsecond\nthird\n");
  initializeProject(repo);
  writeClaim(repo, {
    ...claim("a", "a.md"),
    anchors: [
      {
        kind: "file",
        path: "a.md",
        line_start: 2,
        line_end: 2,
        snippet_hash: sha256Text("second"),
      },
    ],
  });

  const result = validateProject(repo);
  assert.equal(result.diagnostics.filter((diagnostic) => diagnostic.level === "error").length, 0);
});

test("impactedClaims marks direct anchors and propagates through hard dependencies", () => {
  const claims: LoadedClaim[] = [
    loaded(claim("base", "src/base.ts")),
    loaded(claim("derived", "src/derived.ts", [{ type: "depends_on", target: "base" }])),
    loaded(claim("soft", "src/soft.ts", [{ type: "relates_to", target: "base" }])),
  ];

  const impacts = impactedClaims(claims, ["src/base.ts"]);
  assert.deepEqual(
    impacts.map((impact) => [impact.claim_id, impact.reason, impact.via ?? ""]),
    [
      ["base", "anchor_changed", ""],
      ["derived", "dependency_impacted", "base"],
    ],
  );
});

test("relevantClaims scores exact anchors above same-directory matches", () => {
  const claims: LoadedClaim[] = [
    loaded(claim("exact", "src/core.ts")),
    loaded(claim("near", "src/other.ts")),
  ];

  const matches = relevantClaims(claims, "src/core.ts");
  assert.equal(matches[0]?.claim.id, "exact");
  assert.equal(matches[1]?.claim.id, "near");
});

function fixtureRepo(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ctx-test-"));
}

function writeFile(repo: string, repoPath: string, content: string): void {
  const fullPath = path.join(repo, repoPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

function writeClaim(repo: string, contextClaim: ContextClaim): void {
  const filePath = path.join(repo, ".ctx", "claims", `${contextClaim.id}.json`);
  fs.writeFileSync(filePath, `${JSON.stringify(contextClaim, null, 2)}\n`);
}

function claim(
  id: string,
  anchorPath: string,
  edges: ContextClaim["edges"] = [],
): ContextClaim {
  return {
    schema_version: 1,
    id,
    type: "decision",
    status: "current",
    claim: `Claim ${id}`,
    anchors: [{ kind: "file", path: anchorPath }],
    edges,
  };
}

function loaded(contextClaim: ContextClaim): LoadedClaim {
  return {
    claim: contextClaim,
    file_path: `.ctx/claims/${contextClaim.id}.json`,
  };
}

