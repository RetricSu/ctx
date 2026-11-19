import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun, TaskRunEvent } from "../../shared/ipc.js";
import type { TaskTimelineItem } from "./task-timeline.js";
import { activityReplyId, activityElapsed, runActivity } from "./run-activity.js";

const stamp = (seconds: number) => new Date(1_800_000_000_000 + seconds * 1000).toISOString();
const run = { id: "r1", status: "running", promptStartedAt: stamp(10), updatedAt: stamp(10), startedAt: stamp(0) } as AgentRun;
function item(event: object, at: number, runId = "r1"): TaskTimelineItem {
  return { id: String(at), taskId: "t", kind: "run", event: { taskId: "t", runId, ...event } as TaskRunEvent, createdAt: stamp(at), updatedAt: stamp(at) };
}
const tool = (callId: string, status: string, at: number) => item({ kind: "tool", callId, tool: "shell", status }, at);

test("projects startup, runtime handoff and legacy unknown state without claiming model compute", () => {
  assert.equal(runActivity([], [], true)?.phase, "preparing");
  assert.equal(runActivity([{ ...run, status: "pending" }], [])?.phase, "preparing");
  assert.equal(runActivity([{ ...run, status: "starting" }], [])?.phase, "starting");
  assert.deepEqual(runActivity([run], []), { phase: "waiting", since: stamp(10) });
  const legacy = { ...run }; delete legacy.promptStartedAt;
  assert.equal(runActivity([legacy], [])?.phase, "working");
});

test("receiving stage keeps its start across streamed deltas and ignores other runs / old turns", () => {
  const events = [tool("old", "running", 1), item({ kind: "text", text: "Hi" }, 11), item({ kind: "text", text: "!" }, 12), tool("other", "running", 13)];
  events[3] = item({ kind: "tool", callId: "other", tool: "shell", status: "running" }, 13, "r2");
  assert.deepEqual(runActivity([run], events), { phase: "receiving", since: stamp(11) });
});

test("parallel tools remain active until all calls end, then return to runtime waiting", () => {
  assert.deepEqual(runActivity([run], [tool("a", "pending", 11)]), { phase: "tool_pending", since: stamp(11), tools: ["shell"] });
  assert.deepEqual(runActivity([run], [tool("a", "pending", 11), tool("a", "running", 12)]), { phase: "tools", since: stamp(12), tools: ["shell"] });
  const events = [tool("a", "pending", 11), tool("a", "running", 12), tool("b", "running", 13), tool("a", "completed", 14)];
  assert.deepEqual(runActivity([run], events), { phase: "tools", since: stamp(13), tools: ["shell"] });
  assert.deepEqual(runActivity([run], [...events, tool("b", "error", 15)]), { phase: "waiting", since: stamp(15) });
});

test("optimistic sends show local preparation, queued messages preserve the current phase", () => {
  const local: TaskTimelineItem = { id: "local", taskId: "t", kind: "local", text: "Hi", createdAt: stamp(12), updatedAt: stamp(12) };
  assert.equal(runActivity([{ ...run, status: "idle" }], [local])?.phase, "preparing");
  assert.equal(runActivity([run], [{ ...local, queued: true }])?.phase, "waiting");
  assert.equal(runActivity([run], [local])?.phase, "preparing");
  assert.equal(runActivity([{ ...run, promptStartedAt: stamp(13) }], [local])?.phase, "waiting");
});

test("terminal and human-wait statuses hide activity; checking and replies resume correctly", () => {
  for (const status of ["idle", "completed", "failed", "stopped", "stale", "needs_attention", "needs_permission", "needs_input"] as const) {
    assert.equal(runActivity([{ ...run, status }], []), null);
  }
  assert.equal(runActivity([{ ...run, status: "checking" }], [])?.phase, "checking");
  assert.deepEqual(runActivity([run], [item({ kind: "question-replied" }, 15)]), { phase: "waiting", since: stamp(15) });
});

test("stage elapsed time formats seconds and minutes and clamps clock skew", () => {
  assert.equal(activityElapsed(stamp(0), Date.parse(stamp(65))), "1m 5s");
  assert.equal(activityElapsed(stamp(10), Date.parse(stamp(0))), "0s");
  assert.equal(activityElapsed("invalid", Date.now()), "0s");
});

test("activity belongs to the latest visible reply in the current run and prompt", () => {
  const old = item({ kind: "text", text: "Old reply" }, 2);
  const first = item({ kind: "text", text: "New reply" }, 11);
  const delta = item({ kind: "text", text: " " }, 12);
  assert.equal(activityReplyId([run], [old]), null);
  assert.equal(activityReplyId([run], [old, first, delta, tool("a", "running", 13)]), delta.id);
  assert.equal(activityReplyId([run], [first, item({ kind: "text", text: "Other run" }, 14, "r2")]), first.id);
  assert.equal(activityReplyId([run], [item({ kind: "text", text: "   " }, 11)]), null);
});

test("a new sent turn restores the placeholder while queued followups leave the active reply alone", () => {
  const reply = item({ kind: "text", text: "Reply" }, 11);
  const local: TaskTimelineItem = { id: "local", taskId: "t", kind: "local", text: "Next", createdAt: stamp(12), updatedAt: stamp(12) };
  assert.equal(activityReplyId([run], [reply, local]), null);
  assert.equal(activityReplyId([run], [reply, { ...local, queued: true }]), reply.id);
  assert.equal(activityReplyId([run], [reply, item({ kind: "followup", status: "sent" }, 12)]), null);
  assert.equal(activityReplyId([{ ...run, promptStartedAt: stamp(13) }], [reply]), null);
  const next = item({ kind: "text", text: "Next reply" }, 14);
  assert.equal(activityReplyId([run], [reply, local, next]), next.id);
});
