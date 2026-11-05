import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const shotScript = path.join(root, "scripts/ui-shot.mjs");
const libScript = path.join(root, "scripts/ui-fixtures-lib.mjs");

function runShot(args: string[]) {
  return spawnSync(process.execPath, [shotScript, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 10_000,
  });
}

function runLib(source: string, expr: string) {
  return spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { parseExactFixtureId, parseFixtureIds, loadFixtureIds } from ${JSON.stringify(libScript)};
${source}
console.log(JSON.stringify(${expr}));`,
    ],
    { cwd: root, encoding: "utf8", timeout: 10_000 },
  );
}

test("fixture scripts are named for sync vs background", () => {
  assert.equal(packageJson.scripts["ui:fixtures:sync"], "vite --config desktop/renderer/vite.fixtures.config.ts");
  assert.equal(packageJson.scripts["ui:fixtures:bg"], "node scripts/ui-fixtures-bg.mjs");
  assert.equal(packageJson.scripts["ui:fixtures:list"], "node scripts/ui-shot.mjs --list");
  assert.equal(packageJson.scripts["ui:shot"], "node scripts/ui-shot.mjs");
  assert.equal(packageJson.scripts["ui:fixtures"], undefined);
});

test("list parses known fixture ids from the catalog", () => {
  const listed = runShot(["--list"]);
  assert.equal(listed.status, 0);
  const ids = listed.stdout.trim().split("\n");
  assert.ok(ids.includes("design-language/tokens"));
  assert.ok(ids.includes("delivery/check-failed"));
  assert.equal(ids.length, new Set(ids).size);
  assert.match(listed.stderr, /# \d+ fixtures/);

  const loaded = runLib("", "loadFixtureIds()");
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.deepEqual(JSON.parse(loaded.stdout), ids);
});

test("shot rejects missing and unknown fixture ids without hanging", () => {
  const missing = runShot([]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /missing fixture id/);

  const badFormat = runShot(["delivery"]);
  assert.equal(badFormat.status, 2);
  assert.match(badFormat.stderr, /expected <section\/id>/);

  const extraSlash = runShot(["a/b/c"]);
  assert.equal(extraSlash.status, 2);
  assert.match(extraSlash.stderr, /expected <section\/id>/);

  const unknown = runShot(["nope/nope"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown fixture "nope\/nope"/);
  assert.doesNotMatch(unknown.stderr, /Chrome/);
});

test("parseExactFixtureId accepts only section/id", () => {
  const parsed = runLib(
    "",
    `[
      parseExactFixtureId("delivery/check-failed"),
      parseExactFixtureId("?shot=delivery/check-failed"),
      parseExactFixtureId("#delivery/check-failed"),
      parseExactFixtureId("delivery"),
      parseExactFixtureId("a/b/c")
    ]`,
  );
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.deepEqual(JSON.parse(parsed.stdout), [
    "delivery/check-failed",
    "delivery/check-failed",
    "delivery/check-failed",
    null,
    null,
  ]);
});

test("catalog parser ignores nested id fields", () => {
  const catalog = `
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
`;
  const parsed = runLib(`const catalog = ${JSON.stringify(catalog)};`, "parseFixtureIds(catalog)");
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.deepEqual(JSON.parse(parsed.stdout), ["delivery/check-failed", "delivery/nested"]);
});

test("section parser lists only exported fixture states", () => {
  const section = `
const mock = { id: "helper", title: "Not a fixture" };
export const section: FixtureSection = {
  id: "example",
  title: "Example",
  component: "ExamplePanel",
  files: ["ExamplePanel.tsx"],
  fixtures: [
    { id: "ready", title: "Ready", render: () => <X /> },
    { id: "nested", title: "Nested", render: () => <Y items={[{ id: "data", label: "Data" }]} /> },
  ],
};
`;
  const parsed = runLib(`const section = ${JSON.stringify(section)};`, "parseFixtureIds(section)");
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.deepEqual(JSON.parse(parsed.stdout), ["example/ready", "example/nested"]);
});
