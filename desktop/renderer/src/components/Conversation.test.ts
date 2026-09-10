import assert from "node:assert/strict";
import test from "node:test";
import { friendlyErrorMessage, isReconnectStatus, isTransportFailure, parseMarkdownBlocks, parseMarkdownInline, parseReconnectStatus, parseSquadAssignmentResult, parseToolSections, reconnectTargetLabel, toolEventSubject } from "./Conversation.js";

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

test("tool summaries prefer command and path over the tool name", () => {
  const bash = parseToolSections(`Input\n${JSON.stringify({ command: "git status --short" }, null, 2)}`);
  assert.equal(toolEventSubject("bash", "bash", bash), "git status --short");

  const read = parseToolSections(JSON.stringify({ path: "/Users/ctx-user/proj/src/components/Conversation.tsx" }));
  assert.equal(toolEventSubject("read", "read", read), "src/components/Conversation.tsx");

  assert.equal(
    toolEventSubject("bash", `cd "/Users/ctx-user/Library/Application Support/ctx/worktrees/task/ctx" && git diff --stat`, []),
    "git diff --stat",
  );
  assert.equal(toolEventSubject("bash", "bash", []), "");
});

test("tool detail parsing splits concatenated JSON payloads", () => {
  const sections = parseToolSections(`{"command":"git status --short"}\n\n{\n  "content": []\n}\n\n{\n  "content": [\n    { "type": "text", "text": " M file.ts" }\n  ]\n}`);
  assert.equal(toolEventSubject("bash", "bash", sections), "git status --short");
  assert.equal(sections.some((section) => section.label === "Output" && section.value.includes("M file.ts")), true);
});

test("assign squad member summaries use a short goal slice", () => {
  const goal = "Fix vowel-nucleus reuse badge stuck on Pending after a successful GUI run. ".repeat(20);
  const sections = parseToolSections(`Input\n${JSON.stringify({ agentId: "agent_forge", goal }, null, 2)}`);
  const subject = toolEventSubject("assign_squad_member", "assign_squad_member", sections);
  assert.match(subject, /^Fix vowel-nucleus/);
  assert.ok(subject.length <= 120);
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
  assert.equal(
    friendlyErrorMessage(JSON.stringify({
      error: {
        code: 400,
        message: JSON.stringify({
          error: {
            code: 400,
            message: "User location is not supported for the API use.",
            status: "FAILED_PRECONDITION",
          },
          status: "UPSTREAM_ERROR",
        }),
        status: "UPSTREAM_ERROR",
      },
    })),
    "User location is not supported for the API use.",
  );
});

test("transport failures are classified separately from agent failures", () => {
  assert.equal(
    isTransportFailure("unexpected status 503 Service Unavailable: 分组 GPT 下模型 gpt-5.6-luna 无可用渠道 (distributor)"),
    true,
  );
  assert.equal(isTransportFailure("Agent runtime crashed."), false);
  assert.equal(isTransportFailure("Worktree changed while this read-only stage was running."), false);
  assert.equal(isTransportFailure("bash command timed out"), false);
});

test("reconnect status copy is classified for the timeline notice", () => {
  assert.equal(isReconnectStatus("Provider connection lost. Reconnecting in 5s (attempt 1/3)…"), true);
  assert.equal(isReconnectStatus("Provider connection restored."), true);
  assert.equal(isReconnectStatus("Follow-up sent to the same Agent session."), false);
  assert.equal(isReconnectStatus("Agent is idle. Summarizing changes and checking Context."), false);
});

test("reconnect status copy is parsed into a short chip, not the raw error dump", () => {
  assert.deepEqual(
    parseReconnectStatus("Provider connection lost. Reconnecting in 5s (attempt 1/3)… (unexpected status 503 Service Unavailable: 无可用渠道 (distributor))"),
    {
      restored: false,
      delaySeconds: 5,
      attempt: 1,
      total: 3,
      detail: "unexpected status 503 Service Unavailable: 无可用渠道 distributor",
    },
  );
  assert.deepEqual(
    parseReconnectStatus("Provider connection lost. Reconnecting the provider channel — Reconnecting... 1/5 stream disconnected before completion: stream closed before response.completed…"),
    {
      restored: false,
      delaySeconds: null,
      attempt: 1,
      total: 5,
      detail: "stream disconnected before completion: stream closed before response.completed",
    },
  );
  assert.deepEqual(
    parseReconnectStatus("Provider connection restored."),
    { restored: true, delaySeconds: null, attempt: null, total: null, detail: null },
  );
});

test("reconnect notices name the provider and runtime being retried", () => {
  assert.equal(
    reconnectTargetLabel({ runtimeId: "opencode", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null }),
    "OpenAI via OpenCode",
  );
  assert.equal(
    reconnectTargetLabel({ runtimeId: "pi", profileId: null, model: { providerId: "xai", modelId: "grok-4" }, reasoningEffort: null }),
    "xAI via Pi",
  );
  assert.equal(
    reconnectTargetLabel({ runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null }),
    "DeepSeek Harness",
  );
  assert.equal(reconnectTargetLabel(null), null);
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

test("markdown parsing turns GFM pipe tables into structured rows", () => {
  const blocks = parseMarkdownBlocks([
    "3. Created",
    "| title | owner | access | placement |",
    "|---|---|---|---|",
    "| inspect_usage 只读工具 | squad / `squad_fda5b4d120` | auto | isolated |",
    "| show_text 对话内预览文本 | squad / `squad_fda5b4d120` | auto | isolated |",
    "",
    "See this table:",
    "left | center | right",
    ":--- | :---: | ---:",
    "a \\| b | mid | extra | ignored",
    "| only |",
    "",
    "not a table | because the next line is prose",
  ].join("\n"));

  assert.deepEqual(blocks.map((block) => block.type), ["list", "table", "paragraph", "table", "paragraph"]);

  const created = blocks[1];
  assert.equal(created?.type, "table");
  if (created?.type !== "table") throw new Error("expected created table");
  assert.deepEqual(created.header, ["title", "owner", "access", "placement"]);
  assert.deepEqual(created.align, [null, null, null, null]);
  assert.equal(created.rows.length, 2);
  assert.equal(created.rows[0]?.[0], "inspect_usage 只读工具");
  assert.equal(created.rows[0]?.[1], "squad / `squad_fda5b4d120`");
  assert.equal(created.rows[1]?.[0], "show_text 对话内预览文本");

  const aligned = blocks[3];
  assert.equal(aligned?.type, "table");
  if (aligned?.type !== "table") throw new Error("expected aligned table");
  assert.deepEqual(aligned.header, ["left", "center", "right"]);
  assert.deepEqual(aligned.align, ["left", "center", "right"]);
  assert.deepEqual(aligned.rows, [["a | b", "mid", "extra"], ["only", "", ""]]);

  assert.equal(blocks[2]?.type === "paragraph" ? blocks[2].text : null, "See this table:");
  assert.equal(
    blocks[4]?.type === "paragraph" ? blocks[4].text : null,
    "not a table | because the next line is prose",
  );
});

test("squad assignment results strip the leader prompt and keep the member summary", () => {
  const parsed = parseSquadAssignmentResult([
    "Squad assignment result from Forge:",
    "Goal: Fix the reuse badge.",
    "Summary:\n## S1 — dead export\n\n`reuseStatus` is unused.\n\n- Delete it.",
    "Treat this as an inspectable member artifact, not as accepted Context. Continue as squad leader.",
  ].join("\n\n"));

  assert.deepEqual(parsed, {
    memberName: "Forge",
    goal: "Fix the reuse badge.",
    summary: "## S1 — dead export\n\n`reuseStatus` is unused.\n\n- Delete it.",
  });
  assert.equal(parseSquadAssignmentResult("just a follow-up"), null);
  assert.equal(
    parseSquadAssignmentResult([
      "Squad assignment result from Forge:",
      "The member returned no summary.",
      "Treat this as an inspectable member artifact, not as accepted Context. Continue as squad leader.",
    ].join("\n\n"))?.summary,
    "",
  );
  assert.deepEqual(
    parseSquadAssignmentResult([
      "Squad assignment result from Forge:",
      "Goal: Fix the reuse badge.",
      [
        "Summary:",
        "Conclusions:",
        "Delete the unused export.",
        "",
        "Evidence:",
        "`reuseStatus` is unused.",
        "",
        "Risks:",
        "None.",
        "",
        "Next step:",
        "Apply the deletion.",
      ].join("\n"),
      "Treat this as an inspectable member artifact, not as accepted Context. Continue as squad leader.",
    ].join("\n\n")),
    {
      memberName: "Forge",
      goal: "Fix the reuse badge.",
      summary: [
        "Conclusions:",
        "Delete the unused export.",
        "",
        "Evidence:",
        "`reuseStatus` is unused.",
        "",
        "Risks:",
        "None.",
        "",
        "Next step:",
        "Apply the deletion.",
      ].join("\n"),
    },
  );
});
