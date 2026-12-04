import type { ToolContext, ToolDefinition } from "./agent-tools.js";
import { parseCreateFollowup, parseFollowupUpdate, type CreateManagerFollowupInput, type UpdateManagerFollowupInput } from "../shared/manager-followups.js";
export function managerFollowupTools(handlers: {
  create: (input: CreateManagerFollowupInput, context: ToolContext) => Promise<string>;
  update: (input: UpdateManagerFollowupInput, context: ToolContext) => Promise<string>;
  list: (context: ToolContext) => Promise<string>;
}): ToolDefinition[] {
  const policy = { lanes: ["main" as const], risk: "low" as const, approval: "auto" as const };
  return [
    {
      name: "create_manager_followup",
      description: "Save a visible, durable, cancellable follow-up entrusted by the current human message. Not a new grant of authority. Pass explicit task ids in priority order, or an empty taskIds for a project-wide standing entrustment whose task list you maintain through triage turns. Gemini is observation only. Never call from a background turn.",
      inputSchema: { type: "object", additionalProperties: false, required: ["goal", "taskIds", "constraints", "stopCondition", "startTasks", "repairTasks"], properties: {
          goal: { type: "string" }, taskIds: { type: "string", description: "Comma-separated task ids in priority order; empty string entrusts the whole project (current and future tasks are triaged by you)." }, constraints: { type: "string", description: "Current human boundaries; write none only when none were specified." }, stopCondition: { type: "string", description: "When to stop or ask the human." }, startTasks: { type: "boolean", description: "Human explicitly authorized starting these tasks." }, repairTasks: { type: "boolean", description: "Human authorized bounded corrections in existing owner sessions." },
          autoAccept: { type: "boolean", description: "Human explicitly authorized automatic delivery acceptance when the project check passes." }, createTasks: { type: "boolean", description: "Human explicitly authorized creating new tasks under this entrustment during triage." },
          budgetShare: { type: "number", description: "Max percent (1-100) of a provider usage window this entrustment may consume; omit to use the default." }, stallLimit: { type: "number", description: "Consecutive no-progress actions before a task is handed back to the human (1-50, default 10)." },
        } },
      policy,
      parse: parseCreateFollowup,
      execute: (input, ctx) => handlers.create(input as CreateManagerFollowupInput, ctx),
    },
    {
      name: "update_manager_followup", description: "Maintain a follow-up. From a human turn: pause, cancel, resume, update boundaries, adjust switches/budget, add or decline tasks. From an authorized triage turn: only addTaskIds, declineTaskIds, or reorder taskIds — never switches, budget, goal, or boundaries. On a new human message, inspect existing arrangements and apply the latest boundaries before resuming.",
      inputSchema: { type: "object", additionalProperties: false, required: ["id", "operation"], properties: {
          id: { type: "string" }, operation: { type: "string", enum: ["pause", "resume", "cancel", "update"] }, goal: { type: "string" }, constraints: { type: "string" }, stopCondition: { type: "string" },
          taskIds: { type: "string", description: "Reorder or narrow the current list (subset of existing ids)." }, addTaskIds: { type: "string", description: "Append newly entrusted or triaged tasks." }, declineTaskIds: { type: "string", description: "Mark tasks out of scope; removes them and prevents re-triage." },
          startTasks: { type: "boolean" }, repairTasks: { type: "boolean" }, autoAccept: { type: "boolean" }, createTasks: { type: "boolean" },
          budgetShare: { type: "number" }, stallLimit: { type: "number" },
        } }, policy, parse: parseFollowupUpdate, execute: (input, ctx) => handlers.update(input as UpdateManagerFollowupInput, ctx),
    },
    { name: "list_manager_followups", description: "Read this project's persistent commitments, waits, next checks, last actions and human decisions. Does not authorize execution.", inputSchema: { type: "object", additionalProperties: false, properties: {}, required: [] }, policy, parse: () => ({}), execute: (_input, ctx) => handlers.list(ctx) },
  ];
}
