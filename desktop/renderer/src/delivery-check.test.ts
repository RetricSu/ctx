import assert from "node:assert/strict";
import test from "node:test";
import type { CheckResult, DeliveryReview } from "../../shared/ipc.js";
import { CHECK_FEEDBACK_LOG_CHARS } from "../../shared/check-log.js";
import {
  acceptanceFailureNotice,
  deliveryCheckFailed,
  deliveryCheckFeedback,
  isAcceptanceCheckIssue,
} from "./delivery-check.js";

const failedCheck: CheckResult = {
  command: "pnpm test",
  exitCode: 1,
  stdout: "ok",
  stderr: "boom",
  durationMs: 1_200,
  startedAt: "2026-09-02T10:00:00.000Z",
  completedAt: "2026-09-02T10:00:01.200Z",
  timedOut: false,
  ran: true,
};

test("deliveryCheckFailed ignores checks that have not run yet", () => {
  assert.equal(deliveryCheckFailed({ ...failedCheck, ran: false, exitCode: 0 }), false);
  assert.equal(deliveryCheckFailed(failedCheck), true);
  assert.equal(deliveryCheckFailed({ ...failedCheck, exitCode: 0, timedOut: true }), true);
  assert.equal(deliveryCheckFailed({ ...failedCheck, stopped: true }), true);
});

test("isAcceptanceCheckIssue matches stored check blockers", () => {
  assert.equal(isAcceptanceCheckIssue("Check command exited 1."), true);
  assert.equal(isAcceptanceCheckIssue("Check command timed out."), true);
  assert.equal(isAcceptanceCheckIssue("Check command was stopped."), true);
  assert.equal(isAcceptanceCheckIssue("1 blocking ctx impact(s) unresolved."), false);
  assert.equal(isAcceptanceCheckIssue(null), false);
});

test("deliveryCheckFeedback names the command and asks the agent to retry", () => {
  const feedback = deliveryCheckFeedback(failedCheck, ["Check command exited 1."]);
  assert.match(feedback, /The delivery acceptance check failed/);
  assert.match(feedback, /\*\*Command:\*\* `pnpm test`/);
  assert.match(feedback, /\*\*Result:\*\* exited with code 1/);
  assert.match(feedback, /\*\*Blockers:\*\* Check command exited 1\./);
  assert.match(feedback, /boom/);
  assert.match(feedback, /ask me to retry the check/);
  assert.doesNotMatch(feedback, /read_check_log/);
});

test("deliveryCheckFeedback sends a tail and points at read_check_log when output is long", () => {
  const feedback = deliveryCheckFeedback({
    ...failedCheck,
    stdout: `${"noise\n".repeat(2_000)}FAIL_AT_END`,
    stderr: "",
    logBytes: 80_000,
    logLines: 2_001,
  }, ["Check command exited 1."]);
  assert.match(feedback, /FAIL_AT_END/);
  assert.match(feedback, /read_check_log/);
  assert.match(feedback, /2001 lines, 80000 bytes/);
  assert.ok(feedback.length < CHECK_FEEDBACK_LOG_CHARS + 1_200);
});

test("deliveryCheckFeedback names a user-stopped check", () => {
  const feedback = deliveryCheckFeedback({ ...failedCheck, stopped: true }, ["Check command was stopped."]);
  assert.match(feedback, /was stopped by the user/);
  assert.match(feedback, /Check command was stopped/);
});

test("acceptanceFailureNotice names the task and strips the delivery prefix", () => {
  const review = {
    check: failedCheck,
    acceptBlockers: ["Check command exited 1."],
  } as DeliveryReview;
  const notice = acceptanceFailureNotice({
    taskId: "task-1",
    taskTitle: "Fix the sidebar",
    errorText: "Delivery cannot be accepted: Check command exited 1.",
    review,
  });
  assert.equal(notice.taskId, "task-1");
  assert.equal(notice.taskTitle, "Fix the sidebar");
  assert.equal(notice.headline, "Acceptance check failed");
  assert.equal(notice.detail, "Check command exited 1.");
  assert.match(notice.feedback, /\*\*Command:\*\* `pnpm test`/);
});

test("acceptanceFailureNotice keeps non-check blockers as delivery failures", () => {
  const notice = acceptanceFailureNotice({
    taskId: "task-2",
    taskTitle: "Ship context",
    errorText: "Delivery cannot be accepted: Worktree changed after the last delivery review. Run delivery review again.",
    review: null,
  });
  assert.equal(notice.headline, "Delivery wasn't accepted");
  assert.match(notice.detail, /Worktree changed after the last delivery review/);
  assert.match(notice.feedback, /Delivery could not be accepted/);
  assert.match(notice.feedback, /Worktree changed/);
});
