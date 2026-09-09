import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AppSettingsStore, normalizeAppSettings } from "./app-settings-store.js";

function makeStore(): AppSettingsStore {
  return new AppSettingsStore({
    stateRoot: mkdtempSync(path.join(os.tmpdir(), "ctx-app-settings-")),
  });
}

test("app settings default to retain (deleteWorktreeOnAccept false)", async () => {
  const store = makeStore();
  assert.deepEqual(await store.read(), { deleteWorktreeOnAccept: false });
});

test("updating app settings persists and is restored by a fresh store", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-app-settings-"));
  const store = new AppSettingsStore({ stateRoot });
  await store.update({ deleteWorktreeOnAccept: true });
  const fresh = new AppSettingsStore({ stateRoot });
  assert.deepEqual(await fresh.read(), { deleteWorktreeOnAccept: true });
});

test("resetting app settings to default removes the settings file", async () => {
  const stateRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-app-settings-"));
  const store = new AppSettingsStore({ stateRoot });
  await store.update({ deleteWorktreeOnAccept: true });
  await store.update({ deleteWorktreeOnAccept: false });
  const fresh = new AppSettingsStore({ stateRoot });
  assert.deepEqual(await fresh.read(), { deleteWorktreeOnAccept: false });
});

test("normalizeAppSettings coerces unknown shapes to a boolean default", () => {
  assert.deepEqual(normalizeAppSettings(null), { deleteWorktreeOnAccept: false });
  assert.deepEqual(normalizeAppSettings("yes"), { deleteWorktreeOnAccept: false });
  assert.deepEqual(normalizeAppSettings({ deleteWorktreeOnAccept: "true" as unknown }), { deleteWorktreeOnAccept: false });
  assert.deepEqual(normalizeAppSettings({ deleteWorktreeOnAccept: true }), { deleteWorktreeOnAccept: true });
  assert.deepEqual(normalizeAppSettings({ extra: 1 }), { deleteWorktreeOnAccept: false });
});
