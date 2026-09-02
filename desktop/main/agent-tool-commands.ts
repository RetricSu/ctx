import type { ToolContext, ToolDefinition } from "./agent-tools.js";

export const RENAME_TASK_NAME = "rename_task";
export const RENAME_TASK_DESCRIPTION = "Rename this ctx task. Call once after you understand the request so the Projects sidebar shows a short name instead of the first message.";

export const SHOW_IMAGE_NAME = "show_image";
export const SHOW_IMAGE_DESCRIPTION = "Show an image file inline in this ctx task conversation. Use it for screenshots, diagrams, or generated visuals the human should see — image file paths pasted into chat text are not rendered.";

/**
 * Application commands that Agent tools may call.
 *
 * Registered now:
 * - RenameTask — low risk, main lane, auto-approved, repeats allowed
 * - ShowImage — low risk, main lane, auto-approved, worktree images only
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

export interface ShowImageInput {
  path: string;
  caption: string | null;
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
      modes: ["implementation", "review", "test"],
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
