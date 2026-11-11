import type { ToolContext, ToolDefinition } from "./agent-tools.js";
import { parseFollowupTaskIds, parseFollowupUpdate, type CreateManagerFollowupInput, type UpdateManagerFollowupInput } from "../shared/manager-followups.js";
export function managerFollowupTools(handlers: {
  create: (input: CreateManagerFollowupInput, context: ToolContext) => Promise<string>;
  update: (input: UpdateManagerFollowupInput, context: ToolContext) => Promise<string>;
  list: (context: ToolContext) => Promise<string>;
}): ToolDefinition[] {
  const policy = { lanes: ["main" as const], risk: "low" as const, approval: "auto" as const };
  return [
    {
      name: "create_manager_followup",
      description: "Save a visible, durable, cancellable follow-up for tasks explicitly entrusted by the current human message. Not a new grant of authority. Use current task ids in priority order. Gemini is observation only; delivery acceptance remains human. Never call from a background turn.",
      inputSchema: { type: "object", additionalProperties: false, required: ["goal", "taskIds", "constraints", "stopCondition", "startTasks", "repairTasks"], properties: {
          goal: { type: "string" }, taskIds: { type: "string", description: "Comma-separated task ids, in priority order; no automatic future tasks." }, constraints: { type: "string", description: "Current human boundaries; write none only when none were specified." }, stopCondition: { type: "string", description: "When to stop or ask the human." }, startTasks: { type: "boolean", description: "Human explicitly authorized starting these tasks." }, repairTasks: { type: "boolean", description: "Human authorized bounded corrections in existing owner sessions." },
        } },
      policy,
      parse(input) {
        const r = input as CreateManagerFollowupInput;
        if (!r || typeof r !== "object")
          throw new Error("Follow-up required.");
        parseFollowupTaskIds(r.taskIds);
        for (const k of ["goal", "constraints", "stopCondition"] as const)
          if (typeof r[k] !== "string" || !r[k].trim() || r[k].length > 8000)
            throw new Error(`Invalid ${k}.`);
        if (typeof r.startTasks !== "boolean" || typeof r.repairTasks !== "boolean")
          throw new Error("Explicit action scope required.");
        return r;
      },
      execute: (input, ctx) => handlers.create(input as CreateManagerFollowupInput, ctx),
    },
    {
      name: "update_manager_followup", description: "Pause, cancel, resume, or narrow a follow-up after a current human instruction. Update pauses until resume; cannot add tasks or expand actions. Preserve original failure budgets. On a new human message, inspect existing arrangements and apply the latest boundaries before resuming.",
      inputSchema: { type: "object", additionalProperties: false, required: ["id", "operation"], properties: {
          id: { type: "string" }, operation: { type: "string", enum: ["pause", "resume", "cancel", "update"] }, goal: { type: "string" }, constraints: { type: "string" }, stopCondition: { type: "string" }, taskIds: { type: "string" }, startTasks: { type: "boolean" }, repairTasks: { type: "boolean" },
        } }, policy, parse: parseFollowupUpdate, execute: (input, ctx) => handlers.update(input as UpdateManagerFollowupInput, ctx),
    },
    { name: "list_manager_followups", description: "Read this project's persistent commitments, waits, next checks, last actions and human decisions. Does not authorize execution.", inputSchema: { type: "object", additionalProperties: false, properties: {}, required: [] }, policy, parse: () => ({}), execute: (_input, ctx) => handlers.list(ctx) },
  ];
}
