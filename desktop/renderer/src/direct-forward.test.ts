import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentRun, AgentSnapshot, TaskRunEvent } from "../../shared/ipc.js";
import type { TaskTimelineItem } from "./task-timeline.js";
import {
  DIRECT_FORWARD_MAX_CHARS,
  directForwardMessage,
  directForwardTarget,
  extractDirectLastReply,
  isDirectReplySent,
  parseDirectForwardMessage,
  truncateDirectReply,
} from "./direct-forward.js";
import { SquadMemberCard } from "./components/SquadMemberCard.js";

Object.assign(globalThis, { React });

const now = new Date().toISOString();
const emptyIds = new Set<string>();

function makeTimelineItem(event: TaskRunEvent): TaskTimelineItem;
function makeTimelineItem(text: string, kind: "local"): TaskTimelineItem;
function makeTimelineItem(eventOrText: TaskRunEvent | string, kind: "run" | "local" = "run"): TaskTimelineItem {
  if (kind === "local") {
    return {
      id: `item-${Math.random()}`,
      kind: "local",
      taskId: "task-1",
      createdAt: now,
      updatedAt: now,
      text: typeof eventOrText === "string" ? eventOrText : "",
    };
  }
  return {
    id: `item-${Math.random()}`,
    kind: "run",
    taskId: "task-1",
    createdAt: now,
    updatedAt: now,
    event: eventOrText as TaskRunEvent,
  };
}

function makeAgent(name: string, agentId = "agent-designer"): AgentSnapshot {
  return {
    agentId,
    name,
    instructions: "",
    outputContract: "",
    workspaceMode: "read_write",
    accessCeiling: "full",
    continuity: [],
    capturedAt: now,
  };
}

function makeDirectRun(status: AgentRun["status"] = "idle", lane: AgentRun["lane"] = "direct"): AgentRun {
  return {
    id: "run-direct-1",
    taskId: "task-1",
    attempt: 1,
    lane,
    agent: makeAgent("Designer"),
    runtimeTarget: { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null },
    effectiveAccessMode: "ask",
    status,
    sessionId: null,
    baseHead: "head",
    inputFingerprint: "in",
    outputFingerprint: null,
    inputArtifactIds: [],
    outputArtifactIds: [],
    startedAt: now,
    updatedAt: now,
    completedAt: null,
    issue: null,
  };
}

function cardProps(overrides: Partial<Parameters<typeof SquadMemberCard>[0]> = {}) {
  return {
    run: makeDirectRun("idle"),
    ownerName: "Generalist",
    onSendToOwner: () => undefined,
    defaultOpen: true,
    liveSessions: [],
    timeline: [] as TaskTimelineItem[],
    busyAction: null,
    repliedPermissionIds: emptyIds,
    repliedQuestionIds: emptyIds,
    onPermission: () => undefined,
    onQuestion: () => undefined,
    onStop: () => undefined,
    ...overrides,
  };
}

test("directForwardMessage wraps agent name and text in advisory format", () => {
  const wrapped = directForwardMessage("Reviewer", "The changes look clean and well tested.");
  assert.equal(
    wrapped,
    "Direct conversation from Reviewer:\n\nThe changes look clean and well tested.\n\nTreat this as advisory context and incorporate it where appropriate.",
  );
});

test("truncateDirectReply strips continuity candidates and hard-cuts at maxChars", () => {
  const withContinuity = "Here is the response.\n\nAGENT_CONTINUITY_CANDIDATES: [{\"kind\":\"role_lesson\",\"text\":\"foo\"}]";
  assert.equal(truncateDirectReply(withContinuity), "Here is the response.");

  const shortText = "Just a short response.";
  assert.equal(truncateDirectReply(shortText), "Just a short response.");

  const longText = "a".repeat(2500);
  const truncated = truncateDirectReply(longText, DIRECT_FORWARD_MAX_CHARS);
  assert.equal(truncated.length, 2000);
  assert.equal(truncated, "a".repeat(2000));
});

test("parseDirectForwardMessage parses agent name and reply from wrapped text", () => {
  const wrapped = directForwardMessage("Designer", "We should simplify the header layout.");
  const parsed = parseDirectForwardMessage(wrapped);
  assert.deepEqual(parsed, {
    agentName: "Designer",
    reply: "We should simplify the header layout.",
  });

  // Also accepts "Direct conversation with ..."
  const withVariant = "Direct conversation with Designer:\n\nWe should simplify.\n\nTreat this as advisory context and incorporate it where appropriate.";
  assert.deepEqual(parseDirectForwardMessage(withVariant), {
    agentName: "Designer",
    reply: "We should simplify.",
  });

  // Rejects regular messages or side-chat messages
  assert.equal(parseDirectForwardMessage("Hello world"), null);
  assert.equal(
    parseDirectForwardMessage("Side chat from Reviewer:\n\nSummary\n\nTreat this as advisory context and incorporate it where appropriate."),
    null,
  );
});

test("directForwardTarget matches agent name and runId from directRuns", () => {
  const text = directForwardMessage("Designer", "Suggestions on color palette.");
  const directRuns = [
    { id: "run-direct-1", agent: { name: "Forge" } },
    { id: "run-direct-2", agent: { name: "Designer" } },
  ];

  const target = directForwardTarget(text, directRuns);
  assert.deepEqual(target, {
    runId: "run-direct-2",
    agentName: "Designer",
  });

  // Works without directRuns
  const targetNoRuns = directForwardTarget(text);
  assert.deepEqual(targetNoRuns, {
    agentName: "Designer",
  });

  // Non-matching text returns null
  assert.equal(directForwardTarget("Normal user message", directRuns), null);
});

test("extractDirectLastReply extracts assistant text across turns", () => {
  // 1. Initial turn: no followup, multiple text chunks
  const initialTimeline: TaskTimelineItem[] = [
    makeTimelineItem({ taskId: "task-1", runId: "run-d", kind: "text", sessionId: "s1", text: "Part 1. " }),
    makeTimelineItem({ taskId: "task-1", runId: "run-d", kind: "text", sessionId: "s1", text: "Part 2." }),
  ];
  assert.equal(extractDirectLastReply(initialTimeline), "Part 1. Part 2.");

  // 2. Subsequent turn with followup
  const multiTurnTimeline: TaskTimelineItem[] = [
    makeTimelineItem({ taskId: "task-1", runId: "run-d", kind: "text", sessionId: "s1", text: "Old answer." }),
    makeTimelineItem({
      taskId: "task-1",
      runId: "run-d",
      kind: "followup",
      messageId: "f1",
      message: "Are you sure?",
      status: "sent",
    }),
    makeTimelineItem({ taskId: "task-1", runId: "run-d", kind: "text", sessionId: "s1", text: "New answer after check." }),
  ];
  assert.equal(extractDirectLastReply(multiTurnTimeline), "New answer after check.");

  // 3. No text after latest followup -> null
  const waitingTimeline: TaskTimelineItem[] = [
    ...multiTurnTimeline,
    makeTimelineItem({
      taskId: "task-1",
      runId: "run-d",
      kind: "followup",
      messageId: "f2",
      message: "What about performance?",
      status: "sent",
    }),
  ];
  assert.equal(extractDirectLastReply(waitingTimeline), null);

  // 4. Empty timeline -> null
  assert.equal(extractDirectLastReply([]), null);
});

test("isDirectReplySent tracks snapshot forwarding state in main timeline", () => {
  const agentName = "Reviewer";
  const reply1 = "Code looks good.";
  const reply2 = "Code looks good, and edge cases are handled.";

  const emptyMainTimeline: TaskTimelineItem[] = [];
  assert.equal(isDirectReplySent(agentName, reply1, emptyMainTimeline), false);

  // Local optimistic message in main timeline
  const forwardedMessage1 = directForwardMessage(agentName, reply1);
  const localMainTimeline: TaskTimelineItem[] = [
    makeTimelineItem(forwardedMessage1, "local"),
  ];
  assert.equal(isDirectReplySent(agentName, reply1, localMainTimeline), true);
  // reply2 is not sent yet
  assert.equal(isDirectReplySent(agentName, reply2, localMainTimeline), false);

  // Persisted followup in main timeline
  const persistedMainTimeline: TaskTimelineItem[] = [
    makeTimelineItem({
      taskId: "task-1",
      runId: "run-main",
      kind: "followup",
      messageId: "mf1",
      message: forwardedMessage1,
      status: "sent",
    }),
  ];
  assert.equal(isDirectReplySent(agentName, reply1, persistedMainTimeline), true);
  assert.equal(isDirectReplySent(agentName, reply2, persistedMainTimeline), false);
});

test("SquadMemberCard renders Send to Owner button only on direct lane with completed reply", () => {
  const replyTimeline: TaskTimelineItem[] = [
    makeTimelineItem({ taskId: "task-1", runId: "run-direct-1", kind: "text", sessionId: "s1", text: "Here is the proposal." }),
  ];

  // 1. Idle direct card with reply -> enabled Send to Generalist
  const idleHtml = renderToStaticMarkup(createElement(SquadMemberCard, cardProps({ timeline: replyTimeline })));
  assert.match(idleHtml, /class="button-quiet squad-member-forward-button"/);
  assert.match(idleHtml, />Send to Generalist<\/button>/);
  assert.doesNotMatch(idleHtml, /squad-member-forward-button"[^>]*disabled/);

  // 2. Sent state -> disabled Sent to Generalist
  const sentHtml = renderToStaticMarkup(createElement(SquadMemberCard, cardProps({
    timeline: replyTimeline,
    sentToOwner: true,
  })));
  assert.match(sentHtml, />Sent to Generalist<\/button>/);
  assert.match(sentHtml, /squad-member-forward-button"[^>]*disabled/);

  // 3. Working/live state -> disabled Send to Generalist
  const workingHtml = renderToStaticMarkup(createElement(SquadMemberCard, cardProps({
    run: makeDirectRun("running"),
    timeline: replyTimeline,
    liveSessions: [{ taskId: "task-1", runId: "run-direct-1", lane: "direct" }],
  })));
  assert.match(workingHtml, />Send to Generalist<\/button>/);
  assert.match(workingHtml, /squad-member-forward-button"[^>]*disabled/);

  // 4. No reply -> disabled Send to Generalist
  const noReplyHtml = renderToStaticMarkup(createElement(SquadMemberCard, cardProps()));
  assert.match(noReplyHtml, />Send to Generalist<\/button>/);
  assert.match(noReplyHtml, /squad-member-forward-button"[^>]*disabled/);

  // 5. Member lane (non-direct) -> does not render forward button
  const memberHtml = renderToStaticMarkup(createElement(SquadMemberCard, cardProps({
    run: makeDirectRun("idle", "member"),
    timeline: replyTimeline,
  })));
  assert.doesNotMatch(memberHtml, /squad-member-forward-button/);
});
