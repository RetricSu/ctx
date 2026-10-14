import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { RuntimeModelCatalog, RuntimeTarget } from "../../../shared/ipc.js";
import { RuntimeTargetFields, selectedRuntimeModel } from "./RuntimeTargetPicker.js";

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

test("unavailable model catalogs select the disabled placeholder without clearing the saved target", () => {
  const selectedTarget: RuntimeTarget = { ...target, model: { providerId: "openai", modelId: "gpt-5" } };
  for (const modelState of ["loading", "error"] as const) {
    const html = renderToStaticMarkup(createElement(RuntimeTargetFields, {
      runtimeInventory: null,
      runtimeTarget: selectedTarget,
      modelCatalog: catalog,
      modelState,
      onChange: () => assert.fail("Rendering must not change the saved model"),
    }));
    assert.match(html, /<option[^>]*disabled=""[^>]*selected=""/);
    assert.deepEqual(selectedTarget.model, { providerId: "openai", modelId: "gpt-5" });
  }
  const readyHtml = renderToStaticMarkup(createElement(RuntimeTargetFields, {
    runtimeInventory: null,
    runtimeTarget: selectedTarget,
    modelCatalog: catalog,
    modelState: "ready",
    onChange: () => assert.fail("Rendering must not change the saved model"),
  }));
  assert.match(readyHtml, /<option value="openai\/gpt-5" selected=""/);
});
