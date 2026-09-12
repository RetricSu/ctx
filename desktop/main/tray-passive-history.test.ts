import assert from "node:assert/strict";
import test from "node:test";
import { TaskRunService } from "./run-service.js";

test("passive tray history does not fingerprint or mutate workflow staleness", async () => {
  const calls: string[] = [];
  const runs = [{ id: "persisted-run" }];
  const service = {
    projectService: { getWorktreeFingerprint: () => assert.fail("passive read touched worktree") },
    workflowService: {
      refreshStaleness: () => assert.fail("passive read changed staleness"),
      listTaskAgentRuns: async (taskId: string) => { calls.push(taskId); return runs; },
    },
  };
  const result = await TaskRunService.prototype.listPersistedTaskAgentRuns.call(service as unknown as TaskRunService, "task");
  assert.equal(result, runs);
  assert.deepEqual(calls, ["task"]);
});
