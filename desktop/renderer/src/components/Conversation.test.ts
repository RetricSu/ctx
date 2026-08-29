import assert from "node:assert/strict";
import test from "node:test";
import { friendlyErrorMessage, parseMarkdownBlocks, parseMarkdownInline, parseToolSections } from "./Conversation.js";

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

test("runtime JSON error payloads render as a readable message", () => {
  assert.equal(
    friendlyErrorMessage('{"name":"MessageAbortedError","data":{"message":"Aborted"}}'),
    "Aborted",
  );
  assert.equal(
    friendlyErrorMessage('{"error":{"name":"MessageAbortedError","data":{"message":"Aborted"}}}'),
    "Aborted",
  );
  assert.equal(friendlyErrorMessage('{"name":"MessageAbortedError"}'), "Message Aborted");
  assert.equal(friendlyErrorMessage("Agent runtime crashed."), "Agent runtime crashed.");
});

test("markdown parsing turns headings, emphasis, lists, and nested code into structure", () => {
  const blocks = parseMarkdownBlocks(`Let me synthesize.\n\n## Context gathered (verified from source)\n\n**App is Electron**, with a strict security posture:\n\n- \`webPreferences\`: sandbox\n- Prod CSP: \`connect-src 'self'\`\n\nDone.`);

  assert.deepEqual(blocks.map((block) => block.type), ["paragraph", "heading", "paragraph", "list", "paragraph"]);
  assert.equal(blocks[1]?.type === "heading" ? blocks[1].text : null, "Context gathered (verified from source)");
  assert.equal(blocks[3]?.type === "list" && !blocks[3].ordered ? blocks[3].items.length : 0, 2);

  const inline = parseMarkdownInline("**no `ws://`/`http://`**");
  assert.equal(inline.length, 1);
  assert.equal(inline[0]?.type, "strong");
  if (inline[0]?.type !== "strong") throw new Error("expected strong");
  assert.deepEqual(inline[0].children.map((child) => child.type), ["text", "code", "text", "code"]);
  assert.deepEqual(
    inline[0].children.map((child) => child.type === "code" || child.type === "text" ? child.value : ""),
    ["no ", "ws://", "/", "http://"],
  );
});
