import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun, LiveSessionSnapshot, RunEventRecord, TaskRecord } from "../shared/ipc.js";
import {
  extractTrayPreviewMessages,
  inspectTrayPreview,
  selectLatestTrayTask,
  selectTrayCandidates,
  trayTierForStatus,
} from "./tray-preview.js";

const NOW = "2026-09-07T10:00:00.000Z";

test("trayTierForStatus classifies every task status into one tier", () => {
  assert.equal(trayTierForStatus("running"), "running");
  assert.equal(trayTierForStatus("checking"), "running");
  assert.equal(trayTierForStatus("needs_permission"), "running");
  assert.equal(trayTierForStatus("needs_input"), "running");
  assert.equal(trayTierForStatus("needs_attention"), "running");
  assert.equal(trayTierForStatus("context_review"), "running");
  assert.equal(trayTierForStatus("delivery_review"), "running");
  assert.equal(trayTierForStatus("ready_to_run"), "todo");
  assert.equal(trayTierForStatus("accepted"), "done");
  assert.equal(trayTierForStatus("abandoned"), "done");
});

test("selectTrayCandidates prefers running work over todo and done", () => {
  const desk = task({ id: "desk:repo", status: "running", updatedAt: "2026-09-07T12:00:00.000Z" });
  const queued = task({ id: "task_queued", status: "ready_to_run", updatedAt: "2026-09-07T11:00:00.000Z" });
  const running = task({ id: "task_running", status: "running", updatedAt: "2026-09-07T10:00:00.000Z" });
  const running2 = task({ id: "task_running2", status: "needs_input", updatedAt: "2026-09-07T09:00:00.000Z" });
  const done = task({ id: "task_done", status: "accepted", updatedAt: "2026-09-07T08:00:00.000Z" });

  const selected = selectTrayCandidates([queued, done, running, desk, running2]);
  assert.deepEqual(selected.tier, "running");
  assert.deepEqual(
    selected.candidates.map((item) => item.id).sort(),
    ["task_running", "task_running2"],
  );
});

test("selectTrayCandidates falls back to todo when nothing is running", () => {
  const queued = task({ id: "task_queued", status: "ready_to_run", updatedAt: "2026-09-07T11:00:00.000Z" });
  const done = task({ id: "task_done", status: "accepted", updatedAt: "2026-09-07T08:00:00.000Z" });
  const selected = selectTrayCandidates([done, queued]);
  assert.deepEqual(selected.tier, "todo");
  assert.deepEqual(selected.candidates.map((item) => item.id), ["task_queued"]);
});

test("selectTrayCandidates falls back to done, then empties out", () => {
  const done = task({ id: "task_done", status: "accepted", updatedAt: "2026-09-07T08:00:00.000Z" });
  const desk = task({ id: "desk:repo", status: "accepted", updatedAt: "2026-09-07T12:00:00.000Z" });
  assert.deepEqual(selectTrayCandidates([done, desk]).tier, "done");
  assert.deepEqual(selectTrayCandidates([desk]), { tier: null, candidates: [] });
  assert.deepEqual(selectTrayCandidates([]), { tier: null, candidates: [] });
});

test("selectLatestTrayTask keeps the newest task in a tier", () => {
  assert.equal(selectLatestTrayTask([]), null);
  const older = task({ id: "task_old", status: "running", updatedAt: "2026-09-07T09:00:00.000Z" });
  const newer = task({ id: "task_new", status: "running", updatedAt: "2026-09-07T10:30:00.000Z" });
  assert.equal(selectLatestTrayTask([older, newer])?.id, "task_new");
});

test("extractTrayPreviewMessages preserves user/assistant turns and tool calls", () => {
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
    { id: "tool-1", role: "assistant", text: "", tool: { name: "bash", status: "completed", title: "ls", detail: null } },
    { id: "followup:m1", role: "user", text: "Please fix the tray" },
    { id: "text-1", role: "assistant", text: "Working on it." },
    { id: "followup:m3", role: "user", text: "Show   the card" },
    { id: "text-2", role: "assistant", text: "Here is the preview." },
  ]);
});

test("extractTrayPreviewMessages keeps all stored turns", () => {
  const events = Array.from({ length: 10 }, (_, index) => record(
    `text-${index}`,
    "text",
    { sessionId: "s", text: `Line ${index}` },
    index,
  ));
  const messages = extractTrayPreviewMessages(events);
  assert.equal(messages.length, 10);
  assert.equal(messages[0]?.text, "Line 0");
  assert.equal(messages.at(-1)?.text, "Line 9");
});

test("extractTrayPreviewMessages preserves markdown blocks for the shared renderer", () => {
  const messages = extractTrayPreviewMessages([
    record("text-markdown", "text", { sessionId: "s", text: "## Plan\n\n- Keep the tray open\n- Use the main thread" }, 1),
  ]);
  assert.deepEqual(messages, [
    { id: "text-markdown", role: "assistant", text: "## Plan\n\n- Keep the tray open\n- Use the main thread" },
  ]);
});

test("inspectTrayPreview returns an empty snapshot when there is no project task", async () => {
  const preview = await inspectTrayPreview(sources({
    tasks: [task({ id: "desk:repo", status: "running", updatedAt: NOW })],
  }));
  assert.deepEqual(preview, { tasks: [], task: null, tier: null, messages: [], notifications: [], live: false, agent: null });
});

test("inspectTrayPreview defaults to the newest running task and hydrates its chat", async () => {
  const selected = task({
    id: "task_live",
    title: "Tray preview card",
    initialMessage: "Build a tray preview card",
    status: "running",
    updatedAt: "2026-09-07T11:00:00.000Z",
  });
  const preview = await inspectTrayPreview(sources({
    tasks: [
      task({ id: "task_old", status: "needs_input", updatedAt: "2026-09-07T09:00:00.000Z" }),
      task({ id: "task_queued", status: "ready_to_run", updatedAt: "2026-09-07T08:00:00.000Z" }),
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
  assert.equal(preview.tier, "running");
  assert.equal(preview.task?.id, "task_live");
  assert.equal(preview.task?.projectName, "Repo");
  assert.equal(preview.live, true);
  assert.deepEqual(preview.tasks.map((item) => item.id), ["task_live", "task_old"]);
  assert.deepEqual(preview.tasks[0]?.projectName, "Repo");
  assert.deepEqual(preview.agent, { name: "Generalist", icon: "bot", color: "#5b6ee1", avatar: null });
  assert.deepEqual(preview.messages.map((message) => [message.role, message.text]), [
    ["user", "Build a tray preview card"],
    ["user", "How is it going?"],
    ["assistant", "The card is up."],
  ]);
});

test("inspectTrayPreview mirrors sidebar waiting-task reminders in the tray", async () => {
  const input = task({
    id: "task_input",
    title: "Answer the question",
    status: "needs_input",
    updatedAt: "2026-09-07T10:00:00.000Z",
  });
  const failed = task({
    id: "task_failed",
    title: "Review the delivery",
    status: "delivery_review",
    updatedAt: "2026-09-07T11:00:00.000Z",
    issue: "Check command exited with code 1",
  });
  const preview = await inspectTrayPreview(sources({ tasks: [input, failed] }));
  assert.deepEqual(preview.notifications, [
    {
      id: "task:task_failed",
      title: "Review the delivery",
      detail: "Acceptance check failed · Repo · Check command exited with code 1",
      tone: "danger",
      taskId: "task_failed",
    },
    {
      id: "task:task_input",
      title: "Answer the question",
      detail: "Waiting for an answer · Repo",
      tone: "info",
      taskId: "task_input",
    },
  ]);
});

test("inspectTrayPreview honors an explicit selected task when it stays in the tier", async () => {
  const selected = task({
    id: "task_live",
    title: "Tray preview card",
    initialMessage: "Build a tray preview card",
    status: "running",
    updatedAt: "2026-09-07T11:00:00.000Z",
  });
  const older = task({ id: "task_older", title: "Older task", status: "running", updatedAt: "2026-09-07T09:00:00.000Z" });
  const preview = await inspectTrayPreview(sources({
    tasks: [older, selected],
    runs: [run({ id: "run-main", lane: "main" })],
    events: {
      "run-main": [record("text-1", "text", { sessionId: "main", text: "Older thread." }, 1)],
    },
  }), "task_older");
  assert.equal(preview.task?.id, "task_older");
  assert.deepEqual(preview.tasks.map((item) => item.id), ["task_live", "task_older"]);
  assert.deepEqual(preview.messages, [
    { id: "task-opening:task_older", role: "user", text: "Older task" },
    { id: "text-1", role: "assistant", text: "Older thread." },
  ]);
});

test("inspectTrayPreview falls back to the newest task when the selected id left the tier", async () => {
  // task_live was selected but finished; only todo tasks remain, so the preview
  // should re-default to the newest todo task instead of the stale selection.
  const finished = task({ id: "task_live", status: "accepted", updatedAt: "2026-09-07T11:00:00.000Z" });
  const queued = task({ id: "task_queued", title: "Queued task", status: "ready_to_run", updatedAt: "2026-09-07T10:00:00.000Z" });
  const preview = await inspectTrayPreview(sources({
    tasks: [finished, queued],
    runs: [run({ id: "run-main", lane: "main" })],
    events: {
      "run-main": [record("text-1", "text", { sessionId: "main", text: "Hello." }, 1)],
    },
  }), "task_live");
  assert.equal(preview.tier, "todo");
  assert.equal(preview.task?.id, "task_queued");
  assert.deepEqual(preview.messages, [
    { id: "task-opening:task_queued", role: "user", text: "Queued task" },
    { id: "text-1", role: "assistant", text: "Hello." },
  ]);
});

test("inspectTrayPreview shows the done tier when nothing is running or queued", async () => {
  const done = task({ id: "task_done", title: "Done task", status: "accepted", updatedAt: "2026-09-07T10:00:00.000Z" });
  const preview = await inspectTrayPreview(sources({
    tasks: [done],
  }));
  assert.equal(preview.tier, "done");
  assert.equal(preview.task?.id, "task_done");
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
    resolveProjectName: async (repoId: string) => (repoId === "repo" ? "Repo" : repoId),
    resolveOwnerAgent: async () => ({ name: "Generalist", icon: "bot", color: "#5b6ee1", avatar: null }),
  };
}


test("tray preserves long text and whitespace, and tool transitions keep their original order", () => {
  const longText = "```python\n    x = 'a  b'\n```\n" + "完整文本。".repeat(1000);
  const result = extractTrayPreviewMessages([
    record("start", "tool", { sessionId: "s", callId: "call", tool: "bash", title: "pnpm test", status: "running", detail: "Input:\npnpm test" }, 1),
    record("text", "text", { sessionId: "s", text: longText }, 2),
    record("done", "tool", { sessionId: "s", callId: "call", tool: "bash", status: "completed", detail: "Output:\n" + "passed".repeat(5000) }, 3),
    { ...record("other-run", "tool", { sessionId: "s", callId: "call", tool: "bash", status: "error", detail: "failed" }, 4), runId: "another-run" },
  ].reverse());
  assert.equal(result.length, 3);
  assert.equal(result[0]?.id, "start");
  assert.equal(result[0]?.tool?.status, "completed");
  assert.ok(result[0]?.tool?.detail?.startsWith("Input:\npnpm test\n\nOutput:"));
  assert.ok((result[0]?.tool?.detail?.length ?? 0) > 25000);
  assert.equal(result[1]?.text, longText);
  assert.equal(result[2]?.tool?.status, "error");
});

test("tray resolves each project once and retains the opening before a long history", async () => {
  let projectReads = 0;
  const source = sources({ tasks: Array.from({ length: 20 }, (_, i) => task({ id: `task-${i}`, status: "running", updatedAt: NOW, initialMessage: "Opening" })),
    runs: [run({ id: "run-main", lane: "main" })],
    events: { "run-main": Array.from({ length: 100 }, (_, i) => record(`event-${i}`, "text", { sessionId: "s", text: `Turn ${i}` }, i)) },
  });
  const resolved = { ...source, resolveProjectName: async () => { projectReads++; return "Repo"; } };
  let preview = await inspectTrayPreview(resolved);
  assert.equal(projectReads, 1);
  assert.equal(preview.messages.length, 30);
  assert.equal(preview.hasEarlierMessages, true);
  while (preview.hasEarlierMessages) {
    const beforeId = preview.messages[0]!.id;
    preview = await inspectTrayPreview(resolved, preview.task!.id, { beforeId });
  }
  assert.equal(preview.messages.length, 101);
  assert.equal(preview.messages[0]?.text, "Opening");
  assert.equal(preview.messages.at(-1)?.text, "Turn 99");
});

test("tray read failures reject rather than replace visible history with an empty snapshot", async () => {
  await assert.rejects(inspectTrayPreview({ ...sources({ tasks: [task({ id: "task", status: "running", updatedAt: NOW })], runs: [run({ id: "run", lane: "main" })] }), listRunEvents: async () => { throw new Error("disk unavailable"); } }), /disk unavailable/);
});


test("follow-up delivery preserves the message identity used as a history anchor", () => {
  const queued = record("queued", "followup", { messageId: "m", message: "Follow up", status: "queued" }, 1);
  const sent = record("sent", "followup", { messageId: "m", message: "Follow up", status: "sent" }, 2);
  assert.equal(extractTrayPreviewMessages([queued])[0]?.id, extractTrayPreviewMessages([queued, sent])[0]?.id);
});
