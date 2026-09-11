import assert from "node:assert/strict";
import test from "node:test";
import type { DeliveryImpactCard } from "../../shared/ipc.js";
import { impactedClaimFeedback } from "./delivery-impact.js";

const sampleImpact: DeliveryImpactCard = {
  claimId: "claim-deterministic-core",
  policy: "blocking",
  claim: "The ctx core must not call an LLM.",
  why: "Context validity must be reproducible in CI and trusted by both humans and agents.",
  causes: [
    { reason: "Evidence file changed in this delivery", anchor: "src/core.ts", via: null },
    { reason: "Evidence file changed in this delivery", anchor: "package.json", via: null },
  ],
};

test("impactedClaimFeedback formats a complete prompt with claim details and causes", () => {
  const feedback = impactedClaimFeedback(sampleImpact);
  assert.match(feedback, /^## Context claim needs update or revocation/m);
  assert.match(feedback, /- \*\*Claim ID\*\*: claim-deterministic-core/);
  assert.match(feedback, /- \*\*Policy\*\*: blocking/);
  assert.match(feedback, /- \*\*Claim\*\*: The ctx core must not call an LLM\./);
  assert.match(feedback, /- \*\*Why\*\*: Context validity must be reproducible in CI and trusted by both humans and agents\./);
  assert.match(feedback, /Evidence file changed in this delivery \(src\/core\.ts\)/);
  assert.match(feedback, /Evidence file changed in this delivery \(package\.json\)/);
  assert.match(feedback, /Please review this claim in the task worktree: update its statement, why, or evidence files/);
  assert.match(feedback, /revoke\/remove the claim/);
  assert.match(feedback, /recalculate Context impacts/);
});

test("impactedClaimFeedback handles optional why, anchors, and missing text safely", () => {
  const minimalImpact: DeliveryImpactCard = {
    claimId: "claim-minimal",
    policy: "advisory",
    claim: null,
    why: null,
    causes: [
      { reason: "Configuration modified", anchor: null, via: null },
    ],
  };
  const feedback = impactedClaimFeedback(minimalImpact);
  assert.match(feedback, /- \*\*Claim ID\*\*: claim-minimal/);
  assert.match(feedback, /- \*\*Policy\*\*: advisory/);
  assert.match(feedback, /- \*\*Claim\*\*: \(missing claim text\)/);
  assert.doesNotMatch(feedback, /- \*\*Why\*\*:/);
  assert.match(feedback, /- Configuration modified/);
  assert.doesNotMatch(feedback, /- Configuration modified \(/);
});

test("impactedClaimFeedback provides a fallback when causes are empty", () => {
  const emptyCausesImpact: DeliveryImpactCard = {
    claimId: "claim-empty-causes",
    policy: "blocking",
    claim: "Some statement",
    why: "",
    causes: [],
  };
  const feedback = impactedClaimFeedback(emptyCausesImpact);
  assert.match(feedback, /- \(unspecified source changes\)/);
});
