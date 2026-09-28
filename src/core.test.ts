import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  agentSkillPath,
  changedFileImpacts,
  deleteClaimObject,
  initializeProject,
  inspectProject,
  loadVerificationLock,
  relevantClaims,
  sha256Text,
  upsertClaimObject,
  validateProject,
  verifyClaims,
} from "./core.js";
import { ContextClaim, LoadedClaim } from "./types.js";

test("validateProject accepts an active blocking claim with a watched anchor", () => {
  const repo = fixtureRepo();
  writeFile(repo, "docs/adr/0001.md", "deterministic core\n");
  initializeProject(repo);
  writeClaim(repo, claim("product.deterministic-core", "docs/adr/0001.md"));

  const result = validateProject(repo);
  assert.equal(result.diagnostics.filter((diagnostic) => diagnostic.level === "error").length, 0);
});

test("validateProject requires blocking claims to watch at least one anchor", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "a\n");
  initializeProject(repo);
  writeClaim(repo, {
    ...claim("a", "a.md"),
    anchors: [{ kind: "file", path: "a.md", watch: "none" }],
  });

  const result = validateProject(repo);
  assert.ok(result.diagnostics.some((diagnostic) => diagnostic.code === "blocking_without_watch"));
});

test("initializeProject writes a repo-local agent skill without overwriting it", () => {
  const repo = fixtureRepo();
  initializeProject(repo);
  const skillPath = agentSkillPath(repo);
  const generated = fs.readFileSync(skillPath, "utf8");
  assert.match(generated, /^---\nname: use-ctx/m);
  assert.match(generated, /ctx impact/);

  fs.writeFileSync(skillPath, "custom skill\n");
  initializeProject(repo);
  assert.equal(fs.readFileSync(skillPath, "utf8"), "custom skill\n");
});

test("upsertClaimObject can repair one claim while siblings still miss anchors", () => {
  const repo = fixtureRepo();
  writeFile(repo, "README.md", "# repo\n");
  initializeProject(repo);
  const missing = ".ctx/meetings/project-kickoff-2026-08-25-12-46-45-731.md";
  writeClaim(repo, claim("keep", missing));
  writeClaim(repo, claim("fix", missing));

  assert.throws(
    () => upsertClaimObject(repo, { ...claim("fix", missing), claim: "Still broken." }, "fix"),
    (error: unknown) => {
      assert.match(String(error), /Cannot save claim: Anchor file does not exist/);
      assert.equal(String(error).split("Anchor file does not exist").length - 1, 1);
      return true;
    },
  );

  upsertClaimObject(repo, { ...claim("fix", "README.md"), claim: "Repaired against README." }, "fix");
  const state = inspectProject(repo);
  assert.equal(state.claims.find((loaded) => loaded.claim.id === "fix")?.claim.claim, "Repaired against README.");
  assert.equal(state.diagnostics.filter((diagnostic) => diagnostic.level === "error" && diagnostic.claim_id === "keep").length, 1);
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

test("line watches only become impacted when the selected lines change", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "first\nsecond\nthird\n");
  initializeProject(repo);
  writeClaim(repo, {
    ...claim("a", "a.md"),
    anchors: [
      {
        kind: "file",
        path: "a.md",
        watch: "lines",
        line_start: 2,
        line_end: 2,
      },
    ],
  });

  assert.deepEqual(inspectProject(repo).impacts.map((impact) => impact.claim_id), ["a"]);
  verifyClaims(repo, ["a"]);
  assert.equal(inspectProject(repo).impacts.length, 0);

  writeFile(repo, "a.md", "changed first\nsecond\nchanged third\n");
  assert.equal(inspectProject(repo).impacts.length, 0);

  writeFile(repo, "a.md", "changed first\nchanged second\nchanged third\n");
  const impact = inspectProject(repo).impacts[0];
  assert.equal(impact?.claim_id, "a");
  assert.ok(impact?.causes.some((cause) => cause.reason === "anchor_changed"));
});

test("lines anchors keep the whole-file hash value for every line-ending shape", () => {
  const cases: Array<{ name: string; content: string; start: number; end: number }> = [
    { name: "lf with trailing newline", content: "first\nsecond\nthird\n", start: 2, end: 2 },
    { name: "crlf", content: "first\r\nsecond\r\nthird\r\n", start: 2, end: 3 },
    { name: "no trailing newline", content: "first\nsecond", start: 2, end: 5 },
    { name: "range past the end", content: "only\n", start: 4, end: 9 },
    { name: "range reaching the trailing empty line", content: "a\nb\n", start: 2, end: 3 },
    { name: "single line without a newline", content: "solo", start: 1, end: 1 },
    { name: "empty file", content: "", start: 1, end: 1 },
    { name: "multibyte split across the read chunk", content: `${"x".repeat(65_530)}é\nsecond\nthird\n`, start: 1, end: 2 },
    { name: "range crossing the read chunk", content: `${"y".repeat(70_000)}\nsecond\nthird\n`, start: 2, end: 3 },
    { name: "lone carriage return inside the range", content: "a\rb\nsecond\n", start: 1, end: 2 },
  ];
  for (const item of cases) {
    const repo = fixtureRepo();
    writeFile(repo, "a.md", item.content);
    initializeProject(repo);
    writeClaim(repo, {
      ...claim("a", "a.md"),
      anchors: [{ kind: "file", path: "a.md", watch: "lines", line_start: item.start, line_end: item.end }],
    });
    verifyClaims(repo, ["a"]);
    const expected = sha256Text(item.content.split(/\r?\n/).slice(item.start - 1, item.end).join("\n"));
    const key = `lines:a.md:${item.start}:${item.end}`;
    assert.equal(loadVerificationLock(repo).lock.claims.a?.anchors[key], expected, `hash for ${item.name}`);
    assert.equal(inspectProject(repo).impacts.length, 0, `impacts for ${item.name}`);
  }
});

test("a lines anchor matches the whole-file hash when the file ends mid-character", () => {
  const repo = fixtureRepo();
  fs.mkdirSync(repo, { recursive: true });
  // A truncated multi-byte character at EOF decodes to one replacement character
  // when the whole file is read at once; chunked reading must not drop it.
  const bytes = Buffer.concat([Buffer.from("first\nsecond\n"), Buffer.from([0xe2, 0x82])]);
  fs.writeFileSync(path.join(repo, "a.md"), bytes);
  initializeProject(repo);
  writeClaim(repo, {
    ...claim("a", "a.md"),
    anchors: [{ kind: "file", path: "a.md", watch: "lines", line_start: 3, line_end: 3 }],
  });
  verifyClaims(repo, ["a"]);
  const expected = sha256Text(bytes.toString("utf8").split(/\r?\n/).slice(2, 3).join("\n"));
  assert.equal(loadVerificationLock(repo).lock.claims.a?.anchors["lines:a.md:3:3"], expected);
  assert.equal(inspectProject(repo).impacts.length, 0);
});

test("a lines anchor reads only the bytes up to the last watched line", (t) => {
  const repo = fixtureRepo();
  const content = `${"line\n".repeat(200_000)}tail\n`;
  writeFile(repo, "big.md", content);
  initializeProject(repo);
  writeClaim(repo, {
    ...claim("a", "big.md"),
    anchors: [{ kind: "file", path: "big.md", watch: "lines", line_start: 1, line_end: 3 }],
  });
  const readSync = fs.readSync;
  let bytesRead = 0;
  t.mock.method(fs, "readSync", (...args: Parameters<typeof fs.readSync>) => {
    const read = Reflect.apply(readSync, fs, args) as number;
    bytesRead += read;
    return read;
  });

  verifyClaims(repo, ["a"]);

  assert.ok(bytesRead > 0, "the anchor was hashed");
  assert.ok(bytesRead <= 64 * 1024, `read ${bytesRead} bytes of a ${content.length}-byte file`);
});

test("a blocking policy downgrade remains blocking until explicitly verified", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "evidence\n");
  initializeProject(repo);
  const original = claim("a", "a.md");
  writeClaim(repo, original);
  verifyClaims(repo, ["a"]);

  writeClaim(repo, { ...original, policy: "advisory" });
  const state = inspectProject(repo);
  assert.equal(state.impacts[0]?.policy, "blocking");
  assert.ok(state.impacts[0]?.causes.some((cause) => cause.reason === "claim_changed"));

  verifyClaims(repo, ["a"]);
  assert.equal(inspectProject(repo).impacts.length, 0);
});

test("retiring an active claim requires explicit verification", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "evidence\n");
  initializeProject(repo);
  const original = claim("a", "a.md");
  writeClaim(repo, original);
  verifyClaims(repo, ["a"]);

  writeClaim(repo, { ...original, lifecycle: "revoked" });
  const state = inspectProject(repo);
  assert.equal(state.impacts[0]?.policy, "blocking");
  assert.ok(state.impacts[0]?.causes.some((cause) => cause.reason === "claim_changed"));

  verifyClaims(repo, ["a"]);
  assert.equal(inspectProject(repo).impacts.length, 0);
});

test("deleting a verified blocking claim leaves a blocking missing-claim impact", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "evidence\n");
  initializeProject(repo);
  writeClaim(repo, claim("a", "a.md"));
  verifyClaims(repo, ["a"]);

  fs.unlinkSync(path.join(repo, ".ctx", "claims", "a.json"));
  const state = inspectProject(repo);
  assert.equal(state.impacts[0]?.claim_id, "a");
  assert.equal(state.impacts[0]?.policy, "blocking");
  assert.ok(state.impacts[0]?.causes.some((cause) => cause.reason === "claim_missing"));
});

test("deleteClaimObject removes the claim and lock entry without leaving claim_missing", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "evidence\n");
  writeFile(repo, "b.md", "evidence\n");
  initializeProject(repo);
  writeClaim(repo, claim("keep", "a.md"));
  writeClaim(repo, claim("drop", "b.md"));
  verifyClaims(repo, ["keep", "drop"]);

  deleteClaimObject(repo, "drop");
  const state = inspectProject(repo);
  assert.equal(state.claims.some((loaded) => loaded.claim.id === "drop"), false);
  assert.equal(fs.existsSync(path.join(repo, ".ctx", "claims", "drop.json")), false);
  assert.equal(state.impacts.some((impact) => impact.claim_id === "drop"), false);
  assert.equal(state.claims.map((loaded) => loaded.claim.id).join(","), "keep");
  const lock = JSON.parse(fs.readFileSync(path.join(repo, ".ctx", "lock.json"), "utf8")) as { claims: Record<string, unknown> };
  assert.deepEqual(Object.keys(lock.claims), ["keep"]);
});

test("deleteClaimObject can remove a claim whose anchors are missing", () => {
  const repo = fixtureRepo();
  initializeProject(repo);
  writeClaim(repo, claim("broken", ".ctx/meetings/project-kickoff-2026"));

  deleteClaimObject(repo, "broken");
  const state = inspectProject(repo);
  assert.equal(state.claims.length, 0);
  assert.equal(state.diagnostics.filter((diagnostic) => diagnostic.level === "error").length, 0);
  assert.throws(() => deleteClaimObject(repo, "broken"), /Claim no longer exists/);
});

test("deleteClaimObject refuses claims that other claims still reference", () => {
  const repo = fixtureRepo();
  writeFile(repo, "a.md", "a\n");
  writeFile(repo, "b.md", "b\n");
  initializeProject(repo);
  writeClaim(repo, claim("base", "a.md"));
  writeClaim(repo, claim("derived", "b.md", [{ type: "depends_on", target: "base" }]));

  assert.throws(
    () => deleteClaimObject(repo, "base"),
    /still reference base/,
  );
  assert.equal(fs.existsSync(path.join(repo, ".ctx", "claims", "base.json")), true);
});

test("dependency taint clears after unchanged semantics and persists after semantic changes", () => {
  const repo = fixtureRepo();
  writeFile(repo, "base.md", "base evidence\n");
  writeFile(repo, "derived.md", "derived evidence\n");
  initializeProject(repo);
  const base = claim("base", "base.md");
  const derived = claim("derived", "derived.md", [{ type: "depends_on", target: "base" }]);
  writeClaim(repo, base);
  writeClaim(repo, derived);
  verifyClaims(repo, ["base", "derived"]);

  writeFile(repo, "base.md", "new base evidence\n");
  let state = inspectProject(repo);
  assert.deepEqual(state.impacts.map((impact) => impact.claim_id), ["base", "derived"]);
  assert.ok(
    state.impacts
      .find((impact) => impact.claim_id === "derived")
      ?.causes.some((cause) => cause.reason === "dependency_impacted" && cause.via === "base"),
  );

  verifyClaims(repo, ["base"]);
  assert.equal(inspectProject(repo).impacts.length, 0);

  writeClaim(repo, { ...base, claim: "A materially changed base claim" });
  state = inspectProject(repo);
  assert.deepEqual(state.impacts.map((impact) => impact.claim_id), ["base", "derived"]);

  verifyClaims(repo, ["base"]);
  state = inspectProject(repo);
  assert.deepEqual(state.impacts.map((impact) => impact.claim_id), ["derived"]);
  assert.ok(state.impacts[0]?.causes.some((cause) => cause.reason === "dependency_changed"));

  verifyClaims(repo, ["derived"]);
  assert.equal(inspectProject(repo).impacts.length, 0);
});

test("changedFileImpacts only follows watched anchors and hard dependencies", () => {
  const claims: LoadedClaim[] = [
    loaded(claim("base", "src/base.ts")),
    loaded(claim("derived", "src/derived.ts", [{ type: "depends_on", target: "base" }])),
    loaded(claim("soft", "src/soft.ts", [{ type: "relates_to", target: "base" }])),
    loaded({
      ...claim("reference", "src/base.ts"),
      policy: "advisory",
      anchors: [{ kind: "file", path: "src/base.ts", watch: "none" }],
    }),
  ];

  const impacts = changedFileImpacts(claims, ["src/base.ts"]);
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
    lifecycle: "active",
    policy: "blocking",
    claim: `Claim ${id}`,
    anchors: [{ kind: "file", path: anchorPath, watch: "file" }],
    edges,
  };
}

function loaded(contextClaim: ContextClaim): LoadedClaim {
  return {
    claim: contextClaim,
    file_path: `.ctx/claims/${contextClaim.id}.json`,
  };
}
