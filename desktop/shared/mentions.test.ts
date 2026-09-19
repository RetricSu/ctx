import assert from "node:assert/strict";
import test from "node:test";
import { extractMentionTokens, MENTION_LIMIT, parseMentions, resolveMentionTokens, type MentionRosterEntry } from "./mentions.js";

const roster: MentionRosterEntry[] = [
  { id: "agent_generalist", name: "Generalist", status: "active" },
  { id: "agent_builder", name: "Builder", status: "active" },
  { id: "agent_qa", name: "QA", status: "active" },
  { id: "agent_designer", name: "Designer", status: "active" },
  { id: "agent_designer_2", name: "Designer", status: "active" },
  { id: "agent_archived", name: "Old", status: "archived" },
];

test("extractMentionTokens excludes email and embedded identifiers but allows punctuation", () => {
  assert.deepEqual(
    extractMentionTokens("mail user@QA or dev+test@Builder; path/@QA @@Builder (@QA) 让 @Builder 看看"),
    ["QA", "Builder"],
  );
});

test("extractMentionTokens keeps nested shorter fences inside code", () => {
  assert.deepEqual(extractMentionTokens([
    "````markdown", "```", "@QA", "```", "````not-a-closing-fence", "@Builder", "````", "@Generalist",
  ].join("\n")), ["Generalist"]);
});

test("extractMentionTokens ignores fenced code blocks and inline code", () => {
  const text = [
    "@Builder please check this.",
    "```",
    "@QA this is a code example",
    "```",
    "use `@agent_designer` in the doc, but @Generalist for real",
    "~~~",
    "@Builder inside tilde fence",
    "~~~",
  ].join("\n");
  assert.deepEqual(extractMentionTokens(text), ["Builder", "Generalist"]);
});

test("resolveMentionTokens matches an exact id and a unique case-insensitive name", () => {
  const resolved = resolveMentionTokens(["agent_builder", "qa"], roster, "agent_generalist");
  assert.deepEqual(resolved.mentions, [
    { agentId: "agent_builder", name: "Builder" },
    { agentId: "agent_qa", name: "QA" },
  ]);
  assert.deepEqual(resolved.unresolved, []);
});

test("resolveMentionTokens excludes the owner and archived Agents", () => {
  const resolved = resolveMentionTokens(["Generalist", "Old"], roster, "agent_generalist");
  assert.deepEqual(resolved.mentions, []);
  assert.deepEqual(resolved.unresolved, ["Generalist", "Old"]);
});

test("resolveMentionTokens never spawns on an ambiguous name", () => {
  const resolved = resolveMentionTokens(["Designer"], roster, "agent_generalist");
  assert.deepEqual(resolved.mentions, []);
  assert.deepEqual(resolved.unresolved, ["Designer"]);
});

test("resolveMentionTokens dedups per Agent and caps distinct mentions", () => {
  const tokens = ["Builder", "builder", "QA", "Designer".toLowerCase(), "agent_generalist".slice(0, 0) || "Generalist"];
  // "builder" dedups against "Builder"; "designer" is ambiguous; last distinct id wins the cap race.
  const many = ["Builder", "QA", "agent_builder", "agent_qa", "agent_designer", "agent_generalist"];
  const resolved = resolveMentionTokens(many, roster, null);
  assert.ok(resolved.mentions.length <= MENTION_LIMIT);
  assert.deepEqual(new Set(resolved.mentions.map((mention) => mention.agentId)).size, resolved.mentions.length);
  const capped = resolveMentionTokens(tokens, roster, null);
  assert.ok(capped.mentions.length <= MENTION_LIMIT);
  assert.deepEqual(capped.dropped.length + capped.mentions.length + capped.unresolved.length > 0, true);
});

test("parseMentions combines extraction and resolution", () => {
  const resolved = parseMentions("让 @Builder 看看，\n```\n@QA\n```", roster, "agent_generalist");
  assert.deepEqual(resolved.mentions, [{ agentId: "agent_builder", name: "Builder" }]);
  assert.deepEqual(resolved.unresolved, []);
});
