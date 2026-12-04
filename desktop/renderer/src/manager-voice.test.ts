import assert from "node:assert/strict";
import test from "node:test";
import type { TaskRunEvent } from "../../shared/ipc.js";
import type { TaskTimelineItem } from "./task-timeline.js";
import { managerVoiceMessage, managerVoiceReply, spokenManagerText } from "./manager-voice.js";

const run = { id: "manager-run", status: "idle" as const };
let next = 0;
function item(event: TaskRunEvent): TaskTimelineItem {
  return { id: `event-${++next}`, kind: "run", taskId: "desk:repo", createdAt: "2026-11-13T00:00:00Z", updatedAt: "2026-11-13T00:00:00Z", event };
}
const text = (value: string, runId = run.id) => item({ kind: "text", taskId: "desk:repo", runId, sessionId: "session", text: value });
const idle = (runId = run.id) => item({ kind: "idle", taskId: "desk:repo", runId, sessionId: "session" });
const sent = (message = "进度如何", runId = run.id) => item({ kind: "followup", taskId: "desk:repo", runId, messageId: `m-${++next}`, message: managerVoiceMessage(message), status: "sent" });
const reply = (items: TaskTimelineItem[], baseline: ReadonlySet<string> = new Set()) => managerVoiceReply(items, run, baseline, "进度如何");

test("voice waits for its own sent instruction and completion, ignoring history and other runs", () => {
  const old = [sent(), text("Old answer"), idle()];
  const baseline = new Set(old.map((entry) => entry.id));
  assert.deepEqual(reply(old, baseline), { kind: "waiting" });
  assert.deepEqual(reply([text("Late history"), idle(), sent("different"), text("Wrong turn"), idle()]), { kind: "waiting" });
  const start = [...old, sent(), text("Other session", "other"), idle("other"), text("文档已更新。")];
  assert.deepEqual(reply(start, baseline), { kind: "waiting" });
  assert.deepEqual(reply([...start, text("还需要确认范围。"), idle()], baseline), { kind: "answer", text: "文档已更新。还需要确认范围。" });
});

test("voice reads the final answer after tools, not intermediate narration", () => {
  const timeline = [sent(), text("Let me check."), item({ kind: "tool", taskId: "desk:repo", runId: run.id, sessionId: "session", tool: "inspect_floor", status: "completed", title: null }), text("Two tasks passed."), idle()];
  assert.deepEqual(reply(timeline), { kind: "answer", text: "Two tasks passed." });
});

test("permission, questions, errors and failed runs pause without speaking or granting anything", () => {
  const requests: TaskRunEvent[] = [
    { kind: "permission", taskId: "desk:repo", runId: run.id, request: { requestId: "permission", sessionId: "session", action: "shell", resources: ["*"], metadata: {} } },
    { kind: "question", taskId: "desk:repo", runId: run.id, request: { requestId: "question", sessionId: "session", questions: [] } },
    { kind: "error", taskId: "desk:repo", runId: run.id, sessionId: "session", message: "Offline" },
  ];
  for (const request of requests) assert.equal(reply([sent(), text("Working"), item(request), idle()]).kind, "attention");
  for (const status of ["failed", "stopped", "stale", "needs_attention"] as const) {
    assert.equal(managerVoiceReply([], { ...run, status }, new Set(), "进度如何").kind, "attention");
  }
});

test("a second send cannot be mistaken for the voice response; empty answers do not loop recording", () => {
  assert.equal(reply([sent(), sent("another"), text("Different answer"), idle()]).kind, "attention");
  assert.equal(reply([sent(), idle()]).kind, "attention");
  assert.deepEqual(managerVoiceReply([sent(), text("answer"), idle()], undefined, new Set(), "进度如何"), { kind: "waiting" });
});

test("spoken output preserves readable content while removing code and machine contracts", () => {
  assert.equal(spokenManagerText("## Done\n- **Tests** passed. [Details](https://example.com)\n```sh\nrm -rf /\n```\nAGENT_CONTINUITY_CANDIDATES: []"), "Done Tests passed. Details");
  assert.equal(spokenManagerText("![private diagram](data:image/png;base64,123) `Hello`，可以继续。"), "Hello，可以继续。");
  assert.equal(spokenManagerText("ManagerVoiceConversation 使用 voice-reply-playback.ts，STT/TTS 已就绪。"), "Manager Voice Conversation 使用 voice reply playback Type Script file，S T T, T T S 已就绪。");
  assert.equal(spokenManagerText("runId 与 kokoro-int8-multi-lang-v1_1 不再需要逐字读符号。"), "run I D 与 kokoro int 8 multi lang v 1.1 不再需要逐字读符号。");
});

test("incomplete replies stay pending without synthesizing narration leads", () => {
  const beginning = [sent(), text("文档已更新。"), text("我还")];
  assert.deepEqual(reply(beginning), { kind: "waiting" });
  const tool = item({ kind: "tool", taskId: "desk:repo", runId: run.id, sessionId: "session", tool: "inspect_floor", status: "running", title: null });
  assert.deepEqual(reply([...beginning, tool]), { kind: "waiting" });
  assert.deepEqual(reply([...beginning, tool, text("需要你确认。"), idle()]), { kind: "answer", text: "需要你确认。" });
});
