import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};

test("fixture scripts are named for sync vs background", () => {
  assert.equal(packageJson.scripts["ui:fixtures:sync"], "vite --config desktop/renderer/vite.fixtures.config.ts");
  assert.equal(packageJson.scripts["ui:fixtures:bg"], "node scripts/ui-fixtures-bg.mjs");
  assert.equal(packageJson.scripts["ui:fixtures"], undefined);
});
