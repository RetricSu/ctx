import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_RUNTIME_TARGET,
  defaultProjectComposerPrefs,
  defaultProjectDeskPrefs,
  parseRuntimeTarget,
  projectComposerPrefsKey,
  projectDeskPrefsKey,
  readProjectComposerPrefs,
  readProjectDeskPrefs,
  writeProjectComposerPrefs,
  writeProjectDeskPrefs,
  type ComposerPrefsStorage,
  type ProjectComposerPrefs,
  type ProjectDeskPrefs,
} from "./composer-intent-store.js";

function memoryStorage(seed: Record<string, string> = {}): ComposerPrefsStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

test("no repo yields the default prefs", () => {
  assert.deepEqual(readProjectComposerPrefs(memoryStorage(), null), { accessMode: "ask", runtimeOverride: false, runtimeTarget: DEFAULT_RUNTIME_TARGET });
  assert.deepEqual(readProjectComposerPrefs(memoryStorage(), undefined), defaultProjectComposerPrefs());
});

test("missing prefs fall back to defaults", () => {
  assert.deepEqual(readProjectComposerPrefs(memoryStorage(), "repo_1"), defaultProjectComposerPrefs());
});

test("corrupt JSON falls back to defaults", () => {
  const storage = memoryStorage({ [projectComposerPrefsKey("repo_1")]: "{not json" });
  assert.deepEqual(readProjectComposerPrefs(storage, "repo_1"), defaultProjectComposerPrefs());
});

test("an invalid runtime id is coerced to the default runtime", () => {
  const value = parseRuntimeTarget({ runtimeId: "nope", profileId: null, model: null });
  assert.deepEqual(value, DEFAULT_RUNTIME_TARGET);
});

test("a valid runtime round-trips its profile, model and reasoning effort", () => {
  const value = parseRuntimeTarget({ runtimeId: "codex", profileId: "gpt", model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: "high" });
  assert.deepEqual(value, { runtimeId: "codex", profileId: "gpt", model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: "high" });
});

test("Oh My Pi is a valid composer runtime and keeps its provider id", () => {
  const value = parseRuntimeTarget({ runtimeId: "omp", profileId: null, model: { providerId: "anthropic", modelId: "claude-sonnet-4" } });
  assert.deepEqual(value, { runtimeId: "omp", profileId: null, model: { providerId: "anthropic", modelId: "claude-sonnet-4" }, reasoningEffort: null });
});

test("a partial model is tolerated", () => {
  const value = parseRuntimeTarget({ runtimeId: "dsh", profileId: null, model: { modelId: "deepseek-v4" } });
  assert.deepEqual(value, { runtimeId: "dsh", profileId: null, model: { providerId: null, modelId: "deepseek-v4" }, reasoningEffort: null });
});

test("write merges only the patched fields", () => {
  const storage = memoryStorage();
  writeProjectComposerPrefs(storage, "repo_1", { accessMode: "full" });
  const first = readProjectComposerPrefs(storage, "repo_1");
  assert.equal(first.accessMode, "full");
  assert.equal(first.runtimeOverride, false);
  writeProjectComposerPrefs(storage, "repo_1", { runtimeOverride: true });
  const second = readProjectComposerPrefs(storage, "repo_1");
  assert.equal(second.accessMode, "full");
  assert.equal(second.runtimeOverride, true);
});

test("prefs are keyed per project", () => {
  const storage = memoryStorage();
  writeProjectComposerPrefs(storage, "repo_a", { accessMode: "auto" });
  writeProjectComposerPrefs(storage, "repo_b", { accessMode: "full" });
  assert.equal(readProjectComposerPrefs(storage, "repo_a").accessMode, "auto");
  assert.equal(readProjectComposerPrefs(storage, "repo_b").accessMode, "full");
});

test("writing with no repo is a no-op", () => {
  const storage = memoryStorage({ [projectComposerPrefsKey("repo_1")]: JSON.stringify({ accessMode: "ask", runtimeOverride: false, runtimeTarget: DEFAULT_RUNTIME_TARGET }) });
  writeProjectComposerPrefs(storage, null, { accessMode: "full" });
  assert.equal(readProjectComposerPrefs(storage, "repo_1").accessMode, "ask");
});

test("an unknown access mode is coerced to ask", () => {
  const storage = memoryStorage({
    [projectComposerPrefsKey("repo_1")]: JSON.stringify({ accessMode: "always", runtimeOverride: false, runtimeTarget: DEFAULT_RUNTIME_TARGET }),
  });
  assert.equal(readProjectComposerPrefs(storage, "repo_1").accessMode, "ask");
});

test("no repo yields the default desk prefs", () => {
  assert.deepEqual(readProjectDeskPrefs(memoryStorage(), null), { runtimeOverride: false, runtimeTarget: DEFAULT_RUNTIME_TARGET });
  assert.deepEqual(readProjectDeskPrefs(memoryStorage(), undefined), defaultProjectDeskPrefs());
});

test("missing desk prefs fall back to defaults", () => {
  assert.deepEqual(readProjectDeskPrefs(memoryStorage(), "repo_1"), defaultProjectDeskPrefs());
});

test("corrupt JSON falls back to defaults for desk prefs", () => {
  const storage = memoryStorage({ [projectDeskPrefsKey("repo_1")]: "{not json" });
  assert.deepEqual(readProjectDeskPrefs(storage, "repo_1"), defaultProjectDeskPrefs());
});

test("write desk prefs merges only the patched fields", () => {
  const storage = memoryStorage();
  writeProjectDeskPrefs(storage, "repo_1", { runtimeOverride: true });
  const first = readProjectDeskPrefs(storage, "repo_1");
  assert.equal(first.runtimeOverride, true);
  assert.deepEqual(first.runtimeTarget, DEFAULT_RUNTIME_TARGET);
  const customTarget = { runtimeId: "pi" as const, profileId: null, model: null, reasoningEffort: null };
  writeProjectDeskPrefs(storage, "repo_1", { runtimeTarget: customTarget });
  const second = readProjectDeskPrefs(storage, "repo_1");
  assert.equal(second.runtimeOverride, true);
  assert.deepEqual(second.runtimeTarget, customTarget);
});

test("desk prefs are keyed per project", () => {
  const storage = memoryStorage();
  const targetA = { runtimeId: "pi" as const, profileId: null, model: null, reasoningEffort: null };
  const targetB = { runtimeId: "codex" as const, profileId: null, model: null, reasoningEffort: null };
  writeProjectDeskPrefs(storage, "repo_a", { runtimeOverride: true, runtimeTarget: targetA });
  writeProjectDeskPrefs(storage, "repo_b", { runtimeOverride: false, runtimeTarget: targetB });
  assert.deepEqual(readProjectDeskPrefs(storage, "repo_a"), { runtimeOverride: true, runtimeTarget: targetA });
  assert.deepEqual(readProjectDeskPrefs(storage, "repo_b"), { runtimeOverride: false, runtimeTarget: targetB });
});

test("writing desk prefs with no repo is a no-op", () => {
  const customTarget = { runtimeId: "pi" as const, profileId: null, model: null, reasoningEffort: null };
  const storage = memoryStorage({ [projectDeskPrefsKey("repo_1")]: JSON.stringify({ runtimeOverride: true, runtimeTarget: customTarget }) });
  writeProjectDeskPrefs(storage, null, { runtimeOverride: false });
  assert.deepEqual(readProjectDeskPrefs(storage, "repo_1"), { runtimeOverride: true, runtimeTarget: customTarget });
});

test("desk prefs and project composer prefs are strictly isolated", () => {
  const storage = memoryStorage();
  const deskTarget = { runtimeId: "codex" as const, profileId: "pro", model: { providerId: "openai", modelId: "o3" }, reasoningEffort: "high" };
  const composerTarget = { runtimeId: "pi" as const, profileId: null, model: { providerId: "anthropic", modelId: "claude-3-7-sonnet" }, reasoningEffort: null };

  writeProjectComposerPrefs(storage, "repo_1", { accessMode: "full", runtimeOverride: true, runtimeTarget: composerTarget });
  assert.deepEqual(readProjectDeskPrefs(storage, "repo_1"), defaultProjectDeskPrefs());

  writeProjectDeskPrefs(storage, "repo_1", { runtimeOverride: true, runtimeTarget: deskTarget });
  assert.deepEqual(readProjectComposerPrefs(storage, "repo_1"), { accessMode: "full", runtimeOverride: true, runtimeTarget: composerTarget });
  assert.deepEqual(readProjectDeskPrefs(storage, "repo_1"), { runtimeOverride: true, runtimeTarget: deskTarget });

  writeProjectDeskPrefs(storage, "repo_1", { runtimeOverride: false });
  assert.deepEqual(readProjectComposerPrefs(storage, "repo_1"), { accessMode: "full", runtimeOverride: true, runtimeTarget: composerTarget });
  assert.equal(readProjectDeskPrefs(storage, "repo_1").runtimeOverride, false);
});
