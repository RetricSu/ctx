import assert from "node:assert/strict";
import test from "node:test";
import { resolveComposerAvailability } from "./composer-availability.js";
import type { ComposerAvailabilityInput, ComposerModelState } from "./composer-availability.js";

function make(input: Partial<ComposerAvailabilityInput>): ComposerAvailabilityInput {
  return {
    taskStatus: null,
    selectedTaskBusy: false,
    deskLive: false,
    modelState: "ready",
    memoryLocked: false,
    composerLocked: false,
    ...input,
  };
}

test("a fresh new task is fully editable", () => {
  const a = resolveComposerAvailability(make({}));
  assert.equal(a.composerLocked, false);
  assert.equal(a.accessLocked, false);
  assert.equal(a.ownerLocked, false);
  assert.equal(a.runtimeLocked, false);
  assert.equal(a.modelLoading, false);
  assert.equal(a.modelError, false);
  assert.equal(a.startNowLocked, false);
});

test("model catalog loading never locks the runtime picker", () => {
  const a = resolveComposerAvailability(make({ taskStatus: "ready_to_run", modelState: "loading" }));
  assert.equal(a.runtimeLocked, false, "loading must not lock the whole picker");
  assert.equal(a.modelLoading, true);
  assert.equal(a.modelError, false);
});

test("model catalog error surfaces as an error, not a lock", () => {
  const a = resolveComposerAvailability(make({ taskStatus: "ready_to_run", modelState: "error" }));
  assert.equal(a.runtimeLocked, false, "an error must leave Runtime/Profile usable");
  assert.equal(a.modelError, true);
  assert.equal(a.modelLoading, false);
});

test("a queued todo task can change access, owner and runtime", () => {
  const a = resolveComposerAvailability(make({ taskStatus: "ready_to_run" }));
  assert.equal(a.accessLocked, false);
  assert.equal(a.ownerLocked, false);
  assert.equal(a.runtimeLocked, false);
});

test("a running task locks access, owner and runtime", () => {
  const a = resolveComposerAvailability(make({ taskStatus: "running" }));
  assert.equal(a.accessLocked, true);
  assert.equal(a.ownerLocked, true);
  assert.equal(a.runtimeLocked, true);
});

test("a completed task locks access, owner and runtime", () => {
  const a = resolveComposerAvailability(make({ taskStatus: "accepted" }));
  assert.equal(a.accessLocked, true);
  assert.equal(a.ownerLocked, true);
  assert.equal(a.runtimeLocked, true);
});

test("busy task locks everything but never the loading model state", () => {
  const a = resolveComposerAvailability(make({ taskStatus: "ready_to_run", selectedTaskBusy: true }));
  assert.equal(a.accessLocked, true);
  assert.equal(a.ownerLocked, true);
  assert.equal(a.runtimeLocked, true);
  assert.equal(a.modelLoading, false);
});

test("a live desk locks the runtime but not the access/owner pickers", () => {
  const a = resolveComposerAvailability(make({ taskStatus: null, deskLive: true }));
  assert.equal(a.runtimeLocked, true);
  assert.equal(a.accessLocked, false);
  assert.equal(a.ownerLocked, false);
});

test("a memory interview locks access and owner but not runtime", () => {
  const a = resolveComposerAvailability(make({ taskStatus: null, memoryLocked: true }));
  assert.equal(a.accessLocked, true);
  assert.equal(a.ownerLocked, true);
  assert.equal(a.runtimeLocked, false);
});

test("a locked composer locks only the start-now toggle, not the policy pickers", () => {
  const a = resolveComposerAvailability(make({ taskStatus: null, composerLocked: true }));
  assert.equal(a.composerLocked, true);
  assert.equal(a.startNowLocked, true);
  assert.equal(a.accessLocked, false);
  assert.equal(a.ownerLocked, false);
  assert.equal(a.runtimeLocked, false);
});

test("model loading does not leak into the start-now toggle", () => {
  const a = resolveComposerAvailability(make({ taskStatus: null, modelState: "loading" }));
  assert.equal(a.startNowLocked, false);
});
