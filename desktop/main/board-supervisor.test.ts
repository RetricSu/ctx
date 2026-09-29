import assert from "node:assert/strict";
import test from "node:test";
import {
  BoardSupervisor,
  deliveryRevision,
  attentionRevision,
  startRevision,
  buildDeliveryPrompt,
  buildAttentionPrompt,
  buildStartPrompt,
  SUPERVISOR_ACTION_ALLOWED_TOOLS,
  type BoardSupervisorRunner,
  type SupervisorActionClass,
} from "./board-supervisor.js";
import type { AgentRun, SavedProject, TaskRecord } from "../shared/ipc.js";
import type { ProjectService } from "./project-service.js";

function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: "task_1",
    repoId: "repo_1",
    title: "Task 1",
    checkCommand: "",
    runtimeSelection: { mode: "inherit", target: null },
    agentSnapshot: null,
    status: "ready_to_run",
    ctxInit: "initialized",
    branchName: "task-1",
    issue: null,
    createdAt: "2026-09-18T10:00:00.000Z",
    updatedAt: "2026-09-18T10:00:00.000Z",
    baseHead: "base_1",
    worktreePath: "/tmp/repo",
    accessMode: "auto",
    placement: "isolated",
    ownerAgentId: "agent_generalist",
    owner: { type: "agent", id: "agent_generalist" },
    ...overrides,
  };
}

function makeProject(overrides: Partial<SavedProject> = {}): SavedProject {
  return {
    repoId: "repo_1",
    repoRoot: "/tmp/repo",
    name: "Repo 1",
    kind: "repo",
    branch: "main",
    head: "head_1",
    hasCommit: true,
    dirty: false,
    dirtySummary: [],
    ctxStatus: "clean",
    ctxSummary: "",
    canCreateTask: true,
    canStartKickoff: true,
    issue: null,
    checkedAt: "2026-09-18T10:00:00.000Z",
    updatedAt: "2026-09-18T10:00:00.000Z",
    acceptCheck: "",
    acceptCheckTimeoutMs: 120_000,
    managerSupervisorMode: "review_and_continue",
    managerSupervisorMaxConcurrent: 1,
    ...overrides,
  };
}

function makeFakeProjectService(options: {
  projects?: SavedProject[];
  tasks?: TaskRecord[];
} = {}): ProjectService {
  const projects = [...(options.projects ?? [makeProject()])];
  const tasks = [...(options.tasks ?? [])];
  return {
    async listProjects() {
      return projects;
    },
    async listTasks() {
      return tasks;
    },
  } as unknown as ProjectService;
}

function makeFakeRunner(options: {
  isDeskBusy?: boolean;
  deskRunId?: string;
  taskRuns?: Record<string, AgentRun[]>;
} = {}): BoardSupervisorRunner & {
  dispatched: Array<{ repoId: string; message: string; actionClass: SupervisorActionClass; targetRunId?: string | null }>;
  isBusy: boolean;
} {
  const dispatched: Array<{ repoId: string; message: string; actionClass: SupervisorActionClass; targetRunId?: string | null }> = [];
  let isBusy = options.isDeskBusy ?? false;
  return {
    dispatched,
    get isBusy() {
      return isBusy;
    },
    set isBusy(val: boolean) {
      isBusy = val;
    },
    isDeskBusy: () => isBusy,
    sendSupervisorDesk: async (input) => {
      dispatched.push(input);
      return {
        id: options.deskRunId ?? "desk_run_1",
        taskId: `desk:${input.repoId}`,
        lane: "main",
        status: "running",
        updatedAt: new Date().toISOString(),
      } as AgentRun;
    },
    listTaskAgentRuns: async (taskId) => {
      return options.taskRuns?.[taskId] ?? [];
    },
  };
}

test("SupervisorAction allowed tools match specification exactly", () => {
  assert.deepEqual(SUPERVISOR_ACTION_ALLOWED_TOOLS.delivery, [
    "inspect_task",
    "read_task_transcript",
    "accept_task",
    "message_task_owner",
  ]);
  assert.deepEqual(SUPERVISOR_ACTION_ALLOWED_TOOLS.attention, [
    "inspect_task",
    "read_task_transcript",
    "message_task_owner",
  ]);
  assert.deepEqual(SUPERVISOR_ACTION_ALLOWED_TOOLS.start, [
    "inspect_task",
    "start_task",
  ]);
});

test("revision functions format deterministic fingerprints", () => {
  assert.equal(
    deliveryRevision("task_1", "run_1", "2026-09-18T10:00:00Z", "fallback"),
    "delivery:task_1:run_1:2026-09-18T10:00:00Z",
  );
  assert.equal(
    deliveryRevision("task_1", null, null, "fallback"),
    "delivery:task_1:norun:fallback",
  );
  assert.equal(
    attentionRevision("task_2", "2026-09-18T11:00:00Z"),
    "attention:task_2:2026-09-18T11:00:00Z",
  );
  assert.equal(
    startRevision("task_3", "2026-09-18T12:00:00Z"),
    "start:task_3:2026-09-18T12:00:00Z",
  );
});

test("selectAction prioritizes delivery_review over needs_attention and start", async () => {
  const deliveryTask = makeTask({
    id: "task_delivery",
    title: "Delivery Task",
    status: "delivery_review",
    createdAt: "2026-09-18T10:05:00.000Z",
  });
  const attentionTask = makeTask({
    id: "task_attention",
    title: "Attention Task",
    status: "needs_attention",
    createdAt: "2026-09-18T10:00:00.000Z",
  });
  const todoTask = makeTask({
    id: "task_todo",
    title: "Todo Task",
    status: "ready_to_run",
    createdAt: "2026-09-18T09:00:00.000Z",
  });

  const projectService = makeFakeProjectService({
    tasks: [deliveryTask, attentionTask, todoTask],
  });
  const runner = makeFakeRunner({
    taskRuns: {
      task_delivery: [{
        id: "run_del_1",
        taskId: "task_delivery",
        lane: "main",
        status: "idle",
        updatedAt: "2026-09-18T10:05:30.000Z",
      } as AgentRun],
    },
  });

  const supervisor = new BoardSupervisor({ projectService, runner });
  const action = await supervisor.selectAction("repo_1");
  assert.ok(action);
  assert.equal(action.actionClass, "delivery");
  assert.equal(action.taskId, "task_delivery");
  assert.equal(action.revision, "delivery:task_delivery:run_del_1:2026-09-18T10:05:30.000Z");
  assert.match(action.prompt, /Task "Delivery Task"/);
  assert.match(action.prompt, /accept_task/);
});

test("selectAction prioritizes needs_attention over start next", async () => {
  const attentionTask = makeTask({
    id: "task_attention",
    title: "Attention Task",
    status: "needs_attention",
    issue: "Build broke in test step",
    createdAt: "2026-09-18T10:00:00.000Z",
    updatedAt: "2026-09-18T10:02:00.000Z",
  });
  const todoTask = makeTask({
    id: "task_todo",
    title: "Todo Task",
    status: "ready_to_run",
    createdAt: "2026-09-18T09:00:00.000Z",
  });

  const projectService = makeFakeProjectService({
    tasks: [attentionTask, todoTask],
  });
  const runner = makeFakeRunner();
  const supervisor = new BoardSupervisor({ projectService, runner });
  const action = await supervisor.selectAction("repo_1");
  assert.ok(action);
  assert.equal(action.actionClass, "attention");
  assert.equal(action.taskId, "task_attention");
  assert.equal(action.revision, "attention:task_attention:2026-09-18T10:02:00.000Z");
  assert.match(action.prompt, /Build broke in test step/);
});

test("selectAction selects oldest ready_to_run Todo when slot is free and no reviews pending", async () => {
  const olderTodo = makeTask({
    id: "task_older",
    title: "Older Todo",
    status: "ready_to_run",
    createdAt: "2026-09-18T09:00:00.000Z",
    updatedAt: "2026-09-18T09:00:00.000Z",
  });
  const newerTodo = makeTask({
    id: "task_newer",
    title: "Newer Todo",
    status: "ready_to_run",
    createdAt: "2026-09-18T09:30:00.000Z",
    updatedAt: "2026-09-18T09:30:00.000Z",
  });

  const projectService = makeFakeProjectService({
    tasks: [newerTodo, olderTodo],
  });
  const runner = makeFakeRunner();
  const supervisor = new BoardSupervisor({ projectService, runner });
  const action = await supervisor.selectAction("repo_1");
  assert.ok(action);
  assert.equal(action.actionClass, "start");
  assert.equal(action.taskId, "task_older");
  assert.equal(action.revision, "start:task_older:2026-09-18T09:00:00.000Z");
  assert.match(action.prompt, /Task "Older Todo"/);
  assert.match(action.prompt, /start_task/);
});

test("selectAction ignores scheduled todos and respects maxConcurrent slot limit", async () => {
  const scheduledTodo = makeTask({
    id: "task_scheduled",
    title: "Scheduled Task",
    status: "ready_to_run",
    startMode: "scheduled",
    createdAt: "2026-09-18T08:00:00.000Z",
  });
  const runningTask = makeTask({
    id: "task_running",
    title: "Running Task",
    status: "running",
    createdAt: "2026-09-18T08:30:00.000Z",
  });
  const manualTodo = makeTask({
    id: "task_manual",
    title: "Manual Task",
    status: "ready_to_run",
    createdAt: "2026-09-18T09:00:00.000Z",
  });

  // maxConcurrent = 1, runningTask occupies the only slot
  const projectService = makeFakeProjectService({
    tasks: [scheduledTodo, runningTask, manualTodo],
  });
  const runner = makeFakeRunner();
  const supervisor = new BoardSupervisor({ projectService, runner });

  // Running task occupies the slot, so start action is not permitted
  assert.equal(await supervisor.selectAction("repo_1"), null);
});

test("reconcile skips when supervisor mode is off", async () => {
  const todoTask = makeTask({ status: "ready_to_run" });
  const projectService = makeFakeProjectService({
    projects: [makeProject({ managerSupervisorMode: "off" })],
    tasks: [todoTask],
  });
  const runner = makeFakeRunner();
  const supervisor = new BoardSupervisor({ projectService, runner });

  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 0);
  assert.equal(supervisor.getState("repo_1")?.inFlight, null);
});

test("reconcile dispatches action, marks revision handled, and does not duplicate on second reconcile", async () => {
  const deliveryTask = makeTask({
    id: "task_del",
    status: "delivery_review",
    updatedAt: "2026-09-18T10:00:00.000Z",
  });
  const projectService = makeFakeProjectService({
    tasks: [deliveryTask],
  });
  const runner = makeFakeRunner({
    deskRunId: "desk_run_abc",
    taskRuns: {
      task_del: [{
        id: "main_run_1",
        taskId: "task_del",
        lane: "main",
        status: "idle",
        updatedAt: "2026-09-18T10:00:00.000Z",
      } as AgentRun],
    },
  });

  const supervisor = new BoardSupervisor({ projectService, runner });
  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 1);
  assert.equal(runner.dispatched[0]?.actionClass, "delivery");
  const state = supervisor.getState("repo_1");
  assert.ok(state);
  assert.equal(state.handledRevisions.has("delivery:task_del:main_run_1:2026-09-18T10:00:00.000Z"), true);
  assert.equal(state.inFlight?.revision, "delivery:task_del:main_run_1:2026-09-18T10:00:00.000Z");

  // Reconcile again while in-flight or already handled: zero new dispatches
  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 1);

  // Desk becomes idle
  supervisor.notifyDeskStatus("repo_1", {
    id: "desk_run_abc",
    taskId: "desk:repo_1",
    lane: "main",
    status: "idle",
    updatedAt: "2026-09-18T10:01:00.000Z",
  } as AgentRun);
  assert.equal(state.inFlight, null);

  // Even after idle, the same revision is not dispatched again
  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 1);
});

test("reconcile handles rapid redelivery with new revision immediately", async () => {
  const taskRuns: Record<string, AgentRun[]> = {
    task_rapid: [{
      id: "run_v1",
      taskId: "task_rapid",
      lane: "main",
      status: "idle",
      updatedAt: "2026-09-18T10:00:00.000Z",
    } as AgentRun],
  };
  const task = makeTask({
    id: "task_rapid",
    status: "delivery_review",
    updatedAt: "2026-09-18T10:00:00.000Z",
  });
  const projectService = makeFakeProjectService({
    tasks: [task],
  });
  const runner = makeFakeRunner({ taskRuns });
  const supervisor = new BoardSupervisor({ projectService, runner });

  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 1);

  // Desk goes idle
  supervisor.notifyDeskStatus("repo_1", {
    id: "desk_run_1",
    taskId: "desk:repo_1",
    lane: "main",
    status: "idle",
    updatedAt: "2026-09-18T10:00:10.000Z",
  } as AgentRun);

  // A fast redelivery occurs (new run id, new updatedAt)
  taskRuns.task_rapid = [{
    id: "run_v2",
    taskId: "task_rapid",
    lane: "main",
    status: "idle",
    updatedAt: "2026-09-18T10:00:20.000Z",
  } as AgentRun];

  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 2);
  assert.match(runner.dispatched[1]?.message ?? "", /revision delivery:task_rapid:run_v2:2026-09-18T10:00:20.000Z/);
});

test("reconcile does not dispatch while desk is busy", async () => {
  const task = makeTask({ status: "delivery_review" });
  const projectService = makeFakeProjectService({ tasks: [task] });
  const runner = makeFakeRunner({ isDeskBusy: true });
  const supervisor = new BoardSupervisor({ projectService, runner });

  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 0);

  // Now desk becomes free
  runner.isBusy = false;
  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 1);
});

test("handledRevisions evicts oldest items when exceeding maxHandledRevisions", async () => {
  const projectService = makeFakeProjectService();
  const runner = makeFakeRunner();
  const supervisor = new BoardSupervisor({
    projectService,
    runner,
    maxHandledRevisions: 3,
  });

  const state = (supervisor as unknown as { getOrCreateState(id: string): { handledRevisions: Set<string> } }).getOrCreateState("repo_1");
  const mark = (rev: string) => (supervisor as unknown as { markHandled(s: unknown, r: string): void }).markHandled(state, rev);

  mark("rev_1");
  mark("rev_2");
  mark("rev_3");
  assert.deepEqual(Array.from(state.handledRevisions), ["rev_1", "rev_2", "rev_3"]);

  mark("rev_4");
  assert.deepEqual(Array.from(state.handledRevisions), ["rev_2", "rev_3", "rev_4"]);
});

test("reconcile routes to bound conversation when managerSupervisorTargetRunId is set", async () => {
  const deliveryTask = makeTask({
    id: "task_bound",
    status: "delivery_review",
    updatedAt: "2026-09-18T10:00:00.000Z",
  });
  const projectService = makeFakeProjectService({
    projects: [makeProject({
      managerSupervisorMode: "review_and_continue",
      managerSupervisorTargetRunId: "desk_session_specific",
    })],
    tasks: [deliveryTask],
  });
  const runner = makeFakeRunner();
  const supervisor = new BoardSupervisor({ projectService, runner });

  await supervisor.reconcile("repo_1");
  assert.equal(runner.dispatched.length, 1);
  assert.equal(runner.dispatched[0]?.targetRunId, "desk_session_specific");
  assert.match(runner.dispatched[0]?.message ?? "", /Project supervision is active for this conversation/);
  assert.match(runner.dispatched[0]?.message ?? "", /Default to silent execution without conversational fluff/);
});
