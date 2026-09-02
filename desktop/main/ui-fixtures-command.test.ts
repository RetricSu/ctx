import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/ui-fixtures.mjs");

function runFixtures(env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 4_000,
  });
}

test("ui:fixtures refuses to start inside an Agent shell", () => {
  const result = runFixtures({ CTX_DESKTOP_AGENT: "1", CI: "" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /never exits/);
  assert.match(result.stderr, /Do not start it from an Agent shell/);
  assert.match(result.stderr, /Do not retry this command/);
});

test("ui:fixtures refuses to start in CI", () => {
  const result = runFixtures({ CTX_DESKTOP_AGENT: "", CI: "true" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /never exits/);
});
