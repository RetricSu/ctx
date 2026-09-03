import assert from "node:assert/strict";
import test from "node:test";
import { sideChatRowPresentation } from "./side-chat-state.js";

test("side chat history rows collapse engine states into user-facing labels", () => {
  assert.deepEqual(sideChatRowPresentation("stale", false), { label: "Stale", tone: "warning" });
  assert.deepEqual(sideChatRowPresentation("completed", false), { label: "Sent to main", tone: "success" });
  assert.deepEqual(sideChatRowPresentation("running", true), { label: "Working", tone: "working" });
  assert.deepEqual(sideChatRowPresentation("needs_input", true), { label: "Working", tone: "working" });
  assert.deepEqual(sideChatRowPresentation("idle", true), { label: "Awaiting you", tone: "working" });
  assert.deepEqual(sideChatRowPresentation("stopped", false), { label: "Ended", tone: "muted" });
  assert.deepEqual(sideChatRowPresentation("failed", false), { label: "Ended", tone: "muted" });
  assert.deepEqual(sideChatRowPresentation("idle", false), { label: "Ended", tone: "muted" });
});
