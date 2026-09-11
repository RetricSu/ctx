import type { DeliveryImpactCard } from "../../shared/ipc.js";

/**
 * Formats a follow-up prompt for the Agent when a reviewer marks an impacted claim as outdated,
 * asking the Agent to update the claim's statement/evidence or revoke it in the task worktree.
 */
export function impactedClaimFeedback(impact: DeliveryImpactCard): string {
  const claimText = impact.claim?.trim() || "(missing claim text)";
  const whyText = impact.why?.trim();
  const causes = impact.causes.length > 0
    ? impact.causes
        .map((cause) => {
          const anchorSuffix = cause.anchor ? ` (${cause.anchor})` : "";
          return `  - ${cause.reason}${anchorSuffix}`;
        })
        .join("\n")
    : "  - (unspecified source changes)";

  const lines = [
    "## Context claim needs update or revocation",
    "",
    "During delivery review, I reviewed this impacted Context claim and determined that it is outdated or no longer accurate for this task:",
    "",
    `- **Claim ID**: ${impact.claimId}`,
    `- **Policy**: ${impact.policy}`,
    `- **Claim**: ${claimText}`,
  ];

  if (whyText) {
    lines.push(`- **Why**: ${whyText}`);
  }

  lines.push(
    "- **Impact causes**:",
    causes,
    "",
    "Please review this claim in the task worktree: update its statement, why, or evidence files if the behavior has changed, or revoke/remove the claim if it no longer applies. Commit the changes once updated so delivery review can recalculate Context impacts.",
  );

  return lines.join("\n");
}
