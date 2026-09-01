import type { ToolContext, ToolDefinition } from "./agent-tools.js";

export const RENAME_TASK_NAME = "rename_task";
export const RENAME_TASK_DESCRIPTION = "Rename this ctx task. Call once after you understand the request so the Projects sidebar shows a short name instead of the first message.";

/**
 * Application commands that Agent tools may call.
 *
 * Registered now:
 * - RenameTask — low risk, main lane, auto-approved, repeats allowed
 *
 * Next (not registered until product semantics are decided):
 * - CreateAgent — human approval, no privilege escalation, inherit caller access
 * - CreateTask — human approval, current repo, isolated worktree, create only
 */
export function renameTaskTool(
  execute: (title: string, context: ToolContext) => Promise<string>,
): ToolDefinition {
  return {
    name: RENAME_TASK_NAME,
    description: RENAME_TASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { title: { type: "string", description: "New task title, max 80 chars." } },
      required: ["title"],
    },
    policy: {
      lanes: ["main"],
      modes: ["implementation", "review", "test"],
      risk: "low",
      approval: "auto",
    },
    parse: parseRenameTaskInput,
    execute: (input, context) => execute((input as { title: string }).title, context),
    pi: {
      label: "Rename task",
      promptSnippet: "Rename the ctx task sidebar title",
      promptGuidelines: [
        "Use rename_task once after you understand the user request. Keep the title under 80 characters and name the work, do not paste the first message.",
      ],
    },
  };
}

export function parseRenameTaskInput(input: unknown): { title: string } {
  const title = input && typeof input === "object" && !Array.isArray(input)
    ? (input as { title?: unknown }).title
    : undefined;
  if (typeof title !== "string") throw new Error("title required");
  return { title };
}
