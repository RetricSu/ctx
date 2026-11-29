import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { RuntimeId } from "../shared/ipc.js";
import { openAgentToolSession, selectTools, type ToolContext, type ToolDefinition } from "./agent-tools.js";
import { CHECK_LOG_READ_DEFAULT_LINES, CHECK_LOG_READ_MAX_LINES } from "../shared/check-log.js";
import {
  applyAgentUpdate,
  askMainAgentTool,
  ASK_MAIN_AGENT_NAME,
  parseAskMainAgentInput,
  ASK_MAIN_AGENT_QUESTION_MAX,
  ASSIGN_AGENT_WORK_GOAL_MAX,
  abortToolCallTool,
  ABORT_TOOL_CALL_NAME,
  createAgentTool,
  CREATE_AGENT_NAME,
  createProjectTool,
  CREATE_PROJECT_NAME,
  createSquadTool,
  CREATE_SQUAD_NAME,
  createTaskTool,
  CREATE_TASK_NAME,
  deleteClaimTool,
  DELETE_CLAIM_NAME,
  formatAgentList,
  formatCandidateList,
  formatContextList,
  formatInspectAgent,
  formatInspectFloor,
  formatInspectTask,
  formatSquadList,
  formatTaskList,
  formatUsageSnapshot,
  ignoreCandidateTool,
  IGNORE_CANDIDATE_NAME,
  inspectAgentTool,
  INSPECT_AGENT_NAME,
  inspectFloorTool,
  INSPECT_FLOOR_NAME,
  inspectTaskTool,
  INSPECT_TASK_NAME,
  inspectUsageTool,
  INSPECT_USAGE_NAME,
  inspectAgentUsageTool,
  INSPECT_AGENT_USAGE_NAME,
  listModelRoutingFactorsTool,
  LIST_MODEL_ROUTING_FACTORS_NAME,
  listAgentsTool,
  LIST_AGENTS_NAME,
  listCandidatesTool,
  LIST_CANDIDATES_NAME,
  listContextTool,
  LIST_CONTEXT_NAME,
  listSquadsTool,
  LIST_SQUADS_NAME,
  listTasksTool,
  LIST_TASKS_NAME,
  LIST_TOOL_LIMIT_DEFAULT,
  LIST_TOOL_LIMIT_MAX,
  parseAbortToolCallInput,
  parseAssignSquadMemberInput,
  parseCreateAgentInput,
  parseCreateProjectInput,
  parseCreateSquadInput,
  parseCreateTaskInput,
  parseDeleteClaimInput,
  parseIgnoreCandidateInput,
  parseInspectAgentInput,
  parseInspectTaskInput,
  parseInspectUsageInput,
  parseInspectAgentUsageInput,
  parseListModelRoutingFactorsInput,
  parseListAgentsInput,
  parseListCandidatesInput,
  parseListContextInput,
  parseListTasksInput,
  parseProtectCandidateInput,
  parseReadCheckLogInput,
  parseRenameTaskInput,
  parseRuntimeDefaults,
  parseSaveClaimInput,
  parseShowImageInput,
  parseShowTextInput,
  parseStartTaskInput,
  parseSteerSquadMemberInput,
  parseUpdateAgentInput,
  parseUpdateTaskOwnerInput,
  parseUseCandidateForTaskInput,
  parseVerifyClaimInput,
  protectCandidateTool,
  PROTECT_CANDIDATE_NAME,
  readCheckLogTool,
  READ_CHECK_LOG_NAME,
  readParentTranscriptTool,
  READ_PARENT_TRANSCRIPT_NAME,
  parseReadParentTranscriptInput,
  readTaskTranscriptTool,
  READ_TASK_TRANSCRIPT_NAME,
  parseReadTaskTranscriptInput,
  messageTaskOwnerTool,
  MESSAGE_TASK_OWNER_NAME,
  MESSAGE_TASK_OWNER_MESSAGE_MAX,
  MESSAGE_TASK_OWNER_REASON_MAX,
  parseMessageTaskOwnerInput,
  mentionTaskAgentTool,
  MENTION_TASK_AGENT_NAME,
  MENTION_TASK_AGENT_MESSAGE_MAX,
  MENTION_TASK_AGENT_REASON_MAX,
  parseMentionTaskAgentInput,
  renameTaskTool,
  RENAME_TASK_NAME,
  saveClaimTool,
  SAVE_CLAIM_NAME,
  screenshotTool,
  SCREENSHOT_NAME,
  parseScreenshotInput,
  showImageTool,
  SHOW_IMAGE_NAME,
  showTextTool,
  SHOW_TEXT_NAME,
  startTaskTool,
  START_TASK_NAME,
  deleteTaskTool,
  DELETE_TASK_NAME,
  parseDeleteTaskInput,
  acceptTaskTool,
  ACCEPT_TASK_NAME,
  parseAcceptTaskInput,
  setSupervisorModeTool,
  SET_SUPERVISOR_MODE_NAME,
  parseSetSupervisorModeInput,
  steerAssignmentTool,
  STEER_ASSIGNMENT_NAME,
  assignAgentWorkTool,
  parseReadMemberTranscriptInput,
  readMemberTranscriptTool,
  READ_MEMBER_TRANSCRIPT_NAME,
  parseResumeSquadMemberInput,
  resumeAssignmentTool,
  RESUME_ASSIGNMENT_MESSAGE_MAX,
  RESUME_ASSIGNMENT_NAME,
  taskTitleNeedsRename,
  updateAgentTool,
  UPDATE_AGENT_NAME,
  updateTaskOwnerTool,
  UPDATE_TASK_OWNER_NAME,
  updateTaskTool,
  UPDATE_TASK_NAME,
  parseUpdateTaskInput,
  useCandidateForTaskTool,
  USE_CANDIDATE_FOR_TASK_NAME,
  verifyClaimTool,
  VERIFY_CLAIM_NAME,
  RUNTIME_OVERRIDE_PROPERTIES,
} from "./agent-tool-commands.js";
import { canChangeTaskAccessMode, type UsageProviderSnapshot, type UsageSnapshot } from "../shared/ipc.js";

const context: ToolContext = {
  taskId: "task_test",
  runId: "run_test",
  agentId: "agent_test",
  lane: "main",
};

function stubTool(overrides: Partial<ToolDefinition> & Pick<ToolDefinition, "name">): ToolDefinition {
  return {
    description: overrides.description ?? overrides.name,
    inputSchema: overrides.inputSchema ?? {
      type: "object",
      additionalProperties: false,
      properties: { title: { type: "string", description: "value" } },
      required: ["title"],
    },
    policy: overrides.policy ?? { risk: "low", approval: "auto" },
    parse: overrides.parse ?? ((input) => input),
    execute: overrides.execute ?? (async () => "ok"),
    ...overrides,
  };
}

test("taskTitleNeedsRename is true only while the title is still the first message", () => {
  assert.equal(taskTitleNeedsRename({ title: "Long first message" }), true);
  assert.equal(taskTitleNeedsRename({ title: "Long first message", initialMessage: "Long first message" }), true);
  assert.equal(taskTitleNeedsRename({ title: "Fix sidebar", initialMessage: "Long first message" }), false);
  assert.equal(taskTitleNeedsRename({ title: "  Fix sidebar  ", initialMessage: "Fix sidebar" }), true);
});

test("selectTools hides rename_task from side chats", () => {
  const tool = renameTaskTool(async (input) => input.title);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), RENAME_TASK_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
});

test("selectTools hides show_image from side chats", () => {
  const tool = showImageTool(async () => "ok");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), SHOW_IMAGE_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
});

test("selectTools hides screenshot from side chats and members", () => {
  const tool = screenshotTool(async () => "ok");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), SCREENSHOT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
});

test("parseScreenshotInput defaults, validates, and parses rect", () => {
  assert.deepEqual(parseScreenshotInput(undefined), {
    target: "display",
    app: null,
    display: null,
    rect: null,
    maxWidth: 1600,
  });
  assert.deepEqual(parseScreenshotInput({ target: "app-window", app: " Safari ", rect: "0,0,800,600", maxWidth: 0 }), {
    target: "app-window",
    app: "Safari",
    display: null,
    rect: { x: 0, y: 0, width: 800, height: 600 },
    maxWidth: 0,
  });
  assert.throws(() => parseScreenshotInput({ target: "app-window" }), /app is required/);
  assert.throws(() => parseScreenshotInput({ target: "bogus" }), /target must be/);
  assert.throws(() => parseScreenshotInput({ display: 1.5 }), /display must be an integer/);
  assert.throws(() => parseScreenshotInput({ maxWidth: -1 }), /maxWidth must be >= 0/);
  assert.throws(() => parseScreenshotInput({ rect: 42 }), /rect must be text/);
});

test("selectTools hides show_text from side chats and members", () => {
  const tool = showTextTool(async () => "ok");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), SHOW_TEXT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
});

test("selectTools hides read_check_log from side chats and members", () => {
  const tool = readCheckLogTool(async () => "ok");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), READ_CHECK_LOG_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
});

test("selectTools hides create_agent from side chats", () => {
  const tool = createAgentTool(async (input) => input.name);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), CREATE_AGENT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
});

test("selectTools hides update_agent from side chats", () => {
  const tool = updateAgentTool(async (input) => input.id);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), UPDATE_AGENT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
});

test("selectTools hides create_squad from side chats and members", () => {
  const tool = createSquadTool(async (input) => input.name);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), CREATE_SQUAD_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
});

test("selectTools hides create_task from side chats and members", () => {
  const tool = createTaskTool(async (input) => input.title);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), CREATE_TASK_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
});

test("selectTools hides create_project from side chats and members", () => {
  const tool = createProjectTool(async (input) => input.name);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), CREATE_PROJECT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "medium");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("selectTools hides start_task from side chats and members", () => {
  const tool = startTaskTool(async (input) => input.taskId);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), START_TASK_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("selectTools hides delete_task from side chats and members", () => {
  const tool = deleteTaskTool(async (input) => input.taskId);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), DELETE_TASK_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("selectTools hides accept_task from side chats and members", () => {
  const tool = acceptTaskTool(async (input) => input.taskId);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), ACCEPT_TASK_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("parseAcceptTaskInput requires a task id", () => {
  assert.deepEqual(parseAcceptTaskInput({ taskId: "task_123" }), { taskId: "task_123" });
  assert.throws(() => parseAcceptTaskInput({}), /taskId required/);
  assert.throws(() => parseAcceptTaskInput({ taskId: "   " }), /taskId required/);
});

test("set_supervisor_mode is a main-lane auto-approved tool with validated mode", () => {
  const tool = setSupervisorModeTool(async (input) => input.mode);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), SET_SUPERVISOR_MODE_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "direct" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "pair" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
  assert.deepEqual(parseSetSupervisorModeInput({ mode: "off" }), { mode: "off" });
  assert.deepEqual(parseSetSupervisorModeInput({ mode: "review_and_continue", maxConcurrent: 3 }), { mode: "review_and_continue", maxConcurrent: 3 });
  assert.throws(() => parseSetSupervisorModeInput({}), /mode must be "off" or "review_and_continue"/);
  assert.throws(() => parseSetSupervisorModeInput({ mode: "on" }), /mode must be "off" or "review_and_continue"/);
  assert.throws(() => parseSetSupervisorModeInput(null), /mode must be "off" or "review_and_continue"/);
  assert.throws(() => parseSetSupervisorModeInput({ mode: "off", maxConcurrent: 0 }), /maxConcurrent must be >= 1/);
  assert.throws(() => parseSetSupervisorModeInput({ mode: "off", maxConcurrent: 17 }), /maxConcurrent must be <= 16/);
  assert.throws(() => parseSetSupervisorModeInput({ mode: "off", maxConcurrent: 1.5 }), /maxConcurrent must be an integer/);
  assert.throws(() => parseSetSupervisorModeInput({ mode: "off", maxConcurrent: "2" }), /maxConcurrent must be an integer/);
});

test("parseDeleteTaskInput requires a task id", () => {
  assert.deepEqual(parseDeleteTaskInput({ taskId: "task_123" }), { taskId: "task_123" });
  assert.throws(() => parseDeleteTaskInput({}), /taskId required/);
  assert.throws(() => parseDeleteTaskInput({ taskId: "   " }), /taskId required/);
});

test("selectTools hides abort_tool_call from side chats and members", () => {
  const tool = abortToolCallTool(async (input) => input.taskId ?? "");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), ABORT_TOOL_CALL_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("selectTools hides update_task_owner from side chats and members", () => {
  const tool = updateTaskOwnerTool(async (input) => input.taskId);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), UPDATE_TASK_OWNER_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("selectTools hides steer_assignment from side chats and members", () => {
  const tool = steerAssignmentTool(async () => "ok");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), STEER_ASSIGNMENT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("selectTools hides read_member_transcript from side chats and members", () => {
  const tool = readMemberTranscriptTool(async () => "ok");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), READ_MEMBER_TRANSCRIPT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "direct" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "pair" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("parseReadMemberTranscriptInput defaults and validates paging", () => {
  assert.deepEqual(parseReadMemberTranscriptInput({ agentId: " agent_reviewer " }), {
    agentId: "agent_reviewer",
    assignmentId: null,
    before: null,
    limit: 20,
  });
  assert.deepEqual(
    parseReadMemberTranscriptInput({ agentId: "agent_reviewer", assignmentId: " assign_1 ", before: "2026-09-18T10:00:00.000Z", limit: 5 }),
    { agentId: "agent_reviewer", assignmentId: "assign_1", before: "2026-09-18T10:00:00.000Z", limit: 5 },
  );
  assert.throws(() => parseReadMemberTranscriptInput({}), /agentId required/);
  assert.throws(() => parseReadMemberTranscriptInput({ agentId: "  " }), /agentId required/);
  assert.throws(() => parseReadMemberTranscriptInput({ agentId: "agent_reviewer", assignmentId: "  " }), /assignmentId/);
  assert.throws(() => parseReadMemberTranscriptInput({ agentId: "agent_reviewer", assignmentId: 7 }), /assignmentId/);
  assert.throws(() => parseReadMemberTranscriptInput({ agentId: "agent_reviewer", before: "not-a-date" }), /ISO timestamp/);
  assert.throws(() => parseReadMemberTranscriptInput({ agentId: "agent_reviewer", limit: 0 }), />= 1/);
  assert.throws(() => parseReadMemberTranscriptInput({ agentId: "agent_reviewer", limit: 41 }), /<= 40/);
});

test("selectTools hides resume_assignment from side chats and members", () => {
  const tool = resumeAssignmentTool(async () => "ok");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), RESUME_ASSIGNMENT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("selectTools gives direct @ conversations only read_parent_transcript", () => {
  const directContext = { ...context, lane: "direct" as const };
  const transcript = readParentTranscriptTool(async () => "messages");
  const assign = assignAgentWorkTool(async () => "ok");
  const rename = renameTaskTool(async () => "ok");
  const createAgent = createAgentTool(async () => "ok");
  assert.deepEqual(selectTools([transcript], directContext).map((item) => item.name), [READ_PARENT_TRANSCRIPT_NAME]);
  assert.deepEqual(selectTools([assign, rename, createAgent], directContext), []);
  // And the direct-only tool never leaks into other lanes.
  assert.deepEqual(selectTools([transcript], context), []);
  assert.deepEqual(selectTools([transcript], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([transcript], { ...context, lane: "member" }), []);
  assert.equal(transcript.policy.approval, "auto");
  assert.equal(transcript.policy.risk, "low");
});

test("selectTools gives pair sidecar only read_parent_transcript and ask_main_agent", () => {
  const pairContext = { ...context, lane: "pair" as const };
  const transcript = readParentTranscriptTool(async () => "messages");
  const askMain = askMainAgentTool(async () => "ok");
  const assign = assignAgentWorkTool(async () => "ok");
  const rename = renameTaskTool(async () => "ok");
  const createAgent = createAgentTool(async () => "ok");
  assert.deepEqual(selectTools([transcript, askMain], pairContext).map((item) => item.name), [READ_PARENT_TRANSCRIPT_NAME, ASK_MAIN_AGENT_NAME]);
  assert.deepEqual(selectTools([assign, rename, createAgent], pairContext), []);
  // ask_main_agent never leaks into other lanes.
  assert.deepEqual(selectTools([askMain], context), []);
  assert.deepEqual(selectTools([askMain], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([askMain], { ...context, lane: "member" }), []);
  assert.deepEqual(selectTools([askMain], { ...context, lane: "direct" }), []);
  assert.equal(askMain.policy.approval, "auto");
  assert.equal(askMain.policy.risk, "low");
  assert.deepEqual(askMain.policy.lanes, ["pair"]);
});

test("parseAskMainAgentInput validates question presence and 800 character limit", () => {
  assert.deepEqual(parseAskMainAgentInput({ question: "Why?" }), { question: "Why?" });
  assert.deepEqual(parseAskMainAgentInput({ question: "   Trimmed question   " }), { question: "Trimmed question" });
  assert.throws(() => parseAskMainAgentInput({}), /question is required/);
  assert.throws(() => parseAskMainAgentInput({ question: "" }), /question is required/);
  assert.throws(() => parseAskMainAgentInput({ question: "   " }), /question is required/);
  assert.throws(() => parseAskMainAgentInput({ question: "a".repeat(801) }), /exceeds 800 characters/);
  assert.equal(parseAskMainAgentInput({ question: "a".repeat(800) }).question.length, 800);
});

test("parseReadParentTranscriptInput defaults and validates paging", () => {
  assert.deepEqual(parseReadParentTranscriptInput({}), { before: null, limit: 20 });
  assert.deepEqual(parseReadParentTranscriptInput({ limit: 5 }), { before: null, limit: 5 });
  assert.deepEqual(
    parseReadParentTranscriptInput({ before: "2026-09-18T10:00:00.000Z" }),
    { before: "2026-09-18T10:00:00.000Z", limit: 20 },
  );
  assert.throws(() => parseReadParentTranscriptInput({ before: "not-a-date" }), /ISO timestamp/);
  assert.throws(() => parseReadParentTranscriptInput({ limit: 0 }), />= 1/);
  assert.throws(() => parseReadParentTranscriptInput({ limit: 41 }), /<= 40/);
});

test("message_task_owner is a bounded main-lane Manager tool", () => {
  const tool = messageTaskOwnerTool(async () => "ok");
  assert.equal(tool.name, MESSAGE_TASK_OWNER_NAME);
  assert.deepEqual(selectTools([tool], context).map((item) => item.name), [MESSAGE_TASK_OWNER_NAME]);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "direct" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "pair" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(
    parseMessageTaskOwnerInput({ taskId: " task_1 ", message: "  Stay on the data path.  ", reason: "  Drifted.  " }),
    { taskId: "task_1", message: "Stay on the data path.", reason: "Drifted." },
  );
  assert.deepEqual(
    parseMessageTaskOwnerInput({ taskId: "task_1", message: "Stay on the data path." }),
    { taskId: "task_1", message: "Stay on the data path.", reason: null },
  );
  assert.throws(() => parseMessageTaskOwnerInput({}), /taskId required/);
  assert.throws(() => parseMessageTaskOwnerInput({ taskId: "task_1" }), /message is required/);
  assert.throws(() => parseMessageTaskOwnerInput({ taskId: "task_1", message: "   " }), /message is required/);
  assert.throws(
    () => parseMessageTaskOwnerInput({ taskId: "task_1", message: "a".repeat(MESSAGE_TASK_OWNER_MESSAGE_MAX + 1) }),
    /exceeds 2000 characters/,
  );
  assert.throws(
    () => parseMessageTaskOwnerInput({ taskId: "task_1", message: "Stay.", reason: "a".repeat(MESSAGE_TASK_OWNER_REASON_MAX + 1) }),
    /exceeds 400 characters/,
  );
});

test("mention_task_agent is a bounded main-lane Manager tool", () => {
  const tool = mentionTaskAgentTool(async () => "ok");
  assert.equal(tool.name, MENTION_TASK_AGENT_NAME);
  assert.deepEqual(selectTools([tool], context).map((item) => item.name), [MENTION_TASK_AGENT_NAME]);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "direct" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "pair" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(
    parseMentionTaskAgentInput({
      taskId: " task_1 ",
      agentId: " agent_qa ",
      message: "  Review this change.  ",
      reason: "  Security check.  ",
      runtimeId: "pi",
      providerId: "openai",
      modelId: "gpt-5",
    }),
    {
      taskId: "task_1",
      agentId: "agent_qa",
      message: "Review this change.",
      reason: "Security check.",
      runtimeOverride: {
        runtimeId: "pi",
        profileId: null,
        model: { providerId: "openai", modelId: "gpt-5" },
        reasoningEffort: null,
      },
    },
  );
  assert.deepEqual(
    parseMentionTaskAgentInput({ taskId: "task_1", agentId: "agent_qa", message: "Review this change." }),
    { taskId: "task_1", agentId: "agent_qa", message: "Review this change.", reason: null },
  );
  assert.throws(() => parseMentionTaskAgentInput({}), /taskId required/);
  assert.throws(() => parseMentionTaskAgentInput({ taskId: "task_1" }), /agentId required/);
  assert.throws(() => parseMentionTaskAgentInput({ taskId: "task_1", agentId: "agent_qa" }), /message is required/);
  assert.throws(() => parseMentionTaskAgentInput({ taskId: "task_1", agentId: "agent_qa", message: "   " }), /message is required/);
  assert.throws(
    () => parseMentionTaskAgentInput({ taskId: "task_1", agentId: "agent_qa", message: "a".repeat(MENTION_TASK_AGENT_MESSAGE_MAX + 1) }),
    /exceeds 2000 characters/,
  );
  assert.throws(
    () => parseMentionTaskAgentInput({ taskId: "task_1", agentId: "agent_qa", message: "Review.", reason: "a".repeat(MENTION_TASK_AGENT_REASON_MAX + 1) }),
    /exceeds 400 characters/,
  );
});

test("read_task_transcript is a bounded main-lane tool with task paging", () => {
  const tool = readTaskTranscriptTool(async () => "messages");
  assert.deepEqual(selectTools([tool], context).map((item) => item.name), [READ_TASK_TRANSCRIPT_NAME]);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "direct" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(
    parseReadTaskTranscriptInput({ taskId: " task_1 ", before: "2026-09-18T10:00:00.000Z", limit: 5 }),
    { taskId: "task_1", before: "2026-09-18T10:00:00.000Z", limit: 5 },
  );
  assert.throws(() => parseReadTaskTranscriptInput({}), /taskId required/);
  assert.throws(() => parseReadTaskTranscriptInput({ taskId: "task_1", before: "not-a-date" }), /ISO timestamp/);
  assert.throws(() => parseReadTaskTranscriptInput({ taskId: "task_1", limit: 41 }), /<= 40/);
});

test("dispatch tools use the assign/steer/resume_assignment names, not the retired squad_member names", () => {
  assert.equal(assignAgentWorkTool(async () => "ok").name, "assign_agent_work");
  assert.equal(steerAssignmentTool(async () => "ok").name, "steer_assignment");
  assert.equal(resumeAssignmentTool(async () => "ok").name, "resume_assignment");
  assert.equal(readMemberTranscriptTool(async () => "ok").name, "read_member_transcript");
  const retired = ["assign_squad_member", "steer_squad_member", "resume_squad_member"];
  for (const tool of [assignAgentWorkTool(async () => "ok"), steerAssignmentTool(async () => "ok"), resumeAssignmentTool(async () => "ok")]) {
    assert.equal(retired.includes(tool.name), false);
  }
});

test("selectTools hides update_task from side chats and members", () => {
  const tool = updateTaskTool(async (input) => input.taskId);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), UPDATE_TASK_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("caller accessMode unchanged; other ready_to_run todos can change", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop/main/agent-tool-commands.ts"), "utf8");
  const runSource = readFileSync(path.join(process.cwd(), "desktop/main/run-service.ts"), "utf8");
  assert.doesNotMatch(source, /setTaskAccessMode/);
  assert.doesNotMatch(source, /updateTaskAccessMode/);
  assert.doesNotMatch(runSource, /setTaskAccessMode\(\s*active\.taskId/);
  assert.match(runSource, /canChangeTaskAccessMode/);
  assert.match(runSource, /setTaskAccessMode/);
  assert.equal(canChangeTaskAccessMode("running"), false);
  assert.equal(canChangeTaskAccessMode("ready_to_run"), true);
});

test("selectTools hides list tools from side chats and members", () => {
  const tools = [
    listAgentsTool(async () => "agents"),
    listSquadsTool(async () => "squads"),
    listTasksTool(async () => "tasks"),
  ];
  assert.deepEqual(selectTools(tools, context).map((item) => item.name), [LIST_AGENTS_NAME, LIST_SQUADS_NAME, LIST_TASKS_NAME]);
  assert.deepEqual(selectTools(tools, { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools(tools, { ...context, lane: "member" }), []);
});

test("selectTools hides inspect_usage from side chats and members", () => {
  const tool = inspectUsageTool(async () => "usage");
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), INSPECT_USAGE_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("selectTools keeps usage routing tools on the main lane", () => {
  const tools = [
    inspectAgentUsageTool(async () => "agent usage"),
    listModelRoutingFactorsTool(async () => "routing factors"),
  ];
  assert.deepEqual(selectTools(tools, context).map((item) => item.name), [
    INSPECT_AGENT_USAGE_NAME,
    LIST_MODEL_ROUTING_FACTORS_NAME,
  ]);
  assert.deepEqual(selectTools(tools, { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools(tools, { ...context, lane: "member" }), []);
});

test("selectTools hides inspect_floor and inspect_task from side chats and members", () => {
  const tools = [
    inspectFloorTool(async () => "floor"),
    inspectTaskTool(async (input) => input.taskId),
  ];
  assert.deepEqual(selectTools(tools, context).map((item) => item.name), [INSPECT_FLOOR_NAME, INSPECT_TASK_NAME]);
  assert.deepEqual(selectTools(tools, { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools(tools, { ...context, lane: "member" }), []);
  assert.equal(tools[0]?.policy.approval, "auto");
  assert.equal(tools[1]?.policy.approval, "auto");
  assert.deepEqual(tools[0]?.policy.lanes, ["main"]);
  assert.deepEqual(tools[1]?.policy.lanes, ["main"]);
});

test("selectTools hides inspect_agent from side chats and members", () => {
  const tool = inspectAgentTool(async (input) => input.agentId);
  assert.equal(selectTools([tool], context).map((item) => item.name).join(), INSPECT_AGENT_NAME);
  assert.deepEqual(selectTools([tool], { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools([tool], { ...context, lane: "member" }), []);
  assert.equal(tool.policy.approval, "auto");
  assert.equal(tool.policy.risk, "low");
  assert.deepEqual(tool.policy.lanes, ["main"]);
});

test("parseReadCheckLogInput defaults and rejects unsafe windows", () => {
  assert.deepEqual(parseReadCheckLogInput({}), { startLine: 1, lineCount: CHECK_LOG_READ_DEFAULT_LINES });
  assert.deepEqual(parseReadCheckLogInput({ startLine: 40, lineCount: 20 }), { startLine: 40, lineCount: 20 });
  assert.throws(() => parseReadCheckLogInput({ startLine: 0 }), /startLine must be >= 1/);
  assert.throws(() => parseReadCheckLogInput({ lineCount: CHECK_LOG_READ_MAX_LINES + 1 }), /lineCount must be <=/);
  assert.throws(() => parseReadCheckLogInput({ startLine: 1.5 }), /startLine must be an integer/);
  assert.throws(() => parseReadCheckLogInput({ lineCount: "10" }), /lineCount must be an integer/);
});

test("run-service registers read_check_log on main-lane sessions", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /readCheckLogTool/);
  assert.match(source, /executeReadCheckLog/);
});

test("run-service registers inspect_usage on main-lane sessions from the UsageService singleton", () => {
  const runSource = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  const indexSource = readFileSync(path.join(process.cwd(), "desktop", "main", "index.ts"), "utf8");
  assert.match(runSource, /inspectUsageTool/);
  assert.match(runSource, /executeInspectUsage/);
  assert.match(runSource, /usageService\.snapshot\(\{\s*includeExperimental: input\.includeExperimental\s*\}\)/);
  assert.doesNotMatch(runSource, /new UsageService/);
  assert.match(indexSource, /new UsageService/);
  assert.match(indexSource, /new TaskRunService\([\s\S]*usageService: usage/);
});

test("run-service registers floor, task, and Manager transcript inspection", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /inspectFloorTool/);
  assert.match(source, /executeInspectFloor/);
  assert.match(source, /inspectTaskTool/);
  assert.match(source, /executeInspectTask/);
  assert.match(source, /readTaskTranscriptTool/);
  assert.match(source, /executeReadTaskTranscript/);
  assert.match(source, /messageTaskOwnerTool/);
  assert.match(source, /executeMessageTaskOwner/);
  assert.match(source, /hasLiveMainSession/);
  assert.doesNotMatch(source, /countFloorTasks/);
});

test("run-service registers message_task_owner on the Manager desk tool list", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  const deskToolsStart = source.indexOf("...(desk ? [\n        ...managerFollowupTools");
  assert.ok(deskToolsStart >= 0);
  const deskToolsEnd = source.indexOf("] : [],", deskToolsStart);
  const deskTools = source.slice(deskToolsStart, deskToolsEnd);
  assert.match(deskTools, /readTaskTranscriptTool/);
  assert.match(deskTools, /messageTaskOwnerTool/);
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /messageTaskOwnerTool/);
});

test("run-service registers mention_task_agent on the Manager desk tool list", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  const deskToolsStart = source.indexOf("...(desk ? [\n        ...managerFollowupTools");
  assert.ok(deskToolsStart >= 0);
  const deskToolsEnd = source.indexOf("] : [],", deskToolsStart);
  const deskTools = source.slice(deskToolsStart, deskToolsEnd);
  assert.match(deskTools, /mentionTaskAgentTool/);
  assert.match(source, /executeMentionTaskAgent/);
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /mentionTaskAgentTool/);
});

test("run-service registers set_supervisor_mode on the Manager desk tool list only", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  const deskToolsStart = source.indexOf("...(desk ? [\n        ...managerFollowupTools");
  assert.ok(deskToolsStart >= 0);
  const deskToolsEnd = source.indexOf("] : [],", deskToolsStart);
  const deskTools = source.slice(deskToolsStart, deskToolsEnd);
  assert.match(deskTools, /setSupervisorModeTool/);
  assert.match(source, /executeSetSupervisorMode/);
  assert.match(source, /projectService\.updateProjectSupervisorMode\(repoId, "off"\)/);
  assert.match(source, /this\.supervisor\.notifyRepoChanged\(repoId\)/);
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /setSupervisorModeTool/);
});

test("run-service registers inspect_agent on main-lane sessions", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /inspectAgentTool/);
  assert.match(source, /executeInspectAgent/);
});

test("parseShowImageInput requires a path and normalizes the caption", () => {
  assert.deepEqual(parseShowImageInput({ path: "/repo/shot.png" }), { path: "/repo/shot.png", caption: null });
  assert.deepEqual(parseShowImageInput({ path: "/repo/shot.png", caption: "  Home page  " }), { path: "/repo/shot.png", caption: "Home page" });
  assert.deepEqual(parseShowImageInput({ path: "/repo/shot.png", caption: null }), { path: "/repo/shot.png", caption: null });
  assert.throws(() => parseShowImageInput({}), /path required/);
  assert.throws(() => parseShowImageInput(null), /path required/);
  assert.throws(() => parseShowImageInput({ path: "   " }), /path required/);
  assert.throws(() => parseShowImageInput({ path: 12 }), /path required/);
  assert.throws(() => parseShowImageInput({ path: "/repo/shot.png", caption: 3 }), /caption must be text/);
});

test("parseShowTextInput requires a path and normalizes the caption", () => {
  assert.deepEqual(parseShowTextInput({ path: "/repo/notes.md" }), { path: "/repo/notes.md", caption: null });
  assert.deepEqual(parseShowTextInput({ path: "/repo/notes.md", caption: "  README  " }), { path: "/repo/notes.md", caption: "README" });
  assert.deepEqual(parseShowTextInput({ path: "/repo/notes.md", caption: null }), { path: "/repo/notes.md", caption: null });
  assert.throws(() => parseShowTextInput({}), /path required/);
  assert.throws(() => parseShowTextInput(null), /path required/);
  assert.throws(() => parseShowTextInput({ path: "   " }), /path required/);
  assert.throws(() => parseShowTextInput({ path: 12 }), /path required/);
  assert.throws(() => parseShowTextInput({ path: "/repo/notes.md", caption: 3 }), /caption must be text/);
});

test("run-service registers show_text on main-lane sessions", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /showTextTool/);
  assert.match(source, /executeShowText/);
});

test("run-service registers screenshot on main-lane sessions", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /screenshotTool/);
  assert.match(source, /executeScreenshot/);
});

test("ToolHost invokes show_image over HTTP", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [showImageTool(async (input) => `Shown ${input.path}${input.caption ? ` (${input.caption})` : ""}`)],
  });
  try {
    assert.equal(session.ownsTool("show_image"), true);
    assert.equal(session.ownsTool("bash"), false);
    const response = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "show_image", arguments: { path: "/repo/shot.png", caption: " Home " } }),
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "Shown /repo/shot.png (Home)");
    const missing = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "show_image", arguments: {} }),
    });
    assert.equal(missing.status, 400);
    assert.match(await missing.text(), /path required/);
  } finally {
    await session.close();
  }
});

test("ToolHost invokes screenshot over HTTP", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [screenshotTool(async (input) => `Screenshot saved: /shots/${input.target}.png (${input.maxWidth})`)],
  });
  try {
    assert.equal(session.ownsTool("screenshot"), true);
    const response = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "screenshot", arguments: { target: "ctx-window" } }),
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "Screenshot saved: /shots/ctx-window.png (1600)");
    const invalid = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "screenshot", arguments: { target: "app-window" } }),
    });
    assert.equal(invalid.status, 400);
    assert.match(await invalid.text(), /app is required/);
  } finally {
    await session.close();
  }
});

test("ToolHost invokes show_text over HTTP", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [showTextTool(async (input) => `Shown ${input.path}${input.caption ? ` (${input.caption})` : ""}`)],
  });
  try {
    const response = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "show_text", arguments: { path: "/repo/notes.md", caption: " README " } }),
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "Shown /repo/notes.md (README)");
    const missing = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "show_text", arguments: {} }),
    });
    assert.equal(missing.status, 400);
    assert.match(await missing.text(), /path required/);
  } finally {
    await session.close();
  }
});

test("parseCreateAgentInput requires name, instructions, and outputContract", () => {
  assert.deepEqual(parseCreateAgentInput({
    name: "Scout",
    instructions: "Look around.",
    outputContract: "Report findings.",
  }), {
    name: "Scout",
    description: "",
    instructions: "Look around.",
    outputContract: "Report findings.",
    icon: "sparkles",
    color: "#5b6ee1",
    workspaceMode: "read_write",
    accessCeiling: "ask",
    runtimeDefaults: null,
  });
  assert.equal(parseCreateAgentInput({
    name: "QA helper",
    instructions: "Test.",
    outputContract: "Results.",
    workspaceMode: "read_only",
    accessCeiling: "full",
  }).accessCeiling, "full");
  assert.deepEqual(parseCreateAgentInput({
    name: "Scout",
    instructions: "Look around.",
    outputContract: "Report findings.",
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
  }).runtimeDefaults, {
    runtimeId: "opencode",
    profileId: null,
    model: { providerId: "openai", modelId: "gpt-5" },
    reasoningEffort: null,
  });
  assert.deepEqual(parseCreateAgentInput({
    name: "Scout",
    instructions: "Look around.",
    outputContract: "Report findings.",
    runtimeId: "pi",
    profileId: "work",
    providerId: "xai",
    modelId: "grok-4.6",
    reasoningEffort: "xhigh",
  }).runtimeDefaults, {
    runtimeId: "pi",
    profileId: "work",
    model: { providerId: "xai", modelId: "grok-4.6" },
    reasoningEffort: "xhigh",
  });
  assert.deepEqual(parseCreateAgentInput({
    name: "Scout",
    instructions: "Look around.",
    outputContract: "Report findings.",
    runtimeId: "codex",
    profileId: "review",
    reasoningEffort: "high",
  }).runtimeDefaults, {
    runtimeId: "codex",
    profileId: "review",
    model: null,
    reasoningEffort: "high",
  });
  assert.throws(() => parseCreateAgentInput({}), /name required/);
  assert.throws(() => parseCreateAgentInput({ name: "Scout" }), /instructions required/);
  assert.throws(() => parseCreateAgentInput({
    name: "Scout",
    instructions: "Look around.",
    outputContract: "Report findings.",
    providerId: "openai",
    modelId: "gpt-5",
  }), /runtimeId must be opencode, codex, pi, omp, dsh, or agy/);
  assert.throws(() => parseCreateAgentInput({
    name: "Scout",
    instructions: "Look around.",
    outputContract: "Report findings.",
    reasoningEffort: "xhigh",
  }), /runtimeId must be opencode, codex, pi, omp, dsh, or agy/);
  assert.throws(() => parseCreateAgentInput({
    name: "Scout",
    instructions: "Look around.",
    outputContract: "Report findings.",
    runtimeId: "pi",
    reasoningEffort: 3,
  }), /reasoningEffort must be text/);
});

test("parseUpdateAgentInput requires id and patches listed fields", () => {
  assert.deepEqual(parseUpdateAgentInput({ id: "agent_generalist", instructions: "Be brief." }), {
    id: "agent_generalist",
    instructions: "Be brief.",
  });
  assert.deepEqual(parseUpdateAgentInput({
    id: " agent_builder ",
    name: "Implementer",
    accessCeiling: "ask",
    runtimeId: "codex",
    profileId: "review",
    reasoningEffort: "high",
  }), {
    id: "agent_builder",
    name: "Implementer",
    accessCeiling: "ask",
    runtimeDefaults: {
      runtimeId: "codex",
      profileId: "review",
      model: null,
      reasoningEffort: "high",
    },
  });
  assert.throws(() => parseUpdateAgentInput({}), /id required/);
  assert.throws(() => parseUpdateAgentInput({ instructions: "Be brief." }), /id required/);
  assert.throws(() => parseUpdateAgentInput({ id: "agent_builder" }), /at least one field to change/);
  assert.throws(() => parseUpdateAgentInput({ id: "   ", instructions: "Be brief." }), /id required/);
  assert.throws(() => parseUpdateAgentInput({ id: "agent_builder", role: "nope" }), /at least one field to change/);
  assert.throws(() => parseUpdateAgentInput({ id: "agent_builder", runtimeId: "pi", modelId: "grok-4.6" }), /OpenCode and Pi models require providerId/);
  assert.deepEqual(parseUpdateAgentInput({ id: "agent_builder", runtimeId: "omp", providerId: "anthropic", modelId: "claude-sonnet-4" }), {
    id: "agent_builder",
    runtimeDefaults: {
      runtimeId: "omp",
      profileId: null,
      model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
      reasoningEffort: null,
    },
  });
  assert.throws(() => parseUpdateAgentInput({ id: "agent_builder", runtimeId: "omp", modelId: "claude-sonnet-4" }), /Oh My Pi models require providerId/);
});

test("applyAgentUpdate keeps unspecified roster fields", () => {
  const current = parseCreateAgentInput({
    name: "Scout",
    description: "Looks around",
    instructions: "Look around.",
    outputContract: "Report findings.",
    icon: "search",
    color: "#123456",
    workspaceMode: "read_only",
    accessCeiling: "full",
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
  });
  assert.deepEqual(applyAgentUpdate({ ...current, id: "agent_scout" }, {
    id: "agent_scout",
    instructions: "Stay close.",
  }), {
    id: "agent_scout",
    ...current,
    instructions: "Stay close.",
  });
  assert.deepEqual(applyAgentUpdate({ ...current, id: "agent_scout" }, {
    id: "agent_scout",
    runtimeDefaults: {
      runtimeId: "codex",
      profileId: null,
      model: null,
      reasoningEffort: "high",
    },
  }).runtimeDefaults, {
    runtimeId: "codex",
    profileId: null,
    model: null,
    reasoningEffort: "high",
  });
  const paused = parseCreateAgentInput({
    name: "Quiet Worker",
    instructions: "Execute slices.",
    outputContract: "Return diff.",
    continuityEnabled: false,
  });
  assert.equal(paused.continuityEnabled, false);
  assert.equal(applyAgentUpdate({ ...paused, id: "agent_quiet" }, {
    id: "agent_quiet",
    instructions: "Execute carefully.",
  }).continuityEnabled, false);
  assert.equal(applyAgentUpdate({ ...paused, id: "agent_quiet" }, parseUpdateAgentInput({
    id: "agent_quiet",
    continuityEnabled: true,
  })).continuityEnabled, true);
  assert.throws(() => parseUpdateAgentInput({ id: "agent_quiet", continuityEnabled: "no" }), /continuityEnabled must be boolean/);
});

test("parseCreateSquadInput requires name, leader, and members", () => {
  assert.deepEqual(parseCreateSquadInput({
    name: "Delivery",
    leaderAgentId: "agent_generalist",
    memberAgentIds: "agent_generalist\nagent_reviewer",
  }), {
    name: "Delivery",
    description: "",
    icon: "sparkles",
    color: "#27856f",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  assert.deepEqual(parseCreateSquadInput({
    name: "Delivery",
    description: "Ship with review",
    icon: "hammer",
    color: "#123456",
    leaderAgentId: "agent_reviewer",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  }), {
    name: "Delivery",
    description: "Ship with review",
    icon: "hammer",
    color: "#123456",
    leaderAgentId: "agent_reviewer",
    memberAgentIds: ["agent_generalist", "agent_reviewer"],
  });
  assert.deepEqual(parseCreateSquadInput({
    name: "Delivery",
    leaderAgentId: "agent_generalist",
    memberAgentIds: "agent_generalist, agent_reviewer",
  }).memberAgentIds, ["agent_generalist", "agent_reviewer"]);
  assert.throws(() => parseCreateSquadInput({}), /name required/);
  assert.throws(() => parseCreateSquadInput({ name: "Delivery" }), /leaderAgentId required/);
  assert.throws(() => parseCreateSquadInput({
    name: "Delivery",
    leaderAgentId: "agent_generalist",
  }), /memberAgentIds required/);
  assert.throws(() => parseCreateSquadInput({
    name: "Delivery",
    leaderAgentId: "agent_generalist",
    memberAgentIds: ["agent_generalist", 3],
  }), /memberAgentIds must be Agent ids/);
});

test("parseAssignSquadMemberInput truncates a long goal instead of failing", () => {
  assert.deepEqual(parseAssignSquadMemberInput({
    agentId: "agent_reviewer",
    goal: "Review the diff",
  }), {
    agentId: "agent_reviewer",
    goal: "Review the diff",
    successCriteria: [],
  });
  const long = "x".repeat(ASSIGN_AGENT_WORK_GOAL_MAX + 1);
  const truncated = parseAssignSquadMemberInput({ agentId: "agent_builder", goal: `  ${long}  ` });
  assert.equal(truncated.goal.length, ASSIGN_AGENT_WORK_GOAL_MAX);
  assert.equal(truncated.goal, "x".repeat(ASSIGN_AGENT_WORK_GOAL_MAX));
  assert.equal(truncated.goalTruncatedFrom, ASSIGN_AGENT_WORK_GOAL_MAX + 1);
  assert.throws(() => parseAssignSquadMemberInput({}), /agentId required/);
  assert.throws(() => parseAssignSquadMemberInput({ agentId: "agent_builder" }), /goal required/);
  assert.throws(() => parseAssignSquadMemberInput({ agentId: "agent_builder", goal: "   " }), /goal required/);
});

test("parseAssignSquadMemberInput parses optional runtime overrides and validates them", () => {
  assert.deepEqual(parseAssignSquadMemberInput({
    agentId: "agent_reviewer",
    goal: "Review changes",
    runtimeId: "omp",
    providerId: "anthropic",
    modelId: "claude-sonnet-4",
  }), {
    agentId: "agent_reviewer",
    goal: "Review changes",
    successCriteria: [],
    runtimeOverride: {
      runtimeId: "omp",
      profileId: null,
      model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
      reasoningEffort: null,
    },
  });

  assert.deepEqual(parseAssignSquadMemberInput({
    agentId: "agent_builder",
    goal: "Implement feature",
    runtimeId: "codex",
    profileId: "custom-profile",
    reasoningEffort: "high",
  }), {
    agentId: "agent_builder",
    goal: "Implement feature",
    successCriteria: [],
    runtimeOverride: {
      runtimeId: "codex",
      profileId: "custom-profile",
      model: null,
      reasoningEffort: "high",
    },
  });

  assert.throws(
    () => parseAssignSquadMemberInput({ agentId: "agent_builder", goal: "Build", runtimeId: "unsupported" }),
    /runtimeId must be opencode, codex, pi, omp, dsh, or agy/,
  );
  assert.throws(
    () => parseAssignSquadMemberInput({ agentId: "agent_builder", goal: "Build", runtimeId: "omp", profileId: "not-supported" }),
    /Oh My Pi does not support custom profiles/,
  );
  assert.throws(
    () => parseAssignSquadMemberInput({ agentId: "agent_builder", goal: "Build", runtimeId: "pi", modelId: "gpt-5" }),
    /OpenCode and Pi models require providerId/,
  );
  assert.throws(
    () => parseAssignSquadMemberInput({ agentId: "agent_builder", goal: "Build", runtimeId: "omp", modelId: "claude-sonnet-4" }),
    /Oh My Pi models require providerId/,
  );
});

test("assign_agent_work, create_task, and update_task share RUNTIME_OVERRIDE_PROPERTIES without drift", () => {
  const assignTool = assignAgentWorkTool(async () => "");
  const createTool = createTaskTool(async () => "");
  const updateTool = updateTaskTool(async () => "");

  const runtimeKeys = Object.keys(RUNTIME_OVERRIDE_PROPERTIES);
  assert.deepEqual(runtimeKeys.sort(), ["modelId", "profileId", "providerId", "reasoningEffort", "runtimeId"]);

  for (const key of runtimeKeys) {
    assert.deepEqual(assignTool.inputSchema.properties[key], RUNTIME_OVERRIDE_PROPERTIES[key], `assign_agent_work drifted on ${key}`);
    assert.deepEqual(createTool.inputSchema.properties[key], RUNTIME_OVERRIDE_PROPERTIES[key], `create_task drifted on ${key}`);
    assert.deepEqual(updateTool.inputSchema.properties[key], RUNTIME_OVERRIDE_PROPERTIES[key], `update_task drifted on ${key}`);
  }
});

test("parseSteerSquadMemberInput requires agentId and message", () => {
  assert.deepEqual(parseSteerSquadMemberInput({
    agentId: "agent_builder",
    message: "Focus on the test failure first.",
  }), {
    agentId: "agent_builder",
    message: "Focus on the test failure first.",
  });
  assert.throws(() => parseSteerSquadMemberInput({}), /agentId required/);
  assert.throws(() => parseSteerSquadMemberInput({ agentId: "  " }), /agentId required/);
  assert.throws(() => parseSteerSquadMemberInput({ agentId: "agent_builder" }), /message required/);
  assert.throws(() => parseSteerSquadMemberInput({ agentId: "agent_builder", message: "   " }), /message required/);
});

test("parseResumeSquadMemberInput truncates a long message instead of failing", () => {
  assert.deepEqual(parseResumeSquadMemberInput({
    agentId: "agent_reviewer",
    message: "Continue from the last finding.",
  }), {
    agentId: "agent_reviewer",
    message: "Continue from the last finding.",
  });
  const long = "x".repeat(RESUME_ASSIGNMENT_MESSAGE_MAX + 1);
  const truncated = parseResumeSquadMemberInput({ agentId: "agent_builder", message: `  ${long}  ` });
  assert.equal(truncated.message.length, RESUME_ASSIGNMENT_MESSAGE_MAX);
  assert.equal(truncated.message, "x".repeat(RESUME_ASSIGNMENT_MESSAGE_MAX));
  assert.equal(truncated.messageTruncatedFrom, RESUME_ASSIGNMENT_MESSAGE_MAX + 1);
  assert.throws(() => parseResumeSquadMemberInput({}), /agentId required/);
  assert.throws(() => parseResumeSquadMemberInput({ agentId: "agent_builder" }), /message required/);
  assert.throws(() => parseResumeSquadMemberInput({ agentId: "agent_builder", message: "   " }), /message required/);
});

test("parseCreateTaskInput matches the human New Task composer fields", () => {
  assert.deepEqual(parseCreateTaskInput({ title: "  Fix sidebar  " }), {
    title: "Fix sidebar",
    accessMode: "ask",
    owner: null,
    placement: "isolated",
    runtimeTarget: null,
    autostart: true,
  });
  assert.deepEqual(parseCreateTaskInput({
    title: "Fix sidebar",
    accessMode: "full",
    ownerType: "agent",
    ownerId: " agent_reviewer ",
    placement: "primary",
    runtimeId: "pi",
    profileId: "work",
    providerId: "xai",
    modelId: "grok-4.6",
    reasoningEffort: "xhigh",
  }), {
    title: "Fix sidebar",
    accessMode: "full",
    owner: { type: "agent", id: "agent_reviewer" },
    placement: "primary",
    runtimeTarget: {
      runtimeId: "pi",
      profileId: "work",
      model: { providerId: "xai", modelId: "grok-4.6" },
      reasoningEffort: "xhigh",
    },
    autostart: true,
  });
  assert.deepEqual(parseCreateTaskInput({
    title: "Review the diff",
    ownerType: "squad",
    ownerId: "squad_delivery",
  }).owner, { type: "squad", id: "squad_delivery" });
  assert.deepEqual(parseCreateTaskInput({
    title: "Squad review",
    ownerType: "squad",
    ownerId: "squad_delivery",
    runtimeId: "",
    profileId: "",
    providerId: "",
    modelId: "",
    reasoningEffort: "",
  }), {
    title: "Squad review",
    accessMode: "ask",
    owner: { type: "squad", id: "squad_delivery" },
    placement: "isolated",
    runtimeTarget: null,
    autostart: true,
  });
  assert.equal(createTaskTool(async (input) => input.title).inputSchema.required.join(), "title");
  assert.throws(() => parseCreateTaskInput({}), /title required/);
  assert.throws(() => parseCreateTaskInput({ title: "   " }), /title required/);
  assert.throws(() => parseCreateTaskInput({ title: "Fix", accessMode: "maybe" }), /accessMode must be ask, auto, full/);
  assert.throws(() => parseCreateTaskInput({ title: "Fix", ownerType: "squad" }), /ownerId required for a squad owner/);
  assert.throws(() => parseCreateTaskInput({
    title: "Fix",
    ownerType: "squad",
    ownerId: "squad_delivery",
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
  }), /Squad owners cannot override runtime/);
  assert.throws(() => parseCreateTaskInput({
    title: "Fix",
    runtimeId: "pi",
    modelId: "grok-4.6",
  }), /OpenCode and Pi models require providerId/);
  assert.deepEqual(parseCreateTaskInput({
    title: "Use Oh My Pi",
    runtimeId: "omp",
    providerId: "anthropic",
    modelId: "claude-sonnet-4",
  }).runtimeTarget, {
    runtimeId: "omp",
    profileId: null,
    model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
    reasoningEffort: null,
  });
  assert.throws(() => parseCreateTaskInput({
    title: "Fix",
    runtimeId: "omp",
    modelId: "claude-sonnet-4",
  }), /Oh My Pi models require providerId/);
});

test("parseCreateTaskInput autostart defaults true and accepts explicit booleans", () => {
  assert.equal(parseCreateTaskInput({ title: "Queued", autostart: false }).autostart, false);
  assert.equal(parseCreateTaskInput({ title: "Queued", autostart: true }).autostart, true);
  assert.equal(parseCreateTaskInput({ title: "Queued", autostart: "false" }).autostart, false);
  assert.equal(parseCreateTaskInput({ title: "Queued", autostart: "" }).autostart, true);
  assert.equal(parseCreateTaskInput({ title: "Queued", autostart: null }).autostart, true);
  assert.throws(() => parseCreateTaskInput({ title: "Queued", autostart: "maybe" }), /autostart must be true or false/);
});

test("parseCreateTaskInput supports a one-shot scheduled first run", () => {
  const scheduledAt = "2026-08-23T12:05:00.000Z";
  assert.deepEqual(parseCreateTaskInput({ title: "Run later", startMode: "scheduled", scheduledAt }), {
    title: "Run later",
    accessMode: "ask",
    owner: null,
    placement: "isolated",
    runtimeTarget: null,
    autostart: false,
    startMode: "scheduled",
    scheduledAt,
  });
  assert.equal(parseCreateTaskInput({ title: "Run later", startMode: "scheduled", scheduledAt, autostart: false }).autostart, false);
  assert.throws(() => parseCreateTaskInput({ title: "Run later", startMode: "scheduled" }), /scheduledAt required for scheduled tasks/);
  assert.throws(() => parseCreateTaskInput({ title: "Run later", scheduledAt }), /scheduledAt requires startMode scheduled/);
  assert.throws(() => parseCreateTaskInput({ title: "Run later", startMode: "manual", scheduledAt }), /scheduledAt requires startMode scheduled/);
  assert.throws(() => parseCreateTaskInput({ title: "Run later", startMode: "scheduled", scheduledAt, autostart: true }), /scheduled tasks cannot autostart/);
  assert.throws(() => parseCreateTaskInput({ title: "Run later", startMode: "later" }), /startMode must be manual, scheduled/);
  const schema = createTaskTool(async () => "").inputSchema;
  assert.deepEqual(schema.properties.startMode?.enum, ["manual", "scheduled"]);
  assert.equal(schema.properties.scheduledAt?.type, "string");
});

test("parseCreateProjectInput matches the human New project dialog fields", () => {
  assert.deepEqual(parseCreateProjectInput({ name: "  demo  ", parentPath: "  /tmp/projects  " }), {
    name: "demo",
    parentPath: "/tmp/projects",
    initGit: true,
  });
  assert.deepEqual(parseCreateProjectInput({ name: "demo", parentPath: "/tmp", initGit: false }), {
    name: "demo",
    parentPath: "/tmp",
    initGit: false,
  });
  assert.equal(createProjectTool(async (input) => input.name).inputSchema.required.join(), "name,parentPath");
  assert.throws(() => parseCreateProjectInput({}), /name required/);
  assert.throws(() => parseCreateProjectInput({ name: "   " }), /name required/);
  assert.throws(() => parseCreateProjectInput({ name: "demo" }), /parentPath required/);
  assert.throws(() => parseCreateProjectInput({ name: "demo", parentPath: "  " }), /parentPath required/);
});

test("parseCreateProjectInput initGit defaults true and accepts explicit booleans", () => {
  assert.equal(parseCreateProjectInput({ name: "demo", parentPath: "/tmp", initGit: true }).initGit, true);
  assert.equal(parseCreateProjectInput({ name: "demo", parentPath: "/tmp", initGit: "false" }).initGit, false);
  assert.equal(parseCreateProjectInput({ name: "demo", parentPath: "/tmp", initGit: "" }).initGit, true);
  assert.equal(parseCreateProjectInput({ name: "demo", parentPath: "/tmp", initGit: null }).initGit, true);
  assert.throws(() => parseCreateProjectInput({ name: "demo", parentPath: "/tmp", initGit: "maybe" }), /initGit must be true or false/);
});

test("create_project invokes execute with parsed input over a tool session", async () => {
  const received: unknown[] = [];
  const session = await openAgentToolSession({
    context,
    tools: [createProjectTool(async (input) => {
      received.push(input);
      return `Created project ${input.name}.`;
    })],
  });
  try {
    assert.equal(
      await session.invoke("create_project", { name: " demo ", parentPath: "/tmp", initGit: false }),
      "Created project demo.",
    );
    assert.deepEqual(received, [{ name: "demo", parentPath: "/tmp", initGit: false }]);
  } finally {
    await session.close();
  }
});

test("parseStartTaskInput requires a task id", () => {
  assert.deepEqual(parseStartTaskInput({ taskId: "  task_1  " }), { taskId: "task_1" });
  assert.throws(() => parseStartTaskInput({}), /taskId required/);
  assert.throws(() => parseStartTaskInput(null), /taskId required/);
  assert.throws(() => parseStartTaskInput({ taskId: "   " }), /taskId required/);
  assert.throws(() => parseStartTaskInput({ taskId: 12 }), /taskId required/);
});

test("parseAbortToolCallInput accepts optional taskId, runId, callId and trims", () => {
  assert.deepEqual(parseAbortToolCallInput({}), {});
  assert.deepEqual(parseAbortToolCallInput(null), {});
  assert.deepEqual(
    parseAbortToolCallInput({ taskId: "  task-1  ", runId: " run-1 ", callId: " call-1 " }),
    { taskId: "task-1", runId: "run-1", callId: "call-1" },
  );
});

test("parseUpdateTaskOwnerInput requires taskId and ownerId, aligns ownerType with create_task", () => {
  assert.deepEqual(parseUpdateTaskOwnerInput({ taskId: " task_1 ", ownerId: " agent_1 " }), {
    taskId: "task_1",
    owner: { type: "agent", id: "agent_1" },
  });
  assert.deepEqual(parseUpdateTaskOwnerInput({ taskId: "task_1", ownerType: "squad", ownerId: "squad_1" }), {
    taskId: "task_1",
    owner: { type: "squad", id: "squad_1" },
  });
  assert.deepEqual(parseUpdateTaskOwnerInput({ taskId: "task_1", ownerType: "agent", ownerId: "agent_2" }), {
    taskId: "task_1",
    owner: { type: "agent", id: "agent_2" },
  });
  assert.equal(updateTaskOwnerTool(async (input) => input.taskId).inputSchema.required.sort().join(), "ownerId,taskId");
  assert.throws(() => parseUpdateTaskOwnerInput({}), /taskId required/);
  assert.throws(() => parseUpdateTaskOwnerInput(null), /taskId required/);
  assert.throws(() => parseUpdateTaskOwnerInput({ taskId: "   " }), /taskId required/);
  assert.throws(() => parseUpdateTaskOwnerInput({ taskId: 12 }), /taskId required/);
  assert.throws(() => parseUpdateTaskOwnerInput({ taskId: "task_1" }), /ownerId required/);
  assert.throws(() => parseUpdateTaskOwnerInput({ taskId: "task_1", ownerId: "   " }), /ownerId required/);
  assert.throws(() => parseUpdateTaskOwnerInput({ taskId: "task_1", ownerId: 12 }), /ownerId required/);
  assert.throws(() => parseUpdateTaskOwnerInput({ taskId: "task_1", ownerId: "agent_1", ownerType: "unknown" }), /ownerType must be agent, squad/);
});

test("parseUpdateTaskInput requires taskId and at least one field to change", () => {
  assert.throws(() => parseUpdateTaskInput({}), /taskId required/);
  assert.throws(() => parseUpdateTaskInput(null), /taskId required/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "   " }), /taskId required/);
  assert.throws(() => parseUpdateTaskInput({ taskId: 12 }), /taskId required/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1" }), /at least one field to change/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1", title: "" }), /title required/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1", message: "   " }), /message required/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1", accessMode: "super" }), /accessMode must be ask, auto, full/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1", ownerType: "squad" }), /ownerId required/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1", inheritRuntime: "yes" }), /inheritRuntime must be a boolean/);
  assert.throws(() => parseUpdateTaskInput({
    taskId: "task_1",
    inheritRuntime: true,
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
  }), /Cannot set runtime fields when inheritRuntime is true/);
  assert.throws(() => parseUpdateTaskInput({
    taskId: "task_1",
    ownerType: "squad",
    ownerId: "squad_1",
    runtimeId: "opencode",
    providerId: "openai",
    modelId: "gpt-5",
  }), /Squad owners cannot override runtime/);
  assert.throws(() => parseUpdateTaskInput({
    taskId: "task_1",
    ownerType: "squad",
    ownerId: "squad_1",
    inheritRuntime: true,
  }), /Squad owners cannot override runtime/);

  assert.deepEqual(parseUpdateTaskInput({ taskId: "  task_1  ", title: "  Clean title  " }), {
    taskId: "task_1",
    title: "Clean title",
  });
  assert.deepEqual(parseUpdateTaskInput({ taskId: "task_1", message: "Initial prompt" }), {
    taskId: "task_1",
    message: "Initial prompt",
  });
  assert.deepEqual(parseUpdateTaskInput({ taskId: "task_1", ownerId: "agent_dev" }), {
    taskId: "task_1",
    owner: { type: "agent", id: "agent_dev" },
  });
  assert.deepEqual(parseUpdateTaskInput({ taskId: "task_1", ownerType: "squad", ownerId: "squad_dev" }), {
    taskId: "task_1",
    owner: { type: "squad", id: "squad_dev" },
  });
  assert.deepEqual(parseUpdateTaskInput({ taskId: "task_1", accessMode: "full" }), {
    taskId: "task_1",
    accessMode: "full",
  });
  assert.deepEqual(parseUpdateTaskInput({ taskId: "task_1", inheritRuntime: true }), {
    taskId: "task_1",
    inheritRuntime: true,
  });
  assert.deepEqual(parseUpdateTaskInput({
    taskId: "task_1",
    runtimeId: "omp",
    providerId: "anthropic",
    modelId: "claude-sonnet-4",
  }), {
    taskId: "task_1",
    runtimeTarget: {
      runtimeId: "omp",
      profileId: null,
      model: { providerId: "anthropic", modelId: "claude-sonnet-4" },
      reasoningEffort: null,
    },
  });
  assert.equal(updateTaskTool(async (input) => input.taskId).inputSchema.required.sort().join(), "taskId");
});

test("parseUpdateTaskInput schedules, reschedules, or unschedules a queued task", () => {
  const scheduledAt = "2026-08-23T12:05:00.000Z";
  assert.deepEqual(parseUpdateTaskInput({ taskId: "task_1", startMode: "scheduled", scheduledAt }), {
    taskId: "task_1",
    startMode: "scheduled",
    scheduledAt,
  });
  assert.deepEqual(parseUpdateTaskInput({ taskId: "task_1", startMode: "manual" }), {
    taskId: "task_1",
    startMode: "manual",
  });
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1", startMode: "scheduled" }), /scheduledAt required for scheduled tasks/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1", scheduledAt }), /startMode required with scheduledAt/);
  assert.throws(() => parseUpdateTaskInput({ taskId: "task_1", startMode: "manual", scheduledAt }), /scheduledAt requires startMode scheduled/);
  const schema = updateTaskTool(async () => "").inputSchema;
  assert.deepEqual(schema.properties.startMode?.enum, ["manual", "scheduled"]);
  assert.equal(schema.properties.scheduledAt?.type, "string");
});

test("parseListAgentsInput defaults to a short active list", () => {
  assert.deepEqual(parseListAgentsInput({}), {
    query: null,
    includeHidden: false,
    limit: LIST_TOOL_LIMIT_DEFAULT,
  });
  assert.deepEqual(parseListAgentsInput({ query: "  Builder  ", includeArchived: true, limit: 100 }), {
    query: "Builder",
    includeHidden: true,
    limit: LIST_TOOL_LIMIT_MAX,
  });
  assert.equal(parseListTasksInput({ includeFinished: "true" }).includeHidden, true);
  assert.throws(() => parseListAgentsInput({ limit: 0 }), /limit must be a positive integer/);
  assert.throws(() => parseListAgentsInput({ includeArchived: "yes" }), /includeArchived must be true or false/);
});

test("parseInspectUsageInput defaults experimental off and accepts a provider filter", () => {
  assert.deepEqual(parseInspectUsageInput({}), { includeExperimental: false, providerId: null, refresh: false });
  assert.deepEqual(parseInspectUsageInput({ includeExperimental: true, providerId: "grok" }), {
    includeExperimental: true,
    providerId: "grok",
    refresh: false,
  });
  assert.deepEqual(parseInspectUsageInput({ providerId: "gemini" }), {
    includeExperimental: false,
    providerId: "gemini",
    refresh: false,
  });
  assert.deepEqual(parseInspectUsageInput({ providerId: "cursor" }), {
    includeExperimental: false,
    providerId: "cursor",
    refresh: false,
  });
  assert.equal(parseInspectUsageInput({ includeExperimental: "true" }).includeExperimental, true);
  assert.throws(() => parseInspectUsageInput({ includeExperimental: "yes" }), /includeExperimental must be true or false/);
  assert.throws(() => parseInspectUsageInput({ providerId: "openai" }), /providerId must be/);
  const tool = inspectUsageTool(async () => "usage");
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["includeExperimental", "providerId", "refresh"]);
});

test("usage routing tool inputs default to cached reads and accept immediate refresh", () => {
  assert.deepEqual(parseInspectAgentUsageInput({ agentId: " agent_builder " }), {
    agentId: "agent_builder",
    refresh: false,
  });
  assert.deepEqual(parseInspectAgentUsageInput({ agentId: "agent_builder", refresh: true }), {
    agentId: "agent_builder",
    refresh: true,
  });
  assert.throws(() => parseInspectAgentUsageInput({}), /agentId required/);
  assert.deepEqual(parseListModelRoutingFactorsInput({}), { refresh: false });
  assert.deepEqual(parseListModelRoutingFactorsInput({ refresh: true }), { refresh: true });
});

test("formatUsageSnapshot prints one compact line per provider without secrets", () => {
  const ready = usageProvider({
    id: "codex",
    label: "Codex",
    status: "ready",
    plan: "plus",
    windows: [
      { id: "primary", label: "5-hour window", usedPercent: 24.4, resetsAt: 1_800_000_000, windowDurationMinutes: 300 },
      { id: "weekly", label: "Weekly window", usedPercent: 41, resetsAt: null, windowDurationMinutes: 10_080 },
    ],
    consumption: {
      periodLabel: "Last 7 days",
      totalTokens: 1750,
      estimatedCost: 1.2,
      currency: "USD",
      source: "account",
    },
    balance: { amount: 12.3, currency: "USD" },
    profiles: [
      {
        id: "",
        label: "Default",
        scope: "chatgpt",
        status: "ready",
        message: "ChatGPT account limits are shown above.",
        providerName: null,
      },
      {
        id: "relay",
        label: "relay",
        scope: "api",
        status: "unsupported",
        message: "No remaining-quota API for API-key models; per-profile limits are unavailable.",
        providerName: "Token API",
      },
    ],
  });
  const failed = usageProvider({
    id: "grok",
    label: "Grok",
    status: "no-credentials",
    message: "Paste a Grok token, or sign in with Grok CLI.",
  });
  const experimental = usageProvider({
    id: "claude",
    label: "Claude",
    status: "unsupported",
    message: "Experimental source is off. Enable it to read this provider.",
    experimental: true,
  });
  const sneaky = {
    ...ready,
    secret: "sk-live-secret-value",
    token: "tok-123",
    apiKey: "key-456",
  };
  const snapshot: UsageSnapshot = {
    fetchedAt: "2026-08-31T00:00:00.000Z",
    providers: [sneaky, failed, experimental],
  };
  const text = formatUsageSnapshot(snapshot);
  assert.equal(text, [
    "codex  Codex  ready  plus  5-hour=24% Weekly=41%  bal=12.3 USD  1.8Ktok/Last 7 days  profiles Default=chatgpt  relay=api:unsupported(Token API)",
    "grok  Grok  no-credentials  Paste a Grok token, or sign in with Grok CLI.",
    "claude  Claude  unsupported  Experimental source is off. Enable it to read this provider.  experimental",
  ].join("\n"));
  assert.doesNotMatch(text, /sk-live-secret-value/);
  assert.doesNotMatch(text, /tok-123/);
  assert.doesNotMatch(text, /key-456/);
  assert.doesNotMatch(text, /2026-08-31T00:00:00.000Z/);

  const apiDefault = usageProvider({
    id: "codex",
    label: "Codex",
    status: "unsupported",
    message: "Default Codex profile uses an API provider; no remaining-quota API is available.",
    profiles: [
      {
        id: "",
        label: "Default",
        scope: "api",
        status: "unsupported",
        message: "Default Codex profile uses an API provider; no remaining-quota API is available.",
        providerName: "OpenAI",
      },
    ],
  });
  const apiText = formatUsageSnapshot({ fetchedAt: snapshot.fetchedAt, providers: [apiDefault] });
  assert.equal(apiText, "codex  Codex  unsupported  Default Codex profile uses an API provider; no remaining-quota API is available.  profiles Default=api:unsupported(OpenAI)");
  assert.doesNotMatch(apiText, /sk-live-secret-value/);

  const failedCodex = usageProvider({
    id: "codex",
    label: "Codex",
    status: "network-error",
    message: "Could not refresh this provider.",
    profiles: [
      {
        id: "",
        label: "Default",
        scope: "chatgpt",
        status: "network-error",
        message: "ChatGPT account limits are currently unavailable.",
        providerName: null,
      },
      {
        id: "relay",
        label: "relay",
        scope: "api",
        status: "unsupported",
        message: "No remaining-quota API for API-key models; per-profile limits are unavailable.",
        providerName: "Token API",
      },
    ],
  });
  const failedText = formatUsageSnapshot({ fetchedAt: snapshot.fetchedAt, providers: [failedCodex] });
  assert.equal(failedText, "codex  Codex  network-error  Could not refresh this provider.  profiles Default=chatgpt:network-error  relay=api:unsupported(Token API)");
  assert.equal(formatUsageSnapshot(snapshot, "claude"), "claude  Claude  unsupported  Experimental source is off. Enable it to read this provider.  experimental");
  assert.equal(formatUsageSnapshot(snapshot, "kimi"), "No matching provider: kimi.");
  assert.equal(formatUsageSnapshot({ fetchedAt: snapshot.fetchedAt, providers: [] }), "No usage providers.");
});

function usageProvider(overrides: Partial<UsageProviderSnapshot> & Pick<UsageProviderSnapshot, "id" | "label" | "status">): UsageProviderSnapshot {
  return {
    mark: overrides.id.slice(0, 2).toUpperCase(),
    plan: null,
    windows: [],
    consumption: null,
    balance: null,
    source: null,
    confidence: "unavailable",
    fetchedAt: null,
    message: "",
    experimental: false,
    ...overrides,
  };
}

test("formatAgentList stays compact and hides archived Agents by default", () => {
  const generalist = {
    id: "agent_generalist",
    name: "Generalist",
    description: "Flexible collaborator",
    status: "active" as const,
    workspaceMode: "read_write" as const,
    accessCeiling: "full" as const,
    runtimeDefaults: null,
    instructions: "SECRET_INSTRUCTIONS",
  };
  const agents = [
    generalist,
    {
      id: "agent_builder",
      name: "Builder",
      description: "Implementation-focused",
      status: "active" as const,
      workspaceMode: "read_write" as const,
      accessCeiling: "full" as const,
      runtimeDefaults: { runtimeId: "opencode" as const, profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: "high" },
    },
    {
      id: "agent_old",
      name: "Old",
      description: "Retired",
      status: "archived" as const,
      workspaceMode: "read_only" as const,
      accessCeiling: "ask" as const,
      runtimeDefaults: null,
    },
  ];
  const text = formatAgentList({
    agents,
    defaultOwner: { type: "agent", id: "agent_generalist" },
    currentAgentId: "agent_generalist",
    query: null,
    includeArchived: false,
    limit: 20,
  });
  assert.match(text, /^Agents 2 · default agent:agent_generalist\n/);
  assert.match(text, /agent_generalist  Generalist  rw\/full  default  current/);
  assert.match(text, /agent_builder  Builder  rw\/full  rt=opencode\/gpt-5\/high/);
  assert.doesNotMatch(text, /agent_old/);
  assert.doesNotMatch(text, /SECRET_INSTRUCTIONS/);
  assert.doesNotMatch(text, /Flexible collaborator/);
  const filtered = formatAgentList({
    agents,
    defaultOwner: { type: "agent", id: "agent_generalist" },
    currentAgentId: "agent_builder",
    query: "build",
    includeArchived: false,
    limit: 20,
  });
  assert.match(filtered, /Agents 1 · default agent:agent_generalist/);
  assert.doesNotMatch(filtered, /agent_generalist  Generalist/);
  const truncated = formatAgentList({
    agents,
    defaultOwner: { type: "agent", id: "agent_generalist" },
    currentAgentId: "agent_generalist",
    query: null,
    includeArchived: true,
    limit: 1,
  });
  assert.match(truncated, /Agents showing 1\/3 · default agent:agent_generalist · pass query or raise limit/);
});

test("formatSquadList and formatTaskList omit bulky fields and stay in-project", () => {
  const squads = formatSquadList({
    squads: [{
      id: "squad_delivery",
      name: "Delivery",
      description: "LONG_SQUAD_DESCRIPTION",
      status: "active",
      leaderAgentId: "agent_generalist",
      memberAgentIds: ["agent_generalist", "agent_reviewer"],
    }],
    defaultOwner: { type: "squad", id: "squad_delivery" },
    query: null,
    includeArchived: false,
    limit: 20,
  });
  assert.match(squads, /squad_delivery  Delivery  leader=agent_generalist  members=agent_generalist,agent_reviewer  default/);
  assert.doesNotMatch(squads, /LONG_SQUAD_DESCRIPTION/);

  const openTask = {
    id: "task_open",
    repoId: "repo_a",
    title: "Fix the filter stickiness in the sidebar search field",
    status: "running" as const,
    ownerAgentId: "agent_generalist",
    owner: { type: "agent" as const, id: "agent_generalist" },
    createdAt: "2026-09-04T08:00:00.000Z",
    worktreePath: "/secret/worktree",
  };
  const tasks = formatTaskList({
    tasks: [
      openTask,
      {
        id: "task_done",
        repoId: "repo_a",
        title: "Old work",
        status: "accepted",
        ownerAgentId: "agent_builder",
        createdAt: "2026-09-03T08:00:00.000Z",
      },
      {
        id: "task_other",
        repoId: "repo_b",
        title: "Other project",
        status: "running",
        ownerAgentId: "agent_generalist",
        createdAt: "2026-09-04T09:00:00.000Z",
      },
    ],
    currentTaskId: "task_open",
    currentRepoId: "repo_a",
    query: null,
    includeFinished: false,
    limit: 20,
  });
  assert.match(tasks, /Tasks 1 in this project/);
  assert.match(tasks, /task_open  running  agent:agent_generalist  Fix the filter stickiness in the sidebar search field  this/);
  assert.doesNotMatch(tasks, /task_done/);
  assert.doesNotMatch(tasks, /task_other/);
  assert.doesNotMatch(tasks, /\/secret\/worktree/);
});

test("formatInspectFloor counts taskFloorBand buckets and ignores other projects", () => {
  const tasks = [
    { repoId: "repo_a", status: "delivery_review" as const, worktreePath: "/secret/worktree", title: "SECRET_TITLE" },
    { repoId: "repo_a", status: "needs_permission" as const },
    { repoId: "repo_a", status: "needs_input" as const },
    { repoId: "repo_a", status: "needs_attention" as const },
    { repoId: "repo_a", status: "context_review" as const },
    { repoId: "repo_a", status: "running" as const },
    { repoId: "repo_a", status: "checking" as const },
    { repoId: "repo_a", status: "ready_to_run" as const },
    { repoId: "repo_a", status: "accepted" as const },
    { repoId: "repo_a", status: "abandoned" as const },
    { repoId: "repo_b", status: "running" as const },
  ];
  const floor = formatInspectFloor({ tasks, currentRepoId: "repo_a" });
  assert.equal(floor, [
    "Floor 8 open in this project",
    "delivery 1  unblock 2  repair 2  running 2  queued 1",
  ].join("\n"));
  assert.doesNotMatch(floor, /\/secret\/worktree/);
  assert.doesNotMatch(floor, /SECRET_TITLE/);
  assert.equal(formatInspectFloor({ tasks: [{ repoId: "repo_a", status: "accepted" }], currentRepoId: "repo_a" }), "No open tasks in this project.");
});

test("formatInspectTask stays compact and omits bulky fields", () => {
  const task = {
    id: "task_open",
    repoId: "repo_a",
    title: "Fix the filter stickiness in the sidebar search field",
    status: "running" as const,
    ownerAgentId: "agent_generalist",
    owner: { type: "agent" as const, id: "agent_generalist" },
    createdAt: "2026-09-04T08:00:00.000Z",
    worktreePath: "/secret/worktree",
    prompt: "SECRET_PROMPT",
    conversation: { messages: [{ role: "assistant", content: "SECRET_TRANSCRIPT" }] },
  };
  const text = formatInspectTask({
    task,
    live: true,
    latestMainRun: { status: "idle", issue: "Need a permission for the long failing check output" },
    now: "2026-09-04T10:00:00.000Z",
  });
  assert.match(text, /^task_open  running  agent:agent_generalist  Fix the filter stickiness in the sidebar search field  band=running  live  age=2h  main=idle  issue=/);
  assert.doesNotMatch(text, /\/secret\/worktree/);
  assert.doesNotMatch(text, /SECRET_PROMPT/);
  assert.doesNotMatch(text, /SECRET_TRANSCRIPT/);
  const closed = formatInspectTask({
    task: { ...task, status: "accepted", createdAt: "2026-09-01T10:00:00.000Z" },
    live: false,
    latestMainRun: null,
    now: "2026-09-04T10:00:00.000Z",
  });
  assert.match(closed, /band=-  not-live  age=3d  main=-/);
  assert.doesNotMatch(closed, /issue=/);
});

test("parseInspectTaskInput requires a taskId", () => {
  assert.deepEqual(parseInspectTaskInput({ taskId: " task_open " }), { taskId: "task_open" });
  assert.throws(() => parseInspectTaskInput({}), /taskId required/);
  assert.throws(() => parseInspectTaskInput(null), /taskId required/);
  assert.throws(() => parseInspectTaskInput({ taskId: "   " }), /taskId required/);
  assert.throws(() => parseInspectTaskInput({ taskId: 12 }), /taskId required/);
});

test("parseInspectAgentInput requires an agentId and trims", () => {
  assert.deepEqual(parseInspectAgentInput({ agentId: "agent_generalist" }), { agentId: "agent_generalist" });
  assert.deepEqual(parseInspectAgentInput({ agentId: "  agent_builder  " }), { agentId: "agent_builder" });
  assert.throws(() => parseInspectAgentInput({}), /agentId required/);
  assert.throws(() => parseInspectAgentInput(null), /agentId required/);
  assert.throws(() => parseInspectAgentInput(undefined), /agentId required/);
  assert.throws(() => parseInspectAgentInput({ agentId: "" }), /agentId required/);
  assert.throws(() => parseInspectAgentInput({ agentId: "   " }), /agentId required/);
  assert.throws(() => parseInspectAgentInput({ agentId: 123 }), /agentId required/);
});

test("formatInspectAgent includes full untruncated instructions, output contract, and expanded runtime", () => {
  const longInstructions = "A".repeat(1500) + "\nLine two with special instructions.\n" + "B".repeat(1500);
  const longContract = "C".repeat(800) + "\nOutput contract details.\n" + "D".repeat(800);
  const agent = {
    id: "agent_custom",
    name: "Custom Specialist",
    description: "Specialized in deep inspection and verification tasks.",
    instructions: longInstructions,
    outputContract: longContract,
    icon: "sparkles",
    color: "#5b6ee1",
    status: "active" as const,
    workspaceMode: "read_write" as const,
    accessCeiling: "full" as const,
    runtimeDefaults: {
      runtimeId: "opencode" as const,
      profileId: "custom-profile",
      model: { providerId: "anthropic", modelId: "claude-3-7-sonnet" },
      reasoningEffort: "high",
    },
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  };

  const text = formatInspectAgent({
    agent,
    defaultOwner: { type: "agent", id: "agent_custom" },
    currentAgentId: "agent_custom",
  });

  assert.match(text, /^agent_custom  Custom Specialist  active  rw\/full  default  current\n/);
  assert.match(text, /Description: Specialized in deep inspection and verification tasks\./);
  assert.match(text, /Runtime defaults:\n  runtimeId: opencode\n  profileId: custom-profile\n  providerId: anthropic\n  modelId: claude-3-7-sonnet\n  reasoningEffort: high/);
  assert.doesNotMatch(text, /rt=/);
  assert.ok(text.includes(longInstructions));
  assert.ok(text.includes(longContract));

  const inherited = formatInspectAgent({
    agent: { ...agent, runtimeDefaults: null },
    defaultOwner: null,
    currentAgentId: null,
  });
  assert.match(inherited, /^agent_custom  Custom Specialist  active  rw\/full\n/);
  assert.match(inherited, /Runtime defaults: inherit\n  runtimeId: inherit\n  profileId: -\n  providerId: -\n  modelId: -\n  reasoningEffort: -/);

  const archived = formatInspectAgent({
    agent: { ...agent, status: "archived" as const, workspaceMode: "read_only" as const, accessCeiling: "ask" as const, runtimeDefaults: null },
  });
  assert.match(archived, /^agent_custom  Custom Specialist  archived  ro\/ask\n/);
});

test("parseRenameTaskInput requires a string title and a valid label", () => {
  assert.deepEqual(parseRenameTaskInput({ title: "  Hello  ", label: "feat" }), { title: "  Hello  ", label: "feat" });
  assert.throws(() => parseRenameTaskInput({}), /title required/);
  assert.throws(() => parseRenameTaskInput(null), /title required/);
  assert.throws(() => parseRenameTaskInput({ title: 12, label: "feat" }), /title required/);
  assert.throws(() => parseRenameTaskInput({ title: "Hello" }), /label required/);
  assert.throws(() => parseRenameTaskInput({ title: "Hello", label: "unknown" }), /label required and must be one of/);
});

test("ToolHost invokes rename_task, rejects bad auth, and ignores a closed session", async () => {
  const calls: Array<{ title: string; label: string }> = [];
  const session = await openAgentToolSession({
    context,
    tools: [renameTaskTool(async (input) => {
      calls.push(input);
      return `Renamed to ${input.title.trim()}`;
    })],
  });
  try {
    assert.equal(await session.invoke("rename_task", { title: "  Sidebar buttons  ", label: "feat" }), "Renamed to Sidebar buttons");
    const allowed = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "rename_task", arguments: { title: "Via HTTP", label: "bug" } }),
    });
    assert.equal(allowed.status, 200);
    assert.equal(await allowed.text(), "Renamed to Via HTTP");
    const denied = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: "Bearer wrong", "content-type": "application/json" },
      body: JSON.stringify({ name: "rename_task", arguments: { title: "Nope", label: "idea" } }),
    });
    assert.equal(denied.status, 404);
    const missing = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "rename_task", arguments: {} }),
    });
    assert.equal(missing.status, 400);
    assert.match(await missing.text(), /title required/);
    const missingLabel = await fetch(`http://127.0.0.1:${session.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "rename_task", arguments: { title: "No label" } }),
    });
    assert.equal(missingLabel.status, 400);
    assert.match(await missingLabel.text(), /label required/);
    assert.deepEqual(calls, [
      { title: "  Sidebar buttons  ", label: "feat" },
      { title: "Via HTTP", label: "bug" },
    ]);
  } finally {
    await session.close();
  }
  await assert.rejects(session.invoke("rename_task", { title: "Too late", label: "docs" }), /no longer active/);
});

test("ToolHost replays the same toolCallId and optional once policy", async () => {
  let calls = 0;
  const session = await openAgentToolSession({
    context,
    tools: [
      renameTaskTool(async (input) => {
        calls += 1;
        return `Renamed to ${input.title.trim()}-${calls}`;
      }),
      stubTool({
        name: "once_tool",
        policy: { risk: "low", approval: "auto", once: true },
        parse: () => ({}),
        execute: async () => {
          calls += 1;
          return `once-${calls}`;
        },
      }),
    ],
  });
  try {
    assert.equal(await session.invoke("rename_task", { title: "A", label: "chore" }, "call-1"), "Renamed to A-1");
    assert.equal(await session.invoke("rename_task", { title: "B", label: "chore" }, "call-1"), "Renamed to A-1");
    assert.equal(await session.invoke("rename_task", { title: "C", label: "chore" }, "call-2"), "Renamed to C-2");
    assert.equal(await session.invoke("once_tool", {}), "once-3");
    assert.equal(await session.invoke("once_tool", {}), "once-3");
  } finally {
    await session.close();
  }
});

test("ToolHost aborts in-flight invokes when session.abort() matches", async (t) => {
  let releaseExecution!: () => void;
  const executionBlocked = new Promise<void>((resolve) => { releaseExecution = resolve; });
  t.after(() => releaseExecution());
  let finishExecution!: () => void;
  const executionStarted = new Promise<void>((resolve) => {
    finishExecution = resolve;
  });
  const session = await openAgentToolSession({
    context,
    tools: [
      stubTool({
        name: "slow_tool",
        policy: { risk: "low", approval: "auto" },
        parse: () => ({}),
        execute: async () => {
          finishExecution();
          await executionBlocked;
          return "done";
        },
      }),
    ],
  });
  try {
    const invokePromise = assert.rejects(session.invoke("slow_tool", {}, "call-slow"), /Tool call aborted/);
    await executionStarted;
    const aborted = session.abort("call-slow");
    assert.equal(aborted, true);
    await invokePromise;
  } finally {
    await session.close();
  }
});

test("ToolHost.abort requires toolCallId and does not abort other in-flight invokes", async (t) => {
  let releaseExecution!: () => void;
  const executionBlocked = new Promise<void>((resolve) => { releaseExecution = resolve; });
  t.after(() => releaseExecution());
  let finishSlow1!: () => void;
  const slow1Started = new Promise<void>((resolve) => {
    finishSlow1 = resolve;
  });
  let finishSlow2!: () => void;
  const slow2Started = new Promise<void>((resolve) => {
    finishSlow2 = resolve;
  });
  let finishSlowNoId!: () => void;
  const slowNoIdStarted = new Promise<void>((resolve) => {
    finishSlowNoId = resolve;
  });

  const session = await openAgentToolSession({
    context,
    tools: [
      stubTool({
        name: "slow_tool",
        policy: { risk: "low", approval: "auto" },
        parse: (args: unknown) => args as { id: string },
        execute: async (args) => {
          const parsed = args as { id: string };
          if (parsed.id === "1") finishSlow1();
          if (parsed.id === "2") finishSlow2();
          if (parsed.id === "noid") finishSlowNoId();
          await executionBlocked;
          return `done-${parsed.id}`;
        },
      }),
    ],
  });

  let p2: Promise<string> | undefined;
  let pNoId: Promise<string> | undefined;
  try {
    const p1 = session.invoke("slow_tool", { id: "1" }, "call-1");
    p2 = session.invoke("slow_tool", { id: "2" }, "call-2");
    pNoId = session.invoke("slow_tool", { id: "noid" });

    await Promise.all([slow1Started, slow2Started, slowNoIdStarted]);

    // Calling abort with empty string returns false and does not cancel any in-flight invoke
    assert.equal(session.abort(""), false);

    let p2Settled = false;
    let pNoIdSettled = false;
    p2.then(() => { p2Settled = true; }, () => { p2Settled = true; });
    pNoId.then(() => { pNoIdSettled = true; }, () => { pNoIdSettled = true; });

    // Abort call-1 only
    const aborted = session.abort("call-1");
    assert.equal(aborted, true);
    await assert.rejects(p1, /Tool call aborted/);

    // Give a tick to verify p2 and pNoId did not abort
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(p2Settled, false);
    assert.equal(pNoIdSettled, false);
  } finally {
    const p2Rejects = p2 ? assert.rejects(p2, /Tool call aborted/) : Promise.resolve();
    const pNoIdRejects = pNoId ? assert.rejects(pNoId, /Tool call aborted/) : Promise.resolve();
    await session.close();
    await p2Rejects;
    await pNoIdRejects;
  }
});

test("ToolHost.close() aborts in-flight invokes", async (t) => {
  let releaseExecution!: () => void;
  const executionBlocked = new Promise<void>((resolve) => { releaseExecution = resolve; });
  t.after(() => releaseExecution());
  let finishExecution!: () => void;
  const executionStarted = new Promise<void>((resolve) => {
    finishExecution = resolve;
  });
  const session = await openAgentToolSession({
    context,
    tools: [
      stubTool({
        name: "slow_tool",
        policy: { risk: "low", approval: "auto" },
        parse: () => ({}),
        execute: async () => {
          finishExecution();
          await executionBlocked;
          return "done";
        },
      }),
    ],
  });
  const invokePromise = assert.rejects(session.invoke("slow_tool", {}, "call-slow-2"), /Tool call aborted/);
  await executionStarted;
  await session.close();
  await invokePromise;
});

test("adapters split Codex MCP servers by approval and keep import out of templates", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [
      renameTaskTool(async (input) => input.title),
      stubTool({
        name: "create_agent",
        description: "Create an Agent after human approval.",
        policy: { risk: "high", approval: "human" },
      }),
    ],
  });
  try {
    assert.deepEqual(session.adapters.toolNames, ["rename_task", "create_agent"]);
    assert.deepEqual(session.adapters.mcpServers.map((server) => [server.name, server.approvalMode]), [
      ["ctx_tools", "approve"],
      ["ctx_tools_ask", "review"],
    ]);
    assert.equal(session.adapters.opencodePermissions.rename_task, "allow");
    assert.equal(session.adapters.opencodePermissions.create_agent, undefined);
    const autoMcp = readFileSync(session.adapters.mcpServers[0]?.path ?? "", "utf8");
    const askMcp = readFileSync(session.adapters.mcpServers[1]?.path ?? "", "utf8");
    assert.match(autoMcp, /rename_task/);
    assert.doesNotMatch(autoMcp, /create_agent/);
    assert.match(askMcp, /create_agent/);
    assert.doesNotMatch(askMcp, /rename_task/);
    const opencode = readFileSync(path.join(session.adapters.opencodePluginDir, "tools", "rename_task.js"), "utf8");
    assert.match(opencode, /Projects sidebar/);
    assert.match(opencode, /\/invoke/);
    const pi = readFileSync(session.adapters.piExtensionPath, "utf8");
    assert.match(pi, /^import \{ Type \} from "@earendil-works\/pi-ai";/);
    assert.match(pi, /rename_task/);
    const dsh = readFileSync(session.adapters.dshPatchPath, "utf8");
    assert.match(dsh, /id: ctx-tools/);
    const dshPlugin = readFileSync(path.join(path.dirname(session.adapters.dshPatchPath), "dsh-tools.mjs"), "utf8");
    assert.doesNotMatch(dshPlugin, /@deepseek-ai\/dsh-tools/);
    assert.doesNotMatch(dshPlugin, /\bdefineTool\b/);
    assert.match(dshPlugin, /ctx\.tools\.register\(/);
    assert.match(dshPlugin, /type: "text"/);
  } finally {
    await session.close();
  }
});

for (const runtimeId of ["codex", "pi", "omp", "opencode", "dsh"] satisfies RuntimeId[]) {
  test(`${runtimeId} tool sessions prepare only their adapter and retain the approval boundary`, async () => {
    let executions = 0;
    const session = await openAgentToolSession({
      context,
      runtimeId,
      tools: [
        stubTool({ name: "auto_tool", policy: { risk: "low", approval: "auto" } }),
        stubTool({ name: "human_tool", policy: { risk: "high", approval: "human" }, execute: async () => {
          executions++;
          return "changed";
        } }),
      ],
      approve: async () => false,
    });
    try {
      const files = readdirSync(path.dirname(session.adapters.piExtensionPath), { recursive: true })
        .map(String).filter((name) => name !== "opencode" && name !== path.join("opencode", "tools")).sort();
      const expected = runtimeId === "codex" ? ["mcp-ctx_tools.mjs", "mcp-ctx_tools_ask.mjs"]
        : runtimeId === "opencode" ? ["opencode/tools/auto_tool.js", "opencode/tools/human_tool.js"]
        : runtimeId === "dsh" ? ["dsh-tools.mjs", "dsh-tools.patch.yml"] : ["pi-tools.ts"];
      assert.deepEqual(files, expected);
      assert.equal(await session.invoke("auto_tool", { title: "auto" }), "ok");
      await assert.rejects(session.invoke("human_tool", { title: "human" }), /requires human approval/);
      assert.equal(executions, 0);
      if (runtimeId === "codex") {
        assert.deepEqual(session.adapters.mcpServers.map((server) => server.approvalMode), ["approve", "review"]);
      }
    } finally { await session.close(); }
  });
}

test("Pi adapters emit valid parameters for tools with no inputs", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [inspectFloorTool(async () => "floor")],
  });
  try {
    const pi = readFileSync(session.adapters.piExtensionPath, "utf8");
    assert.match(pi, /name: "inspect_floor"/);
    assert.match(pi, /parameters: Type\.Object\(\{\}\)/);
    assert.doesNotMatch(pi, /parameters: Type\.Object\(\{\s*,/);
  } finally {
    await session.close();
  }
});

test("ToolHost enforces authorize callback for all tools including auto-approved", async () => {
  let executed = 0;
  const autoTool = stubTool({
    name: "auto_action",
    policy: { risk: "low", approval: "auto" },
    parse: () => ({}),
    execute: async () => {
      executed += 1;
      return "done";
    },
  });
  let allowed = false;
  const session = await openAgentToolSession({
    context,
    tools: [autoTool],
    authorize: (name) => allowed ? { allowed: true } : { allowed: false, reason: `Tool ${name} is blocked by policy.` },
  });
  try {
    await assert.rejects(session.invoke("auto_action", {}), /Tool auto_action is blocked by policy/);
    assert.equal(executed, 0);
    allowed = true;
    assert.equal(await session.invoke("auto_action", {}), "done");
    assert.equal(executed, 1);
  } finally {
    await session.close();
  }
});

test("human-approval tools fail closed unless approve returns true", async () => {
  let executed = 0;
  const requests: string[] = [];
  const human = stubTool({
    name: "create_agent",
    policy: { risk: "high", approval: "human" },
    parse: (input) => input,
    execute: async () => {
      executed += 1;
      return "created";
    },
  });
  const blocked = await openAgentToolSession({ context, tools: [human] });
  try {
    await assert.rejects(blocked.invoke("create_agent", { name: "Scout" }), /requires human approval/);
    const denied = await fetch(`http://127.0.0.1:${blocked.loopback.port}/invoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${blocked.loopback.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "create_agent", arguments: { name: "Scout" } }),
    });
    assert.equal(denied.status, 400);
    assert.match(await denied.text(), /requires human approval/);
    assert.equal(executed, 0);
  } finally {
    await blocked.close();
  }

  const allowed = await openAgentToolSession({
    context,
    tools: [human],
    approve: async (request) => {
      requests.push(request.name);
      return request.risk === "high";
    },
  });
  try {
    assert.equal(await allowed.invoke("create_agent", { name: "Scout" }), "created");
    assert.deepEqual(requests, ["create_agent"]);
    assert.equal(executed, 1);
  } finally {
    await allowed.close();
  }
});

test("adapters render boolean and enum parameters", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [stubTool({
      name: "draft_agent",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string", description: "Agent name" },
          mode: { type: "string", enum: ["fast", "careful"], description: "Mode" },
          isolated: { type: "boolean", description: "Isolated worktree" },
        },
        required: ["name"],
      },
    })],
  });
  try {
    const pi = readFileSync(session.adapters.piExtensionPath, "utf8");
    assert.match(pi, /name: Type\.String/);
    assert.match(pi, /mode: Type\.Optional\(Type\.Union/);
    assert.match(pi, /isolated: Type\.Optional\(Type\.Boolean/);
    assert.match(pi, /Type\.Literal\("fast"\)/);
    const opencode = readFileSync(path.join(session.adapters.opencodePluginDir, "tools", "draft_agent.js"), "utf8");
    assert.match(opencode, /"type":"boolean"/);
    assert.match(opencode, /"enum":\["fast","careful"\]/);
  } finally {
    await session.close();
  }
});

test("run-service registers start_task for desk callers too, rejecting only desk targets", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /startTaskTool\(/);
  assert.match(source, /executeStartTask/);
  assert.match(source, /Task must be ready_to_run or needs_attention before starting/);
  // start_task sits beside create_task, outside the desk-exclusion array, so a desk session can start queued tasks.
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.ok(deskExclusionStart >= 0 && deskExclusionEnd > deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /startTaskTool/);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /updateTaskOwnerTool/);
  const toolsStart = source.indexOf("const tools = selectTools([");
  const toolsEnd = source.indexOf("], context);", toolsStart);
  const toolsBlock = source.slice(toolsStart, toolsEnd);
  assert.match(toolsBlock, /createTaskTool\([^)]*\)[\s\S]*updateTaskOwnerTool\([^)]*\)[\s\S]*startTaskTool\(/);
  // Only the target is rejected as a desk, never the caller.
  assert.match(source, /Desk is not a construction task/);
  assert.doesNotMatch(source, /Desk cannot start construction tasks/);
});

test("run-service registers update_task_owner for desk callers too, rejecting only desk targets", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /updateTaskOwnerTool\(/);
  assert.match(source, /executeUpdateTaskOwner/);
  assert.match(source, /canChangeTaskOwner\(task\.status\)/);
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.ok(deskExclusionStart >= 0 && deskExclusionEnd > deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /updateTaskOwnerTool/);
});

test("run-service registers update_task for desk callers too, rejecting only desk targets", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /updateTaskTool\(/);
  assert.match(source, /executeUpdateTask/);
  assert.match(source, /canChangeTaskOwner\(task\.status\)/);
  assert.match(source, /canChangeTaskAccessMode\(task\.status\)/);
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.ok(deskExclusionStart >= 0 && deskExclusionEnd > deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /updateTaskTool/);
});

test("run-service registers abort_tool_call for desk callers too", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /abortToolCallTool\(/);
  assert.match(source, /executeAbortToolCall/);
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.ok(deskExclusionStart >= 0 && deskExclusionEnd > deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /abortToolCallTool/);
  const toolsStart = source.indexOf("const tools = selectTools([");
  const toolsEnd = source.indexOf("], context);", toolsStart);
  const toolsBlock = source.slice(toolsStart, toolsEnd);
  assert.match(toolsBlock, /startTaskTool\([^)]*\)[\s\S]*abortToolCallTool\(/);
});

test("run-service registers delete_task for desk callers too, rejecting only desk targets", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /deleteTaskTool\(/);
  assert.match(source, /executeDeleteTask/);
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.ok(deskExclusionStart >= 0 && deskExclusionEnd > deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /deleteTaskTool/);
});

test("run-service registers accept_task for desk callers too, rejecting only desk targets", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /acceptTaskTool\(/);
  assert.match(source, /executeAcceptTask/);
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.ok(deskExclusionStart >= 0 && deskExclusionEnd > deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /acceptTaskTool/);
});

test("run-service registers create_project and returns repoId and path", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  assert.match(source, /createProjectTool\(/);
  assert.match(source, /executeCreateProject/);
  assert.match(source, /projectService\.createProject\(\{/);
  assert.match(source, /Created project \$\{preflight\.name\} \(\$\{preflight\.repoId\}\) at \$\{preflight\.repoRoot\}/);
  // Desk callers can create projects; only Context tools are desk-excluded.
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.ok(deskExclusionStart >= 0 && deskExclusionEnd > deskExclusionStart);
  assert.doesNotMatch(source.slice(deskExclusionStart, deskExclusionEnd), /createProjectTool/);
});

test("task status machine stays closed: todo is ready_to_run, no new status or floor band", () => {
  const ipcSource = readFileSync(path.join(process.cwd(), "desktop", "shared", "ipc.ts"), "utf8");
  const statusType = ipcSource.slice(ipcSource.indexOf("export type TaskStatus"), ipcSource.indexOf("export type TaskFloorBand"));
  assert.doesNotMatch(statusType, /todo/);
  assert.match(statusType, /"ready_to_run"/);
  const floorBands = ipcSource.slice(ipcSource.indexOf("export type TaskFloorBand"), ipcSource.indexOf("export function taskFloorBand"));
  assert.match(floorBands, /"queued"/);
  assert.doesNotMatch(floorBands, /todo/);
});

test("Pi create_task schema keeps runtime fields optional", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [createTaskTool(async (input) => input.title)],
  });
  try {
    const pi = readFileSync(session.adapters.piExtensionPath, "utf8");
    assert.match(pi, /title: Type\.String/);
    assert.match(pi, /runtimeId: Type\.Optional\(/);
    assert.match(pi, /providerId: Type\.Optional\(/);
    assert.match(pi, /modelId: Type\.Optional\(/);
    assert.doesNotMatch(pi, /runtimeId: Type\.Union/);
  } finally {
    await session.close();
  }
});

test("Pi assign_agent_work schema keeps runtime fields optional", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [assignAgentWorkTool(async (input) => input.agentId)],
  });
  try {
    const pi = readFileSync(session.adapters.piExtensionPath, "utf8");
    assert.match(pi, /agentId: Type\.String/);
    assert.match(pi, /goal: Type\.String/);
    assert.match(pi, /runtimeId: Type\.Optional\(/);
    assert.match(pi, /providerId: Type\.Optional\(/);
    assert.match(pi, /modelId: Type\.Optional\(/);
    assert.doesNotMatch(pi, /runtimeId: Type\.Union/);
  } finally {
    await session.close();
  }
});

test("generated runtime plugin templates do not embed static import declarations", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop/main/agent-tool-adapters.ts"), "utf8");
  assert.doesNotMatch(source, /return `[ \t\n]*import\s/);
});

test("runtimeGate allow stays off ctx_tools_ask and in OpenCode allow", async () => {
  const session = await openAgentToolSession({
    context,
    tools: [
      protectCandidateTool(async (input) => input.candidateId),
      verifyClaimTool(async (input) => input.claimId),
      stubTool({
        name: "unspecified_human_tool",
        policy: { risk: "high", approval: "human" },
      }),
    ],
  });
  try {
    assert.deepEqual(session.adapters.mcpServers.map((server) => [server.name, server.approvalMode]), [
      ["ctx_tools", "approve"],
      ["ctx_tools_ask", "review"],
    ]);
    assert.equal(session.adapters.opencodePermissions.protect_candidate, "allow");
    assert.equal(session.adapters.opencodePermissions.verify_claim, "allow");
    assert.equal(session.adapters.opencodePermissions.unspecified_human_tool, undefined);

    const autoMcp = readFileSync(session.adapters.mcpServers[0]?.path ?? "", "utf8");
    const askMcp = readFileSync(session.adapters.mcpServers[1]?.path ?? "", "utf8");

    assert.match(autoMcp, /protect_candidate/);
    assert.match(autoMcp, /verify_claim/);
    assert.doesNotMatch(autoMcp, /unspecified_human_tool/);

    assert.match(askMcp, /unspecified_human_tool/);
    assert.doesNotMatch(askMcp, /protect_candidate/);
    assert.doesNotMatch(askMcp, /verify_claim/);
  } finally {
    await session.close();
  }
});

test("human-approval Context tools fail closed without Allow once, full/auto cannot bypass", async () => {
  let approved = false;
  const session = await openAgentToolSession({
    context,
    tools: [
      protectCandidateTool(async (input) => `protected:${input.candidateId}`),
      verifyClaimTool(async (input) => `verified:${input.claimId}`),
    ],
    approve: async () => approved,
  });
  try {
    await assert.rejects(
      session.invoke("protect_candidate", { candidateId: "cand_1" }),
      /protect_candidate requires human approval/,
    );
    await assert.rejects(
      session.invoke("verify_claim", { claimId: "claim_1" }),
      /verify_claim requires human approval/,
    );

    approved = true;
    assert.equal(
      await session.invoke("protect_candidate", { candidateId: "cand_1" }),
      "protected:cand_1",
    );
    assert.equal(
      await session.invoke("verify_claim", { claimId: "claim_1" }),
      "verified:claim_1",
    );
  } finally {
    await session.close();
  }
});

test("selectTools hides Context tools from side chats and squad members", () => {
  const tools = [
    listContextTool(async () => "context"),
    listCandidatesTool(async () => "candidates"),
    protectCandidateTool(async () => "protected"),
    useCandidateForTaskTool(async () => "used"),
    ignoreCandidateTool(async () => "ignored"),
    verifyClaimTool(async () => "verified"),
    saveClaimTool(async () => "saved"),
    deleteClaimTool(async () => "deleted"),
  ];
  assert.equal(selectTools(tools, context).length, 8);
  assert.deepEqual(selectTools(tools, { ...context, lane: "side" }), []);
  assert.deepEqual(selectTools(tools, { ...context, lane: "member" }), []);
});

test("desk callers cannot see Context tools in run-service", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop", "main", "run-service.ts"), "utf8");
  const deskExclusionStart = source.indexOf("...(desk ? [] : [");
  const deskExclusionEnd = source.indexOf("]),", deskExclusionStart);
  assert.ok(deskExclusionStart >= 0 && deskExclusionEnd > deskExclusionStart);
  const deskExclusionBlock = source.slice(deskExclusionStart, deskExclusionEnd);
  assert.match(deskExclusionBlock, /listContextTool/);
  assert.match(deskExclusionBlock, /listCandidatesTool/);
  assert.match(deskExclusionBlock, /protectCandidateTool/);
  assert.match(deskExclusionBlock, /useCandidateForTaskTool/);
  assert.match(deskExclusionBlock, /ignoreCandidateTool/);
  assert.match(deskExclusionBlock, /verifyClaimTool/);
  assert.match(deskExclusionBlock, /saveClaimTool/);
  assert.match(deskExclusionBlock, /deleteClaimTool/);
});

test("Context tool parsers validate required fields and normalize inputs", () => {
  assert.deepEqual(parseListContextInput({ query: "core" }), { query: "core" });
  assert.deepEqual(parseListContextInput({}), { query: null });

  assert.deepEqual(parseListCandidatesInput({ query: "llm", decision: "pending" }), { query: "llm", decision: "pending" });

  assert.deepEqual(parseProtectCandidateInput({ candidateId: "cand_1" }), { candidateId: "cand_1" });
  assert.throws(() => parseProtectCandidateInput({}), /candidateId required/);

  assert.deepEqual(parseUseCandidateForTaskInput({ candidateId: "cand_2" }), { candidateId: "cand_2" });
  assert.throws(() => parseUseCandidateForTaskInput({}), /candidateId required/);

  assert.deepEqual(parseIgnoreCandidateInput({ candidateId: "cand_3" }), { candidateId: "cand_3" });
  assert.throws(() => parseIgnoreCandidateInput({}), /candidateId required/);

  assert.deepEqual(parseVerifyClaimInput({ claimId: "claim_1" }), { claimId: "claim_1" });
  assert.throws(() => parseVerifyClaimInput({}), /claimId required/);

  assert.deepEqual(parseDeleteClaimInput({ claimId: "claim_1" }), { claimId: "claim_1" });
  assert.throws(() => parseDeleteClaimInput({}), /claimId required/);

  const saveInput = parseSaveClaimInput({
    id: "product.deterministic-core",
    claim: "No LLM in core",
    type: "decision",
    lifecycle: "active",
    policy: "blocking",
    why: "Determinism",
    owner: "Core Team",
    anchors: "src/core.ts, docs/adr/0001.md",
    edges: "depends_on:repo.identity",
    tags: "core, deterministic",
  });
  assert.equal(saveInput.id, "product.deterministic-core");
  assert.equal(saveInput.claim, "No LLM in core");
  assert.equal(saveInput.type, "decision");
  assert.equal(saveInput.policy, "blocking");
  assert.equal(saveInput.why, "Determinism");
  assert.equal(saveInput.owner, "Core Team");
  assert.throws(() => parseSaveClaimInput({ id: "foo" }), /claim required/);
  assert.throws(() => parseSaveClaimInput({ claim: "bar" }), /id required/);
});

test("formatContextList and formatCandidateList render compact scannable rows", () => {
  const contextOutput = formatContextList({
    repoId: "repo_1",
    repoRoot: "/repo",
    status: "clean",
    summary: "Graph is clean",
    nodes: [{
      id: "product.deterministic-core",
      type: "decision",
      lifecycle: "active",
      policy: "blocking",
      claim: "The ctx core must not call an LLM.",
      why: "Validity",
      owner: "Core",
      anchors: [],
      edges: [],
      tags: [],
      health: "clean",
      causes: [],
      filePath: ".ctx/claims/product.deterministic-core.json",
      fileHash: "sha256:123",
    }],
    edges: [],
    diagnostics: [],
    counts: { total: 1, active: 1, impacted: 0, blockingImpacted: 0 },
    loadedAt: "2026-08-26T00:00:00.000Z",
  });
  assert.match(contextOutput, /Context claims \(1 active, 0 impacted\):/);
  assert.match(contextOutput, /product\.deterministic-core/);

  const candidateOutput = formatCandidateList([{
    id: "cand_1",
    repoId: "repo_1",
    taskId: "task_1",
    claim: "The core must remain deterministic.",
    risk: "high",
    evidence: {
      path: "docs/adr/0001.md",
      lineStart: 1,
      lineEnd: 5,
      quote: "core must be deterministic",
      fileSha256: "abc",
    },
    inventoryHash: "inv_1",
    inventorySources: [],
    decision: "pending",
    origin: "imported",
    acceptedClaimId: null,
    createdAt: "2026-08-26T00:00:00.000Z",
    updatedAt: "2026-08-26T00:00:00.000Z",
  }]);
  assert.match(candidateOutput, /Candidates \(1 shown, 1 total\):/);
  assert.match(candidateOutput, /cand_1 \[pending\]: The core must remain deterministic/);
});
