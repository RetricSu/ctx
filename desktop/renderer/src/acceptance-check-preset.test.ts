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
    splitAcceptanceCommand('pnpm test && "${CTX_MERGE_AND_ACCEPT}" --merge'),
    { checkCommand: "pnpm test", mergeStrategy: "merge" },
  );
  assert.deepEqual(
    splitAcceptanceCommand('pnpm test &&\r\n"${CTX_MERGE_AND_ACCEPT}" --squash'),
    { checkCommand: "pnpm test", mergeStrategy: "squash" },
  );
  assert.deepEqual(
    splitAcceptanceCommand('"${CTX_MERGE_AND_ACCEPT}" --merge'),
    { checkCommand: "", mergeStrategy: "merge" },
  );
  assert.deepEqual(
    splitAcceptanceCommand('"${CTX_MERGE_AND_ACCEPT}" --squash'),
    { checkCommand: "", mergeStrategy: "squash" },
  );
  assert.deepEqual(
    splitAcceptanceCommand('pnpm test &&\n./scripts/accept-and-merge-master.sh'),
    { checkCommand: "pnpm test", mergeStrategy: "merge" },
  );
  assert.deepEqual(
    splitAcceptanceCommand('./scripts/accept-and-merge-master.sh'),
    { checkCommand: "", mergeStrategy: "merge" },
  );
  assert.deepEqual(
    splitAcceptanceCommand('pnpm test && ./scripts/merge-and-accept.sh --squash'),
    { checkCommand: "pnpm test", mergeStrategy: "squash" },
  );
  assert.deepEqual(
    splitAcceptanceCommand("./scripts/custom-accept.sh"),
    { checkCommand: "./scripts/custom-accept.sh", mergeStrategy: "none" },
  );
  assert.deepEqual(
    splitAcceptanceCommand(""),
    { checkCommand: "", mergeStrategy: "none" },
  );
});
