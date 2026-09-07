import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun, LiveSessionSnapshot, RunEventRecord, TaskRecord } from "../shared/ipc.js";
import {
  extractTrayPreviewMessages,
  inspectTrayPreview,
  selectLatestTrayTask,
  TRAY_PREVIEW_MESSAGE_LIMIT,
} from "./tray-preview.js";

const NOW = "2026-09-07T10:00:00.000Z";

test("selectLatestTrayTask prefers the newest unfinished non-desk task", () => {
  assert.equal(selectLatestTrayTask([]), null);
  const desk = task({ id: "desk:repo", status: "running", updatedAt: "2026-09-07T12:00:00.000Z" });
  const accepted = task({ id: "task_old_done", status: "accepted", updatedAt: "2026-09-07T11:00:00.000Z" });
  const queued = task({ id: "task_queued", status: "ready_to_run", updatedAt: "2026-09-07T09:00:00.000Z" });
  const running = task({ id: "task_running", status: "running", updatedAt: "2026-09-07T10:30:00.000Z" });
  assert.equal(selectLatestTrayTask([desk, accepted, queued, running])?.id, "task_running");
});

test("selectLatestTrayTask falls back to the newest finished task when nothing is open", () => {
  const abandoned = task({ id: "task_abandoned", status: "abandoned", updatedAt: "2026-09-07T09:00:00.000Z" });
  const accepted = task({ id: "task_accepted", status: "accepted", updatedAt: "2026-09-07T11:00:00.000Z" });
  const desk = task({ id: "desk:repo", status: "accepted", updatedAt: "2026-09-07T12:00:00.000Z" });
  assert.equal(selectLatestTrayTask([abandoned, accepted, desk])?.id, "task_accepted");
  assert.equal(selectLatestTrayTask([desk]), null);
});

test("extractTrayPreviewMessages keeps the latest user/assistant turns and drops protocol noise", () => {
  const events: RunEventRecord[] = [
    record("followup-initial", "followup", { messageId: "m0", message: "Original prompt", status: "sent", source: "initial" }, 1),
    record("tool-1", "tool", { sessionId: "s", tool: "bash", status: "completed", title: "ls" }, 2),
    record("user-1", "followup", { messageId: "m1", message: "Please fix the tray", status: "queued" }, 3),
    record("user-1b", "followup", { messageId: "m1", message: "Please fix the tray", status: "sent" }, 4),
    record("text-1", "text", { sessionId: "s", text: "Working on it.\nAGENT_CONTINUITY_CANDIDATES: []" }, 5),
    record("permission-1", "permission", { request: { requestId: "p1" } }, 6),
    record("user-cancel", "followup", { messageId: "m2", message: "never mind", status: "cancelled" }, 7),
    record("user-2", "followup", { messageId: "m3", message: "  Show   the card  ", status: "sent" }, 8),
    record("text-2", "text", { sessionId: "s", text: "Here is the preview." }, 9),
  ];
  assert.deepEqual(extractTrayPreviewMessages(events), [
    { id: "user-1b", role: "user", text: "Please fix the tray" },
    { id: "text-1", role: "assistant", text: "Working on it." },
    { id: "user-2", role: "user", text: "Show the card" },
    { id: "text-2", role: "assistant", text: "Here is the preview." },
  ]);
});

test("extractTrayPreviewMessages keeps only the last few turns", () => {
  const events = Array.from({ length: 10 }, (_, index) => record(
    `text-${index}`,
    "text",
    { sessionId: "s", text: `Line ${index}` },
    index,
  ));
  const messages = extractTrayPreviewMessages(events);
  assert.equal(messages.length, TRAY_PREVIEW_MESSAGE_LIMIT);
  assert.equal(messages[0]?.text, "Line 4");
  assert.equal(messages.at(-1)?.text, "Line 9");
});

test("inspectTrayPreview returns an empty snapshot when there is no project task", async () => {
  const preview = await inspectTrayPreview(sources({
    tasks: [task({ id: "desk:repo", status: "running", updatedAt: NOW })],
  }));
  assert.deepEqual(preview, { task: null, messages: [], live: false });
});

test("inspectTrayPreview hydrates the latest main-lane chat and live flag", async () => {
  const selected = task({
    id: "task_live",
    title: "Tray preview card",
    initialMessage: "Build a tray preview card",
    status: "running",
    updatedAt: "2026-09-07T11:00:00.000Z",
  });
  const preview = await inspectTrayPreview(sources({
    tasks: [
      task({ id: "task_old", status: "ready_to_run", updatedAt: "2026-09-07T09:00:00.000Z" }),
      selected,
    ],
    runs: [
      run({ id: "run-side", lane: "side" }),
      run({ id: "run-main", lane: "main" }),
    ],
    events: {
      "run-side": [record("side-text", "text", { sessionId: "side", text: "Side chat should stay out." }, 1)],
      "run-main": [
        record("user-1", "followup", { messageId: "m1", message: "How is it going?", status: "sent" }, 1),
        record("text-1", "text", { sessionId: "main", text: "The card is up." }, 2),
      ],
    },
    live: { revision: 1, sessions: [{ taskId: "task_live", runId: "run-main", lane: "main" }] },
  }));
  assert.equal(preview.task?.id, "task_live");
  assert.equal(preview.live, true);
  assert.deepEqual(preview.messages.map((message) => [message.role, message.text]), [
    ["user", "Build a tray preview card"],
    ["user", "How is it going?"],
    ["assistant", "The card is up."],
  ]);
});

function task(overrides: Partial<TaskRecord> & Pick<TaskRecord, "id" | "status" | "updatedAt">): TaskRecord {
  return {
    repoId: "repo",
    title: overrides.title ?? "Task",
    checkCommand: "",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: "agent_generalist",
    agentSnapshot: null,
    ctxInit: "initialized",
    branchName: "ctx/task",
    baseHead: "abc",
    worktreePath: "/tmp/task",
    createdAt: overrides.createdAt ?? overrides.updatedAt,
    issue: null,
    ...overrides,
  };
}

function run(overrides: Partial<AgentRun> & Pick<AgentRun, "id" | "lane">): AgentRun {
  return {
    taskId: "task_live",
    attempt: 1,
    agent: {
      agentId: "agent_generalist",
      name: "Generalist",
      instructions: "",
      outputContract: "",
      workspaceMode: "read_write",
      accessCeiling: "full",
      continuity: [],
      capturedAt: NOW,
    },
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
    effectiveAccessMode: "full",
    status: "running",
    sessionId: "session",
    baseHead: "abc",
    inputFingerprint: "in",
    outputFingerprint: null,
    inputArtifactIds: [],
    outputArtifactIds: [],
    startedAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    issue: null,
    ...overrides,
  };
}

function record(
  id: string,
  kind: RunEventRecord["kind"],
  payload: Record<string, unknown>,
  sequence: number,
): RunEventRecord {
  return {
    id,
    sequence,
    runId: "run-main",
    taskId: "task_live",
    kind,
    payload,
    createdAt: NOW,
  };
}

function sources(input: {
  tasks: TaskRecord[];
  runs?: AgentRun[];
  events?: Record<string, RunEventRecord[]>;
  live?: LiveSessionSnapshot;
}) {
  return {
    listTasks: async () => input.tasks,
    listTaskAgentRuns: async () => input.runs ?? [],
    listRunEvents: async (runId: string) => input.events?.[runId] ?? [],
    listLiveSessions: () => input.live ?? { revision: 0, sessions: [] },
  };
}
