import type { CheckResult, DeliveryReview } from "../../shared/ipc.js";
import { CHECK_FEEDBACK_LOG_CHARS, truncateTail } from "../../shared/check-log.js";

export interface AcceptanceFailureNotice {
  taskId: string;
  taskTitle: string;
  headline: string;
  detail: string;
  feedback: string;
}

export function deliveryCheckFailed(check: CheckResult): boolean {
  if (check.ran === false) return false;
  return Boolean(check.stopped) || check.timedOut || check.exitCode !== 0;
}

export function isAcceptanceCheckIssue(issue: string | null | undefined): boolean {
  return Boolean(issue && /Check command (exited|timed out|was stopped)/i.test(issue));
}

export function deliveryCheckFeedback(check: CheckResult, blockers: string[]): string {
  const status = check.stopped
    ? "was stopped by the user"
    : check.timedOut
      ? `timed out after ${Math.round(check.durationMs / 1_000)}s`
      : `exited with code ${check.exitCode}`;
  const combined = [check.stdout, check.stderr].filter(Boolean).join("\n").trim() || "(no output)";
  const { text, truncated } = truncateTail(combined, CHECK_FEEDBACK_LOG_CHARS);
  const originalChars = check.logBytes ?? combined.length;
  const clipped = truncated || originalChars > text.length;
  const summary = [
    "## Delivery acceptance check failed",
    "",
    "The delivery acceptance check failed. Please inspect the task worktree, fix the issue, commit the changes, and ask me to retry the check.",
    "",
    `- **Command:** \`${check.command}\``,
    `- **Result:** ${status}`,
    blockers.length > 0 ? `- **Blockers:** ${blockers.join(" ")}` : "",
  ].filter(Boolean);
  const outputHeader = clipped
    ? [
      "",
      "### Check output (tail)",
      "",
      `Only the last ${text.length} characters are shown. The full log has ${check.logLines != null ? `${check.logLines} lines, ` : ""}${originalChars} bytes. Use \`read_check_log\` to read the original log by line number (1-based).`,
    ]
    : ["", "### Check output", ""];
  return [
    ...summary,
    ...outputHeader,
    "```text",
    text,
    "```",
  ].join("\n");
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
        "## Delivery could not be accepted",
        "",
        input.errorText,
        "",
        "Please inspect the task worktree, fix the issue, commit the changes, and ask me to retry.",
      ].join("\n"),
  };
}
