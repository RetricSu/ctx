import assert from "node:assert/strict";
import test from "node:test";
import type { RuntimeModelCatalog, RuntimeTarget } from "../../../shared/ipc.js";
import { selectedRuntimeModel } from "./RuntimeTargetPicker.js";

const target: RuntimeTarget = { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null };
const catalog: RuntimeModelCatalog = {
  runtimeId: "opencode",
  profileId: null,
  models: [{
    runtimeId: "opencode",
    profileId: null,
    providerId: "openai",
    providerName: "OpenAI",
    modelId: "gpt-5",
    modelName: "GPT-5",
    status: "active",
    variants: ["low", "high"],
    reasoningEfforts: ["low", "high"],
    defaultReasoningEffort: null,
    isDefault: true,
  }],
};

test("resolves the runtime default model so its reasoning levels remain visible", () => {
  assert.equal(selectedRuntimeModel(catalog, target)?.modelId, "gpt-5");
});
