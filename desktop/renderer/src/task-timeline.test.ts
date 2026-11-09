import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun, RunEventRecord, TaskRecord, TaskRunEvent } from "../../shared/ipc.js";
import { appendLocalMessage, appendRunEvent, appendRunEventRecords, buildMessageTimings, extractPairNails, shouldShowAgentWorkingHint, shouldShowTaskHistoryLoading, splitsAssistantText, stripContinuityCandidates, type TaskTimelineItem } from "./task-timeline.js";

test("batch hydration matches live merging for shuffled identities, ties, and optimistic messages", () => {
  for (let seed = 1; seed <= 30; seed++) {
    let randomState = seed;
    const random = (max: number) => {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      return randomState % max;
    };
    const current = appendLocalMessage([], "task-1", "followup 0", "local", { occurredAt: "2026-01-01T00:00:00.000Z" });
    const records: RunEventRecord[] = [];
    let expected = current;
    for (let i = 0; i < 200; i++) {
      const sequence = random(40) + 1;
      const at = new Date(Date.UTC(2026, 0, 1) + sequence).toISOString();
      const base = { taskId: "task-1", runId: `run-${random(3)}`, recordId: `record-${random(120)}`, sequence, occurredAt: at };
      const key = random(8);
      let event: TaskRunEvent;
      switch (random(4)) {
        case 0: event = { ...base, kind: "text", sessionId: "s", text: "x".repeat(i + 1) }; break;
        case 1: event = { ...base, kind: "tool", sessionId: "s", tool: "bash", status: i % 2 ? "completed" : "running", callId: key === 0 ? null : `call-${key}`, title: null, detail: `Output\n${i}` }; break;
        case 2: event = { ...base, kind: "followup", messageId: `followup-${key}`, message: `followup ${key}`, status: i % 2 ? "sent" : "queued", source: "followup" }; break;
        default: event = { ...base, kind: "status", status: "running", message: `step ${i}` };
      }
      records.push({ id: base.recordId, runId: base.runId, taskId: base.taskId, sequence, createdAt: at, kind: event.kind, payload: { ...event } });
      expected = appendRunEvent(expected, event, `persisted-${base.recordId}`, at);
    }
    const before = structuredClone(current);
    assert.deepEqual(appendRunEventRecords(current, records), expected, `seed ${seed}`);
    assert.deepEqual(current, before, "hydration must not mutate its input");
  }
});

test("replaying unchanged persisted history preserves timeline identity", () => {
  const record: RunEventRecord = {
    id: "text-1", runId: "run-1", taskId: "task-1", sequence: 1,
    createdAt: "2026-01-01T00:00:00.000Z", kind: "text", payload: { sessionId: "s", text: "hello" },
  };
  const current = appendRunEventRecords([], [record]);
  assert.equal(appendRunEventRecords(current, [record]), current);
  const next = appendRunEventRecords(current, [{ ...record, payload: { sessionId: "s", text: "hello again" } }]);
  assert.equal(next.length, 1);
  assert.equal(next[0]?.kind === "run" && next[0].event.kind === "text" ? next[0].event.text : null, "hello again");
});

test("task timeline keeps canonical text events around a follow-up", () => {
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

  assert.equal(timeline.length, 602);
  assert.equal(timeline[299]?.kind === "run" && timeline[299].event.kind === "text", true);
  assert.equal(timeline[300]?.kind === "local" ? timeline[300].text : null, "Follow-up");
  assert.equal(timeline[301]?.kind === "run" && timeline[301].event.kind === "status", true);
  assert.equal(timeline[302]?.kind === "run" && timeline[302].event.kind === "text", true);
});

test("task timeline does not merge streamed text across a user message", () => {
  let timeline = appendRunEvent([], textEvent("before"), "answer-1");
  timeline = appendLocalMessage(timeline, "task-1", "question", "user-1");
  timeline = appendRunEvent(timeline, textEvent("after"), "answer-2");

  assert.deepEqual(timeline.map((item) => item.kind), ["run", "local", "run"]);
  assert.equal(timeline[0]?.id, "answer-1");
  assert.equal(timeline[2]?.id, "answer-2");
});

test("task timeline coalesces tool lifecycle updates by call id", () => {
  let timeline = appendRunEvent([], {
    taskId: "task-1",
    kind: "tool",
    sessionId: "session-1",
    callId: "call-1",
    tool: "bash",
    status: "running",
    title: "pnpm test",
    detail: "Input\npnpm test",
  }, "tool-running");
  timeline = appendRunEvent(timeline, {
    taskId: "task-1",
    kind: "tool",
    sessionId: "session-1",
    callId: "call-1",
    tool: "bash",
    status: "completed",
    title: null,
    detail: "Output\n42 passing",
  }, "tool-completed");

  assert.equal(timeline.length, 1);
  const item = timeline[0];
  assert.equal(item?.kind === "run" && item.event.kind === "tool" ? item.event.status : null, "completed");
  assert.equal(item?.kind === "run" && item.event.kind === "tool" ? item.event.title : null, "pnpm test");
  assert.match(item?.kind === "run" && item.event.kind === "tool" ? item.event.detail ?? "" : "", /42 passing/);
});

test("task timeline replaces an optimistic local follow-up with the matching run event", () => {
  let timeline = appendLocalMessage([], "task-1", "See this screenshot", "local-1", {
    attachments: [{ name: "shot.png", mimeType: "image/png", size: 2048 }],
    queued: true,
  });
  assert.equal(timeline[0]?.kind === "local" && timeline[0].queued, true);

  timeline = appendRunEvent(timeline, {
    taskId: "task-1",
    kind: "followup",
    messageId: "followup-1",
    message: "See this screenshot",
    attachments: [{ name: "shot.png", mimeType: "image/png", size: 2048, storageId: "ab".repeat(32) }],
    status: "queued",
    source: "followup",
  }, "followup-queued");

  assert.equal(timeline.length, 1);
  assert.equal(timeline[0]?.kind, "run");
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "followup" ? timeline[0].event.messageId : null, "followup-1");
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "followup" ? timeline[0].event.status : null, "queued");
});

test("task timeline updates one queued follow-up when it is sent", () => {
  let timeline = appendRunEvent([], {
    taskId: "task-1",
    kind: "followup",
    messageId: "followup-1",
    message: "Run the focused tests too.",
    status: "queued",
  }, "followup-queued");
  timeline = appendRunEvent(timeline, {
    taskId: "task-1",
    kind: "followup",
    messageId: "followup-1",
    message: "Run the focused tests too.",
    status: "sent",
  }, "followup-sent");

  assert.equal(timeline.length, 1);
  const item = timeline[0];
  assert.equal(item?.kind === "run" && item.event.kind === "followup" ? item.event.status : null, "sent");
});

test("a sent follow-up sorts after wrap-up that arrived while it was queued", () => {
  let timeline = appendRunEvent([], {
    ...textEvent("Still finishing the previous turn."),
    sequence: 10,
  }, "prior", "2026-08-28T00:00:01.000Z");
  timeline = appendRunEvent(timeline, {
    taskId: "task-1",
    kind: "followup",
    messageId: "followup-1",
    message: "Now look at the execution plan.",
    status: "queued",
    source: "followup",
    sequence: 20,
  }, "followup-queued", "2026-08-28T00:00:02.000Z");
  timeline = appendRunEvent(timeline, {
    ...textEvent("已完成 wrap-up."),
    sequence: 30,
  }, "wrapup", "2026-08-28T00:00:03.000Z");
  timeline = appendRunEvent(timeline, {
    taskId: "task-1",
    kind: "followup",
    messageId: "followup-1",
    message: "Now look at the execution plan.",
    status: "sent",
    source: "followup",
    sequence: 40,
  }, "followup-sent", "2026-08-28T00:00:04.000Z");
  timeline = appendRunEvent(timeline, {
    ...textEvent("Working on the follow-up."),
    sequence: 50,
  }, "next", "2026-08-28T00:00:05.000Z");

  assert.deepEqual(timeline.map((item) => item.kind === "run" ? item.event.kind : item.kind), [
    "text",
    "text",
    "followup",
    "text",
  ]);
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "text" ? timeline[0].event.text : null, "Still finishing the previous turn.");
  assert.equal(timeline[1]?.kind === "run" && timeline[1].event.kind === "text" ? timeline[1].event.text : null, "已完成 wrap-up.");
  assert.equal(timeline[2]?.kind === "run" && timeline[2].event.kind === "followup" ? timeline[2].event.status : null, "sent");
  assert.equal(timeline[3]?.kind === "run" && timeline[3].event.kind === "text" ? timeline[3].event.text : null, "Working on the follow-up.");
});

test("task timeline hydrates question events and follow-up source", () => {
  const timeline = appendRunEventRecords([], [
    {
      id: "event-q",
      runId: "run-1",
      taskId: "task-1",
      kind: "question",
      payload: {
        request: {
          requestId: "q1",
          sessionId: "session-1",
          questions: [{
            id: "runtime",
            header: "Runtime",
            question: "Which runtime?",
            options: [{ label: "OpenCode", description: "" }],
          }],
        },
      },
      createdAt: "2026-08-28T00:00:00.000Z",
    },
    {
      id: "event-f",
      runId: "run-1",
      taskId: "task-1",
      kind: "followup",
      payload: {
        messageId: "initial_run-1",
        message: "Add the screenshot flow",
        status: "sent",
        source: "initial",
        attachments: [{ name: "shot.png", mimeType: "image/png", size: 12 }],
      },
      createdAt: "2026-08-28T00:00:01.000Z",
    },
  ]);

  assert.equal(timeline.length, 2);
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "question" ? timeline[0].event.request.requestId : null, "q1");
  assert.equal(timeline[1]?.kind === "run" && timeline[1].event.kind === "followup" ? timeline[1].event.source : null, "initial");
});

test("task timeline hydrates Manager intervention source and reason", () => {
  const timeline = appendRunEventRecords([], [{
    id: "event-m",
    runId: "run-1",
    taskId: "task-1",
    kind: "followup",
    payload: {
      messageId: "mgr-1",
      message: "Stay on the data path.",
      status: "sent",
      source: "manager-intervention",
      reason: "Unrelated restyle.",
    },
    createdAt: "2026-08-28T00:00:02.000Z",
  }]);
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "followup" ? timeline[0].event.source : null, "manager-intervention");
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "followup" ? timeline[0].event.reason : null, "Unrelated restyle.");
});

test("task timeline preserves normalized runtime errors from persisted events", () => {
  const timeline = appendRunEventRecords([], [{
    id: "event-error",
    runId: "run-1",
    taskId: "task-1",
    kind: "error",
    payload: {
      sessionId: "session-1",
      message: "User location is not supported for the API use.",
      runtimeError: {
        runtimeId: "pi",
        category: "provider",
        message: "User location is not supported for the API use.",
        retryable: false,
      },
    },
    createdAt: "2026-08-28T00:00:00.000Z",
  }]);

  const item = timeline[0];
  assert.equal(item?.kind, "run");
  assert.deepEqual(item?.kind === "run" && item.event.kind === "error" ? item.event.runtimeError : null, {
    runtimeId: "pi",
    category: "provider",
    message: "User location is not supported for the API use.",
    retryable: false,
  });
});

test("task timeline hydrates agent-shared image events and splits assistant text", () => {
  const timeline = appendRunEventRecords([], [
    persistedText("event-1", "run-1", "task-1", "Here is the screenshot."),
    {
      id: "event-image",
      runId: "run-1",
      taskId: "task-1",
      kind: "image",
      payload: {
        attachment: { name: "home.png", mimeType: "image/png", size: 68, storageId: "abc123" },
        caption: "Home page",
      },
      createdAt: "2026-08-28T00:00:01.000Z",
    },
    {
      id: "event-image-bad",
      runId: "run-1",
      taskId: "task-1",
      kind: "image",
      payload: { attachment: { name: "broken" }, caption: null },
      createdAt: "2026-08-28T00:00:02.000Z",
    },
  ]);

  assert.equal(timeline.length, 2);
  const imageItem = timeline[1];
  assert.equal(imageItem?.kind, "run");
  if (imageItem?.kind !== "run" || imageItem.event.kind !== "image") assert.fail("image event missing");
  assert.deepEqual(imageItem.event.attachment, { name: "home.png", mimeType: "image/png", size: 68, storageId: "abc123" });
  assert.equal(imageItem.event.caption, "Home page");
  assert.equal(splitsAssistantText("image"), true);
});

test("task timeline hydrates agent-shared text previews and splits assistant text", () => {
  const timeline = appendRunEventRecords([], [
    persistedText("event-1", "run-1", "task-1", "Here is the file."),
    {
      id: "event-text-preview",
      runId: "run-1",
      taskId: "task-1",
      kind: "text-preview",
      payload: {
        name: "notes.md",
        content: "# Hello\nworld\n",
        caption: "README",
        truncated: false,
      },
      createdAt: "2026-08-28T00:00:01.000Z",
    },
    {
      id: "event-text-preview-truncated",
      runId: "run-1",
      taskId: "task-1",
      kind: "text-preview",
      payload: {
        name: "long.log",
        content: "aaaa",
        caption: null,
        truncated: true,
      },
      createdAt: "2026-08-28T00:00:02.000Z",
    },
    {
      id: "event-text-preview-bad",
      runId: "run-1",
      taskId: "task-1",
      kind: "text-preview",
      payload: { name: "broken" },
      createdAt: "2026-08-28T00:00:03.000Z",
    },
  ]);

  assert.equal(timeline.length, 3);
  const previewItem = timeline[1];
  assert.equal(previewItem?.kind, "run");
  if (previewItem?.kind !== "run" || previewItem.event.kind !== "text-preview") assert.fail("text-preview event missing");
  assert.equal(previewItem.event.name, "notes.md");
  assert.equal(previewItem.event.content, "# Hello\nworld\n");
  assert.equal(previewItem.event.caption, "README");
  assert.equal(previewItem.event.truncated, false);
  const truncatedItem = timeline[2];
  if (truncatedItem?.kind !== "run" || truncatedItem.event.kind !== "text-preview") assert.fail("truncated text-preview missing");
  assert.equal(truncatedItem.event.truncated, true);
  assert.equal(splitsAssistantText("text-preview"), true);
});

test("task timeline hydrates side chat summaries and legacy side review reports", () => {
  const timeline = appendRunEventRecords([], [{
    id: "event-summary",
    runId: "run-1",
    taskId: "task-1",
    kind: "side-chat-summary",
    payload: { summary: "## Advice\n\n- Preserve the boundary." },
    createdAt: "2026-08-28T00:00:00.000Z",
  }, {
    id: "event-legacy-report",
    runId: "run-legacy",
    taskId: "task-1",
    kind: "side-review-report",
    payload: { report: "## Findings\n\n- Legacy evidence." },
    createdAt: "2026-08-28T00:00:01.000Z",
  }]);

  assert.equal(timeline.length, 2);
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "side-chat-summary"
    ? timeline[0].event.summary
    : null, "## Advice\n\n- Preserve the boundary.");
  assert.equal(timeline[1]?.kind === "run" && timeline[1].event.kind === "side-review-report"
    ? timeline[1].event.report
    : null, "## Findings\n\n- Legacy evidence.");
});

test("task timeline hydrates retained run events into conversation order", () => {
  const timeline = appendRunEventRecords([], [
    persistedText("event-1", "run-1", "task-1", "Hello"),
    persistedText("event-2", "run-1", "task-1", " world"),
  ]);

  assert.equal(timeline.length, 2);
  assert.equal(timeline[0]?.id, "persisted-event-1");
  assert.equal(timeline.map((item) => item.kind === "run" && item.event.kind === "text" ? item.event.text : "").join(""), "Hello world");
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.runId, "run-1");
});

test("restart hydration keeps a sent side chat summary between the prior and resumed main replies", () => {
  const sideChatMessage = "Side chat from Reviewer:\n\n## Advice\n\n- Preserve message order.\n\nTreat this as advisory context and incorporate it where appropriate.";
  const mainBefore = persistedText("event-before", "run-main-1", "task-1", "Initial main response.");
  const queuedReview: RunEventRecord = {
    id: "event-review-queued",
    runId: "run-main-2",
    taskId: "task-1",
    kind: "followup",
    payload: {
      messageId: "followup-review",
      message: sideChatMessage,
      status: "queued",
      source: "followup",
    },
    createdAt: "2026-08-28T00:00:01.000Z",
  };
  const sentReview: RunEventRecord = {
    ...queuedReview,
    id: "event-review-sent",
    payload: { ...queuedReview.payload, status: "sent" },
    createdAt: "2026-08-28T00:00:02.000Z",
  };
  const mainAfter = {
    ...persistedText("event-after", "run-main-2", "task-1", "Main response after review."),
    createdAt: "2026-08-28T00:00:03.000Z",
  };

  let timeline = appendRunEventRecords([], [mainBefore, queuedReview, mainAfter, sentReview]);
  timeline = appendRunEventRecords(timeline, [persistedText("event-other", "run-other", "task-2", "Other task.")]);
  timeline = appendRunEventRecords(timeline, [mainBefore, queuedReview, mainAfter, sentReview]);

  const restored = timeline.filter((item) => item.taskId === "task-1"
    && (item.kind === "local" || item.event.kind === "text" || item.event.kind === "followup"));
  assert.deepEqual(restored.map((item) => item.kind === "run" ? item.event.kind : item.kind), ["text", "followup", "text"]);
  assert.equal(restored[1]?.kind === "run" && restored[1].event.kind === "followup" ? restored[1].event.status : null, "sent");
  assert.equal(restored[1]?.kind === "run" && restored[1].event.kind === "followup" ? restored[1].event.message : null, sideChatMessage);
});

test("task timeline does not duplicate the same record from live and hydration", () => {
  const live = appendRunEvent([], { ...textEvent("live"), runId: "run-1", recordId: "event-1", sequence: 10 }, "live-1");
  const timeline = appendRunEventRecords(live, [{ ...persistedText("event-1", "run-1", "task-1", "live"), sequence: 10 }]);

  assert.equal(timeline.length, 1);
  const item = timeline[0];
  assert.equal(item?.kind === "run" && item.event.kind === "text" ? item.event.text : null, "live");
});

test("task timeline grows streamed text when the same record is rewritten", () => {
  let timeline = appendRunEvent([], { ...textEvent("Hel"), runId: "run-1", recordId: "event-1", sequence: 10 }, "live-1");
  timeline = appendRunEvent(timeline, { ...textEvent("Hello"), runId: "run-1", recordId: "event-1", sequence: 10 }, "live-2");

  assert.equal(timeline.length, 1);
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "text" ? timeline[0].event.text : null, "Hello");
});

test("task timeline keeps the longer text when stale hydration is shorter", () => {
  let timeline = appendRunEvent([], { ...textEvent("Hello"), runId: "run-1", recordId: "event-1", sequence: 10 }, "live-1");
  timeline = appendRunEventRecords(timeline, [{ ...persistedText("event-1", "run-1", "task-1", "Hel"), sequence: 10 }]);

  assert.equal(timeline.length, 1);
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "text" ? timeline[0].event.text : null, "Hello");
});

test("late hydration inserts older records before the newest live reply", () => {
  const newest = { ...persistedText("event-new", "run-2", "task-1", "Newest reply."), sequence: 300, createdAt: "2026-08-28T00:00:03.000Z" };
  let timeline = appendRunEvent([], {
    ...textEvent("Newest reply."),
    runId: "run-2",
    recordId: newest.id,
    sequence: newest.sequence,
  }, "live-new", newest.createdAt);

  timeline = appendRunEventRecords(timeline, [
    { ...persistedText("event-old", "run-1", "task-1", "Old reply."), sequence: 100, createdAt: "2026-08-28T00:00:01.000Z" },
    { ...persistedText("event-middle", "run-1", "task-1", "Middle reply."), sequence: 200, createdAt: "2026-08-28T00:00:02.000Z" },
    newest,
  ]);

  assert.deepEqual(timeline.map((item) => item.kind === "run" && item.event.kind === "text" ? item.event.text : null), [
    "Old reply.",
    "Middle reply.",
    "Newest reply.",
  ]);
});

test("a late queued record keeps a sent follow-up ahead of its fast reply", () => {
  const message = "Please simplify this.";
  const queued: RunEventRecord = {
    id: "event-queued",
    sequence: 100,
    runId: "run-2",
    taskId: "task-1",
    kind: "followup",
    payload: { messageId: "followup-1", message, status: "queued", source: "followup" },
    createdAt: "2026-08-28T00:00:01.000Z",
  };
  const sent: RunEventRecord = {
    ...queued,
    id: "event-sent",
    sequence: 150,
    payload: { ...queued.payload, status: "sent" },
    createdAt: "2026-08-28T00:00:01.500Z",
  };
  const reply = { ...persistedText("event-reply", "run-2", "task-1", "Fast reply."), sequence: 200, createdAt: "2026-08-28T00:00:02.000Z" };
  let timeline = appendRunEvent([], {
    ...textEvent("Fast reply."),
    runId: reply.runId,
    recordId: reply.id,
    sequence: reply.sequence,
  }, "live-reply", reply.createdAt);

  timeline = appendRunEventRecords(timeline, [queued, reply, sent]);

  assert.deepEqual(timeline.map((item) => item.kind === "run" ? item.event.kind : item.kind), ["followup", "text"]);
  assert.equal(timeline[0]?.kind === "run" && timeline[0].event.kind === "followup" ? timeline[0].event.status : null, "sent");
});

test("stripContinuityCandidates removes the trailing machine-contract line only", () => {
  const body = "Returned changed files and checks.\n\nDone.";
  const contract = "AGENT_CONTINUITY_CANDIDATES: [{\"kind\":\"working_pattern\",\"text\":\"Do X\"}]";

  const plain = stripContinuityCandidates(body);
  assert.equal(plain, body);

  const withContract = stripContinuityCandidates(`${body}\n${contract}\n`);
  assert.equal(withContract, body);

  const contractOnly = stripContinuityCandidates(`   ${contract}   \n\n`);
  assert.equal(contractOnly, "");
});

test("idle and status events do not split a streaming assistant message", () => {
  assert.equal(splitsAssistantText("text"), false);
  assert.equal(splitsAssistantText("idle"), false);
  assert.equal(splitsAssistantText("status"), false);
  assert.equal(splitsAssistantText("delivery-review"), false);
  assert.equal(splitsAssistantText("tool"), true);
  assert.equal(splitsAssistantText("followup"), true);
  assert.equal(splitsAssistantText("error"), true);
  assert.equal(splitsAssistantText("text-preview"), true);
});

test("hydrated delivery-review turns look completed instead of stopped", () => {
  const timeline = appendRunEventRecords([], [
    persistedText("event-1", "run-1", "task-1", "Done."),
    {
      id: "event-check",
      runId: "run-1",
      taskId: "task-1",
      kind: "status",
      payload: { status: "checking", message: "Checking." },
      createdAt: "2026-08-28T00:00:05.000Z",
    },
    {
      id: "event-ready",
      runId: "run-1",
      taskId: "task-1",
      kind: "status",
      payload: { status: "delivery_review", message: "Ready." },
      createdAt: "2026-08-28T00:00:06.000Z",
    },
  ]);
  const timings = buildMessageTimings(timeline, [timingRun("idle")], timingTask("delivery_review"));
  assert.equal(timings.get("persisted-event-1")?.state, "completed");
  assert.equal(timings.get("persisted-event-1")?.completedAt, "2026-08-28T00:00:05.000Z");
});

test("a parked idle leftover without checking still looks completed", () => {
  const timeline = appendRunEvent([], { ...textEvent("Done."), runId: "run-1" }, "text-1", "2026-08-28T00:00:01.000Z");
  const timings = buildMessageTimings(timeline, [timingRun("idle")], timingTask("delivery_review", "2026-08-28T00:00:10.000Z"));
  assert.equal(timings.get("text-1")?.state, "completed");
  assert.equal(timings.get("text-1")?.completedAt, "2026-08-28T00:00:10.000Z");
});

test("a follow-up after restart still completes the previous hydrated turn", () => {
  const timeline = appendRunEventRecords([], [
    persistedText("event-1", "run-1", "task-1", "First turn."),
    {
      id: "event-followup",
      runId: "run-1",
      taskId: "task-1",
      kind: "followup",
      payload: { messageId: "followup-1", message: "Please continue.", status: "sent", source: "followup" },
      createdAt: "2026-08-28T00:00:04.000Z",
    },
    { ...persistedText("event-2", "run-1", "task-1", "Second turn."), createdAt: "2026-08-28T00:00:05.000Z" },
  ]);
  const timings = buildMessageTimings(timeline, [timingRun("idle")], timingTask("delivery_review", "2026-08-28T00:00:10.000Z"));
  assert.equal(timings.get("persisted-event-1")?.state, "completed");
  assert.equal(timings.get("persisted-event-1")?.completedAt, "2026-08-28T00:00:04.000Z");
  assert.equal(timings.get("persisted-event-2")?.state, "completed");
});

test("an interrupted mid-turn still looks stopped", () => {
  const timeline = appendRunEvent([], { ...textEvent("partial"), runId: "run-1" }, "text-1", "2026-08-28T00:00:01.000Z");
  const timings = buildMessageTimings(
    timeline,
    [timingRun("needs_attention", { completedAt: "2026-08-28T00:00:02.000Z" })],
    timingTask("needs_attention"),
  );
  assert.equal(timings.get("text-1")?.state, "stopped");
});

test("working hint stays until the current turn has visible assistant work", () => {
  assert.equal(shouldShowAgentWorkingHint({
    timeline: [],
    taskStatus: "ready_to_run",
    busyAction: "create-task",
    runStatuses: [],
  }), true);
  assert.equal(shouldShowAgentWorkingHint({
    timeline: [],
    taskStatus: "running",
    busyAction: null,
    runStatuses: ["starting"],
  }), true);

  const withText = appendRunEvent([], textEvent("hello"), "text-1");
  assert.equal(shouldShowAgentWorkingHint({
    timeline: withText,
    taskStatus: "running",
    busyAction: "run-task",
    runStatuses: ["running"],
  }), false);

  const afterFollowup = appendRunEvent(withText, {
    taskId: "task-1",
    kind: "followup",
    messageId: "followup-1",
    message: "Please continue.",
    status: "sent",
    source: "followup",
  }, "followup-1");
  assert.equal(shouldShowAgentWorkingHint({
    timeline: afterFollowup,
    taskStatus: "running",
    busyAction: null,
    runStatuses: ["running"],
  }), true);

  assert.equal(shouldShowAgentWorkingHint({
    timeline: [],
    taskStatus: "running",
    busyAction: "run-task",
    runStatuses: ["running"],
    projectKickoff: true,
  }), false);
  assert.equal(shouldShowAgentWorkingHint({
    timeline: [],
    taskStatus: "needs_permission",
    busyAction: null,
    runStatuses: ["needs_permission"],
  }), false);
});

test("history loading indicator only shows when restoring persisted history for a started task", () => {
  // Never-started todo task: no history to restore.
  assert.equal(shouldShowTaskHistoryLoading({
    historyLoading: true,
    task: { status: "ready_to_run", agentSnapshot: null, conversation: null },
    timelineLength: 0,
  }), false);

  // Unstarted todo task that was abandoned on the board: still no started history.
  assert.equal(shouldShowTaskHistoryLoading({
    historyLoading: true,
    task: { status: "abandoned", agentSnapshot: null, conversation: null },
    timelineLength: 0,
  }), false);

  // Switching to an existing running task that already started: shows history loading until timeline hydrates.
  assert.equal(shouldShowTaskHistoryLoading({
    historyLoading: true,
    task: { status: "running", agentSnapshot: {} as TaskRecord["agentSnapshot"], conversation: null },
    timelineLength: 0,
  }), true);

  // Once timeline is hydrated (or for live events), history loading indicator drops.
  assert.equal(shouldShowTaskHistoryLoading({
    historyLoading: true,
    task: { status: "running", agentSnapshot: {} as TaskRecord["agentSnapshot"], conversation: null },
    timelineLength: 5,
  }), false);

  // Switching to an existing completed/review task with persisted history before events arrive: show history loading.
  assert.equal(shouldShowTaskHistoryLoading({
    historyLoading: true,
    task: { status: "delivery_review", agentSnapshot: {} as TaskRecord["agentSnapshot"], conversation: null },
    timelineLength: 0,
  }), true);
});

test("extractPairNails matches asked questions with main lane answers and states", () => {
  const pairRun: AgentRun = {
    id: "run_pair_1",
    taskId: "task_1",
    attempt: 1,
    lane: "pair",
    agent: { agentId: "agent_reviewer", name: "Reviewer", instructions: "", outputContract: "", workspaceMode: "read_only", accessCeiling: "ask", continuity: [], capturedAt: "" },
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
    effectiveAccessMode: "ask",
    status: "idle",
    sessionId: "sess_pair",
    baseHead: "",
    inputFingerprint: "",
    outputFingerprint: null,
    inputArtifactIds: [],
    outputArtifactIds: [],
    startedAt: null,
    updatedAt: "",
    completedAt: null,
    issue: null,
  };

  const pairTimeline: TaskTimelineItem[] = [
    {
      id: "pair_item_1",
      kind: "run",
      taskId: "task_1",
      createdAt: "2026-09-19T00:00:01.000Z",
      updatedAt: "2026-09-19T00:00:01.000Z",
      event: {
        taskId: "task_1",
        runId: "run_pair_1",
        kind: "tool",
        tool: "ask_main_agent",
        sessionId: "sess_pair",
        status: "completed",
        title: "Is this approach safe?",
        detail: JSON.stringify({ question: "Is this approach safe?" }),
      },
    },
    {
      id: "pair_item_2",
      kind: "run",
      taskId: "task_1",
      createdAt: "2026-09-19T00:00:05.000Z",
      updatedAt: "2026-09-19T00:00:05.000Z",
      event: {
        taskId: "task_1",
        runId: "run_pair_1",
        kind: "tool",
        tool: "ask_main_agent",
        sessionId: "sess_pair",
        status: "completed",
        title: "Undelivered question",
        detail: JSON.stringify({ question: "Undelivered question" }),
      },
    },
  ];

  const mainTimeline: TaskTimelineItem[] = [
    {
      id: "main_item_1",
      kind: "run",
      taskId: "task_1",
      createdAt: "2026-09-19T00:00:02.000Z",
      updatedAt: "2026-09-19T00:00:02.000Z",
      event: {
        taskId: "task_1",
        kind: "followup",
        messageId: "f_1",
        message: "Is this approach safe?",
        source: "pair-question",
        status: "sent",
      },
    },
    {
      id: "main_item_2",
      kind: "run",
      taskId: "task_1",
      createdAt: "2026-09-19T00:00:03.000Z",
      updatedAt: "2026-09-19T00:00:03.000Z",
      event: {
        taskId: "task_1",
        kind: "text",
        sessionId: "sess_main",
        text: "Yes, because it is guarded.",
      },
    },
    {
      id: "main_item_3",
      kind: "run",
      taskId: "task_1",
      createdAt: "2026-09-19T00:00:04.000Z",
      updatedAt: "2026-09-19T00:00:04.000Z",
      event: {
        taskId: "task_1",
        kind: "idle",
        sessionId: "sess_main",
      },
    },
  ];

  const nails = extractPairNails(pairRun, pairTimeline, mainTimeline, false, "idle");
  assert.equal(nails.length, 2);
  assert.equal(nails[0]?.state, "Answered");
  assert.equal(nails[0]?.question, "Is this approach safe?");
  assert.equal(nails[0]?.answer, "Yes, because it is guarded.");
  // Undelivered question on ended/docked run is Dropped
  assert.equal(nails[1]?.state, "Dropped");
  assert.equal(nails[1]?.question, "Undelivered question");
  assert.equal(nails[1]?.answer, null);
});

function textEvent(text: string): TaskRunEvent {
  return { taskId: "task-1", kind: "text", sessionId: "session-1", text };
}

function timingTask(status: TaskRecord["status"], updatedAt = "2026-08-28T00:00:10.000Z"): TaskRecord {
  return { id: "task-1", status, updatedAt } as TaskRecord;
}

function timingRun(status: AgentRun["status"], extras: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "run-1",
    status,
    startedAt: "2026-08-28T00:00:00.000Z",
    completedAt: null,
    ...extras,
  } as AgentRun;
}

function persistedText(id: string, runId: string, taskId: string, text: string): RunEventRecord {
  return {
    id,
    runId,
    taskId,
    kind: "text",
    payload: { sessionId: "session-1", text },
    createdAt: "2026-08-28T00:00:00.000Z",
  };
}
