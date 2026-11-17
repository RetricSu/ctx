import assert from "node:assert/strict";
import test from "node:test";
import { projectsNeedingMergeSetup } from "./acceptance-merge-setup.js";

const project = { repoId: "repo-a", kind: "repo" as const, acceptCheck: "" };
const reviewing = { repoId: project.repoId, status: "delivery_review" as const };
const accepted = { ...reviewing, status: "accepted" as const };

test("first acceptance recommends merge setup with no command or checks only", () => {
  for (const acceptCheck of ["", "pnpm test"]) {
    assert.deepEqual(projectsNeedingMergeSetup([reviewing], [accepted], [{ ...project, acceptCheck }]), [project.repoId]);
  }
});

test("loading history, failed acceptance, and later deliveries do not recommend setup", () => {
  assert.deepEqual(projectsNeedingMergeSetup(null, [accepted], [project]), []);
  assert.deepEqual(projectsNeedingMergeSetup([reviewing], [reviewing], [project]), []);
  assert.deepEqual(projectsNeedingMergeSetup([accepted], [accepted], [project]), []);
  assert.deepEqual(projectsNeedingMergeSetup([accepted, reviewing], [accepted, accepted], [project]), []);
});

test("configured merge strategies and Inbox need no setup", () => {
  for (const acceptCheck of [
    '"${CTX_MERGE_AND_ACCEPT}" --merge',
    'pnpm test &&\n"${CTX_MERGE_AND_ACCEPT}" --squash',
    "./scripts/accept-and-merge-master.sh",
  ]) {
    assert.deepEqual(projectsNeedingMergeSetup([reviewing], [accepted], [{ ...project, acceptCheck }]), []);
  }
  assert.deepEqual(projectsNeedingMergeSetup([reviewing], [accepted], [{ ...project, kind: "inbox" }]), []);
});

test("first acceptance is tracked independently for projects, including simultaneous deliveries", () => {
  const otherProject = { ...project, repoId: "repo-b" };
  const otherAccepted = { ...accepted, repoId: otherProject.repoId };
  assert.deepEqual(projectsNeedingMergeSetup([accepted], [accepted, otherAccepted], [project, otherProject]), [otherProject.repoId]);
  assert.deepEqual(projectsNeedingMergeSetup([], [accepted, accepted, otherAccepted], [project, otherProject]), [project.repoId, otherProject.repoId]);
});
