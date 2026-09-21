import assert from "node:assert/strict";
import test from "node:test";
import { buildAcceptanceCommand, splitAcceptanceCommand } from "./acceptance-check-preset.js";

test("acceptance presets append the built-in merge only after project checks pass", () => {
  assert.equal(
    buildAcceptanceCommand("pnpm test", "merge"),
    'pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --merge',
  );
  assert.equal(
    buildAcceptanceCommand("", "squash"),
    '"${CTX_MERGE_AND_ACCEPT}" --squash',
  );
});

test("acceptance presets round-trip without exposing the generated command as the project check", () => {
  assert.deepEqual(
    splitAcceptanceCommand('pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --squash'),
    { checkCommand: "pnpm test", mergeStrategy: "squash" },
  );
  assert.deepEqual(
    splitAcceptanceCommand("./scripts/custom-accept.sh"),
    { checkCommand: "./scripts/custom-accept.sh", mergeStrategy: "none" },
  );
});
