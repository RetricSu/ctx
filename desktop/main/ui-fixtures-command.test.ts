import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadFixtureIds, parseExactFixtureId, parseFixtureIds } from "../../scripts/ui-fixtures-lib.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const shotScript = path.join(root, "scripts/ui-shot.mjs");

function runShot(args: string[]) {
  return spawnSync(process.execPath, [shotScript, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 10_000,
  });
}

test("fixture scripts are named for sync vs background", () => {
  assert.equal(packageJson.scripts["ui:fixtures:sync"], "vite --config desktop/renderer/vite.fixtures.config.ts");
  assert.equal(packageJson.scripts["ui:fixtures:bg"], "node scripts/ui-fixtures-bg.mjs");
  assert.equal(packageJson.scripts["ui:fixtures:list"], "node scripts/ui-shot.mjs --list");
  assert.equal(packageJson.scripts["ui:shot"], "node scripts/ui-shot.mjs");
  assert.equal(packageJson.scripts["ui:fixtures"], undefined);
});

test("list parses known fixture ids from the catalog", () => {
  const ids = loadFixtureIds();
  assert.ok(ids.includes("design-language/tokens"));
  assert.ok(ids.includes("delivery/check-failed"));
  assert.equal(ids.length, new Set(ids).size);

  const listed = runShot(["--list"]);
  assert.equal(listed.status, 0);
  assert.match(listed.stdout, /^design-language\/tokens$/m);
  assert.match(listed.stdout, /^delivery\/check-failed$/m);
  assert.match(listed.stderr, /# \d+ fixtures/);
});

test("shot rejects missing and unknown fixture ids without hanging", () => {
  const missing = runShot([]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /missing fixture id/);

  const badFormat = runShot(["delivery"]);
  assert.equal(badFormat.status, 2);
  assert.match(badFormat.stderr, /expected <section\/id>/);

  const unknown = runShot(["nope/nope"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown fixture "nope\/nope"/);
  assert.doesNotMatch(unknown.stderr, /Chrome/);
});

test("parseExactFixtureId accepts only section/id", () => {
  assert.equal(parseExactFixtureId("delivery/check-failed"), "delivery/check-failed");
  assert.equal(parseExactFixtureId("?shot=delivery/check-failed"), "delivery/check-failed");
  assert.equal(parseExactFixtureId("#delivery/check-failed"), "delivery/check-failed");
  assert.equal(parseExactFixtureId("delivery"), null);
  assert.equal(parseExactFixtureId("a/b/c"), null);
});

test("catalog parser ignores nested id fields", () => {
  const ids = parseFixtureIds(`
const catalog: FixtureSection[] = [
  {
    id: "delivery",
    title: "Delivery panel",
    component: "AgentControlPanel",
    files: ["WorkflowRail.tsx"],
    fixtures: [
      { id: "check-failed", title: "Check failed", render: () => <X id="nope" /> },
      {
        id: "nested",
        title: "Nested",
        render: () => <Y providers={[{ id: "grok", label: "Grok" }]} />,
      },
    ],
  },
];

const fixtureIndex: FixtureIndexEntry[] = [];
`);
  assert.deepEqual(ids, ["delivery/check-failed", "delivery/nested"]);
});
