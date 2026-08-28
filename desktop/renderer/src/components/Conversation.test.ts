import assert from "node:assert/strict";
import test from "node:test";
import { parseToolSections } from "./Conversation.js";

test("tool detail parsing removes empty duplicate input and retains structured todos", () => {
  const sections = parseToolSections(`Input
{}

Input
{
  "todos": [
    { "content": "Run focused tests", "status": "in_progress", "priority": "high" },
    { "content": "Verify the build", "status": "pending", "priority": "medium" }
  ]
}`);

  assert.equal(sections.length, 1);
  assert.equal(sections[0]?.label, "Input");
  assert.deepEqual(sections[0]?.data, {
    todos: [
      { content: "Run focused tests", status: "in_progress", priority: "high" },
      { content: "Verify the build", status: "pending", priority: "medium" },
    ],
  });
});

test("tool detail parsing separates command metadata from output", () => {
  const sections = parseToolSections(`command
pnpm run typecheck:desktop

cwd
/workspace/ctx

output
Done in 4.8s`);

  assert.deepEqual(sections.map((section) => [section.label, section.value]), [
    ["command", "pnpm run typecheck:desktop"],
    ["cwd", "/workspace/ctx"],
    ["output", "Done in 4.8s"],
  ]);
});
