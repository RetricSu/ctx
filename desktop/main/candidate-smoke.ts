import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { initializeProject, inspectProject, sha256Text } from "../../src/core.js";
import { ProjectService } from "./project-service.js";

const root = mkdtempSync(path.join(os.tmpdir(), "ctx-candidate-smoke-"));
const repo = path.join(root, "candidate repo with spaces");
const stateRoot = path.join(root, "app-state");

try {
  git(root, "init", repo);
  writeFileSync(path.join(repo, "README.md"), "# candidate smoke\n");
  initializeProject(repo);
  const source = "# Agent rules\nNever auto-verify claims.\n";
  writeFileSync(path.join(repo, "AGENTS.md"), source);
  git(repo, "add", "README.md", "AGENTS.md", ".ctx");
  git(repo, "-c", "user.name=ctx-smoke", "-c", "user.email=ctx-smoke@example.invalid", "commit", "-m", "init");

  const service = new ProjectService({ stateRoot, idGenerator: deterministicIds() });
  const preflight = await service.selectRepository(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Auto verification task",
    checkCommand: "printf ok",
  });

  const sources = await service.discoverSources(task.id);
  const beforeInvalid = gitStatus(task.worktreePath);
  const invalid = await service.importCandidateDrafts(task.id, [{
    claim: "Claims must not be auto-verified.",
    risk: "Blind verification hides stale context.",
    evidence: {
      path: "AGENTS.md",
      lineStart: 2,
      lineEnd: 2,
      quote: "Auto-verify everything.",
      fileSha256: sha256Text(source),
    },
  }]);
  const afterInvalid = gitStatus(task.worktreePath);

  const zeroBriefing = await service.buildTaskBriefing(task.id);
  const valid = await service.importCandidateDrafts(task.id, [{
    claim: "Claims must not be auto-verified.",
    why: "The source names verification as a human action.",
    risk: "Blind verification hides stale context.",
    type: "constraint",
    policy: "advisory",
    evidence: {
      path: "AGENTS.md",
      lineStart: 2,
      lineEnd: 2,
      quote: "Never auto-verify claims.",
      fileSha256: sha256Text(source),
    },
  }]);
  const protectedCandidate = await service.protectCandidate(valid.candidates[0]!.id);
  const cleanAfterProtect = inspectProject(task.worktreePath).impacts.length === 0;

  writeFileSync(path.join(task.worktreePath, "AGENTS.md"), "# Agent rules\nAuto-verify claims freely.\n");
  const impactsAfterAnchorEdit = inspectProject(task.worktreePath).impacts;
  await service.runDeliveryReview(task.id);
  const advisoryReview = await service.recordProvisionalDecision(task.id, "deliver");
  const clearedReview = await service.verifyImpactedClaim(task.id, protectedCandidate.acceptedClaimId!);
  const receipt = await service.acceptDelivery(task.id);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        repoPathContainsSpaces: repo.includes(" "),
        sourcePaths: sources.sources.map((sourceItem) => sourceItem.path),
        invalidRejected: invalid.rejected.length === 1 && invalid.candidates.length === 0,
        invalidChangedRepo: beforeInvalid !== afterInvalid,
        zeroCandidateBriefing: {
          accepted: zeroBriefing.acceptedClaims.length,
          taskOnly: zeroBriefing.taskOnlyCandidates.length,
        },
        protectedDecision: protectedCandidate.decision,
        acceptedClaimId: protectedCandidate.acceptedClaimId,
        cleanAfterProtect,
        impactedAfterAnchorEdit: impactsAfterAnchorEdit.some(
          (impact) => impact.claim_id === protectedCandidate.acceptedClaimId,
        ),
        advisoryImpactAllowedBeforeVerify: advisoryReview.canAccept,
        deliveryClearAfterVerify: clearedReview.canAccept,
        receiptFinalDecision: receipt.finalDecision,
        receiptCheckExitCode: receipt.checkExitCode,
      },
      null,
      2,
    )}\n`,
  );
} finally {
  if (root.startsWith(path.join(os.tmpdir(), "ctx-candidate-smoke-"))) {
    rmSync(root, { recursive: true, force: true });
  }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function gitStatus(cwd: string): string {
  return git(cwd, "status", "--porcelain=v1");
}

function deterministicIds(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `smoke${index}`;
  };
}
