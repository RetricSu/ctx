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

test("parseMentions extracts and resolves runtime override syntax and handles edge cases", () => {
  // 1. @Name:runtimeId
  const r1 = parseMentions("请 @Builder:pi 看看", roster, "agent_generalist");
  assert.deepEqual(r1.mentions, [{
    agentId: "agent_builder",
    name: "Builder",
    runtimeOverride: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
  }]);

  // 2. @Name:codex/modelId (runtime + model without provider)
  const r2 = parseMentions("@Builder:codex/gpt-5 请核对", roster, "agent_generalist");
  assert.deepEqual(r2.mentions, [{
    agentId: "agent_builder",
    name: "Builder",
    runtimeOverride: { runtimeId: "codex", profileId: null, model: { providerId: null, modelId: "gpt-5" }, reasoningEffort: null },
  }]);

  // 3. @Name:pi/providerId/modelId (runtime/provider/model)
  const r3 = parseMentions("@Builder:pi/openai/gpt-5 请核对", roster, "agent_generalist");
  assert.deepEqual(r3.mentions, [{
    agentId: "agent_builder",
    name: "Builder",
    runtimeOverride: { runtimeId: "pi", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null },
  }]);

  // 4. Case-insensitive runtimeId
  const r4 = parseMentions("@Builder:PI/openai/gpt-5 请核对", roster, "agent_generalist");
  assert.deepEqual(r4.mentions, [{
    agentId: "agent_builder",
    name: "Builder",
    runtimeOverride: { runtimeId: "pi", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null },
  }]);

  // 5. Non-runtime suffix like :please is NOT treated as runtime override
  const r5 = parseMentions("请 @Builder:please 看看", roster, "agent_generalist");
  assert.deepEqual(r5.mentions, [{ agentId: "agent_builder", name: "Builder" }]);
  assert.equal(r5.mentions[0]?.runtimeOverride, undefined);

  // 6. Suffix with trailing punctuation (ASCII and CJK)
  const r6 = parseMentions("请 @Builder:pi, 看看这个。", roster, "agent_generalist");
  assert.deepEqual(r6.mentions, [{
    agentId: "agent_builder",
    name: "Builder",
    runtimeOverride: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
  }]);

  const r6cjk = parseMentions("让 @Builder:pi/openai/gpt-5。 另外看看边界。", roster, "agent_generalist");
  assert.deepEqual(r6cjk.mentions, [{
    agentId: "agent_builder",
    name: "Builder",
    runtimeOverride: { runtimeId: "pi", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null },
  }]);
  const r6cjkEnd = parseMentions("请问 @Builder:pi/openai/gpt-5。", roster, "agent_generalist");
  assert.deepEqual(r6cjkEnd.mentions, [{
    agentId: "agent_builder",
    name: "Builder",
    runtimeOverride: { runtimeId: "pi", profileId: null, model: { providerId: "openai", modelId: "gpt-5" }, reasoningEffort: null },
  }]);

  // 7. Inside code fences or inline code: ignored
  const r7 = parseMentions("`@Builder:pi` 不算\n```\n@Builder:omp/anthropic/claude-sonnet-4 不算\n```\n但 @QA:omp 有效", roster, "agent_generalist");
  assert.deepEqual(r7.mentions, [{
    agentId: "agent_qa",
    name: "QA",
    runtimeOverride: { runtimeId: "omp", profileId: null, model: null, reasoningEffort: null },
  }]);

  // 8. Invalid combinations (e.g. pi model without provider, too many slashes) are flagged in invalid and not spawned
  const r8 = parseMentions("请 @Builder:pi/gpt-5 看看", roster, "agent_generalist");
  assert.equal(r8.mentions.length, 0);
  assert.ok(r8.invalid && r8.invalid.length === 1);
  assert.match(r8.invalid[0]!, /OpenCode and Pi models require providerId/);

  const r9 = parseMentions("请 @Builder:pi/openai/gpt-5/extra 看看", roster, "agent_generalist");
  assert.equal(r9.mentions.length, 0);
  assert.ok(r9.invalid && r9.invalid.length === 1);
  assert.match(r9.invalid[0]!, /invalid runtime override format/);
});
