import {
  isTaskLabel,
  TASK_LABELS,
  taskFloorBand,
  taskRosterOwner,
  type AgentDefinition,
  type AgentEditableFields,
  type AgentRunStatus,
  type AgentSquad,
  type AgentWorkspaceMode,
  type CandidateRecord,
  type ContextAnchorDraft,
  type ContextClaimDraft,
  type ContextClaimLifecycle,
  type ContextClaimPolicy,
  type ContextClaimType,
  type ContextEdgeDraft,
  type ProjectContextSnapshot,
  type RosterOwner,
  type RuntimeId,
  type RuntimeTarget,
  type SquadEditableFields,
  type TaskAccessMode,
  type TaskFloorBand,
  type TaskLabel,
  type TaskPlacement,
  type TaskRecord,
  type UpdateAgentInput,
  type UsageBalance,
  type UsageConsumption,
  type UsageProfileSnapshot,
  type UsageProviderId,
  type UsageProviderSnapshot,
  type UsageSnapshot,
  type UsageWindow,
} from "../shared/ipc.js";
import { CHECK_LOG_READ_DEFAULT_LINES, CHECK_LOG_READ_MAX_LINES } from "../shared/check-log.js";
import type { ToolContext, ToolDefinition, ToolInputProperty } from "./agent-tools.js";

export const LIST_CONTEXT_NAME = "list_context";
export const LIST_CONTEXT_DESCRIPTION = "List accepted Context claims, statuses, and validation diagnostics for this task worktree.";

export const LIST_CANDIDATES_NAME = "list_candidates";
export const LIST_CANDIDATES_DESCRIPTION = "List discovered context candidates for this task.";

export const PROTECT_CANDIDATE_NAME = "protect_candidate";
export const PROTECT_CANDIDATE_DESCRIPTION = "Accept a pending candidate as a permanent project Context claim. Requires human approval.";

export const USE_CANDIDATE_FOR_TASK_NAME = "use_candidate_for_task";
export const USE_CANDIDATE_FOR_TASK_DESCRIPTION = "Adopt a candidate for this task only without adding it to permanent project Context. Requires human approval.";

export const IGNORE_CANDIDATE_NAME = "ignore_candidate";
export const IGNORE_CANDIDATE_DESCRIPTION = "Ignore a candidate so it is not added to Context or this task. Requires human approval.";

export const VERIFY_CLAIM_NAME = "verify_claim";
export const VERIFY_CLAIM_DESCRIPTION = "Verify a Context claim in this task's worktree to resolve impacts. Requires human approval.";

export const SAVE_CLAIM_NAME = "save_claim";
export const SAVE_CLAIM_DESCRIPTION = "Create or update a Context claim in this task's worktree. Requires human approval.";

export const DELETE_CLAIM_NAME = "delete_claim";
export const DELETE_CLAIM_DESCRIPTION = "Delete a Context claim from this task's worktree. Requires human approval.";

export const RENAME_TASK_NAME = "rename_task";
export const RENAME_TASK_DESCRIPTION = "Rename this ctx task with a required classification label (feat/bug/idea/docs/chore) so the Projects sidebar shows a short name. After the first title, only rename if the overall conversation has shifted — consider every turn, not just the latest follow-up.";

/** True while the sidebar title is still the original first user message. */
export function taskTitleNeedsRename(task: { title: string; initialMessage?: string }): boolean {
  return task.title.trim() === (task.initialMessage ?? task.title).trim();
}

export const SHOW_IMAGE_NAME = "show_image";
export const SHOW_IMAGE_DESCRIPTION = "Show an image file inline in this ctx task conversation. Use it for screenshots, diagrams, or generated visuals the human should see — image file paths pasted into chat text are not rendered.";

export const SHOW_TEXT_NAME = "show_text";
export const SHOW_TEXT_DESCRIPTION = "Show a text file inline in this ctx task conversation. Use it for notes, logs, configs, or other worktree text the human should see — file paths pasted into chat text are not rendered.";

export const READ_CHECK_LOG_NAME = "read_check_log";
export const READ_CHECK_LOG_DESCRIPTION = "Read the latest acceptance-check log for this task by line number. Use it when check output in chat was truncated. Lines are 1-based.";

export const CREATE_AGENT_NAME = "create_agent";
export const CREATE_AGENT_DESCRIPTION = "Create a personal Agent. Same fields as the Agent Manager Create Agent form, including optional runtime/profile/provider/model/reasoning defaults. Adds it to the Agent team; does not start a run or change the default Agent.";

export const UPDATE_AGENT_NAME = "update_agent";
export const UPDATE_AGENT_DESCRIPTION = "Update a personal Agent. Same fields as the Agent Manager Save Agent form, including optional runtime/profile/provider/model/reasoning defaults. id is required; only send fields you want to change. Does not start a run, change the default Agent, or rewrite this task's snapshot.";

export const CREATE_SQUAD_NAME = "create_squad";
export const CREATE_SQUAD_DESCRIPTION = "Create a personal Agent squad. Same fields as the Agent Manager New Squad form: name, description, icon, color, leaderAgentId, and memberAgentIds. Adds it to the roster; does not start a run or change the default owner. Members must be existing Agent ids and include the leader.";

export const ASSIGN_SQUAD_MEMBER_NAME = "assign_squad_member";
export const ASSIGN_SQUAD_MEMBER_DESCRIPTION = "Assign a squad member on this same task. On an Agent-owned task, assigning any roster Agent pulls them into an ad-hoc team on the fly — no preconfigured squad needed; use list_agents to discover who exists. Read-only members start immediately in parallel. Writable members start after this turn and run one at a time. They return an inspectable artifact and do not take ownership. Only the squad leader may call this.";

export const STEER_SQUAD_MEMBER_NAME = "steer_squad_member";
export const STEER_SQUAD_MEMBER_DESCRIPTION = "Interrupt a currently running squad member on this task with a steering message. Use it when the member is stuck, off course, or needs immediate course correction. Leaves the assignment running. Only the squad leader may call this.";

export const RESUME_SQUAD_MEMBER_NAME = "resume_squad_member";
export const RESUME_SQUAD_MEMBER_DESCRIPTION = "Resume an ended squad member conversation on this task. Continues the same runtime session instead of starting a fresh assignment. Use it when the member already ran and you want them to keep going. Only the squad leader may call this.";

export const ASSIGN_SQUAD_MEMBER_GOAL_MAX = 2000;
export const RESUME_SQUAD_MEMBER_MESSAGE_MAX = 2000;

export const CREATE_TASK_NAME = "create_task";
export const CREATE_TASK_DESCRIPTION = "Create a ctx task. Same fields as the human New Task composer: title, owner, accessMode, placement, and optional runtime. Uses the current repo. Adds it to the sidebar; starts the first run unless autostart is false, in which case it stays queued. Does not change this task.";

export const UPDATE_TASK_NAME = "update_task";
export const UPDATE_TASK_DESCRIPTION = "Update a queued ctx task in this project before start. taskId is required; only send fields you want to change (title, message, ownerType, ownerId, accessMode, runtimeId, profileId, providerId, modelId, reasoningEffort, inheritRuntime). Does not start a run or change the current task.";

export const UPDATE_TASK_OWNER_NAME = "update_task_owner";
export const UPDATE_TASK_OWNER_DESCRIPTION = "Update the owner of a queued ctx task in this project. Use it before start_task to reassign a ready_to_run Todo to a different Agent or Squad. taskId and ownerId are required. Does not change this task.";

export const START_TASK_NAME = "start_task";
export const START_TASK_DESCRIPTION = "Start a queued ctx task in this project from the board. Use it for tasks created with autostart false, or any ready_to_run task that never started. taskId comes from list_tasks or inspect_floor. Does not change this task.";

export const DELETE_TASK_NAME = "delete_task";
export const DELETE_TASK_DESCRIPTION = "Delete an unstarted queued (ready_to_run) Todo task from this project and clean up its worktree. taskId is required. Does not change this task.";

export const ABORT_TOOL_CALL_NAME = "abort_tool_call";
export const ABORT_TOOL_CALL_DESCRIPTION = "Force-end a stuck running tool call. taskId defaults to the current task or can name another task in the same project. Optionally specify callId or runId. It does not stop the task.";

export const LIST_AGENTS_NAME = "list_agents";
export const LIST_AGENTS_DESCRIPTION = "List personal Agents as compact id/name/access rows. Active only by default; omits instructions and contracts. Use before update_agent if you need an id.";

export const INSPECT_AGENT_NAME = "inspect_agent";
export const INSPECT_AGENT_DESCRIPTION = "Inspect one personal Agent by id. Returns name, description, instructions, outputContract, workspace/access, and runtime/model defaults. Does not start a run or change the default Agent.";

export const LIST_SQUADS_NAME = "list_squads";
export const LIST_SQUADS_DESCRIPTION = "List personal squads as compact id/name/leader/member rows. Active only by default; omits descriptions. Does not start a run or change the default owner.";

export const LIST_TASKS_NAME = "list_tasks";
export const LIST_TASKS_DESCRIPTION = "List tasks in this project as compact id/status/owner/title rows. Open tasks only by default; omits worktrees, snapshots, and transcripts.";

export const INSPECT_USAGE_NAME = "inspect_usage";
export const INSPECT_USAGE_DESCRIPTION = "Read the current Usage panel snapshot as compact provider rows. Same data as inspectUsage. Experimental sources off by default. Never returns credentials.";

export const INSPECT_FLOOR_NAME = "inspect_floor";
export const INSPECT_FLOOR_DESCRIPTION = "Count open tasks in this project by board band: delivery, unblock, repair, running, queued. Same bands as taskFloorBand. Use list_tasks to find ids.";

export const INSPECT_TASK_NAME = "inspect_task";
export const INSPECT_TASK_DESCRIPTION = "Inspect one task in this project as a compact id/status/owner/title/band/live/age/main-run row. Omits transcripts, worktrees, and prompts.";

export const LIST_TOOL_LIMIT_DEFAULT = 20;
export const LIST_TOOL_LIMIT_MAX = 40;
export const LIST_TOOL_QUERY_MAX = 80;
export const LIST_TOOL_NAME_MAX = 40;
export const LIST_TOOL_TITLE_MAX = 72;

export interface AssignSquadMemberInput {
  agentId: string;
  goal: string;
  successCriteria: string[];
  /** Present when parse truncated `goal`; not persisted. */
  goalTruncatedFrom?: number;
}

export interface SteerSquadMemberInput {
  agentId: string;
  message: string;
}

export interface ResumeSquadMemberInput {
  agentId: string;
  message: string;
  /** Present when parse truncated `message`; not persisted. */
  messageTruncatedFrom?: number;
}

export interface CreateTaskToolInput {
  title: string;
  accessMode: TaskAccessMode;
  owner: RosterOwner | null;
  placement: TaskPlacement;
  runtimeTarget: RuntimeTarget | null;
  /** True starts the first run immediately; false leaves the task queued on the board. */
  autostart: boolean;
}

export interface UpdateTaskOwnerToolInput {
  taskId: string;
  owner: RosterOwner;
}

export interface UpdateTaskToolInput {
  taskId: string;
  title?: string;
  message?: string;
  owner?: RosterOwner;
  accessMode?: TaskAccessMode;
  runtimeTarget?: RuntimeTarget;
  inheritRuntime?: boolean;
}

export interface StartTaskToolInput {
  taskId: string;
}

export interface AbortToolCallToolInput {
  taskId?: string | undefined;
  runId?: string | undefined;
  callId?: string | undefined;
}

const WORKSPACE_MODES: AgentWorkspaceMode[] = ["read_only", "read_write"];
const ACCESS_CEILINGS: TaskAccessMode[] = ["ask", "auto", "full"];
const USAGE_PROVIDER_IDS: UsageProviderId[] = ["codex", "claude", "grok", "kimi", "deepseek", "opencode", "gemini", "cursor"];
const USAGE_TOOL_MESSAGE_MAX = 80;
const OWNER_TYPES: RosterOwner["type"][] = ["agent", "squad"];
const PLACEMENTS: TaskPlacement[] = ["isolated", "primary"];
const AGENT_ICONS = ["sparkles", "hammer", "search", "check"];
const RUNTIME_IDS: RuntimeId[] = ["opencode", "codex", "pi", "omp", "dsh"];
const AGENT_EDITABLE_PROPERTIES: Record<string, ToolInputProperty> = {
  name: { type: "string", description: "Agent name, max 80 chars." },
  description: { type: "string", description: "Short description, max 600 chars." },
  instructions: { type: "string", description: "Instructions, max 12000 chars." },
  outputContract: { type: "string", description: "Output contract, max 4000 chars." },
  icon: { type: "string", enum: AGENT_ICONS, description: "Roster icon name." },
  color: { type: "string", description: "Six-digit hex color, for example #5b6ee1." },
  workspaceMode: { type: "string", enum: WORKSPACE_MODES, description: "read_write or read_only." },
  accessCeiling: { type: "string", enum: ACCESS_CEILINGS, description: "ask, auto, or full." },
  runtimeId: { type: "string", enum: RUNTIME_IDS, description: "Runtime default: opencode, codex, pi, omp, or dsh. Omit to leave unset." },
  profileId: { type: "string", description: "Runtime profile id, for example a Codex profile. Omit to leave unset." },
  providerId: { type: "string", description: "Model provider id, for example openai or anthropic. Required for OpenCode, Pi, and Oh My Pi models." },
  modelId: { type: "string", description: "Model id, for example gpt-5. Requires runtimeId." },
  reasoningEffort: { type: "string", description: "Reasoning or thinking level, for example xhigh or high. Omit to leave unset." },
};

export type UpdateAgentToolInput = {
  id: string;
} & Partial<AgentEditableFields>;

export interface ListFilterInput {
  query: string | null;
  includeHidden: boolean;
  limit: number;
}

export interface InspectUsageToolInput {
  includeExperimental: boolean;
  providerId: UsageProviderId | null;
}

export interface InspectTaskToolInput {
  taskId: string;
}

export interface InspectAgentToolInput {
  agentId: string;
}

export type ListableAgent = Pick<AgentDefinition, "id" | "name" | "description" | "status" | "workspaceMode" | "accessCeiling" | "runtimeDefaults">;
export type ListableSquad = Pick<AgentSquad, "id" | "name" | "description" | "status" | "leaderAgentId" | "memberAgentIds">;
export type ListableTask = Pick<TaskRecord, "id" | "repoId" | "title" | "status" | "ownerAgentId" | "owner" | "createdAt"> &
  Partial<Pick<TaskRecord, "updatedAt" | "statusChangedAt">>;

/**
 * Application commands that Agent tools may call.
 *
 * Registered now:
 * - RenameTask — low risk, main lane, auto-approved
 * - ShowImage — low risk, main lane, auto-approved, worktree images only
 * - ShowText — low risk, main lane, auto-approved, worktree text files only
 * - ReadCheckLog — low risk, main lane, auto-approved, this task's check log only
 * - CreateAgent — same as human Create Agent; adds a teammate to the roster
 * - UpdateAgent — same as human Save Agent; patches roster fields; does not rewrite this task's snapshot
 * - InspectAgent — full personal Agent contract and runtime defaults by id
 * - ListAgents / ListSquads / ListTasks — compact read-only rows, capped, current project for tasks
 * - InspectFloor — open-task counts by taskFloorBand, current project
 * - InspectTask — one current-project task row; no transcripts, worktrees, or prompts
 * - InspectUsage — compact Usage panel snapshot, main lane, no credentials
 * - CreateSquad — same as human Create Squad; composes existing Agents
 * - AssignSquadMember — leader-only, same-task dispatch, queued until this turn ends
 * - CreateTask — same fields as human New Task; current repo; create only
 * - UpdateTaskOwner — update owner of a queued task before starting it
 * - StartTask — start a queued task in this project from the board
 */
export interface RenameTaskToolInput {
  title: string;
  label: TaskLabel;
}

export function renameTaskTool(
  execute: (input: RenameTaskToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: RENAME_TASK_NAME,
    description: RENAME_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string", description: "New task title, max 80 chars." },
        label: {
          type: "string",
          enum: [...TASK_LABELS],
          description: "Category label: feat (feature/enhancement), bug (bug fix), idea (exploration/prototype/proposal), docs (documentation), chore (refactor/deps/maintenance).",
        },
      },
      required: ["title", "label"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseRenameTaskInput,
    execute: (input, context) => execute(input as RenameTaskToolInput, context),
    pi: {
      label: "Rename task",
      promptSnippet: "Rename the ctx task sidebar title with a structured label",
      promptGuidelines: [
        "Use rename_task after you understand the user request. Classify the task with a required label (feat, bug, idea, docs, chore) and keep the title under 80 characters. Name the work, do not paste the first message. If the task already has a short name, only rename when the overall conversation has shifted — original request plus later turns, not just this follow-up.",
      ],
    },
  };
}

export function parseRenameTaskInput(input: unknown): RenameTaskToolInput {
  const obj = input && typeof input === "object" && !Array.isArray(input)
    ? (input as { title?: unknown; label?: unknown })
    : undefined;
  const title = obj?.title;
  if (typeof title !== "string") throw new Error("title required");
  const label = obj?.label;
  if (typeof label !== "string" || !isTaskLabel(label)) {
    throw new Error(`label required and must be one of: ${TASK_LABELS.join(", ")}`);
  }
  return { title, label };
}

export interface ShowImageInput {
  path: string;
  caption: string | null;
}

export interface ReadCheckLogInput {
  startLine: number;
  lineCount: number;
}

export function showImageTool(
  execute: (input: ShowImageInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: SHOW_IMAGE_NAME,
    description: SHOW_IMAGE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", description: "Absolute path to a PNG, JPEG, WebP, or GIF file inside the task worktree." },
        caption: { type: "string", description: "Optional short caption shown under the image." },
      },
      required: ["path"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseShowImageInput,
    execute: (input, context) => execute(input as ShowImageInput, context),
    pi: {
      label: "Show image",
      promptSnippet: "Show an image inline in the task conversation",
      promptGuidelines: [
        "Use show_image when the human should see a screenshot, diagram, or other image file: save it inside the task worktree, then call show_image with its absolute path. Pasting the path into chat text does not render the image.",
      ],
    },
  };
}

export function parseShowImageInput(input: unknown): ShowImageInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { path?: unknown; caption?: unknown }
    : {};
  if (typeof record.path !== "string" || !record.path.trim()) throw new Error("path required");
  if (record.caption !== undefined && record.caption !== null && typeof record.caption !== "string") {
    throw new Error("caption must be text");
  }
  const caption = typeof record.caption === "string" && record.caption.trim()
    ? record.caption.trim().slice(0, 200)
    : null;
  return { path: record.path, caption };
}

export interface ShowTextInput {
  path: string;
  caption: string | null;
}

export function showTextTool(
  execute: (input: ShowTextInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: SHOW_TEXT_NAME,
    description: SHOW_TEXT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", description: "Absolute path to a text file inside the task worktree." },
        caption: { type: "string", description: "Optional short caption shown under the preview." },
      },
      required: ["path"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseShowTextInput,
    execute: (input, context) => execute(input as ShowTextInput, context),
    pi: {
      label: "Show text",
      promptSnippet: "Show a text file inline in the task conversation",
      promptGuidelines: [
        "Use show_text when the human should see a worktree text file: notes, logs, configs, diffs, or generated output. Call it with the file's absolute path. Pasting the path into chat text does not render the file.",
      ],
    },
  };
}

export function parseShowTextInput(input: unknown): ShowTextInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { path?: unknown; caption?: unknown }
    : {};
  if (typeof record.path !== "string" || !record.path.trim()) throw new Error("path required");
  if (record.caption !== undefined && record.caption !== null && typeof record.caption !== "string") {
    throw new Error("caption must be text");
  }
  const caption = typeof record.caption === "string" && record.caption.trim()
    ? record.caption.trim().slice(0, 200)
    : null;
  return { path: record.path, caption };
}

export function readCheckLogTool(
  execute: (input: ReadCheckLogInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: READ_CHECK_LOG_NAME,
    description: READ_CHECK_LOG_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        startLine: { type: "number", description: "1-based first line to return. Defaults to 1." },
        lineCount: { type: "number", description: `Number of lines to return. Defaults to ${CHECK_LOG_READ_DEFAULT_LINES}, max ${CHECK_LOG_READ_MAX_LINES}.` },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseReadCheckLogInput,
    execute: (input, context) => execute(input as ReadCheckLogInput, context),
    pi: {
      label: "Read check log",
      promptSnippet: "Read the original acceptance-check log by line number",
      promptGuidelines: [
        "Use read_check_log to page through the original acceptance check log after a truncated failure. startLine is 1-based. Keep lineCount small.",
      ],
    },
  };
}

export function parseReadCheckLogInput(input: unknown): ReadCheckLogInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { startLine?: unknown; lineCount?: unknown }
    : {};
  return {
    startLine: optionalPositiveInt(record.startLine, "startLine", 1),
    lineCount: optionalPositiveInt(record.lineCount, "lineCount", CHECK_LOG_READ_DEFAULT_LINES, CHECK_LOG_READ_MAX_LINES),
  };
}

export function createAgentTool(
  execute: (input: AgentEditableFields, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: CREATE_AGENT_NAME,
    description: CREATE_AGENT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: AGENT_EDITABLE_PROPERTIES,
      required: ["name", "instructions", "outputContract"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseCreateAgentInput,
    execute: (input, context) => execute(input as AgentEditableFields, context),
    pi: {
      label: "Create Agent",
      promptSnippet: "Create a personal Agent in the team roster",
      promptGuidelines: [
        "Use create_agent to add a teammate to the Agent team, same as the Agent Manager Create Agent form. Optional runtimeId, profileId, providerId, modelId, and reasoningEffort set the Agent's runtime default. It does not start a run or change the default Agent.",
      ],
    },
  };
}

export function parseCreateAgentInput(input: unknown): AgentEditableFields {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.name !== "string") throw new Error("name required");
  if (typeof record.instructions !== "string") throw new Error("instructions required");
  if (typeof record.outputContract !== "string") throw new Error("outputContract required");
  return {
    name: record.name,
    description: typeof record.description === "string" ? record.description : "",
    instructions: record.instructions,
    outputContract: record.outputContract,
    icon: typeof record.icon === "string" ? record.icon : "sparkles",
    color: typeof record.color === "string" ? record.color : "#5b6ee1",
    workspaceMode: typeof record.workspaceMode === "string" ? record.workspaceMode as AgentWorkspaceMode : "read_write",
    accessCeiling: typeof record.accessCeiling === "string" ? record.accessCeiling as TaskAccessMode : "ask",
    runtimeDefaults: parseRuntimeDefaults(record),
  };
}

export function updateAgentTool(
  execute: (input: UpdateAgentToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: UPDATE_AGENT_NAME,
    description: UPDATE_AGENT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "Agent id, for example agent_generalist." },
        ...AGENT_EDITABLE_PROPERTIES,
      },
      required: ["id"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseUpdateAgentInput,
    execute: (input, context) => execute(input as UpdateAgentToolInput, context),
    pi: {
      label: "Update Agent",
      promptSnippet: "Update a personal Agent in the team roster",
      promptGuidelines: [
        "Use update_agent to change an existing Agent's settings, same as the Agent Manager Save Agent form. id is required; use list_agents if you need one. Only send fields you want to change. Optional runtimeId, profileId, providerId, modelId, and reasoningEffort replace the Agent's runtime default. It does not start a run, change the default Agent, or rewrite this task's snapshot.",
      ],
    },
  };
}

export function parseUpdateAgentInput(input: unknown): UpdateAgentToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const id = optionalNullableText(record.id, "id");
  if (!id) throw new Error("id required");
  const patch: UpdateAgentToolInput = { id };
  if (record.name !== undefined) {
    if (typeof record.name !== "string") throw new Error("name must be text");
    patch.name = record.name;
  }
  if (record.description !== undefined) {
    if (typeof record.description !== "string") throw new Error("description must be text");
    patch.description = record.description;
  }
  if (record.instructions !== undefined) {
    if (typeof record.instructions !== "string") throw new Error("instructions must be text");
    patch.instructions = record.instructions;
  }
  if (record.outputContract !== undefined) {
    if (typeof record.outputContract !== "string") throw new Error("outputContract must be text");
    patch.outputContract = record.outputContract;
  }
  if (record.icon !== undefined) {
    if (typeof record.icon !== "string") throw new Error("icon must be text");
    patch.icon = record.icon;
  }
  if (record.color !== undefined) {
    if (typeof record.color !== "string") throw new Error("color must be text");
    patch.color = record.color;
  }
  if (record.workspaceMode !== undefined) {
    const workspaceMode = optionalEnum(record.workspaceMode, WORKSPACE_MODES, "workspaceMode");
    if (!workspaceMode) throw new Error("workspaceMode must be read_only, read_write");
    patch.workspaceMode = workspaceMode;
  }
  if (record.accessCeiling !== undefined) {
    const accessCeiling = optionalEnum(record.accessCeiling, ACCESS_CEILINGS, "accessCeiling");
    if (!accessCeiling) throw new Error("accessCeiling must be ask, auto, full");
    patch.accessCeiling = accessCeiling;
  }
  const runtimeDefaults = parseOptionalRuntimeDefaults(record);
  if (runtimeDefaults !== undefined) patch.runtimeDefaults = runtimeDefaults;
  if (Object.keys(patch).every((key) => key === "id")) throw new Error("at least one field to change");
  return patch;
}

export function applyAgentUpdate(
  current: AgentEditableFields & { id: string },
  patch: UpdateAgentToolInput,
): UpdateAgentInput {
  return {
    id: current.id,
    name: patch.name ?? current.name,
    description: patch.description ?? current.description,
    instructions: patch.instructions ?? current.instructions,
    outputContract: patch.outputContract ?? current.outputContract,
    icon: patch.icon ?? current.icon,
    color: patch.color ?? current.color,
    workspaceMode: patch.workspaceMode ?? current.workspaceMode,
    accessCeiling: patch.accessCeiling ?? current.accessCeiling,
    runtimeDefaults: patch.runtimeDefaults !== undefined ? patch.runtimeDefaults : current.runtimeDefaults,
  };
}

function omittedRuntimeField(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

function parseOptionalRuntimeDefaults(record: Record<string, unknown>): RuntimeTarget | undefined {
  if (
    omittedRuntimeField(record.runtimeId)
    && omittedRuntimeField(record.providerId)
    && omittedRuntimeField(record.modelId)
    && omittedRuntimeField(record.profileId)
    && omittedRuntimeField(record.reasoningEffort)
  ) return undefined;
  const parsed = parseRuntimeDefaults(record);
  return parsed ?? undefined;
}

function parseRuntimeDefaults(record: Record<string, unknown>): RuntimeTarget | null {
  if (
    omittedRuntimeField(record.runtimeId)
    && omittedRuntimeField(record.providerId)
    && omittedRuntimeField(record.modelId)
    && omittedRuntimeField(record.profileId)
    && omittedRuntimeField(record.reasoningEffort)
  ) return null;
  if (typeof record.runtimeId !== "string" || !RUNTIME_IDS.includes(record.runtimeId as RuntimeId)) {
    throw new Error("runtimeId must be opencode, codex, pi, omp, or dsh");
  }
  const runtimeId = record.runtimeId as RuntimeId;
  const profileId = optionalNullableText(record.profileId, "profileId");
  const reasoningEffort = optionalNullableText(record.reasoningEffort, "reasoningEffort");
  if (runtimeId === "omp" && profileId) throw new Error("Oh My Pi does not support custom profiles");
  if (omittedRuntimeField(record.modelId) && omittedRuntimeField(record.providerId)) {
    return { runtimeId, profileId, model: null, reasoningEffort };
  }
  if (typeof record.modelId !== "string" || !record.modelId.trim()) throw new Error("modelId required when setting a provider or model");
  if ((runtimeId === "opencode" || runtimeId === "pi" || runtimeId === "omp") && typeof record.providerId !== "string") {
    if (runtimeId === "omp") throw new Error("Oh My Pi models require providerId");
    throw new Error("OpenCode and Pi models require providerId");
  }
  if (record.providerId !== undefined && record.providerId !== null && typeof record.providerId !== "string") {
    throw new Error("providerId must be text");
  }
  return {
    runtimeId,
    profileId,
    model: {
      providerId: typeof record.providerId === "string" ? record.providerId : null,
      modelId: record.modelId.trim(),
    },
    reasoningEffort,
  };
}

export function createSquadTool(
  execute: (input: SquadEditableFields, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: CREATE_SQUAD_NAME,
    description: CREATE_SQUAD_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", description: "Squad name, max 80 chars." },
        description: { type: "string", description: "Short description, max 600 chars." },
        icon: { type: "string", enum: AGENT_ICONS, description: "Roster icon name." },
        color: { type: "string", description: "Six-digit hex color, for example #27856f." },
        leaderAgentId: { type: "string", description: "Leader Agent id. Must also appear in memberAgentIds." },
        memberAgentIds: { type: "string", description: "Existing Agent ids, including the leader. Newline-separated. At least two." },
      },
      required: ["name", "leaderAgentId", "memberAgentIds"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseCreateSquadInput,
    execute: (input, context) => execute(input as SquadEditableFields, context),
    pi: {
      label: "Create Squad",
      promptSnippet: "Create a personal Agent squad in the team roster",
      promptGuidelines: [
        "Use create_squad to compose existing Agents into a squad, same as the Agent Manager New Squad form. name, description, icon, color, leaderAgentId, and memberAgentIds match the human Create Squad interface. memberAgentIds is newline-separated and must include the leader. It does not start a run or change the default owner.",
      ],
    },
  };
}

export function parseCreateSquadInput(input: unknown): SquadEditableFields {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.name !== "string") throw new Error("name required");
  if (typeof record.leaderAgentId !== "string" || !record.leaderAgentId.trim()) {
    throw new Error("leaderAgentId required");
  }
  if (record.description !== undefined && typeof record.description !== "string") {
    throw new Error("description must be text");
  }
  if (record.icon !== undefined && typeof record.icon !== "string") throw new Error("icon must be text");
  if (record.color !== undefined && typeof record.color !== "string") throw new Error("color must be text");
  return {
    name: record.name,
    description: typeof record.description === "string" ? record.description : "",
    icon: typeof record.icon === "string" ? record.icon : "sparkles",
    color: typeof record.color === "string" ? record.color : "#27856f",
    leaderAgentId: record.leaderAgentId.trim(),
    memberAgentIds: parseMemberAgentIds(record.memberAgentIds),
  };
}

export function assignSquadMemberTool(
  execute: (input: AssignSquadMemberInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: ASSIGN_SQUAD_MEMBER_NAME,
    description: ASSIGN_SQUAD_MEMBER_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        agentId: { type: "string", description: "Member Agent id from the squad snapshot, or any roster Agent id to invite into an ad-hoc team on an Agent-owned task." },
        goal: { type: "string", description: "Short slice of what the member should do, not the user message. Max 2000 chars; longer text is truncated." },
        successCriteria: { type: "string", description: "Optional newline-separated success criteria." },
      },
      required: ["agentId", "goal"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseAssignSquadMemberInput,
    execute: (input, context) => execute(input as AssignSquadMemberInput, context),
    pi: {
      label: "Assign squad member",
      promptSnippet: "Assign a squad member on this task",
      promptGuidelines: [
        "Use assign_squad_member only as squad leader. Read-only members start immediately in parallel. Writable members start after this turn, one at a time. Do not treat their output as accepted Context.",
        "Write goal as a short slice (a few sentences), not the user message. The member already has the task briefing. Goals longer than 2000 characters are truncated.",
        "On an Agent-owned task you may assign any roster Agent (see list_agents); they join the ad-hoc team automatically.",
        "To continue an ended member conversation on the same session, use resume_squad_member instead of assigning again.",
      ],
    },
  };
}

export function parseAssignSquadMemberInput(input: unknown): AssignSquadMemberInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { agentId?: unknown; goal?: unknown; successCriteria?: unknown }
    : {};
  if (typeof record.agentId !== "string" || !record.agentId.trim()) throw new Error("agentId required");
  if (typeof record.goal !== "string" || !record.goal.trim()) throw new Error("goal required");
  const goal = record.goal.trim();
  const successCriteria = parseSuccessCriteria(record.successCriteria);
  if (goal.length <= ASSIGN_SQUAD_MEMBER_GOAL_MAX) {
    return { agentId: record.agentId.trim(), goal, successCriteria };
  }
  return {
    agentId: record.agentId.trim(),
    goal: goal.slice(0, ASSIGN_SQUAD_MEMBER_GOAL_MAX),
    successCriteria,
    goalTruncatedFrom: goal.length,
  };
}

export function steerSquadMemberTool(
  execute: (input: SteerSquadMemberInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: STEER_SQUAD_MEMBER_NAME,
    description: STEER_SQUAD_MEMBER_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        agentId: { type: "string", description: "Member Agent id from the squad snapshot who is currently running." },
        message: { type: "string", description: "Interruption or steering guidance to send into the member's live turn." },
      },
      required: ["agentId", "message"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseSteerSquadMemberInput,
    execute: (input, context) => execute(input as SteerSquadMemberInput, context),
    pi: {
      label: "Steer squad member",
      promptSnippet: "Steer a live squad member on this task",
      promptGuidelines: [
        "Use steer_squad_member only as squad leader to interrupt a currently running member. Leaves the assignment running.",
        "The target member must be currently live on this task.",
      ],
    },
  };
}

export function parseSteerSquadMemberInput(input: unknown): SteerSquadMemberInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { agentId?: unknown; message?: unknown }
    : {};
  if (typeof record.agentId !== "string" || !record.agentId.trim()) throw new Error("agentId required");
  if (typeof record.message !== "string" || !record.message.trim()) throw new Error("message required");
  return {
    agentId: record.agentId.trim(),
    message: record.message.trim(),
  };
}

export function resumeSquadMemberTool(
  execute: (input: ResumeSquadMemberInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: RESUME_SQUAD_MEMBER_NAME,
    description: RESUME_SQUAD_MEMBER_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        agentId: { type: "string", description: "Member Agent id from the squad snapshot who already ran on this task." },
        message: { type: "string", description: "Follow-up guidance to continue the member's ended conversation. Max 2000 chars; longer text is truncated." },
      },
      required: ["agentId", "message"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseResumeSquadMemberInput,
    execute: (input, context) => execute(input as ResumeSquadMemberInput, context),
    pi: {
      label: "Resume squad member",
      promptSnippet: "Resume an ended squad member conversation on this task",
      promptGuidelines: [
        "Use resume_squad_member only as squad leader to continue a member's ended conversation on the same runtime session.",
        "Do not use it while the member is live; use steer_squad_member instead.",
        "assign_squad_member starts a fresh session. Use resume when the member already ran and should keep that context.",
      ],
    },
  };
}

export function parseResumeSquadMemberInput(input: unknown): ResumeSquadMemberInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { agentId?: unknown; message?: unknown }
    : {};
  if (typeof record.agentId !== "string" || !record.agentId.trim()) throw new Error("agentId required");
  if (typeof record.message !== "string" || !record.message.trim()) throw new Error("message required");
  const message = record.message.trim();
  if (message.length <= RESUME_SQUAD_MEMBER_MESSAGE_MAX) {
    return { agentId: record.agentId.trim(), message };
  }
  return {
    agentId: record.agentId.trim(),
    message: message.slice(0, RESUME_SQUAD_MEMBER_MESSAGE_MAX),
    messageTruncatedFrom: message.length,
  };
}

export function createTaskTool(
  execute: (input: CreateTaskToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: CREATE_TASK_NAME,
    description: CREATE_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string", description: "First user message, same as the composer." },
        accessMode: { type: "string", enum: ACCESS_CEILINGS, description: "ask, auto, or full. Defaults to ask." },
        ownerType: { type: "string", enum: OWNER_TYPES, description: "agent or squad. Defaults to agent." },
        ownerId: { type: "string", description: "Owner Agent or Squad id. Omit to keep the current Agent." },
        placement: { type: "string", enum: PLACEMENTS, description: "isolated or primary. Defaults to isolated." },
        autostart: { type: "boolean", description: "Start the first run immediately. Default true; false keeps the task queued on the board." },
        runtimeId: { type: "string", enum: RUNTIME_IDS, description: "Runtime override: opencode, codex, pi, omp, or dsh. Omit to use the owner's default. Squad owners cannot override." },
        profileId: { type: "string", description: "Runtime profile id, for example a Codex profile. Omit to leave unset." },
        providerId: { type: "string", description: "Model provider id, for example openai or anthropic. Required for OpenCode, Pi, and Oh My Pi models." },
        modelId: { type: "string", description: "Model id, for example gpt-5. Requires runtimeId." },
        reasoningEffort: { type: "string", description: "Reasoning or thinking level, for example xhigh or high. Omit to leave unset." },
      },
      required: ["title"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseCreateTaskInput,
    execute: (input, context) => execute(input as CreateTaskToolInput, context),
    pi: {
      label: "Create task",
      promptSnippet: "Create a task with the human New Task composer fields",
      promptGuidelines: [
        "Use create_task to add a task in this project, same as the human New Task composer. title is the first user message. ownerType is agent or squad; omit ownerId to keep the current Agent. accessMode is ask, auto, or full. placement is isolated or primary. autostart defaults true and starts the first run; set autostart false to queue the task for later, then use start_task. Omit runtime fields to use the owner's default. Squad owners cannot set a runtime override. It does not switch the current task.",
      ],
    },
  };
}

export function parseCreateTaskInput(input: unknown): CreateTaskToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.title !== "string") throw new Error("title required");
  const title = record.title.trim();
  if (!title) throw new Error("title required");
  const accessMode = optionalEnum(record.accessMode, ACCESS_CEILINGS, "accessMode") ?? "ask";
  const ownerType = optionalEnum(record.ownerType, OWNER_TYPES, "ownerType") ?? "agent";
  const ownerId = optionalNullableText(record.ownerId, "ownerId");
  if (ownerType === "squad" && !ownerId) throw new Error("ownerId required for a squad owner");
  const placement = optionalEnum(record.placement, PLACEMENTS, "placement") ?? "isolated";
  const runtimeTarget = parseRuntimeDefaults(record);
  if (ownerType === "squad" && runtimeTarget) throw new Error("Squad owners cannot override runtime");
  return {
    title,
    accessMode,
    owner: ownerId ? { type: ownerType, id: ownerId } : null,
    placement,
    runtimeTarget,
    autostart: parseOptionalAutostart(record.autostart),
  };
}

export function updateTaskOwnerTool(
  execute: (input: UpdateTaskOwnerToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: UPDATE_TASK_OWNER_NAME,
    description: UPDATE_TASK_OWNER_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id from list_tasks. Must be in this project and queued (ready_to_run)." },
        ownerType: { type: "string", enum: OWNER_TYPES, description: "agent or squad. Defaults to agent." },
        ownerId: { type: "string", description: "Owner Agent or Squad id." },
      },
      required: ["taskId", "ownerId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseUpdateTaskOwnerInput,
    execute: (input, context) => execute(input as UpdateTaskOwnerToolInput, context),
    pi: {
      label: "Update task owner",
      promptSnippet: "Update the owner of a queued task in this project",
      promptGuidelines: [
        "Use update_task_owner to reassign a queued task (ready_to_run) in this project before starting it. taskId and ownerId are required. ownerType is agent or squad (defaults to agent). It does not change the current task.",
      ],
    },
  };
}

export function parseUpdateTaskOwnerInput(input: unknown): UpdateTaskOwnerToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.taskId !== "string") throw new Error("taskId required");
  const taskId = record.taskId.trim();
  if (!taskId) throw new Error("taskId required");

  const ownerType = optionalEnum(record.ownerType, OWNER_TYPES, "ownerType") ?? "agent";
  if (typeof record.ownerId !== "string") throw new Error("ownerId required");
  const ownerId = record.ownerId.trim();
  if (!ownerId) throw new Error("ownerId required");

  return {
    taskId,
    owner: { type: ownerType, id: ownerId },
  };
}

export function updateTaskTool(
  execute: (input: UpdateTaskToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: UPDATE_TASK_NAME,
    description: UPDATE_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id from list_tasks. Must be in this project and queued (ready_to_run)." },
        title: { type: "string", description: "Updated task title." },
        message: { type: "string", description: "Updated initial user message. Only editable before the task has started." },
        ownerType: { type: "string", enum: OWNER_TYPES, description: "agent or squad. Defaults to agent." },
        ownerId: { type: "string", description: "Owner Agent or Squad id." },
        accessMode: { type: "string", enum: ACCESS_CEILINGS, description: "ask, auto, or full." },
        runtimeId: { type: "string", enum: RUNTIME_IDS, description: "Runtime override: opencode, codex, pi, omp, or dsh. Squad owners cannot override." },
        profileId: { type: "string", description: "Runtime profile id, for example a Codex profile." },
        providerId: { type: "string", description: "Model provider id, for example openai or anthropic." },
        modelId: { type: "string", description: "Model id, for example gpt-5." },
        reasoningEffort: { type: "string", description: "Reasoning or thinking level, for example xhigh or high." },
        inheritRuntime: { type: "boolean", description: "Reset runtime to inherit from the owner Agent's defaults." },
      },
      required: ["taskId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseUpdateTaskInput,
    execute: (input, context) => execute(input as UpdateTaskToolInput, context),
    pi: {
      label: "Update task",
      promptSnippet: "Update a queued task in this project before starting it",
      promptGuidelines: [
        "Use update_task to patch a queued task (ready_to_run) in this project before starting it. taskId is required; only send fields you want to change (title, message, ownerType/ownerId, accessMode, runtime override, or inheritRuntime). It does not change the current task.",
      ],
    },
  };
}

export function parseUpdateTaskInput(input: unknown): UpdateTaskToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.taskId !== "string") throw new Error("taskId required");
  const taskId = record.taskId.trim();
  if (!taskId) throw new Error("taskId required");

  const patch: UpdateTaskToolInput = { taskId };

  if (record.title !== undefined) {
    if (typeof record.title !== "string") throw new Error("title must be text");
    const title = record.title.trim();
    if (!title) throw new Error("title required");
    patch.title = title;
  }

  if (record.message !== undefined) {
    if (typeof record.message !== "string") throw new Error("message must be text");
    const message = record.message.trim();
    if (!message) throw new Error("message required");
    patch.message = message;
  }

  if (record.ownerId !== undefined || record.ownerType !== undefined) {
    if (typeof record.ownerId !== "string" || !record.ownerId.trim()) {
      throw new Error("ownerId required");
    }
    const ownerType = optionalEnum(record.ownerType, OWNER_TYPES, "ownerType") ?? "agent";
    patch.owner = { type: ownerType, id: record.ownerId.trim() };
  }

  if (record.accessMode !== undefined) {
    const accessMode = optionalEnum(record.accessMode, ACCESS_CEILINGS, "accessMode");
    if (!accessMode) throw new Error("accessMode must be ask, auto, full");
    patch.accessMode = accessMode;
  }

  let inheritRuntime: boolean | undefined;
  if (record.inheritRuntime !== undefined) {
    if (typeof record.inheritRuntime !== "boolean") {
      throw new Error("inheritRuntime must be a boolean");
    }
    if (record.inheritRuntime) {
      inheritRuntime = true;
    }
  }

  const runtimeTarget = parseRuntimeDefaults(record) ?? undefined;
  if (inheritRuntime && runtimeTarget) {
    throw new Error("Cannot set runtime fields when inheritRuntime is true");
  }
  if (inheritRuntime) patch.inheritRuntime = true;
  if (runtimeTarget) patch.runtimeTarget = runtimeTarget;

  if (patch.owner?.type === "squad" && (patch.runtimeTarget || patch.inheritRuntime)) {
    throw new Error("Squad owners cannot override runtime");
  }

  if (Object.keys(patch).every((key) => key === "taskId")) {
    throw new Error("at least one field to change");
  }

  return patch;
}

export function startTaskTool(
  execute: (input: StartTaskToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: START_TASK_NAME,
    description: START_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id from list_tasks. Must be in this project and queued (ready_to_run)." },
      },
      required: ["taskId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseStartTaskInput,
    execute: (input, context) => execute(input as StartTaskToolInput, context),
    pi: {
      label: "Start task",
      promptSnippet: "Start a queued task in this project",
      promptGuidelines: [
        "Use start_task to launch a queued task on this project's board, for example one created with autostart false. taskId comes from list_tasks. The task must be ready_to_run or needs_attention. It does not change the current task.",
      ],
    },
  };
}

export function parseStartTaskInput(input: unknown): StartTaskToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.taskId !== "string") throw new Error("taskId required");
  const taskId = record.taskId.trim();
  if (!taskId) throw new Error("taskId required");
  return { taskId };
}

export interface DeleteTaskToolInput {
  taskId: string;
}

export function deleteTaskTool(
  execute: (input: DeleteTaskToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: DELETE_TASK_NAME,
    description: DELETE_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id from list_tasks. Must be in this project and queued (ready_to_run)." },
      },
      required: ["taskId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseDeleteTaskInput,
    execute: (input, context) => execute(input as DeleteTaskToolInput, context),
    pi: {
      label: "Delete task",
      promptSnippet: "Delete an unstarted queued Todo task from this project",
      promptGuidelines: [
        "Use delete_task to remove an unstarted queued task (ready_to_run Todo) in this project. taskId is required. Only ready_to_run tasks that have not started can be deleted. It removes the task, cleans up its worktree, and does not change the current task.",
      ],
    },
  };
}

export function parseDeleteTaskInput(input: unknown): DeleteTaskToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.taskId !== "string") throw new Error("taskId required");
  const taskId = record.taskId.trim();
  if (!taskId) throw new Error("taskId required");
  return { taskId };
}

export function abortToolCallTool(
  execute: (input: AbortToolCallToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: ABORT_TOOL_CALL_NAME,
    description: ABORT_TOOL_CALL_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Optional task id in this project. Defaults to the current task." },
        runId: { type: "string", description: "Optional run id." },
        callId: { type: "string", description: "Optional call id of the stuck running tool." },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseAbortToolCallInput,
    execute: (input, context) => execute(input as AbortToolCallToolInput, context),
    pi: {
      label: "Abort tool call",
      promptSnippet: "Force-end a stuck running tool call",
      promptGuidelines: [
        "Use abort_tool_call to force-end a stuck running tool call. taskId defaults to the current task or can name another task in the same project. It does not stop the task.",
      ],
    },
  };
}

export function parseAbortToolCallInput(input: unknown): AbortToolCallToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const taskId = typeof record.taskId === "string" ? record.taskId.trim() : undefined;
  const runId = typeof record.runId === "string" ? record.runId.trim() : undefined;
  const callId = typeof record.callId === "string" ? record.callId.trim() : undefined;
  return {
    ...(taskId ? { taskId } : {}),
    ...(runId ? { runId } : {}),
    ...(callId ? { callId } : {}),
  };
}

/** Omitted or empty means true (the create_task default), unlike optionalBoolean which defaults false. */
function parseOptionalAutostart(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error("autostart must be true or false");
}

export function listAgentsTool(
  execute: (input: ListFilterInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return listFilterTool({
    name: LIST_AGENTS_NAME,
    description: LIST_AGENTS_DESCRIPTION,
    hiddenKey: "includeArchived",
    hiddenDescription: "Include archived Agents. Default false.",
    label: "List Agents",
    promptSnippet: "List personal Agents as compact roster rows",
    promptGuidelines: [
      "Use list_agents to find Agent ids before update_agent, inspect_agent, or create_squad. Active only by default. Rows omit instructions and contracts; use inspect_agent for full details. Default limit 20, max 40. Pass query instead of raising limit.",
    ],
    execute,
  });
}

export function listSquadsTool(
  execute: (input: ListFilterInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return listFilterTool({
    name: LIST_SQUADS_NAME,
    description: LIST_SQUADS_DESCRIPTION,
    hiddenKey: "includeArchived",
    hiddenDescription: "Include archived squads. Default false.",
    label: "List squads",
    promptSnippet: "List personal squads as compact roster rows",
    promptGuidelines: [
      "Use list_squads to find squad ids. Active only by default. Rows omit descriptions. Default limit 20, max 40. Pass query instead of raising limit.",
    ],
    execute,
  });
}

export function listTasksTool(
  execute: (input: ListFilterInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return listFilterTool({
    name: LIST_TASKS_NAME,
    description: LIST_TASKS_DESCRIPTION,
    hiddenKey: "includeFinished",
    hiddenDescription: "Include accepted and abandoned tasks. Default false.",
    label: "List tasks",
    promptSnippet: "List tasks in this project as compact rows",
    promptGuidelines: [
      "Use list_tasks to find task ids in this project. Open tasks only by default. Rows omit worktrees, snapshots, and transcripts. Default limit 20, max 40. Pass query instead of raising limit.",
    ],
    execute,
  });
}

export function parseListAgentsInput(input: unknown): ListFilterInput {
  return parseListFilterInput(input, "includeArchived");
}

export function parseListSquadsInput(input: unknown): ListFilterInput {
  return parseListFilterInput(input, "includeArchived");
}

export function parseListTasksInput(input: unknown): ListFilterInput {
  return parseListFilterInput(input, "includeFinished");
}

export function inspectUsageTool(
  execute: (input: InspectUsageToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: INSPECT_USAGE_NAME,
    description: INSPECT_USAGE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        includeExperimental: { type: "boolean", description: "Include experimental sources such as Claude. Default false." },
        providerId: {
          type: "string",
          enum: USAGE_PROVIDER_IDS,
          description: "Optional provider id. One of codex, claude, grok, kimi, deepseek, opencode, gemini, cursor.",
        },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseInspectUsageInput,
    execute: (input, context) => execute(input as InspectUsageToolInput, context),
    pi: {
      label: "Inspect usage",
      promptSnippet: "Read compact account usage rows",
      promptGuidelines: [
        "Use inspect_usage to check account limits, remaining windows, balances, and consumption. Experimental sources stay off unless includeExperimental is true. Pass providerId to inspect one provider. Rows never include credentials. Credential setup stays in the Usage panel, not this tool.",
      ],
    },
  };
}

export function parseInspectUsageInput(input: unknown): InspectUsageToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  return {
    includeExperimental: optionalBoolean(record.includeExperimental, "includeExperimental"),
    providerId: optionalEnum(record.providerId, USAGE_PROVIDER_IDS, "providerId"),
  };
}

export function inspectFloorTool(
  execute: (context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: INSPECT_FLOOR_NAME,
    description: INSPECT_FLOOR_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: () => ({}),
    execute: (_input, context) => execute(context),
    pi: {
      label: "Inspect floor",
      promptSnippet: "Count this project's open tasks by board band",
      promptGuidelines: [
        "Use inspect_floor to see this project's open-task counts by board band: delivery, unblock, repair, running, queued. It is a dashboard, not a task list. Use list_tasks to find ids.",
      ],
    },
  };
}

export function inspectTaskTool(
  execute: (input: InspectTaskToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: INSPECT_TASK_NAME,
    description: INSPECT_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id in this project." },
      },
      required: ["taskId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseInspectTaskInput,
    execute: (input, context) => execute(input as InspectTaskToolInput, context),
    pi: {
      label: "Inspect task",
      promptSnippet: "Inspect one task in this project as a compact row",
      promptGuidelines: [
        "Use inspect_task to inspect one task in this project. Pass taskId. Returns id, title, status, owner, band, live, age, and the latest main run status and issue. Omits transcripts, worktrees, and prompts.",
      ],
    },
  };
}

export function inspectAgentTool(
  execute: (input: InspectAgentToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: INSPECT_AGENT_NAME,
    description: INSPECT_AGENT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        agentId: { type: "string", description: "Agent id, for example agent_generalist." },
      },
      required: ["agentId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseInspectAgentInput,
    execute: (input, context) => execute(input as InspectAgentToolInput, context),
    pi: {
      label: "Inspect agent",
      promptSnippet: "Inspect one personal Agent's full contract by id",
      promptGuidelines: [
        "Use inspect_agent to read one personal Agent's full instructions, output contract, and runtime/model defaults. Pass agentId. Use list_agents first if you need an id. Does not start a run or change the default Agent.",
      ],
    },
  };
}

export function parseInspectAgentInput(input: unknown): InspectAgentToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.agentId !== "string") throw new Error("agentId required");
  const agentId = record.agentId.trim();
  if (!agentId) throw new Error("agentId required");
  return { agentId };
}

export function parseInspectTaskInput(input: unknown): InspectTaskToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.taskId !== "string") throw new Error("taskId required");
  const taskId = record.taskId.trim();
  if (!taskId) throw new Error("taskId required");
  return { taskId };
}

export function formatAgentList(options: {
  agents: ListableAgent[];
  defaultOwner: RosterOwner;
  currentAgentId: string;
  query: string | null;
  includeArchived: boolean;
  limit: number;
}): string {
  const matched = options.agents.filter((agent) => {
    if (!options.includeArchived && agent.status !== "active") return false;
    return matchesQuery(options.query, [agent.id, agent.name, agent.description]);
  });
  const shown = matched.slice(0, options.limit);
  const header = formatListHeader({
    noun: "Agents",
    shown: shown.length,
    matched: matched.length,
    query: options.query,
    empty: options.includeArchived ? "No Agents." : "No active Agents.",
    suffix: ` · default ${options.defaultOwner.type}:${options.defaultOwner.id}`,
  });
  if (shown.length === 0) return header;
  const rows = shown.map((agent) => {
    const flags = [
      compactRuntime(agent.runtimeDefaults),
      agent.status === "archived" ? "archived" : null,
      options.defaultOwner.type === "agent" && options.defaultOwner.id === agent.id ? "default" : null,
      agent.id === options.currentAgentId ? "current" : null,
    ].filter(Boolean);
    return [
      agent.id,
      compactText(agent.name, LIST_TOOL_NAME_MAX),
      `${agent.workspaceMode === "read_write" ? "rw" : "ro"}/${agent.accessCeiling}`,
      ...flags,
    ].join("  ");
  });
  return [header, ...rows].join("\n");
}

export interface FormatInspectAgentOptions {
  agent: AgentDefinition;
  defaultOwner?: RosterOwner | null;
  currentAgentId?: string | null;
}

export function formatInspectAgent(
  optionsOrAgent: FormatInspectAgentOptions | AgentDefinition,
): string {
  const options = "agent" in optionsOrAgent && optionsOrAgent.agent
    ? (optionsOrAgent as FormatInspectAgentOptions)
    : { agent: optionsOrAgent as AgentDefinition };
  const { agent, defaultOwner, currentAgentId } = options;

  const flags = [
    defaultOwner?.type === "agent" && defaultOwner.id === agent.id ? "default" : null,
    currentAgentId && agent.id === currentAgentId ? "current" : null,
  ].filter(Boolean);

  const header = [
    agent.id,
    agent.name,
    agent.status,
    `${agent.workspaceMode === "read_write" ? "rw" : "ro"}/${agent.accessCeiling}`,
    ...flags,
  ].join("  ");

  const desc = agent.description.trim() || "-";
  const descBlock = desc.includes("\n") ? `Description:\n${desc}` : `Description: ${desc}`;

  const runtimeLines = formatInspectRuntimeDefaults(agent.runtimeDefaults);

  const instructions = agent.instructions.trim() || "-";
  const outputContract = agent.outputContract.trim() || "-";

  return [
    header,
    descBlock,
    runtimeLines,
    `Instructions:\n${instructions}`,
    `Output contract:\n${outputContract}`,
  ].join("\n\n");
}

function formatInspectRuntimeDefaults(target: RuntimeTarget | null): string {
  if (!target) {
    return [
      "Runtime defaults: inherit",
      "  runtimeId: inherit",
      "  profileId: -",
      "  providerId: -",
      "  modelId: -",
      "  reasoningEffort: -",
    ].join("\n");
  }
  return [
    "Runtime defaults:",
    `  runtimeId: ${target.runtimeId}`,
    `  profileId: ${target.profileId ?? "-"}`,
    `  providerId: ${target.model?.providerId ?? "-"}`,
    `  modelId: ${target.model?.modelId ?? "-"}`,
    `  reasoningEffort: ${target.reasoningEffort ?? "-"}`,
  ].join("\n");
}

export function formatSquadList(options: {
  squads: ListableSquad[];
  defaultOwner: RosterOwner;
  query: string | null;
  includeArchived: boolean;
  limit: number;
}): string {
  const matched = options.squads.filter((squad) => {
    if (!options.includeArchived && squad.status !== "active") return false;
    return matchesQuery(options.query, [squad.id, squad.name, squad.description, squad.leaderAgentId, ...squad.memberAgentIds]);
  });
  const shown = matched.slice(0, options.limit);
  const header = formatListHeader({
    noun: "Squads",
    shown: shown.length,
    matched: matched.length,
    query: options.query,
    empty: options.includeArchived ? "No squads." : "No active Squads.",
    suffix: ` · default ${options.defaultOwner.type}:${options.defaultOwner.id}`,
  });
  if (shown.length === 0) return header;
  const rows = shown.map((squad) => {
    const flags = [
      squad.status === "archived" ? "archived" : null,
      options.defaultOwner.type === "squad" && options.defaultOwner.id === squad.id ? "default" : null,
    ].filter(Boolean);
    return [
      squad.id,
      compactText(squad.name, LIST_TOOL_NAME_MAX),
      `leader=${squad.leaderAgentId}`,
      `members=${squad.memberAgentIds.join(",")}`,
      ...flags,
    ].join("  ");
  });
  return [header, ...rows].join("\n");
}

export function formatTaskList(options: {
  tasks: ListableTask[];
  currentTaskId: string;
  currentRepoId: string;
  query: string | null;
  includeFinished: boolean;
  limit: number;
}): string {
  const inProject = options.tasks.filter((task) => task.repoId === options.currentRepoId);
  const active = inProject.filter((task) => !isFinishedTaskStatus(task.status) && task.status !== "ready_to_run");
  const queued = inProject.filter((task) => task.status === "ready_to_run");
  const finished = inProject.filter((task) => isFinishedTaskStatus(task.status));
  const compareRecency = (left: ListableTask, right: ListableTask) => {
    const leftTime = left.updatedAt ?? left.statusChangedAt ?? left.createdAt ?? "";
    const rightTime = right.updatedAt ?? right.statusChangedAt ?? right.createdAt ?? "";
    if (!leftTime || !rightTime || leftTime === rightTime) return 0;
    return rightTime.localeCompare(leftTime);
  };
  active.sort(compareRecency);
  queued.sort(compareRecency);
  finished.sort(compareRecency);
  const ordered = options.includeFinished ? [...active, ...queued, ...finished] : [...active, ...queued];
  const matched = ordered.filter((task) => {
    const owner = taskRosterOwner(task);
    return matchesQuery(options.query, [task.id, task.title, task.status, owner.type, owner.id]);
  });
  const shown = matched.slice(0, options.limit);
  const header = formatListHeader({
    noun: "Tasks",
    shown: shown.length,
    matched: matched.length,
    query: options.query,
    empty: options.includeFinished ? "No tasks in this project." : "No open tasks in this project.",
    suffix: " in this project",
  });
  if (shown.length === 0) return header;
  const rows = shown.map((task) => {
    const owner = taskRosterOwner(task);
    return [
      task.id,
      task.status,
      `${owner.type}:${owner.id}`,
      compactText(task.title, LIST_TOOL_TITLE_MAX),
      ...(task.id === options.currentTaskId ? ["this"] : []),
    ].join("  ");
  });
  return [header, ...rows].join("\n");
}

export function formatInspectFloor(options: {
  tasks: Array<Pick<TaskRecord, "repoId" | "status">>;
  currentRepoId: string;
}): string {
  const counts: Record<TaskFloorBand, number> = {
    delivery: 0,
    unblock: 0,
    repair: 0,
    running: 0,
    queued: 0,
  };
  let open = 0;
  for (const task of options.tasks) {
    if (task.repoId !== options.currentRepoId) continue;
    const band = taskFloorBand(task.status);
    if (!band) continue;
    counts[band] += 1;
    open += 1;
  }
  if (open === 0) return "No open tasks in this project.";
  return [
    `Floor ${open} open in this project`,
    `delivery ${counts.delivery}  unblock ${counts.unblock}  repair ${counts.repair}  running ${counts.running}  queued ${counts.queued}`,
  ].join("\n");
}

export function formatInspectTask(options: {
  task: ListableTask;
  live: boolean;
  latestMainRun: { status: AgentRunStatus; issue: string | null } | null;
  now: string;
}): string {
  const owner = taskRosterOwner(options.task);
  const band = taskFloorBand(options.task.status);
  const rawIssue = options.latestMainRun?.issue?.trim() ?? "";
  const issue = rawIssue ? compactText(rawIssue, LIST_TOOL_TITLE_MAX) : null;
  return [
    options.task.id,
    options.task.status,
    `${owner.type}:${owner.id}`,
    compactText(options.task.title, LIST_TOOL_TITLE_MAX),
    `band=${band ?? "-"}`,
    options.live ? "live" : "not-live",
    `age=${compactAge(options.task.createdAt, options.now)}`,
    `main=${options.latestMainRun?.status ?? "-"}`,
    ...(issue ? [`issue=${issue}`] : []),
  ].join("  ");
}

export function formatUsageSnapshot(snapshot: UsageSnapshot, providerId: UsageProviderId | null = null): string {
  const providers = providerId
    ? snapshot.providers.filter((provider) => provider.id === providerId)
    : snapshot.providers;
  if (providers.length === 0) {
    return providerId ? `No matching provider: ${providerId}.` : "No usage providers.";
  }
  return providers.map(formatUsageProviderLine).join("\n");
}

function formatUsageProviderLine(provider: UsageProviderSnapshot): string {
  const parts = [
    provider.id,
    compactText(provider.label, LIST_TOOL_NAME_MAX),
    provider.status,
  ];
  if (provider.status !== "ready") {
    const message = compactText(provider.message, USAGE_TOOL_MESSAGE_MAX);
    if (message) parts.push(message);
    const profiles = compactUsageProfiles(provider.profiles);
    if (profiles) parts.push(profiles);
    if (provider.experimental) parts.push("experimental");
    return parts.join("  ");
  }
  if (provider.plan) parts.push(compactText(provider.plan, 24));
  const windows = provider.windows.map(compactUsageWindow).filter((item): item is string => item !== null);
  if (windows.length > 0) parts.push(windows.join(" "));
  const balance = compactUsageBalance(provider.balance);
  if (balance) parts.push(balance);
  const consumption = compactUsageConsumption(provider.consumption);
  if (consumption) parts.push(consumption);
  const profiles = compactUsageProfiles(provider.profiles);
  if (profiles) parts.push(profiles);
  if (provider.experimental) parts.push("experimental");
  return parts.join("  ");
}

function compactUsageWindow(window: UsageWindow): string | null {
  if (window.usedPercent === null) return null;
  const label = window.label.replace(/\s+window$/i, "").replace(/\s+/g, " ").trim() || window.id;
  return `${label}=${Math.round(window.usedPercent)}%`;
}

function compactUsageProfiles(profiles: UsageProfileSnapshot[] | undefined): string | null {
  if (!profiles || profiles.length === 0) return null;
  const entries = profiles.map((profile) => {
    const label = profile.label || "Default";
    const scope = profile.scope === "chatgpt" ? "chatgpt" : "api";
    const suffix = profile.status === "ready" ? "" : `:${profile.status}`;
    const provider = profile.providerName ? `(${compactText(profile.providerName, 24)})` : "";
    return `${label}=${scope}${suffix}${provider}`;
  });
  return `profiles ${entries.join("  ")}`;
}

function compactUsageBalance(balance: UsageBalance | null): string | null {
  if (!balance) return null;
  return `bal=${formatUsageAmount(balance.amount)} ${balance.currency}`;
}

function compactUsageConsumption(consumption: UsageConsumption | null): string | null {
  if (!consumption) return null;
  const amount = consumption.totalTokens !== null
    ? `${formatUsageTokenCount(consumption.totalTokens)}tok`
    : consumption.estimatedCost !== null
      ? `${formatUsageAmount(consumption.estimatedCost)}${consumption.currency ? ` ${consumption.currency}` : ""}`
      : null;
  if (!amount) return null;
  const period = consumption.periodLabel.replace(/\s+/g, " ").trim();
  return period ? `${amount}/${compactText(period, 24)}` : amount;
}

function formatUsageAmount(value: number): string {
  if (!Number.isFinite(value)) return "n/a";
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function formatUsageTokenCount(value: number): string {
  if (!Number.isFinite(value)) return "n/a";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

function listFilterTool(options: {
  name: string;
  description: string;
  hiddenKey: "includeArchived" | "includeFinished";
  hiddenDescription: string;
  label: string;
  promptSnippet: string;
  promptGuidelines: string[];
  execute: (input: ListFilterInput, context: ToolContext) => Promise<string>;
}): ToolDefinition {
  return {
    name: options.name,
    description: options.description,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Optional case-insensitive filter on id and name. Prefer this over raising limit." },
        [options.hiddenKey]: { type: "boolean", description: options.hiddenDescription },
        limit: { type: "number", description: `Max rows to return. Default ${LIST_TOOL_LIMIT_DEFAULT}, max ${LIST_TOOL_LIMIT_MAX}.` },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: (input) => parseListFilterInput(input, options.hiddenKey),
    execute: (input, context) => options.execute(input as ListFilterInput, context),
    pi: {
      label: options.label,
      promptSnippet: options.promptSnippet,
      promptGuidelines: options.promptGuidelines,
    },
  };
}

function parseListFilterInput(input: unknown, hiddenKey: "includeArchived" | "includeFinished"): ListFilterInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const query = optionalNullableText(record.query, "query");
  return {
    query: query ? query.slice(0, LIST_TOOL_QUERY_MAX) : null,
    includeHidden: optionalBoolean(record[hiddenKey], hiddenKey),
    limit: parseListLimit(record.limit),
  };
}

function parseListLimit(value: unknown): number {
  if (value === undefined || value === null || value === "") return LIST_TOOL_LIMIT_DEFAULT;
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1) throw new Error("limit must be a positive integer");
  return Math.min(n, LIST_TOOL_LIMIT_MAX);
}

function optionalBoolean(value: unknown, label: string): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${label} must be true or false`);
}

function formatListHeader(options: {
  noun: string;
  shown: number;
  matched: number;
  query: string | null;
  empty: string;
  suffix: string;
}): string {
  if (options.matched === 0) return options.query ? `No matching ${options.noun}.` : options.empty;
  const count = options.shown < options.matched
    ? `showing ${options.shown}/${options.matched}`
    : String(options.matched);
  const hint = options.shown < options.matched ? " · pass query or raise limit" : "";
  return `${options.noun} ${count}${options.suffix}${hint}`;
}

function matchesQuery(query: string | null, parts: Array<string | null | undefined>): boolean {
  if (!query) return true;
  const needle = query.toLocaleLowerCase();
  return parts.some((part) => part?.toLocaleLowerCase().includes(needle));
}

function compactText(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function compactAge(createdAt: string, now: string): string {
  const start = Date.parse(createdAt);
  const end = Date.parse(now);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "0s";
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function compactRuntime(target: RuntimeTarget | null): string | null {
  if (!target) return null;
  const bits = [target.runtimeId, target.profileId, target.model?.modelId, target.reasoningEffort].filter(Boolean);
  return bits.length > 0 ? `rt=${bits.join("/")}` : null;
}

function isFinishedTaskStatus(status: TaskRecord["status"]): boolean {
  return status === "accepted" || status === "abandoned";
}

function parseMemberAgentIds(value: unknown): string[] {
  if (value === undefined || value === null || value === "") throw new Error("memberAgentIds required");
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item !== "string" || !item.trim()) throw new Error("memberAgentIds must be Agent ids");
      return item.trim();
    });
  }
  if (typeof value !== "string") throw new Error("memberAgentIds must be Agent ids");
  const ids = value.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
  if (ids.length === 0) throw new Error("memberAgentIds required");
  return ids;
}

function parseSuccessCriteria(value: unknown): string[] {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item !== "string" || !item.trim()) throw new Error("successCriteria must be text");
      return item.trim().slice(0, 400);
    }).slice(0, 12);
  }
  if (typeof value !== "string") throw new Error("successCriteria must be text");
  return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).slice(0, 12);
}

function optionalNullableText(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`${label} must be text`);
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function optionalEnum<T extends string>(value: unknown, allowed: readonly T[], label: string): T | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new Error(`${label} must be ${allowed.join(", ")}`);
  }
  return value as T;
}

function optionalPositiveInt(value: unknown, label: string, fallback: number, max?: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`${label} must be an integer`);
  if (value < 1) throw new Error(`${label} must be >= 1`);
  if (max !== undefined && value > max) throw new Error(`${label} must be <= ${max}`);
  return value;
}

export interface ListContextInput {
  query?: string | null;
}

export interface ListCandidatesInput {
  query?: string | null;
  decision?: string | null;
}

export interface ProtectCandidateInput {
  candidateId: string;
}

export interface UseCandidateForTaskInput {
  candidateId: string;
}

export interface IgnoreCandidateInput {
  candidateId: string;
}

export interface VerifyClaimInput {
  claimId: string;
}

export interface SaveClaimInput {
  id: string;
  claim: string;
  type?: ContextClaimType;
  lifecycle?: ContextClaimLifecycle;
  policy?: ContextClaimPolicy;
  why?: string | null;
  owner?: string | null;
  anchors?: string | ContextAnchorDraft[] | undefined;
  edges?: string | ContextEdgeDraft[] | undefined;
  tags?: string | string[] | undefined;
  previousId?: string | null;
}

export interface DeleteClaimInput {
  claimId: string;
}

export function listContextTool(
  execute: (input: ListContextInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: LIST_CONTEXT_NAME,
    description: LIST_CONTEXT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Optional filter on claim id or text." },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseListContextInput,
    execute: (input, context) => execute(input as ListContextInput, context),
    pi: {
      label: "List Context",
      promptSnippet: "List accepted Context claims in the worktree",
      promptGuidelines: [
        "Use list_context to inspect current accepted claims, policy, and validation status.",
      ],
    },
  };
}

export function parseListContextInput(input: unknown): ListContextInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  return {
    query: optionalNullableText(record.query, "query"),
  };
}

export function listCandidatesTool(
  execute: (input: ListCandidatesInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: LIST_CANDIDATES_NAME,
    description: LIST_CANDIDATES_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Optional filter on candidate claim text or id." },
        decision: {
          type: "string",
          enum: ["all", "pending", "protected", "task_only", "ignored"],
          description: "Optional filter by candidate status: all, pending, protected, task_only, ignored.",
        },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseListCandidatesInput,
    execute: (input, context) => execute(input as ListCandidatesInput, context),
    pi: {
      label: "List Candidates",
      promptSnippet: "List discovered candidates for this task",
      promptGuidelines: [
        "Use list_candidates to inspect candidates discovered for this task.",
      ],
    },
  };
}

export function parseListCandidatesInput(input: unknown): ListCandidatesInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  return {
    query: optionalNullableText(record.query, "query"),
    decision: optionalNullableText(record.decision, "decision"),
  };
}

export function protectCandidateTool(
  execute: (input: ProtectCandidateInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: PROTECT_CANDIDATE_NAME,
    description: PROTECT_CANDIDATE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        candidateId: { type: "string", description: "Candidate id to protect as an accepted claim." },
      },
      required: ["candidateId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseProtectCandidateInput,
    execute: (input, context) => execute(input as ProtectCandidateInput, context),
    pi: {
      label: "Protect Candidate",
      promptSnippet: "Accept a candidate as permanent Context (requires human approval)",
      promptGuidelines: [
        "Use protect_candidate only when the candidate should become a permanent project Context claim.",
      ],
    },
  };
}

export function parseProtectCandidateInput(input: unknown): ProtectCandidateInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const candidateId = typeof record.candidateId === "string" && record.candidateId.trim()
    ? record.candidateId.trim()
    : undefined;
  if (!candidateId) throw new Error("candidateId required");
  return { candidateId };
}

export function useCandidateForTaskTool(
  execute: (input: UseCandidateForTaskInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: USE_CANDIDATE_FOR_TASK_NAME,
    description: USE_CANDIDATE_FOR_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        candidateId: { type: "string", description: "Candidate id to mark as task-only context." },
      },
      required: ["candidateId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseUseCandidateForTaskInput,
    execute: (input, context) => execute(input as UseCandidateForTaskInput, context),
    pi: {
      label: "Use Candidate for Task",
      promptSnippet: "Mark a candidate as task-only (requires human approval)",
      promptGuidelines: [
        "Use use_candidate_for_task when a candidate is relevant to this task only.",
      ],
    },
  };
}

export function parseUseCandidateForTaskInput(input: unknown): UseCandidateForTaskInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const candidateId = typeof record.candidateId === "string" && record.candidateId.trim()
    ? record.candidateId.trim()
    : undefined;
  if (!candidateId) throw new Error("candidateId required");
  return { candidateId };
}

export function ignoreCandidateTool(
  execute: (input: IgnoreCandidateInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: IGNORE_CANDIDATE_NAME,
    description: IGNORE_CANDIDATE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        candidateId: { type: "string", description: "Candidate id to ignore." },
      },
      required: ["candidateId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseIgnoreCandidateInput,
    execute: (input, context) => execute(input as IgnoreCandidateInput, context),
    pi: {
      label: "Ignore Candidate",
      promptSnippet: "Ignore a candidate (requires human approval)",
      promptGuidelines: [
        "Use ignore_candidate to dismiss an irrelevant candidate.",
      ],
    },
  };
}

export function parseIgnoreCandidateInput(input: unknown): IgnoreCandidateInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const candidateId = typeof record.candidateId === "string" && record.candidateId.trim()
    ? record.candidateId.trim()
    : undefined;
  if (!candidateId) throw new Error("candidateId required");
  return { candidateId };
}

export function verifyClaimTool(
  execute: (input: VerifyClaimInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: VERIFY_CLAIM_NAME,
    description: VERIFY_CLAIM_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        claimId: { type: "string", description: "Claim id to verify against current worktree files." },
      },
      required: ["claimId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseVerifyClaimInput,
    execute: (input, context) => execute(input as VerifyClaimInput, context),
    pi: {
      label: "Verify Claim",
      promptSnippet: "Verify a claim in the worktree (requires human approval)",
      promptGuidelines: [
        "Use verify_claim to resolve impacts on a claim after inspecting evidence.",
      ],
    },
  };
}

export function parseVerifyClaimInput(input: unknown): VerifyClaimInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const claimId = typeof record.claimId === "string" && record.claimId.trim()
    ? record.claimId.trim()
    : undefined;
  if (!claimId) throw new Error("claimId required");
  return { claimId };
}

export function saveClaimTool(
  execute: (input: SaveClaimInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: SAVE_CLAIM_NAME,
    description: SAVE_CLAIM_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "Claim id, for example product.deterministic-core." },
        claim: { type: "string", description: "Single declarative statement of truth." },
        type: {
          type: "string",
          enum: ["decision", "constraint", "architecture_fact"],
          description: "Claim type: decision, constraint, or architecture_fact. Default architecture_fact.",
        },
        lifecycle: {
          type: "string",
          enum: ["active", "superseded", "revoked"],
          description: "Lifecycle: active, superseded, or revoked. Default active.",
        },
        policy: {
          type: "string",
          enum: ["blocking", "advisory"],
          description: "Policy: blocking or advisory. Default advisory.",
        },
        why: { type: "string", description: "Rationale for this claim." },
        owner: { type: "string", description: "Owner or domain steward." },
        anchors: { type: "string", description: "Evidence file paths (comma or newline separated)." },
        edges: { type: "string", description: "Relationship edges, for example depends_on:repo.identity." },
        tags: { type: "string", description: "Comma-separated tags." },
        previousId: { type: "string", description: "Previous claim id if renaming." },
      },
      required: ["id", "claim"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseSaveClaimInput,
    execute: (input, context) => execute(input as SaveClaimInput, context),
    pi: {
      label: "Save Claim",
      promptSnippet: "Create or update a Context claim (requires human approval)",
      promptGuidelines: [
        "Use save_claim to author or update a Context claim in the task worktree.",
      ],
    },
  };
}

export function parseSaveClaimInput(input: unknown): SaveClaimInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : undefined;
  if (!id) throw new Error("id required");
  const claim = typeof record.claim === "string" && record.claim.trim() ? record.claim.trim() : undefined;
  if (!claim) throw new Error("claim required");
  const type = optionalEnum(record.type, ["decision", "constraint", "architecture_fact"] as const, "type") ?? "architecture_fact";
  const lifecycle = optionalEnum(record.lifecycle, ["active", "superseded", "revoked"] as const, "lifecycle") ?? "active";
  const policy = optionalEnum(record.policy, ["blocking", "advisory"] as const, "policy") ?? "advisory";
  const why = optionalNullableText(record.why, "why");
  const owner = optionalNullableText(record.owner, "owner");
  const previousId = optionalNullableText(record.previousId, "previousId");
  let anchors: string | ContextAnchorDraft[] | undefined;
  if (Array.isArray(record.anchors)) {
    anchors = parseAnchorList(record.anchors);
  } else if (typeof record.anchors === "string") {
    anchors = record.anchors;
  }
  let edges: string | ContextEdgeDraft[] | undefined;
  if (Array.isArray(record.edges)) {
    edges = parseEdgeList(record.edges);
  } else if (typeof record.edges === "string") {
    edges = record.edges;
  }
  let tags: string | string[] | undefined;
  if (Array.isArray(record.tags)) {
    tags = record.tags.filter((t): t is string => typeof t === "string" && Boolean(t.trim())).map((t) => t.trim());
  } else if (typeof record.tags === "string") {
    tags = record.tags;
  }
  return {
    id,
    claim,
    type,
    lifecycle,
    policy,
    why,
    owner,
    ...(anchors !== undefined ? { anchors } : {}),
    ...(edges !== undefined ? { edges } : {}),
    ...(tags !== undefined ? { tags } : {}),
    previousId,
  };
}

export function deleteClaimTool(
  execute: (input: DeleteClaimInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: DELETE_CLAIM_NAME,
    description: DELETE_CLAIM_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        claimId: { type: "string", description: "Claim id to delete." },
      },
      required: ["claimId"],
    },
    policy: {
      lanes: ["main"],
      risk: "high",
      approval: "human",
      runtimeGate: "allow",
    },
    parse: parseDeleteClaimInput,
    execute: (input, context) => execute(input as DeleteClaimInput, context),
    pi: {
      label: "Delete Claim",
      promptSnippet: "Delete a Context claim (requires human approval)",
      promptGuidelines: [
        "Use delete_claim to remove a claim that is no longer valid.",
      ],
    },
  };
}

export function parseDeleteClaimInput(input: unknown): DeleteClaimInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const claimId = typeof record.claimId === "string" && record.claimId.trim()
    ? record.claimId.trim()
    : undefined;
  if (!claimId) throw new Error("claimId required");
  return { claimId };
}

export function parseAnchorString(value: string): ContextAnchorDraft[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parseAnchorList(parsed);
    } catch {
      // fallback
    }
  }
  return trimmed.split(/[\n,]/).map((item) => item.trim()).filter(Boolean).map((p) => ({
    path: p,
    watch: "file" as const,
    lineStart: null,
    lineEnd: null,
    note: null,
  }));
}

export function parseAnchorList(items: unknown[]): ContextAnchorDraft[] {
  return items.flatMap((item): ContextAnchorDraft[] => {
    if (!item) return [];
    if (typeof item === "string" && item.trim()) {
      return [{ path: item.trim(), watch: "file", lineStart: null, lineEnd: null, note: null }];
    }
    if (typeof item === "object" && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      if (typeof rec.path !== "string" || !rec.path.trim()) return [];
      const watch = rec.watch === "none" || rec.watch === "file" || rec.watch === "lines" ? rec.watch : "file";
      const lineStart = typeof rec.lineStart === "number" ? rec.lineStart : typeof rec.line_start === "number" ? rec.line_start : null;
      const lineEnd = typeof rec.lineEnd === "number" ? rec.lineEnd : typeof rec.line_end === "number" ? rec.line_end : null;
      const note = typeof rec.note === "string" && rec.note.trim() ? rec.note.trim() : null;
      return [{ path: rec.path.trim(), watch, lineStart, lineEnd, note }];
    }
    return [];
  });
}

export function parseEdgeString(value: string): ContextEdgeDraft[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parseEdgeList(parsed);
    } catch {
      // fallback
    }
  }
  return trimmed.split(/[\n,]/).map((item) => item.trim()).filter(Boolean).flatMap((entry): ContextEdgeDraft[] => {
    const colon = entry.indexOf(":");
    if (colon > 0) {
      const typeStr = entry.slice(0, colon).trim();
      const target = entry.slice(colon + 1).trim();
      const validTypes = ["depends_on", "derived_from", "supersedes", "implements", "constrains", "relates_to", "contradicts"] as const;
      if (validTypes.includes(typeStr as (typeof validTypes)[number]) && target) {
        return [{ type: typeStr as (typeof validTypes)[number], target, note: null }];
      }
    }
    return [];
  });
}

export function parseEdgeList(items: unknown[]): ContextEdgeDraft[] {
  const validTypes = new Set(["depends_on", "derived_from", "supersedes", "implements", "constrains", "relates_to", "contradicts"]);
  return items.flatMap((item): ContextEdgeDraft[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const rec = item as Record<string, unknown>;
    if (typeof rec.target !== "string" || !rec.target.trim()) return [];
    if (typeof rec.type !== "string" || !validTypes.has(rec.type)) return [];
    const note = typeof rec.note === "string" && rec.note.trim() ? rec.note.trim() : null;
    return [{ type: rec.type as ContextEdgeDraft["type"], target: rec.target.trim(), note }];
  });
}

export function formatContextList(snapshot: ProjectContextSnapshot, query: string | null = null): string {
  let nodes = snapshot.nodes;
  if (query) {
    const needle = query.toLowerCase();
    nodes = nodes.filter((node) => node.id.toLowerCase().includes(needle) || node.claim.toLowerCase().includes(needle));
  }
  if (nodes.length === 0) {
    return query ? `No matching Context claims for "${query}".` : "No Context claims found in this worktree.";
  }
  const lines = nodes.map((node) => {
    const healthBadge = node.health !== "clean" ? ` [${node.health}]` : "";
    return `- ${node.id} [${node.type}/${node.lifecycle}/${node.policy}]${healthBadge}: ${node.claim}`;
  });
  const diagCount = snapshot.diagnostics.length;
  const header = `Context claims (${snapshot.counts.active} active, ${snapshot.counts.impacted} impacted${diagCount > 0 ? `, ${diagCount} diagnostics` : ""}):`;
  return [header, ...lines].join("\n");
}

export function formatCandidateList(
  candidates: CandidateRecord[],
  query: string | null = null,
  decision: string | null = null,
): string {
  let list = candidates;
  if (decision && decision !== "all") {
    list = list.filter((cand) => cand.decision === decision);
  }
  if (query) {
    const needle = query.toLowerCase();
    list = list.filter((cand) => cand.id.toLowerCase().includes(needle) || cand.claim.toLowerCase().includes(needle));
  }
  if (list.length === 0) {
    return query || decision ? "No matching candidates." : "No candidates found for this task.";
  }
  const lines = list.map((cand) => {
    const target = cand.acceptedClaimId ? ` -> ${cand.acceptedClaimId}` : "";
    const evidence = cand.evidence ? ` (${cand.evidence.path}:${cand.evidence.lineStart}-${cand.evidence.lineEnd})` : "";
    return `- ${cand.id} [${cand.decision}${target}]: ${cand.claim}${evidence}`;
  });
  return [`Candidates (${list.length} shown, ${candidates.length} total):`, ...lines].join("\n");
}
