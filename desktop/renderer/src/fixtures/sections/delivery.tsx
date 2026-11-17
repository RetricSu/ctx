import type { CheckResult, DeliveryReview } from "../../../../shared/ipc.js";
import type { FixtureSection } from "../types.js";
import { now, runtimeTarget, makeRun, makeInsight, DeliveryPanel, makeRuntimeInventory } from "../shared.js";

const noCheck: CheckResult = {
  command: "",
  exitCode: 0,
  stdout: "",
  stderr: "",
  durationMs: 0,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const passedCheck: CheckResult = {
  command: "pnpm test",
  exitCode: 0,
  stdout: "ℹ tests 330\nℹ pass 330\nℹ fail 0",
  stderr: "",
  durationMs: 63_654,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const failedCheck: CheckResult = {
  command: "pnpm test",
  exitCode: 1,
  stdout: "ℹ tests 330\nℹ pass 327\nℹ fail 3",
  stderr: "✖ core › validates context (12.4ms)\n  AssertionError: expected 0, got 1\n    at src/core.test.ts:42:9",
  durationMs: 31_240,
  startedAt: now,
  completedAt: now,
  timedOut: false,
};

const pendingCheck: CheckResult = { ...passedCheck, ran: false };

const pendingCheckWithMerge: CheckResult = { ...passedCheck, command: 'pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --merge', ran: false };

const mergeOnlyCheck: CheckResult = { ...passedCheck, command: '"${CTX_MERGE_AND_ACCEPT}" --merge', ran: false };

const skippedCheck: CheckResult = { ...passedCheck, skipped: true, durationMs: 0 };

const changedFiles = [
  "desktop/renderer/src/components/WorkflowRail.tsx",
  "desktop/renderer/src/app.css",
  "desktop/renderer/src/fixtures.tsx",
  "desktop/renderer/src/fixtures.css",
  "package.json",
].map((path) => ({ path, status: "modified", tracked: true, binary: false, bytes: 1_024, large: false }));

function makeReview(check: CheckResult, overrides: Partial<DeliveryReview> = {}): DeliveryReview {
  return {
    id: "review-fixture",
    taskId: "task-fixture",
    baseHead: "6259768",
    worktreePath: "/tmp/ctx-fixture-worktree",
    check,
    changedFiles,
    diffStat: "",
    diffText: "",
    impacts: [],
    ctxDiagnostics: [],
    worktreeFingerprint: "fp",
    snapshotStable: true,
    resolutions: [],
    provisionalDecision: null,
    canAccept: true,
    acceptBlockers: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const failedReview = makeReview(failedCheck, {
  changedFiles: changedFiles.slice(0, 3),
  // A failed check blocks the review headline, but the delivery action stays
  // available so the human can accept known-good work when appropriate.
  canAccept: true,
  acceptBlockers: [],
});

const impactReview = makeReview(noCheck, {
  changedFiles: changedFiles.slice(0, 2),
  canAccept: false,
  acceptBlockers: ["A blocking Context claim needs your verification."],
  impacts: [
    {
      claimId: "claim-deterministic-core",
      policy: "blocking",
      claim: "The ctx core must not call an LLM.",
      why: "Context validity must be reproducible in CI and trusted by both humans and agents.",
      causes: [
        { reason: "Evidence file changed in this delivery", anchor: "src/core.ts", via: null },
        { reason: "Evidence file changed in this delivery", anchor: "package.json", via: null },
      ],
    },
  ],
});

const combinedReview = makeReview(pendingCheck, {
  changedFiles: changedFiles.slice(0, 2),
  canAccept: false,
  acceptBlockers: ["A blocking Context claim needs your verification."],
  impacts: [
    {
      claimId: "claim-deterministic-core",
      policy: "blocking",
      claim: "The ctx core must not call an LLM.",
      why: "Context validity must be reproducible in CI and trusted by both humans and agents.",
      causes: [
        { reason: "Evidence file changed in this delivery", anchor: "src/core.ts", via: null },
        { reason: "Evidence file changed in this delivery", anchor: "package.json", via: null },
      ],
    },
  ],
});

export const section: FixtureSection = {
  id: "delivery",
  title: "Delivery panel",
  component: "AgentControlPanel",
  files: ["WorkflowRail.tsx"],
  fixtures: [
    { id: "no-check", title: "No check", note: "empty state", render: () => <DeliveryPanel status="delivery_review" review={makeReview(noCheck)} /> },
    { id: "no-check-dark", title: "No check · dark", theme: "dark", note: "merge reminder before accepting an isolated task", render: () => <DeliveryPanel status="delivery_review" review={makeReview(noCheck)} /> },
    { id: "check-passed", title: "Check passed", render: () => <DeliveryPanel status="delivery_review" review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })} /> },
    { id: "check-failed", title: "Check failed", render: () => <DeliveryPanel status="delivery_review" review={failedReview} /> },
    { id: "runs-on-accept", title: "Runs on accept", note: "check not run yet", render: () => <DeliveryPanel status="delivery_review" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "runs-tab", title: "Runs tab", note: "runs tab during review", render: () => <DeliveryPanel status="delivery_review" initialTab="runs" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "actions-tab", title: "Actions tab", note: "side chat, handoff, and leave task", render: () => <DeliveryPanel status="delivery_review" initialTab="actions" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "actions-pair-form", title: "Actions Pair form", note: "composer-adjacent Actions Pair form with target picker and opening input", render: () => <DeliveryPanel status="delivery_review" initialTab="actions" initialActionForm="pair" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
    {
      id: "actions-side-chat",
      title: "Side chat default model",
      note: "agent default model with inherit header",
      render: () => (
        <div style={{ paddingBottom: 220 }}>
          <DeliveryPanel
            status="delivery_review"
            initialTab="actions"
            runtimeInventory={makeRuntimeInventory(true)}
            mockModels
            openSideChat
            openRuntimeMenu
            review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })}
          />
        </div>
      ),
    },
    {
      id: "actions-side-chat-custom",
      title: "Side chat custom model",
      note: "customized model with Use Agent default option",
      render: () => (
        <div style={{ paddingBottom: 220 }}>
          <DeliveryPanel
            status="delivery_review"
            initialTab="actions"
            runtimeInventory={makeRuntimeInventory(true)}
            mockModels
            openSideChat
            customizeRuntime
            openRuntimeMenu
            review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })}
          />
        </div>
      ),
    },
    { id: "actions-disabled", title: "Actions disabled", note: "all tabs stay visible while task actions are unavailable", render: () => <DeliveryPanel status="running" initialTab="actions" runs={[]} /> },
    { id: "skip-check", title: "Skip check & accept", note: "check only escape hatch", render: () => <DeliveryPanel status="delivery_review" review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "skip-menu-merge", title: "Skip check & merge options", note: "both check and merge configured", render: () => <DeliveryPanel status="delivery_review" review={makeReview(pendingCheckWithMerge, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "skip-menu-open", title: "Skip escape menu open", note: "menu open with both options", render: () => <DeliveryPanel status="delivery_review" openEscapeMenu review={makeReview(pendingCheckWithMerge, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "confirm-skip-merge", title: "Confirm skip check & merge", note: "confirmation step for escape hatch A", render: () => <DeliveryPanel status="delivery_review" escapeConfirming="skip_check_merge" review={makeReview(pendingCheckWithMerge, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "confirm-accept-no-merge", title: "Confirm accept without merging", note: "confirmation step for escape hatch B", render: () => <DeliveryPanel status="delivery_review" escapeConfirming="accept_without_merge" review={makeReview(pendingCheckWithMerge, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "merge-only-escape", title: "Accept without merging", note: "merge only, no check to skip", render: () => <DeliveryPanel status="delivery_review" review={makeReview(mergeOnlyCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "skip-progress", title: "Skip accepting", note: "no stop", render: () => <DeliveryPanel status="delivery_review" accepting skipping review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })} /> },
    { id: "accepted-skipped", title: "Accepted · skipped", note: "record not a 0s pass", render: () => <DeliveryPanel status="accepted" review={makeReview(skippedCheck, { changedFiles: changedFiles.slice(0, 3) })} /> },
    {
      id: "check-running",
      title: "Check running",
      note: "live output + stop",
      render: () => (
        <DeliveryPanel
          status="delivery_review"
          accepting
          review={makeReview(pendingCheck, { changedFiles: changedFiles.slice(0, 2) })}
          live={{ command: "pnpm test", timeoutMs: 120_000, startedAt: Date.now() - 74_000, output: "> ctx@0.1.0 test\n> node --test\n\n▶ core\n  ✔ validates context (4.2ms)\n  ✔ pins claims (1.1ms)\n…" }}
        />
      ),
    },
    { id: "context-impacts", title: "Context impacts", note: "blocking claim", render: () => <DeliveryPanel status="delivery_review" review={impactReview} /> },
    { id: "context-and-check", title: "Context + check", note: "blocking Context + configured check", render: () => <DeliveryPanel status="delivery_review" review={combinedReview} /> },
    { id: "accepted", title: "Accepted", note: "task complete", render: () => <DeliveryPanel status="accepted" review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })} runInsights={{ "run-1": makeInsight("run-1", 52_000, 258_000, "accepted") }} /> },
    {
      id: "failed-attempts",
      title: "Failed runs",
      note: "retry / abandon",
      render: () => (
        <DeliveryPanel
          status="delivery_review"
          review={makeReview(passedCheck, { changedFiles: changedFiles.slice(0, 3) })}
          focusedRunId="run-2"
          runs={[
            makeRun(1, "failed", {
              issue: "Provider request failed: rate limited.",
              runtimeTarget: { ...runtimeTarget, model: { providerId: "xai", modelId: "grok-4.6" }, reasoningEffort: "xhigh" },
              effectiveAccessMode: "ask",
            }),
            makeRun(2, "failed", {
              issue: "The Agent stopped responding for 5 minutes.",
              runtimeTarget: { ...runtimeTarget, runtimeId: "pi", model: { providerId: "kimi-coding", modelId: "k3-256k" }, reasoningEffort: "medium" },
              effectiveAccessMode: "auto",
            }),
            makeRun(3, "completed"),
          ]}
          runInsights={{
            "run-1": makeInsight("run-1", 48_200, 256_000, "grok"),
            "run-2": makeInsight("run-2", 91_400, 256_000, "k3"),
            "run-3": makeInsight("run-3", 112_800, 200_000, "gpt"),
          }}
        />
      ),
    },
    { id: "check-failed-narrow", title: "Check failed · narrow", note: "340px", width: 340, render: () => <DeliveryPanel status="delivery_review" review={failedReview} /> },
  ],
};
