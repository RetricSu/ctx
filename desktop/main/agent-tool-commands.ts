import {
  isTaskLabel,
  TASK_LABELS,
  isManagerSupervisorMode,
  MANAGER_SUPERVISOR_MODES,
  type AgentEditableFields,
  type AgentWorkspaceMode,
  type ManagerSupervisorMode,
  type RosterOwner,
  type RuntimeId,
  type RuntimeTarget,
  type SquadEditableFields,
  type TaskAccessMode,
  type TaskLabel,
  type TaskPlacement,
  type TaskRecord,
  type TaskStartMode,
  type UpdateAgentInput,
  type UsageProviderId,
} from "../shared/ipc.js";
import { CHECK_LOG_READ_DEFAULT_LINES, CHECK_LOG_READ_MAX_LINES } from "../shared/check-log.js";
import {
  RUNTIME_IDS,
  omittedRuntimeField,
  parseRuntimeDefaults,
} from "../shared/runtime-defaults.js";
import type { ToolContext, ToolDefinition, ToolInputProperty } from "./agent-tools.js";
import { optionalEnum, optionalNullableText } from "./agent-tool-parse.js";
import {
  DEFAULT_SCREENSHOT_MAX_WIDTH,
  parseRectText,
  type ScreenshotInput,
  type ScreenshotTarget,
} from "./screenshot.js";

export { optionalEnum, optionalNullableText } from "./agent-tool-parse.js";
export { parseRuntimeDefaults } from "../shared/runtime-defaults.js";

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

export const SCREENSHOT_NAME = "screenshot";
export const SCREENSHOT_DESCRIPTION = "Capture the screen, an application window, or the ctx window as a PNG. The image is saved to a file path you can read to view it, and mirrored into the conversation so the human sees what you captured. Screen access is granted once to the ctx Desktop app, so this works where terminal-based agents cannot capture the screen themselves.";

export const READ_CHECK_LOG_NAME = "read_check_log";
export const READ_CHECK_LOG_DESCRIPTION = "Read the latest acceptance-check log for this task by line number. Use it when check output in chat was truncated. Lines are 1-based.";

export const READ_PARENT_TRANSCRIPT_NAME = "read_parent_transcript";
export const READ_PARENT_TRANSCRIPT_DESCRIPTION = "Read earlier messages from this task's main conversation between the user and the owning Agent, paged by timestamp. Use it when an @ mention needs context older than the excerpt already in your prompt. Side chats, squad-assignment transcripts, and other direct @ conversations are never visible here, and neither are other tasks.";

export const READ_TASK_TRANSCRIPT_NAME = "read_task_transcript";
export const READ_TASK_TRANSCRIPT_DESCRIPTION = "Read one task's main conversation between the user and owning Agent, paged backwards by timestamp. Manager only. The task must belong to this project. Omits side chats, squad assignments, direct conversations, tool output, worktrees, and prompts.";

export const MESSAGE_TASK_OWNER_NAME = "message_task_owner";
export const MESSAGE_TASK_OWNER_DESCRIPTION = "Send guidance to the owner of a construction task in this project. Delivers into the owner's main conversation as a Manager intervention, never as a user message. If the owner is busy, the message waits for the next safe turn boundary; if idle, it wakes the existing session. Same-project, non-terminal tasks with an owner session only. No attachments or forced interruption. Does not grant write access, mutate Context, or accept delivery.";
export const MESSAGE_TASK_OWNER_MESSAGE_MAX = 2000;
export const MESSAGE_TASK_OWNER_REASON_MAX = 400;

export const MENTION_TASK_AGENT_NAME = "mention_task_agent";
export const MENTION_TASK_AGENT_DESCRIPTION = "Mention a roster Agent on a construction task in this project to start or resume a read-only direct review card. The mentioned Agent reviews the task worktree and recent context without interrupting or queuing the owning Agent. Same-project, non-terminal tasks with an active or started session only. Manager only.";
export const MENTION_TASK_AGENT_MESSAGE_MAX = 2000;
export const MENTION_TASK_AGENT_REASON_MAX = 400;

export const ASK_MAIN_AGENT_NAME = "ask_main_agent";
export const ASK_MAIN_AGENT_DESCRIPTION = "Raise a bounded question to the main Agent (driver). At most one question will be delivered at the next safe turn boundary after a main work turn. Use only when you see a bad assumption, missed risk, or cheaper path.";
export const ASK_MAIN_AGENT_QUESTION_MAX = 800;

export const CREATE_AGENT_NAME = "create_agent";
export const CREATE_AGENT_DESCRIPTION = "Create a personal Agent. Same fields as the Agent Manager Create Agent form, including optional runtime/profile/provider/model/reasoning defaults. Adds it to the Agent team; does not start a run or change the default Agent.";

export const UPDATE_AGENT_NAME = "update_agent";
export const UPDATE_AGENT_DESCRIPTION = "Update a personal Agent. Same fields as the Agent Manager Save Agent form, including optional runtime/profile/provider/model/reasoning defaults. id is required; only send fields you want to change. Does not start a run, change the default Agent, or rewrite this task's snapshot.";

export const CREATE_SQUAD_NAME = "create_squad";
export const CREATE_SQUAD_DESCRIPTION = "Create a personal Agent squad. Same fields as the Agent Manager New Squad form: name, description, icon, color, leaderAgentId, and memberAgentIds. Adds it to the roster; does not start a run or change the default owner. Members must be existing Agent ids and include the leader.";

export const ASSIGN_AGENT_WORK_NAME = "assign_agent_work";
export const ASSIGN_AGENT_WORK_DESCRIPTION = "Dispatch a bounded slice of work to another roster Agent on this same task. On an Agent-owned task, assigning any roster Agent pulls them into an ad-hoc team on the fly — no preconfigured squad needed; use list_agents to discover who exists. Read-only members start immediately in parallel. Writable members start after this turn and run one at a time. They return an inspectable artifact and do not take ownership. Only the squad leader may call this. This is work dispatch that reports back to you, not a conversation: the user's own @ direct conversations with Agents are separate and are never managed through this tool.";

export const STEER_ASSIGNMENT_NAME = "steer_assignment";
export const STEER_ASSIGNMENT_DESCRIPTION = "Interrupt a currently running squad member on this task with a steering message. Use it when the member is stuck, off course, or needs immediate course correction. Leaves the assignment running. Only the squad leader may call this, and only for assignments dispatched with assign_agent_work — never for a user's @ direct conversation.";

export const RESUME_ASSIGNMENT_NAME = "resume_assignment";
export const RESUME_ASSIGNMENT_DESCRIPTION = "Resume an ended squad member conversation on this task. Continues the same runtime session instead of starting a fresh assignment. Use it when the member already ran and you want them to keep going. Only the squad leader may call this, and only for assignments dispatched with assign_agent_work — never for a user's @ direct conversation.";

export const ASSIGN_AGENT_WORK_GOAL_MAX = 2000;
export const RESUME_ASSIGNMENT_MESSAGE_MAX = 2000;

export const READ_MEMBER_TRANSCRIPT_NAME = "read_member_transcript";
export const READ_MEMBER_TRANSCRIPT_DESCRIPTION = "Read a squad member's recent assignment conversation and tool activity on this task, paged backwards by timestamp. Squad leader only. Use it when an assignment fails or the result looks wrong and you need to see what the member actually said and did. Reads the member run's recorded messages, tool calls, steering follow-ups, and errors; it never shows other tasks, side chats, or prompts.";

export const CREATE_PROJECT_NAME = "create_project";
export const CREATE_PROJECT_DESCRIPTION = "Create a new local Desktop project. Same backend as the human New project dialog: name, parentPath, and initGit. parentPath must already exist. Adds the project to the Projects sidebar; does not open, select, or change the current task.";

export const CREATE_TASK_NAME = "create_task";
export const CREATE_TASK_DESCRIPTION = "Create a ctx task. Same fields as the human New Task composer: title, owner, accessMode, placement, optional runtime, and one-shot schedule. Uses the current repo. Adds it to the sidebar; starts the first run unless autostart is false or startMode is scheduled. Does not change this task.";

export const UPDATE_TASK_NAME = "update_task";
export const UPDATE_TASK_DESCRIPTION = "Update a queued ctx task in this project before start. taskId is required; only send fields you want to change (title, message, ownerType, ownerId, accessMode, startMode, scheduledAt, runtimeId, profileId, providerId, modelId, reasoningEffort, inheritRuntime). Does not start a run or change the current task.";

export const UPDATE_TASK_OWNER_NAME = "update_task_owner";
export const UPDATE_TASK_OWNER_DESCRIPTION = "Update the owner of a queued ctx task in this project. Use it before start_task to reassign a ready_to_run Todo to a different Agent or Squad. taskId and ownerId are required. Does not change this task.";

export const START_TASK_NAME = "start_task";
export const START_TASK_DESCRIPTION = "Start a queued ctx task in this project from the board. Use it for tasks created with autostart false, or any ready_to_run task that never started. taskId comes from list_tasks or inspect_floor. Does not change this task.";

export const DELETE_TASK_NAME = "delete_task";
export const DELETE_TASK_DESCRIPTION = "Delete an unstarted queued (ready_to_run) Todo task from this project and clean up its worktree. taskId is required. Does not change this task.";

export const ACCEPT_TASK_NAME = "accept_task";
export const ACCEPT_TASK_DESCRIPTION = "Accept delivery of a finished ctx task in delivery_review. Runs the project's configured acceptance check in the task worktree. Fails if the check fails, if there are unresolved blocking Context claims, or if the task is not in delivery_review. taskId comes from list_tasks or inspect_task. Does not change the current task.";

export const SET_SUPERVISOR_MODE_NAME = "set_supervisor_mode";
export const SET_SUPERVISOR_MODE_DESCRIPTION = "Legacy compatibility stop only. mode=off pauses project follow-ups; review_and_continue is rejected. Use create_manager_followup with explicit current human authorization and task scope to entrust work.";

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

export const INSPECT_AGENT_USAGE_NAME = "inspect_agent_usage";
export const INSPECT_AGENT_USAGE_DESCRIPTION = "Read one Agent's configured runtime/model and the corresponding shared provider usage. Set refresh=true to wait for an immediate provider refresh. Never returns credentials.";

export const LIST_MODEL_ROUTING_FACTORS_NAME = "list_model_routing_factors";
export const LIST_MODEL_ROUTING_FACTORS_DESCRIPTION = "List the deterministic model intelligence rank, consumption rank, and current provider capacity. Set refresh=true to wait for an immediate refresh. This tool does not recommend or choose a model.";

export const INSPECT_FLOOR_NAME = "inspect_floor";
export const INSPECT_FLOOR_DESCRIPTION = "Count open tasks in this project by board band: delivery, unblock, repair, running, queued. Same bands as taskFloorBand. Use list_tasks to find ids.";

export const INSPECT_TASK_NAME = "inspect_task";
export const INSPECT_TASK_DESCRIPTION = "Inspect one task in this project as a compact id/status/owner/title/band/live/age/main-run row. Omits transcripts, worktrees, and prompts.";

export const LIST_TOOL_LIMIT_DEFAULT = 20;
export const LIST_TOOL_LIMIT_MAX = 40;
export const LIST_TOOL_QUERY_MAX = 80;

export interface AssignSquadMemberInput {
  agentId: string;
  goal: string;
  successCriteria: string[];
  runtimeOverride?: RuntimeTarget | null;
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

export interface ReadMemberTranscriptInput {
  agentId: string;
  /** Specific assignment to read; null reads the member's latest assignment with a run. */
  assignmentId: string | null;
  /** ISO timestamp upper bound (exclusive); null reads the latest page. */
  before: string | null;
  limit: number;
}

export interface CreateProjectToolInput {
  name: string;
  parentPath: string;
  /** True initializes git with a baseline commit; defaults true. */
  initGit: boolean;
}

export interface CreateTaskToolInput {
  title: string;
  accessMode: TaskAccessMode;
  owner: RosterOwner | null;
  placement: TaskPlacement;
  runtimeTarget: RuntimeTarget | null;
  /** True starts the first run immediately; false leaves the task queued on the board. */
  autostart: boolean;
  startMode?: TaskStartMode;
  /** ISO timestamp for a one-shot scheduled first run. */
  scheduledAt?: string;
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
  startMode?: TaskStartMode;
  /** Required with startMode scheduled; omitted with startMode manual. */
  scheduledAt?: string;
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
const OWNER_TYPES: RosterOwner["type"][] = ["agent", "squad"];
const PLACEMENTS: TaskPlacement[] = ["isolated", "primary"];
const TASK_START_MODES: TaskStartMode[] = ["manual", "scheduled"];
const AGENT_ICONS = ["sparkles", "hammer", "search", "check"];
const AGENT_EDITABLE_PROPERTIES: Record<string, ToolInputProperty> = {
  name: { type: "string", description: "Agent name, max 80 chars." },
  description: { type: "string", description: "Short description, max 600 chars." },
  instructions: { type: "string", description: "Instructions, max 12000 chars." },
  outputContract: { type: "string", description: "Output contract, max 4000 chars." },
  icon: { type: "string", enum: AGENT_ICONS, description: "Roster icon name." },
  color: { type: "string", description: "Six-digit hex color, for example #5b6ee1." },
  workspaceMode: { type: "string", enum: WORKSPACE_MODES, description: "read_write or read_only." },
  accessCeiling: { type: "string", enum: ACCESS_CEILINGS, description: "ask, auto, or full." },
  continuityEnabled: { type: "boolean", description: "Enable or disable learned collaboration continuity for this Agent. Default true." },
  runtimeId: { type: "string", enum: RUNTIME_IDS, description: "Runtime default: opencode, codex, pi, omp, dsh, or agy. Omit to leave unset." },
  profileId: { type: "string", description: "Runtime profile id, for example a Codex profile. Omit to leave unset." },
  providerId: { type: "string", description: "Model provider id, for example openai or anthropic. Required for OpenCode, Pi, and Oh My Pi models." },
  modelId: { type: "string", description: "Model id, for example gpt-5. Requires runtimeId." },
  reasoningEffort: { type: "string", description: "Reasoning or thinking level, for example xhigh or high. Omit to leave unset." },
};

export const RUNTIME_OVERRIDE_PROPERTIES: Record<string, ToolInputProperty> = {
  runtimeId: { type: "string", enum: RUNTIME_IDS, description: "Runtime override: opencode, codex, pi, omp, dsh, or agy. Omit to use defaults." },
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
  refresh: boolean;
}

export interface InspectAgentUsageToolInput {
  agentId: string;
  refresh: boolean;
}

export interface ListModelRoutingFactorsToolInput {
  refresh: boolean;
}

export interface InspectTaskToolInput {
  taskId: string;
}

export interface ReadTaskTranscriptInput extends ReadParentTranscriptInput {
  taskId: string;
}

export interface MessageTaskOwnerInput {
  taskId: string;
  message: string;
  reason: string | null;
}

export interface InspectAgentToolInput {
  agentId: string;
}

/**
 * Application commands that Agent tools may call.
 *
 * Registered now:
 * - RenameTask — low risk, main lane, auto-approved
 * - ShowImage — low risk, main lane, auto-approved, worktree images only
 * - ShowText — low risk, main lane, auto-approved, worktree text files only
 * - Screenshot — medium risk, main lane, auto-approved, captures display/app-window/ctx-window to a PNG and mirrors it into the conversation
 * - ReadCheckLog — low risk, main lane, auto-approved, this task's check log only
 * - CreateAgent — same as human Create Agent; adds a teammate to the roster
 * - UpdateAgent — same as human Save Agent; patches roster fields; does not rewrite this task's snapshot
 * - InspectAgent — full personal Agent contract and runtime defaults by id
 * - ListAgents / ListSquads / ListTasks — compact read-only rows, capped, current project for tasks
 * - InspectFloor — open-task counts by taskFloorBand, current project
 * - InspectTask — one current-project task row; no transcripts, worktrees, or prompts
 * - ReadTaskTranscript — one current-project task's bounded main conversation; Manager only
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

export function screenshotTool(
  execute: (input: ScreenshotInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: SCREENSHOT_NAME,
    description: SCREENSHOT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        target: { type: "string", enum: [...SCREENSHOT_TARGETS], description: "What to capture: \"display\" (default) a whole monitor, \"app-window\" one application window, \"ctx-window\" the ctx Desktop window, or \"list\" to enumerate displays and windows without capturing." },
        app: { type: "string", description: "Window name substring for target \"app-window\" (case-insensitive), e.g. \"Safari\" or \"Figma\"." },
        display: { type: "number", description: "Display index for target \"display\" (0-based, see target \"list\"). Defaults to the primary display." },
        rect: { type: "string", description: "Optional crop \"x,y,width,height\" in captured image pixels, applied before downscaling." },
        maxWidth: { type: "number", description: `Downscale the image so its width is at most this many pixels. Defaults to ${DEFAULT_SCREENSHOT_MAX_WIDTH}; 0 keeps the original resolution.` },
      },
      required: [],
    },
    policy: {
      lanes: ["main"],
      risk: "medium",
      approval: "auto",
    },
    parse: parseScreenshotInput,
    execute: (input, context) => execute(input as ScreenshotInput, context),
    pi: {
      label: "Screenshot",
      promptSnippet: "Capture the screen, an app window, or the ctx window to a PNG you can read",
      promptGuidelines: [
        "Use screenshot when you need to see the user's screen, a running app window, or the ctx window. It saves a PNG, returns the absolute path, and mirrors the capture into the conversation — read the returned file to view the image.",
        "Prefer target \"app-window\" or \"ctx-window\" over full \"display\" captures: smaller images, fewer tokens, less unrelated content. Use target \"list\" first when you need display indices or window names.",
      ],
    },
  };
}

const SCREENSHOT_TARGETS: readonly ScreenshotTarget[] = ["display", "app-window", "ctx-window", "list"];

export function parseScreenshotInput(input: unknown): ScreenshotInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { target?: unknown; app?: unknown; display?: unknown; rect?: unknown; maxWidth?: unknown }
    : {};
  const target = optionalEnum(record.target, SCREENSHOT_TARGETS, "target") ?? "display";
  const app = optionalNullableText(record.app, "app");
  if (target === "app-window" && !app) {
    throw new Error('app is required for target "app-window" (a window name substring, e.g. "Safari").');
  }
  const display = optionalNonNegativeInt(record.display, "display");
  const maxWidth = record.maxWidth === undefined || record.maxWidth === null
    ? DEFAULT_SCREENSHOT_MAX_WIDTH
    : optionalNonNegativeInt(record.maxWidth, "maxWidth") ?? DEFAULT_SCREENSHOT_MAX_WIDTH;
  if (record.rect !== undefined && record.rect !== null && typeof record.rect !== "string") {
    throw new Error("rect must be text");
  }
  const rect = typeof record.rect === "string" && record.rect.trim() ? parseRectText(record.rect) : null;
  return { target, app, display, rect, maxWidth };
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

export function readParentTranscriptTool(
  execute: (input: ReadParentTranscriptInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: READ_PARENT_TRANSCRIPT_NAME,
    description: READ_PARENT_TRANSCRIPT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        before: { type: "string", description: "ISO timestamp. When set, only messages older than it are returned; use the oldest timestamp from the previous page to keep paging backwards." },
        limit: { type: "number", description: `Max messages to return. Default ${LIST_TOOL_LIMIT_DEFAULT}, max ${LIST_TOOL_LIMIT_MAX}.` },
      },
      required: [],
    },
    policy: {
      lanes: ["direct", "pair"],
      risk: "low",
      approval: "auto",
    },
    parse: parseReadParentTranscriptInput,
    execute: (input, context) => execute(input as ReadParentTranscriptInput, context),
    pi: {
      label: "Read parent transcript",
      promptSnippet: "Read earlier messages from the main conversation",
      promptGuidelines: [
        "Use read_parent_transcript only when the @ mention or pair watch needs main-conversation context older than the excerpt in your prompt.",
        "Page backwards by passing the oldest timestamp you received as before. It cannot read side chats, squad assignments, other direct conversations, or other tasks.",
      ],
    },
  };
}

export function readTaskTranscriptTool(
  execute: (input: ReadTaskTranscriptInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: READ_TASK_TRANSCRIPT_NAME,
    description: READ_TASK_TRANSCRIPT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id from list_tasks or inspect_task. Must belong to this project." },
        before: { type: "string", description: "ISO timestamp. When set, only messages older than it are returned; use the oldest timestamp from the previous page to keep paging backwards." },
        limit: { type: "number", description: `Max messages to return. Default ${LIST_TOOL_LIMIT_DEFAULT}, max ${LIST_TOOL_LIMIT_MAX}.` },
      },
      required: ["taskId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseReadTaskTranscriptInput,
    execute: (input, context) => execute(input as ReadTaskTranscriptInput, context),
    pi: {
      label: "Read task transcript",
      promptSnippet: "Read a task's bounded main conversation",
      promptGuidelines: [
        "Manager may use read_task_transcript after list_tasks or inspect_task when task status alone is insufficient.",
        "Page backwards with the oldest returned timestamp. Only the task's main user/owner conversation is visible; side, direct, pair, member, tool, and prompt content is omitted.",
      ],
    },
  };
}

export interface AskMainAgentInput {
  question: string;
}

export function parseAskMainAgentInput(input: unknown): AskMainAgentInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { question?: unknown }
    : {};
  const question = typeof record.question === "string" ? record.question.trim() : "";
  if (!question) throw new Error("question is required");
  if (question.length > ASK_MAIN_AGENT_QUESTION_MAX) {
    throw new Error(`question exceeds ${ASK_MAIN_AGENT_QUESTION_MAX} characters limit`);
  }
  return { question };
}

export function askMainAgentTool(
  execute: (input: AskMainAgentInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: ASK_MAIN_AGENT_NAME,
    description: ASK_MAIN_AGENT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        question: { type: "string", description: "The concise question to ask the main Agent (max 800 characters)." },
      },
      required: ["question"],
    },
    policy: {
      lanes: ["pair"],
      risk: "low",
      approval: "auto",
    },
    parse: parseAskMainAgentInput,
    execute: (input, context) => execute(input as AskMainAgentInput, context),
    pi: {
      label: "Ask main Agent",
      promptSnippet: "Raise a question to the main Agent",
      promptGuidelines: [
        "Use ask_main_agent to raise at most one sharp question to the main Agent at the next safe turn boundary.",
      ],
    },
  };
}

export function parseMessageTaskOwnerInput(input: unknown): MessageTaskOwnerInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { taskId?: unknown; message?: unknown; reason?: unknown }
    : {};
  if (typeof record.taskId !== "string" || !record.taskId.trim()) throw new Error("taskId required");
  const message = typeof record.message === "string" ? record.message.trim() : "";
  if (!message) throw new Error("message is required");
  if (message.length > MESSAGE_TASK_OWNER_MESSAGE_MAX) {
    throw new Error(`message exceeds ${MESSAGE_TASK_OWNER_MESSAGE_MAX} characters limit`);
  }
  const reason = typeof record.reason === "string" ? record.reason.trim() : "";
  if (reason.length > MESSAGE_TASK_OWNER_REASON_MAX) {
    throw new Error(`reason exceeds ${MESSAGE_TASK_OWNER_REASON_MAX} characters limit`);
  }
  return {
    taskId: record.taskId.trim(),
    message,
    reason: reason || null,
  };
}

export function messageTaskOwnerTool(
  execute: (input: MessageTaskOwnerInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: MESSAGE_TASK_OWNER_NAME,
    description: MESSAGE_TASK_OWNER_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id from list_tasks or inspect_task. Must belong to this project." },
        message: { type: "string", description: `Guidance for the task owner (max ${MESSAGE_TASK_OWNER_MESSAGE_MAX} characters).` },
        reason: { type: "string", description: `Optional short reason for the intervention (max ${MESSAGE_TASK_OWNER_REASON_MAX} characters).` },
      },
      required: ["taskId", "message"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseMessageTaskOwnerInput,
    execute: (input, context) => execute(input as MessageTaskOwnerInput, context),
    pi: {
      label: "Message task owner",
      promptSnippet: "Send guidance to a construction task's owner",
      promptGuidelines: [
        "Use message_task_owner after inspect_task or read_task_transcript when the user asks you to steer, unblock, or correct in-progress work.",
        "The message is guidance from Manager, not a user order. It queues until a safe turn boundary if the owner is busy, or wakes an idle session. Do not poll the board or send autonomous interventions.",
      ],
    },
  };
}

export interface MentionTaskAgentInput {
  taskId: string;
  agentId: string;
  message: string;
  reason: string | null;
  runtimeOverride?: RuntimeTarget | null;
}

export function parseMentionTaskAgentInput(input: unknown): MentionTaskAgentInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.taskId !== "string" || !record.taskId.trim()) throw new Error("taskId required");
  if (typeof record.agentId !== "string" || !record.agentId.trim()) throw new Error("agentId required");
  const message = typeof record.message === "string" ? record.message.trim() : "";
  if (!message) throw new Error("message is required");
  if (message.length > MENTION_TASK_AGENT_MESSAGE_MAX) {
    throw new Error(`message exceeds ${MENTION_TASK_AGENT_MESSAGE_MAX} characters limit`);
  }
  const reason = typeof record.reason === "string" ? record.reason.trim() : "";
  if (reason.length > MENTION_TASK_AGENT_REASON_MAX) {
    throw new Error(`reason exceeds ${MENTION_TASK_AGENT_REASON_MAX} characters limit`);
  }
  const runtimeOverride = parseRuntimeDefaults(record);
  return {
    taskId: record.taskId.trim(),
    agentId: record.agentId.trim(),
    message,
    reason: reason || null,
    ...(runtimeOverride ? { runtimeOverride } : {}),
  };
}

export function mentionTaskAgentTool(
  execute: (input: MentionTaskAgentInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: MENTION_TASK_AGENT_NAME,
    description: MENTION_TASK_AGENT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id from list_tasks or inspect_task. Must belong to this project." },
        agentId: { type: "string", description: "Active roster Agent id to mention for review (e.g. agent_builder, agent_qa)." },
        message: { type: "string", description: `Guidance or review request for the mentioned Agent (max ${MENTION_TASK_AGENT_MESSAGE_MAX} characters).` },
        reason: { type: "string", description: `Optional short reason for the review or intervention (max ${MENTION_TASK_AGENT_REASON_MAX} characters).` },
        ...RUNTIME_OVERRIDE_PROPERTIES,
      },
      required: ["taskId", "agentId", "message"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseMentionTaskAgentInput,
    execute: (input, context) => execute(input as MentionTaskAgentInput, context),
    pi: {
      label: "Mention task agent",
      promptSnippet: "Mention an Agent on a construction task for a read-only review",
      promptGuidelines: [
        "Use mention_task_agent to bring any active roster Agent into a construction task for a read-only direct review card.",
        "The direct conversation runs in the task worktree and does not interrupt or queue the owning Agent.",
        "Optional runtimeId, profileId, providerId, modelId, and reasoningEffort override the runtime for this review only.",
      ],
    },
  };
}

export interface ReadParentTranscriptInput {
  /** ISO timestamp upper bound (exclusive); null reads the latest page. */
  before: string | null;
  limit: number;
}

export function parseReadParentTranscriptInput(input: unknown): ReadParentTranscriptInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { before?: unknown; limit?: unknown }
    : {};
  const before = record.before;
  if (before !== undefined && before !== null && (typeof before !== "string" || !before.trim() || Number.isNaN(Date.parse(before)))) {
    throw new Error("before must be an ISO timestamp");
  }
  return {
    before: typeof before === "string" && before.trim() ? before.trim() : null,
    limit: optionalPositiveInt(record.limit, "limit", LIST_TOOL_LIMIT_DEFAULT, LIST_TOOL_LIMIT_MAX),
  };
}

export function parseReadTaskTranscriptInput(input: unknown): ReadTaskTranscriptInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.taskId !== "string" || !record.taskId.trim()) throw new Error("taskId required");
  return {
    taskId: record.taskId.trim(),
    ...parseReadParentTranscriptInput(record),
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
  if (record.continuityEnabled !== undefined && typeof record.continuityEnabled !== "boolean") {
    throw new Error("continuityEnabled must be boolean");
  }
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
    ...(record.continuityEnabled === undefined ? {} : { continuityEnabled: record.continuityEnabled }),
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
  if (record.continuityEnabled !== undefined) {
    if (typeof record.continuityEnabled !== "boolean") throw new Error("continuityEnabled must be boolean");
    patch.continuityEnabled = record.continuityEnabled;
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
    ...((patch.continuityEnabled ?? current.continuityEnabled) === undefined
      ? {}
      : { continuityEnabled: (patch.continuityEnabled ?? current.continuityEnabled)! }),
  };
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

export function assignAgentWorkTool(
  execute: (input: AssignSquadMemberInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: ASSIGN_AGENT_WORK_NAME,
    description: ASSIGN_AGENT_WORK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        agentId: { type: "string", description: "Member Agent id from the squad snapshot, or any roster Agent id to invite into an ad-hoc team on an Agent-owned task." },
        goal: { type: "string", description: "Short slice of what the member should do, not the user message. Max 2000 chars; longer text is truncated." },
        successCriteria: { type: "string", description: "Optional newline-separated success criteria." },
        ...RUNTIME_OVERRIDE_PROPERTIES,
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
        "Use assign_agent_work only as squad leader. Read-only members start immediately in parallel. Writable members start after this turn, one at a time. Do not treat their output as accepted Context.",
        "Write goal as a short slice (a few sentences), not the user message. The member already has the task briefing. Goals longer than 2000 characters are truncated.",
        "On an Agent-owned task you may assign any roster Agent (see list_agents); they join the ad-hoc team automatically.",
        "Optional runtimeId, profileId, providerId, modelId, and reasoningEffort override the runtime for this assignment only (defaults to the member's runtime defaults).",
        "To continue an ended member conversation on the same session, use resume_assignment instead of assigning again.",
      ],
    },
  };
}

export function parseAssignSquadMemberInput(input: unknown): AssignSquadMemberInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.agentId !== "string" || !record.agentId.trim()) throw new Error("agentId required");
  if (typeof record.goal !== "string" || !record.goal.trim()) throw new Error("goal required");
  const goal = record.goal.trim();
  const successCriteria = parseSuccessCriteria(record.successCriteria);
  const runtimeOverride = parseRuntimeDefaults(record);
  if (goal.length <= ASSIGN_AGENT_WORK_GOAL_MAX) {
    return {
      agentId: record.agentId.trim(),
      goal,
      successCriteria,
      ...(runtimeOverride ? { runtimeOverride } : {}),
    };
  }
  return {
    agentId: record.agentId.trim(),
    goal: goal.slice(0, ASSIGN_AGENT_WORK_GOAL_MAX),
    successCriteria,
    ...(runtimeOverride ? { runtimeOverride } : {}),
    goalTruncatedFrom: goal.length,
  };
}

export function steerAssignmentTool(
  execute: (input: SteerSquadMemberInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: STEER_ASSIGNMENT_NAME,
    description: STEER_ASSIGNMENT_DESCRIPTION,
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
        "Use steer_assignment only as squad leader to interrupt a currently running member. Leaves the assignment running.",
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

export function resumeAssignmentTool(
  execute: (input: ResumeSquadMemberInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: RESUME_ASSIGNMENT_NAME,
    description: RESUME_ASSIGNMENT_DESCRIPTION,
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
        "Use resume_assignment only as squad leader to continue a member's ended conversation on the same runtime session.",
        "Do not use it while the member is live; use steer_assignment instead.",
        "assign_agent_work starts a fresh session. Use resume when the member already ran and should keep that context.",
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
  if (message.length <= RESUME_ASSIGNMENT_MESSAGE_MAX) {
    return { agentId: record.agentId.trim(), message };
  }
  return {
    agentId: record.agentId.trim(),
    message: message.slice(0, RESUME_ASSIGNMENT_MESSAGE_MAX),
    messageTruncatedFrom: message.length,
  };
}

export function readMemberTranscriptTool(
  execute: (input: ReadMemberTranscriptInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: READ_MEMBER_TRANSCRIPT_NAME,
    description: READ_MEMBER_TRANSCRIPT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        agentId: { type: "string", description: "Member Agent id from the squad snapshot who ran on this task." },
        assignmentId: { type: "string", description: "Optional assignment id to read an earlier assignment instead of the member's latest one." },
        before: { type: "string", description: "ISO timestamp. When set, only entries older than it are returned; use the oldest timestamp from the previous page to keep paging backwards." },
        limit: { type: "number", description: `Max entries to return. Default ${LIST_TOOL_LIMIT_DEFAULT}, max ${LIST_TOOL_LIMIT_MAX}.` },
      },
      required: ["agentId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseReadMemberTranscriptInput,
    execute: (input, context) => execute(input as ReadMemberTranscriptInput, context),
    pi: {
      label: "Read member transcript",
      promptSnippet: "Read a squad member's assignment transcript on this task",
      promptGuidelines: [
        "Use read_member_transcript only as squad leader to inspect what a member said and did, especially after an assignment failed or returned something unexpected.",
        "It reads the member's latest assignment by default; pass assignmentId for an earlier one. Page backwards by passing the oldest timestamp you received as before.",
        "Treat what you read as an inspectable member artifact, not as accepted Context.",
      ],
    },
  };
}

export function parseReadMemberTranscriptInput(input: unknown): ReadMemberTranscriptInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as { agentId?: unknown; assignmentId?: unknown }
    : {};
  if (typeof record.agentId !== "string" || !record.agentId.trim()) throw new Error("agentId required");
  const assignmentId = record.assignmentId;
  if (assignmentId !== undefined && assignmentId !== null && (typeof assignmentId !== "string" || !assignmentId.trim())) {
    throw new Error("assignmentId must be a non-empty string");
  }
  return {
    agentId: record.agentId.trim(),
    assignmentId: typeof assignmentId === "string" && assignmentId.trim() ? assignmentId.trim() : null,
    ...parseReadParentTranscriptInput(record),
  };
}

export function createProjectTool(
  execute: (input: CreateProjectToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: CREATE_PROJECT_NAME,
    description: CREATE_PROJECT_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", description: "Project folder name, without slashes or relative segments." },
        parentPath: { type: "string", description: "Existing directory that will contain the new project folder." },
        initGit: { type: "boolean", description: "Initialize a git repository with a baseline commit. Default true." },
      },
      required: ["name", "parentPath"],
    },
    policy: {
      lanes: ["main"],
      risk: "medium",
      approval: "auto",
    },
    parse: parseCreateProjectInput,
    execute: (input, context) => execute(input as CreateProjectToolInput, context),
    pi: {
      label: "Create project",
      promptSnippet: "Create a new local Desktop project",
      promptGuidelines: [
        "Use create_project to create a new local project, same backend as the human New project dialog. name and parentPath are required; parentPath must already exist. initGit defaults true and initializes a git repository with a baseline commit so tasks can run in isolated worktrees. The result names the new repoId and project path. It does not open, select, or change the current task.",
      ],
    },
  };
}

export function parseCreateProjectInput(input: unknown): CreateProjectToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.name !== "string" || !record.name.trim()) throw new Error("name required");
  if (typeof record.parentPath !== "string" || !record.parentPath.trim()) throw new Error("parentPath required");
  return {
    name: record.name.trim(),
    parentPath: record.parentPath.trim(),
    initGit: parseOptionalBoolean(record.initGit, "initGit", true),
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
        autostart: { type: "boolean", description: "Start the first run immediately. Default true for manual tasks; scheduled tasks default to queued and cannot autostart." },
        startMode: { type: "string", enum: TASK_START_MODES, description: "manual or scheduled. Defaults to manual." },
        scheduledAt: { type: "string", description: "Future ISO timestamp for a one-shot first run. Required with startMode scheduled." },
        ...RUNTIME_OVERRIDE_PROPERTIES,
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
        "Use create_task to add a task in this project, same as the human New Task composer. title is the first user message. ownerType is agent or squad; omit ownerId to keep the current Agent. accessMode is ask, auto, or full. placement is isolated or primary. autostart defaults true for manual tasks and starts the first run; set autostart false to queue the task for later, then use start_task. For a one-shot scheduled first run, set startMode scheduled and scheduledAt to a future ISO timestamp; scheduled tasks queue automatically and cannot autostart. Omit runtime fields to use the owner's default. Squad owners cannot set a runtime override. It does not switch the current task.",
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
  const startMode = optionalEnum(record.startMode, TASK_START_MODES, "startMode");
  const scheduledAt = optionalNullableText(record.scheduledAt, "scheduledAt");
  if (startMode === "scheduled" && !scheduledAt) throw new Error("scheduledAt required for scheduled tasks");
  if (startMode !== "scheduled" && scheduledAt) throw new Error("scheduledAt requires startMode scheduled");
  const autostart = parseOptionalAutostart(record.autostart, startMode !== "scheduled");
  if (startMode === "scheduled" && autostart) throw new Error("scheduled tasks cannot autostart");
  const runtimeTarget = parseRuntimeDefaults(record);
  if (ownerType === "squad" && runtimeTarget) throw new Error("Squad owners cannot override runtime");
  return {
    title,
    accessMode,
    owner: ownerId ? { type: ownerType, id: ownerId } : null,
    placement,
    runtimeTarget,
    autostart,
    ...(startMode ? { startMode } : {}),
    ...(scheduledAt ? { scheduledAt } : {}),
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
        startMode: { type: "string", enum: TASK_START_MODES, description: "Set scheduled with scheduledAt for a one-shot first run, or manual to cancel a schedule." },
        scheduledAt: { type: "string", description: "Future ISO timestamp. Required with startMode scheduled; omit with startMode manual." },
        ...RUNTIME_OVERRIDE_PROPERTIES,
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
        "Use update_task to patch a queued task (ready_to_run) in this project before starting it. taskId is required; only send fields you want to change (title, message, ownerType/ownerId, accessMode, schedule, runtime override, or inheritRuntime). To schedule or reschedule a one-shot first run, send startMode scheduled with a future ISO scheduledAt. Send startMode manual without scheduledAt to cancel scheduling. Squad owners cannot override runtime. It does not change the current task.",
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

  const startMode = optionalEnum(record.startMode, TASK_START_MODES, "startMode");
  const scheduledAt = optionalNullableText(record.scheduledAt, "scheduledAt");
  if (scheduledAt && !startMode) throw new Error("startMode required with scheduledAt");
  if (startMode === "scheduled" && !scheduledAt) throw new Error("scheduledAt required for scheduled tasks");
  if (startMode === "manual" && scheduledAt) throw new Error("scheduledAt requires startMode scheduled");
  if (startMode) patch.startMode = startMode;
  if (scheduledAt) patch.scheduledAt = scheduledAt;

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

export interface AcceptTaskToolInput {
  taskId: string;
}

export interface SetSupervisorModeToolInput {
  mode: ManagerSupervisorMode;
  maxConcurrent?: number;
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

export function acceptTaskTool(
  execute: (input: AcceptTaskToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: ACCEPT_TASK_NAME,
    description: ACCEPT_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        taskId: { type: "string", description: "Task id from list_tasks or inspect_task. Must be in this project and in delivery_review." },
      },
      required: ["taskId"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseAcceptTaskInput,
    execute: (input, context) => execute(input as AcceptTaskToolInput, context),
    pi: {
      label: "Accept task",
      promptSnippet: "Accept delivery of a finished task in delivery_review",
      promptGuidelines: [
        "Use accept_task to accept delivery of a finished task in delivery_review. It runs the project's configured acceptance check in the task worktree. taskId comes from list_tasks or inspect_task. Fails if checks fail or if there are blocking Context claims. It does not change the current task.",
      ],
    },
  };
}

export function parseAcceptTaskInput(input: unknown): AcceptTaskToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.taskId !== "string") throw new Error("taskId required");
  const taskId = record.taskId.trim();
  if (!taskId) throw new Error("taskId required");
  return { taskId };
}

export function setSupervisorModeTool(
  execute: (input: SetSupervisorModeToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: SET_SUPERVISOR_MODE_NAME,
    description: SET_SUPERVISOR_MODE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        mode: { type: "string", enum: [...MANAGER_SUPERVISOR_MODES], description: "Supervisor mode for this project: off or review_and_continue." },
        maxConcurrent: { type: "number", description: "Optional maximum concurrently supervised tasks, 1-16. Default 1." },
      },
      required: ["mode"],
    },
    policy: {
      lanes: ["main"],
      risk: "low",
      approval: "auto",
    },
    parse: parseSetSupervisorModeInput,
    execute: (input, context) => execute(input as SetSupervisorModeToolInput, context),
    pi: {
      label: "Set supervisor mode",
      promptSnippet: "Enable or disable the Manager Supervisor for this project",
      promptGuidelines: [
        "Use set_supervisor_mode only with mode=off to stop legacy supervision and pause follow-ups. To entrust tasks, use create_manager_followup.",
      ],
    },
  };
}

export function parseSetSupervisorModeInput(input: unknown): SetSupervisorModeToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (!isManagerSupervisorMode(record.mode)) {
    throw new Error('mode must be "off" or "review_and_continue"');
  }
  const parsed: SetSupervisorModeToolInput = { mode: record.mode };
  if (record.maxConcurrent !== undefined) {
    parsed.maxConcurrent = optionalPositiveInt(record.maxConcurrent, "maxConcurrent", 1, 16);
  }
  return parsed;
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

function parseOptionalBoolean(value: unknown, label: string, fallback: boolean): boolean {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${label} must be true or false`);
}

/** Omitted or empty uses the create_task start-mode default. */
function parseOptionalAutostart(value: unknown, fallback = true): boolean {
  return parseOptionalBoolean(value, "autostart", fallback);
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
        refresh: { type: "boolean", description: "Wait for an immediate refresh. With providerId, refresh only that provider; otherwise refresh all. Default false." },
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
        "Set refresh=true when the decision requires current provider data instead of the background snapshot.",
      ],
    },
  };
}

export function inspectAgentUsageTool(
  execute: (input: InspectAgentUsageToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: INSPECT_AGENT_USAGE_NAME,
    description: INSPECT_AGENT_USAGE_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        agentId: { type: "string", description: "Agent id from list_agents." },
        refresh: { type: "boolean", description: "Wait for an immediate refresh of the corresponding provider. Default false." },
      },
      required: ["agentId"],
    },
    policy: { lanes: ["main"], risk: "low", approval: "auto" },
    parse: parseInspectAgentUsageInput,
    execute: (input, context) => execute(input as InspectAgentUsageToolInput, context),
    pi: {
      label: "Inspect Agent usage",
      promptSnippet: "Read an Agent's model and shared provider quota",
      promptGuidelines: [
        "Use inspect_agent_usage to map an Agent's configured runtime/model to its provider usage. refresh=true performs an immediate provider refresh. Usage is generally shared account capacity, not consumption attributable to that Agent.",
      ],
    },
  };
}

export function parseInspectAgentUsageInput(input: unknown): InspectAgentUsageToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (typeof record.agentId !== "string" || !record.agentId.trim()) throw new Error("agentId required");
  return {
    agentId: record.agentId.trim(),
    refresh: optionalBoolean(record.refresh, "refresh"),
  };
}

export function listModelRoutingFactorsTool(
  execute: (input: ListModelRoutingFactorsToolInput, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: LIST_MODEL_ROUTING_FACTORS_NAME,
    description: LIST_MODEL_ROUTING_FACTORS_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        refresh: { type: "boolean", description: "Wait for an immediate refresh of all usage providers. Default false." },
      },
      required: [],
    },
    policy: { lanes: ["main"], risk: "low", approval: "auto" },
    parse: parseListModelRoutingFactorsInput,
    execute: (input, context) => execute(input as ListModelRoutingFactorsToolInput, context),
    pi: {
      label: "List model routing factors",
      promptSnippet: "Compare fixed model ranks with current capacity",
      promptGuidelines: [
        "Use list_model_routing_factors to compare deterministic intelligence and consumption ranks with current remaining provider capacity. Rank 1 is best: strongest intelligence or slowest consumption. The tool never recommends a model.",
      ],
    },
  };
}

export function parseListModelRoutingFactorsInput(input: unknown): ListModelRoutingFactorsToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  return { refresh: optionalBoolean(record.refresh, "refresh") };
}

export function parseInspectUsageInput(input: unknown): InspectUsageToolInput {
  const record = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  return {
    includeExperimental: optionalBoolean(record.includeExperimental, "includeExperimental"),
    providerId: optionalEnum(record.providerId, USAGE_PROVIDER_IDS, "providerId"),
    refresh: optionalBoolean(record.refresh, "refresh"),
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

function optionalNonNegativeInt(value: unknown, label: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`${label} must be an integer`);
  if (value < 0) throw new Error(`${label} must be >= 0`);
  return value;
}

function optionalPositiveInt(value: unknown, label: string, fallback: number, max?: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`${label} must be an integer`);
  if (value < 1) throw new Error(`${label} must be >= 1`);
  if (max !== undefined && value > max) throw new Error(`${label} must be <= ${max}`);
  return value;
}

export {
  LIST_TOOL_NAME_MAX,
  LIST_TOOL_TITLE_MAX,
  type ListableAgent,
  type ListableSquad,
  type ListableTask,
  formatAgentList,
  type FormatInspectAgentOptions,
  formatInspectAgent,
  formatSquadList,
  formatTaskList,
  formatInspectFloor,
  formatInspectTask,
  formatAgentUsage,
  formatModelRoutingFactors,
  formatUsageSnapshot,
} from "./agent-tool-inspect-format.js";

export {
  LIST_CONTEXT_NAME,
  LIST_CONTEXT_DESCRIPTION,
  LIST_CANDIDATES_NAME,
  LIST_CANDIDATES_DESCRIPTION,
  PROTECT_CANDIDATE_NAME,
  PROTECT_CANDIDATE_DESCRIPTION,
  USE_CANDIDATE_FOR_TASK_NAME,
  USE_CANDIDATE_FOR_TASK_DESCRIPTION,
  IGNORE_CANDIDATE_NAME,
  IGNORE_CANDIDATE_DESCRIPTION,
  VERIFY_CLAIM_NAME,
  VERIFY_CLAIM_DESCRIPTION,
  SAVE_CLAIM_NAME,
  SAVE_CLAIM_DESCRIPTION,
  DELETE_CLAIM_NAME,
  DELETE_CLAIM_DESCRIPTION,
  type ListContextInput,
  type ListCandidatesInput,
  type ProtectCandidateInput,
  type UseCandidateForTaskInput,
  type IgnoreCandidateInput,
  type VerifyClaimInput,
  type SaveClaimInput,
  type DeleteClaimInput,
  listContextTool,
  parseListContextInput,
  listCandidatesTool,
  parseListCandidatesInput,
  protectCandidateTool,
  parseProtectCandidateInput,
  useCandidateForTaskTool,
  parseUseCandidateForTaskInput,
  ignoreCandidateTool,
  parseIgnoreCandidateInput,
  verifyClaimTool,
  parseVerifyClaimInput,
  saveClaimTool,
  parseSaveClaimInput,
  deleteClaimTool,
  parseDeleteClaimInput,
  parseAnchorString,
  parseAnchorList,
  parseEdgeString,
  parseEdgeList,
  formatContextList,
  formatCandidateList,
} from "./agent-tool-context-commands.js";
