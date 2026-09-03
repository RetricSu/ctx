import assert from "node:assert/strict";
import test from "node:test";
import { sideChatFooterHint, sideChatUiState } from "./SideChatDrawer.js";

test("side chat keeps the composer open while the Agent is responding", () => {
  const running = sideChatUiState("running", true);
  assert.equal(running.working, true);
  assert.equal(running.canCompose, true);
  assert.equal(running.canSendToMain, false);
  assert.equal(running.canEnd, true);

  const idle = sideChatUiState("idle", true);
  assert.equal(idle.working, false);
  assert.equal(idle.canCompose, true);
  assert.equal(idle.canSendToMain, true);
  assert.equal(idle.canEnd, true);
});

test("side chat does not let a follow-up interrupt a permission or question prompt", () => {
  for (const status of ["needs_permission", "needs_input"] as const) {
    const state = sideChatUiState(status, true);
    assert.equal(state.working, true);
    assert.equal(state.canCompose, false);
    assert.equal(state.canSendToMain, false);
    assert.equal(state.canEnd, true);
  }
});

test("ended side chats can resume or send, stale chats cannot", () => {
  for (const status of ["stopped", "failed", "needs_attention"] as const) {
    const state = sideChatUiState(status, false);
    assert.equal(state.canResume, true);
    assert.equal(state.canCompose, true);
    assert.equal(state.canSendToMain, true);
    assert.equal(state.canEnd, false);
  }

  const stale = sideChatUiState("stale", false);
  assert.equal(stale.canCompose, false);
  assert.equal(stale.canSendToMain, false);

  const completed = sideChatUiState("completed", false);
  assert.equal(completed.canCompose, false);
  assert.equal(completed.canSendToMain, true);
});

test("side chat footer copy is one contextual line", () => {
  assert.match(sideChatFooterHint("idle", false), /main Agent sees only the summary/i);
  assert.match(sideChatFooterHint("stopped", true), /Session ended/i);
  assert.match(sideChatFooterHint("stale", false), /older snapshot/i);
});
