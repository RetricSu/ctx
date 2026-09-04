import type { CheckResult, DeliveryReview } from "../../shared/ipc.js";

export interface AcceptanceFailureNotice {
  taskId: string;
  taskTitle: string;
  headline: string;
  detail: string;
  feedback: string;
}

export function deliveryCheckFailed(check: CheckResult): boolean {
  if (check.ran === false) return false;
  return check.timedOut || check.exitCode !== 0;
}

export function isAcceptanceCheckIssue(issue: string | null | undefined): boolean {
  return Boolean(issue && /Check command (exited|timed out)/i.test(issue));
}

export function deliveryCheckFeedback(check: CheckResult, blockers: string[]): string {
  const status = check.timedOut ? `timed out after ${Math.round(check.durationMs / 1_000)}s` : `exited with code ${check.exitCode}`;
  const output = [check.stdout, check.stderr].filter(Boolean).join("\n").trim() || "(no output)";
  return [
    "The delivery acceptance check failed. Please inspect the task worktree, fix the issue, commit the changes, and ask me to retry the check.",
    "",
    `Command: ${check.command}`,
    `Result: ${status}`,
    blockers.length > 0 ? `Blockers: ${blockers.join(" ")}` : "",
    "",
    "Check output:",
    "```text",
    output,
    "```",
  ].filter(Boolean).join("\n");
}

export function acceptanceFailureNotice(input: {
  taskId: string;
  taskTitle: string;
  errorText: string;
  review: DeliveryReview | null;
}): AcceptanceFailureNotice {
  const checkFailed = Boolean(input.review && deliveryCheckFailed(input.review.check));
  return {
    taskId: input.taskId,
    taskTitle: input.taskTitle,
    headline: checkFailed ? "Acceptance check failed" : "Delivery wasn't accepted",
    detail: input.errorText.replace(/^Delivery cannot be accepted:\s*/i, ""),
    feedback: checkFailed && input.review
      ? deliveryCheckFeedback(input.review.check, input.review.acceptBlockers)
      : [
        "Delivery could not be accepted.",
        "",
        input.errorText,
        "",
        "Please inspect the task worktree, fix the issue, commit the changes, and ask me to retry.",
      ].join("\n"),
  };
}
