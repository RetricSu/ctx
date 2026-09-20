import assert from "node:assert/strict";
import test from "node:test";
import type { AgentDefinition } from "../../shared/ipc.js";
import { addMention, filterMentionCandidates, mentionQueryAt, removeMention, stripMentionToken, updateMention } from "./composer-mentions.js";
import { MENTION_LIMIT } from "../../shared/mentions.js";

function agent(id: string, name: string, status: "active" | "archived" = "active"): AgentDefinition {
  return {
    id,
    name,
    description: "",
    instructions: "",
    outputContract: "",
    icon: "sparkles",
    color: "#000000",
    status,
    workspaceMode: "read_only",
    accessCeiling: "ask",
    runtimeDefaults: null,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  };
}

const roster = [agent("agent_generalist", "Generalist"), agent("agent_qa", "QA"), agent("agent_old", "Old", "archived")];

test("mentionQueryAt finds a token opener only at start or after whitespace", () => {
  assert.deepEqual(mentionQueryAt("@q", 2), { start: 0, query: "q" });
  assert.deepEqual(mentionQueryAt("hello @q", 8), { start: 6, query: "q" });
  assert.equal(mentionQueryAt("a@b.com", 7), null);
  assert.equal(mentionQueryAt("no at here", 10), null);
  // Caret inside the token still counts; caret past the token end does not.
  assert.deepEqual(mentionQueryAt("cc @qa tail", 5), { start: 3, query: "q" });
  assert.deepEqual(mentionQueryAt("cc @qa tail", 6), { start: 3, query: "qa" });
  assert.equal(mentionQueryAt("cc @qa tail", 7), null);
  assert.deepEqual(mentionQueryAt("@", 1), { start: 0, query: "" });
  // A second @ starts a new token.
  assert.deepEqual(mentionQueryAt("@qa @b", 6), { start: 4, query: "b" });
});

test("filterMentionCandidates keeps active Agents matching the query, minus exclusions", () => {
  assert.deepEqual(filterMentionCandidates(roster, "", new Set()).map((entry) => entry.id), ["agent_generalist", "agent_qa"]);
  assert.deepEqual(filterMentionCandidates(roster, "q", new Set()).map((entry) => entry.id), ["agent_qa"]);
  assert.deepEqual(
    filterMentionCandidates(roster, "", new Set(["agent_generalist"])).map((entry) => entry.id),
    ["agent_qa"],
  );
});

test("stripMentionToken removes the typed @query and keeps the rest", () => {
  const token = mentionQueryAt("请你看看 @q", 7)!;
  assert.equal(stripMentionToken("请你看看 @q", token, 7), "请你看看 ");
  const head = mentionQueryAt("@qa 之后", 3)!;
  assert.equal(stripMentionToken("@qa 之后", head, 3), " 之后");
  // Mid-token pick: the whole token goes, not just the part before the caret.
  const mid = mentionQueryAt("@qa 之后", 2)!;
  assert.equal(stripMentionToken("@qa 之后", mid, 2), " 之后");
});

test("addMention dedups by agentId and respects the cap; removeMention drops the chip", () => {
  let mentions: Array<{ agentId: string; name: string }> = [];
  mentions = addMention(mentions, { agentId: "agent_qa", name: "QA" });
  mentions = addMention(mentions, { agentId: "agent_qa", name: "QA" });
  assert.equal(mentions.length, 1);
  for (let index = 0; index < MENTION_LIMIT + 2; index += 1) {
    mentions = addMention(mentions, { agentId: `agent_${index}`, name: `A${index}` });
  }
  assert.equal(mentions.length, MENTION_LIMIT);
  assert.deepEqual(removeMention(mentions, "agent_qa").some((entry) => entry.agentId === "agent_qa"), false);
});

test("updateMention updates the matching mention and preserves order", () => {
  const initial = [
    { agentId: "agent_qa", name: "QA" },
    { agentId: "agent_sentinel", name: "Sentinel" },
  ];
  const updated = updateMention(initial, {
    agentId: "agent_sentinel",
    name: "Sentinel",
    runtimeOverride: { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null },
  });
  assert.equal(updated.length, 2);
  assert.equal(updated[0]?.agentId, "agent_qa");
  assert.equal(updated[0]?.runtimeOverride, undefined);
  assert.equal(updated[1]?.agentId, "agent_sentinel");
  assert.deepEqual(updated[1]?.runtimeOverride, { runtimeId: "pi", profileId: null, model: null, reasoningEffort: null });
});
