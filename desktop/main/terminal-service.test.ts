import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import test from "node:test";
import type { ProjectTerminalEvent } from "../shared/ipc.js";
import { TerminalService } from "./terminal-service.js";

test("project terminal runs a command in the supplied directory and streams output", async () => {
  const cwd = mkdtempSync(pathJoin());
  const events: ProjectTerminalEvent[] = [];
  const service = new TerminalService((_id, event) => events.push(event), "/bin/sh");
  const session = service.start({ webContentsId: 1, repoId: "repo_test", cwd });
  assert.equal(session.cwd, cwd);
  service.write(session.sessionId, "echo ctx-terminal-ok\n");
  await waitUntil(() => events.some((event) => event.kind === "data" && event.data.includes("ctx-terminal-ok")));
  await service.stop(session.sessionId);
});

test("a second start on the same window and cwd reuses the session", async () => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  const first = service.start({ webContentsId: 7, repoId: "repo_test", cwd });
  const second = service.start({ webContentsId: 7, repoId: "repo_test", cwd });
  assert.equal(first.sessionId, second.sessionId);
  await service.stopAll();
});

function pathJoin(): string {
  return `${os.tmpdir()}/ctx-terminal-`;
}

async function waitUntil(predicate: () => boolean, timeoutMs = 4_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("timed out waiting for terminal output");
}
