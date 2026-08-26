import assert from "node:assert/strict";
import test from "node:test";
import type { TaskRunEvent } from "../../shared/ipc.js";
import { appendLocalMessage, appendRunEvent, type TaskTimelineItem } from "./task-timeline.js";

test("task timeline keeps a follow-up between the prior answer and the next streamed answer", () => {
  let timeline: TaskTimelineItem[] = [];
  for (let index = 0; index < 300; index += 1) {
    timeline = appendRunEvent(timeline, textEvent(String(index % 10)), `delta-${index}`);
  }
  timeline = appendLocalMessage(timeline, "task-1", "Follow-up", "user-1");
  timeline = appendRunEvent(timeline, {
    taskId: "task-1",
    kind: "status",
    status: "running",
    message: "Follow-up sent.",
  }, "status-1");
  for (let index = 0; index < 300; index += 1) {
    timeline = appendRunEvent(timeline, textEvent("x"), `next-delta-${index}`);
  }

  assert.equal(timeline.length, 4);
  assert.equal(timeline[0]?.kind, "run");
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "text"
    ? timeline[0].event.text.length
    : 0, 300);
  assert.deepEqual(timeline.map((item) => item.kind), ["run", "local", "run", "run"]);
  assert.equal(timeline[1]?.kind === "local" ? timeline[1].text : null, "Follow-up");
  assert.equal(timeline[3]?.kind === "run" && timeline[3].event.kind === "text"
    ? timeline[3].event.text.length
    : 0, 300);
});

test("task timeline does not merge streamed text across a user message", () => {
  let timeline = appendRunEvent([], textEvent("before"), "answer-1");
  timeline = appendLocalMessage(timeline, "task-1", "question", "user-1");
  timeline = appendRunEvent(timeline, textEvent("after"), "answer-2");

  assert.deepEqual(timeline.map((item) => item.kind), ["run", "local", "run"]);
  assert.equal(timeline[0]?.id, "answer-1");
  assert.equal(timeline[2]?.id, "answer-2");
});

function textEvent(text: string): TaskRunEvent {
  return { taskId: "task-1", kind: "text", sessionId: "session-1", text };
}
