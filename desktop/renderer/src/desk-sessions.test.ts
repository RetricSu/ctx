import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun, TaskRunEvent } from "../../shared/ipc.js";
import {
  DESK_LOCAL_SESSION_KEY,
  deskSessionDurationMs,
  formatDeskRelativeTime,
  formatDeskSessionDuration,
  formatDeskSessionMeta,
  formatDeskSessionStartedAt,
  groupDeskSessions,
  latestDeskExchange,
} from "./desk-sessions.js";
import type { TaskTimelineItem } from "./task-timeline.js";

const NOW = "2026-09-04T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);

function run(id: string, extra: Partial<AgentRun> = {}): AgentRun {
  return {
    id,
    taskId: "desk:repo",
    attempt: 1,
    lane: "main",
    agent: {
      agentId: "agent_manager",
      name: "Manager",
      instructions: "",
      outputContract: "",
      workspaceMode: "read_only",
      accessCeiling: "auto",
      continuity: [],
      capturedAt: NOW,
    },
    runtimeTarget: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
    effectiveAccessMode: "auto",
    status: "idle",
    sessionId: null,
    baseHead: "abc",
    inputFingerprint: "in",
    outputFingerprint: null,
    inputArtifactIds: [],
    outputArtifactIds: [],
    startedAt: "2026-09-04T11:00:00.000Z",
    updatedAt: NOW,
    completedAt: "2026-09-04T11:05:00.000Z",
    issue: null,
    ...extra,
  };
}

let sequence = 0;
function item(runId: string | null, event: Partial<TaskRunEvent> & Pick<TaskRunEvent, "kind">, createdAt = NOW): TaskTimelineItem {
  sequence += 1;
  return {
    id: `item-${sequence}`,
    kind: "run",
    taskId: "desk:repo",
    event: { taskId: "desk:repo", ...(runId ? { runId } : {}), ...event } as TaskRunEvent,
    sequence,
    createdAt,
    updatedAt: createdAt,
  };
}

function followup(runId: string, message: string, createdAt = NOW): TaskTimelineItem {
  return item(runId, { kind: "followup", messageId: `m-${message}`, message, status: "sent", source: "followup" }, createdAt);
}

function text(runId: string, value: string, createdAt = NOW): TaskTimelineItem {
  return item(runId, { kind: "text", sessionId: `s-${runId}`, text: value }, createdAt);
}

function local(message: string, createdAt = NOW): TaskTimelineItem {
  sequence += 1;
  return { id: `local-${sequence}`, kind: "local", taskId: "desk:repo", text: message, createdAt, updatedAt: createdAt };
}

test("groups the flat desk timeline into per-run sessions in encounter order", () => {
  const timeline = [
    followup("run-1", "first question", "2026-09-04T10:00:00.000Z"),
    text("run-1", "first answer", "2026-09-04T10:01:00.000Z"),
    followup("run-2", "second question", "2026-09-04T11:00:00.000Z"),
    text("run-2", "second answer", "2026-09-04T11:01:00.000Z"),
  ];
  const sessions = groupDeskSessions(timeline, [run("run-1"), run("run-2")]);
  assert.deepEqual(sessions.map((session) => session.key), ["run-1", "run-2"]);
  assert.deepEqual(sessions.map((session) => session.items.length), [2, 2]);
  assert.deepEqual(sessions.map((session) => session.firstUserMessage), ["first question", "second question"]);
  assert.equal(sessions[0]?.run?.id, "run-1");
});

test("optimistic local messages land in a tail session keyed separately", () => {
  const timeline = [followup("run-1", "done question"), text("run-1", "answer"), local("being sent…")];
  const sessions = groupDeskSessions(timeline, [run("run-1")]);
  assert.deepEqual(sessions.map((session) => session.key), ["run-1", DESK_LOCAL_SESSION_KEY]);
  assert.equal(sessions[1]?.firstUserMessage, "being sent…");
  assert.equal(sessions[1]?.runId, null);
});

test("run events without a run id fall back to the local tail session", () => {
  const sessions = groupDeskSessions([item(null, { kind: "status", status: "running", message: "legacy" })], []);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0]?.key, DESK_LOCAL_SESSION_KEY);
});

test("initial-source followups and assistant text do not become the card label", () => {
  const timeline = [
    item("run-1", { kind: "followup", messageId: "m0", message: "kickoff", status: "sent", source: "initial" }),
    text("run-1", "assistant reply"),
    followup("run-1", "real question"),
  ];
  const sessions = groupDeskSessions(timeline, [run("run-1")]);
  assert.equal(sessions[0]?.firstUserMessage, "real question");
});

test("failed runs mark their session for the warning dot", () => {
  const sessions = groupDeskSessions(
    [followup("run-1", "q"), followup("run-2", "q2")],
    [run("run-1"), run("run-2", { status: "failed" })],
  );
  assert.equal(sessions[0]?.failed, false);
  assert.equal(sessions[1]?.failed, true);
});

test("session duration uses the run window and tolerates unfinished runs", () => {
  const done = groupDeskSessions([followup("run-1", "q")], [run("run-1")])[0]!;
  assert.equal(deskSessionDurationMs(done), 5 * 60_000);
  const live = groupDeskSessions([followup("run-2", "q")], [run("run-2", { completedAt: null })])[0]!;
  assert.equal(deskSessionDurationMs(live), 0);
});

test("started-at label is time-only for same-day sessions", () => {
  assert.equal(formatDeskSessionStartedAt("2026-09-04T09:05:00.000Z", NOW_MS), formatTimeOnly("2026-09-04T09:05:00.000Z"));
  const crossDay = formatDeskSessionStartedAt("2026-09-02T09:05:00.000Z", NOW_MS);
  assert.match(crossDay, /^Sep 2, \d{2}:\d{2}$/);
  const crossYear = formatDeskSessionStartedAt("2025-09-02T09:05:00.000Z", NOW_MS);
  assert.match(crossYear, /^Sep 2 2025, \d{2}:\d{2}$/);
  assert.equal(formatDeskSessionStartedAt("not-a-date", NOW_MS), "");
});

function formatTimeOnly(iso: string): string {
  const date = new Date(Date.parse(iso));
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

test("duration and meta formatting stay compact", () => {
  assert.equal(formatDeskSessionDuration(30_000), "<1m");
  assert.equal(formatDeskSessionDuration(5 * 60_000), "5m");
  assert.equal(formatDeskSessionDuration(74 * 60_000), "1h 14m");
  assert.equal(formatDeskSessionDuration(120 * 60_000), "2h");
  const done = groupDeskSessions([followup("run-1", "q")], [run("run-1")])[0]!;
  assert.match(formatDeskSessionMeta(done, NOW_MS), /· 5m$/);
  const live = groupDeskSessions([followup("run-2", "q")], [run("run-2", { completedAt: null })])[0]!;
  assert.doesNotMatch(formatDeskSessionMeta(live, NOW_MS), /· /);
});

test("relative time compacts to now/minutes/hours/days then dates", () => {
  assert.equal(formatDeskRelativeTime("2026-09-04T11:59:40.000Z", NOW_MS), "now");
  assert.equal(formatDeskRelativeTime("2026-09-04T11:55:00.000Z", NOW_MS), "5m");
  assert.equal(formatDeskRelativeTime("2026-09-04T09:00:00.000Z", NOW_MS), "3h");
  assert.equal(formatDeskRelativeTime("2026-09-02T12:00:00.000Z", NOW_MS), "2d");
  assert.match(formatDeskRelativeTime("2026-08-20T12:00:00.000Z", NOW_MS), /^Aug 20/);
  assert.equal(formatDeskRelativeTime("not-a-date", NOW_MS), "");
});

test("latestDeskExchange reads the newest assistant text of the latest session", () => {
  const timeline = [
    followup("run-1", "old question", "2026-09-04T10:00:00.000Z"),
    text("run-1", "old answer", "2026-09-04T10:01:00.000Z"),
    followup("run-2", "new question", "2026-09-04T11:00:00.000Z"),
    text("run-2", "**new answer**\nwith `a` line break", "2026-09-04T11:02:00.000Z"),
  ];
  const summary = latestDeskExchange(timeline, [run("run-1"), run("run-2")]);
  assert.equal(summary?.text, "new answer with a line break");
  assert.equal(summary?.at, "2026-09-04T11:02:00.000Z");
  assert.equal(summary?.failed, false);
});

test("latestDeskExchange falls back to the user message and flags failed runs", () => {
  const timeline = [followup("run-1", "only a question so far")];
  const summary = latestDeskExchange(timeline, [run("run-1", { status: "failed" })]);
  assert.equal(summary?.text, "only a question so far");
  assert.equal(summary?.failed, true);
  assert.equal(latestDeskExchange([], []), null);
});

test("latest exchange assembles a streamed response and excludes earlier tool commentary", () => {
  const timeline = [
    followup("run-1", "check my tasks"),
    text("run-1", "Let me inspect the board."),
    item("run-1", { kind: "tool", tool: "list_tasks", title: "List tasks", status: "completed" }),
    text("run-1", "**Docs** is "),
    text("run-1", "running. "),
    text("run-1", "The input task needs you."),
  ];
  const summary = latestDeskExchange(timeline, [run("run-1")]);
  assert.equal(summary?.text, "Docs is running. The input task needs you.");
  assert.equal(summary?.source, "assistant");
});

test("an unanswered instruction replaces the previous response in the overview", () => {
  const timeline = [followup("run-1", "old request"), text("run-1", "old answer"), followup("run-1", "new request")];
  const summary = latestDeskExchange(timeline, [run("run-1")]);
  assert.equal(summary?.text, "new request");
  assert.equal(summary?.source, "user");
});

test("queued instructions do not hide the latest response", () => {
  const timeline = [followup("run-1", "request"), text("run-1", "current update"), { ...local("queued request"), queued: true }];
  const summary = latestDeskExchange(timeline, [run("run-1")]);
  assert.equal(summary?.text, "current update");
  assert.equal(summary?.source, "assistant");
});

test("private continuity proposals stay out of the assistant overview", () => {
  const timeline = [followup("run-1", "request"), text("run-1", 'Done.\nAGENT_CONTINUITY_CANDIDATES: [{"kind":"role_lesson","text":"private proposal"}]')];
  assert.equal(latestDeskExchange(timeline, [run("run-1")])?.text, "Done.");
});
