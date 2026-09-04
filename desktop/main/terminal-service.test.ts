import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ProjectTerminalEvent } from "../shared/ipc.js";
import {
  buildPtyEnvironment,
  resolveSpawnHelperRoot,
  shellLaunchArgs,
  TerminalService,
} from "./terminal-service.js";

const serviceSource = readFileSync(path.join(process.cwd(), "desktop", "main", "terminal-service.ts"), "utf8");
const packageSource = readFileSync(path.join(process.cwd(), "package.json"), "utf8");

test("project terminal runs a command in a real PTY and streams output", async () => {
  const cwd = mkdtempSync(pathJoin());
  const events: ProjectTerminalEvent[] = [];
  const service = new TerminalService((_id, event) => events.push(event), "/bin/sh");
  const session = await service.start({ webContentsId: 1, repoId: "repo_test", cwd });
  assert.equal(session.cwd, cwd);
  service.write(session.sessionId, "test -t 0 && test -t 1 && echo isatty-ok; echo ctx-terminal-ok; echo \"$TERM\"\n", 1);
  await waitUntil(() => events.some((event) => event.kind === "data" && event.data.includes("ctx-terminal-ok")));
  await waitUntil(() => events.some((event) => event.kind === "data" && event.data.includes("isatty-ok")));
  await waitUntil(() => events.some((event) => event.kind === "data" && event.data.includes("xterm-256color")));
  await service.stop(session.sessionId, 1);
});

test("a second start on the same window, repo, and cwd reuses the session", async () => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  const first = await service.start({ webContentsId: 7, repoId: "repo_test", cwd });
  const second = await service.start({
    webContentsId: 7,
    repoId: "repo_test",
    cwd,
    cols: 100,
    rows: 30,
  });
  assert.equal(first.sessionId, second.sessionId);
  await service.stopAll();
});

test("same cwd with a different repoId opens a new session", async () => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  const first = await service.start({ webContentsId: 7, repoId: "repo_a", cwd });
  const second = await service.start({ webContentsId: 7, repoId: "repo_b", cwd });
  assert.notEqual(first.sessionId, second.sessionId);
  assert.throws(() => service.write(first.sessionId, "x", 7), /not running/);
  await service.stopAll();
});

test("resize updates the PTY window size", async () => {
  const cwd = mkdtempSync(pathJoin());
  const events: ProjectTerminalEvent[] = [];
  const service = new TerminalService((_id, event) => events.push(event), "/bin/sh");
  const session = await service.start({ webContentsId: 3, repoId: "repo_test", cwd, cols: 80, rows: 24 });
  service.resize(session.sessionId, 121, 43, 3);
  service.write(session.sessionId, "stty size\n", 3);
  await waitUntil(() => events.some((event) => event.kind === "data" && event.data.includes("43 121")));
  const otherCwd = mkdtempSync(pathJoin());
  const next = await service.start({ webContentsId: 3, repoId: "repo_test", cwd: otherCwd });
  assert.notEqual(next.sessionId, session.sessionId);
  await service.stopAll();
});

test("write, resize, paste, and stop require the owning window", async () => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  const session = await service.start({ webContentsId: 1, repoId: "repo_test", cwd });
  assert.throws(() => service.write(session.sessionId, "x", 2), /not running/);
  assert.throws(() => service.resize(session.sessionId, 80, 24, 2), /not running/);
  assert.throws(() => service.paste(session.sessionId, 2, "x"), /not running/);
  await assert.rejects(() => service.stop(session.sessionId, 2), /not running/);
  await service.stop(session.sessionId, 1);
});

test("paste writes through the owning PTY in 8192-character slices", async () => {
  const cwd = mkdtempSync(pathJoin());
  const events: ProjectTerminalEvent[] = [];
  const service = new TerminalService((_id, event) => events.push(event), "/bin/sh");
  const session = await service.start({ webContentsId: 4, repoId: "repo_test", cwd });
  service.paste(session.sessionId, 4, "");
  service.paste(session.sessionId, 4, "echo paste-ok\n");
  await waitUntil(() => events.some((event) => event.kind === "data" && event.data.includes("paste-ok")));
  assert.match(serviceSource, /paste\(sessionId: string, webContentsId: number, data: string\)/);
  assert.match(serviceSource, /offset \+= MAX_WRITE_CHARS/);
  assert.doesNotMatch(serviceSource, /session\.taskId/);
  await service.stopAll();
});

test("login shells get -il and PTY env drops Electron while filling locale", () => {
  assert.deepEqual(shellLaunchArgs("/bin/zsh"), ["-il"]);
  assert.deepEqual(shellLaunchArgs("/bin/bash"), ["-il"]);
  assert.deepEqual(shellLaunchArgs("/usr/local/bin/fish"), ["-il"]);
  assert.deepEqual(shellLaunchArgs("/bin/sh"), ["-il"]);
  assert.match(serviceSource, /loadPtySpawn\(\)\(shell, shellLaunchArgs\(shell\)/);
  assert.doesNotMatch(serviceSource, /void this\.stop/);
  assert.match(serviceSource, /await this\.stop\(sessionId\)/);
  assert.match(serviceSource, /pty\.kill\("SIGTERM"\)/);
  assert.match(serviceSource, /pty\.kill\("SIGKILL"\)/);

  const env = buildPtyEnvironment({
    HOME: "/tmp",
    PATH: "/bin",
    ELECTRON_RUN_AS_NODE: "1",
    ELECTRON_NO_ASAR: "1",
    NO_COLOR: "1",
  });
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(env.ELECTRON_NO_ASAR, undefined);
  assert.equal(env.NO_COLOR, undefined);
  assert.equal(env.HOME, "/tmp");
  assert.equal(env.TERM, "xterm-256color");
  assert.equal(env.LANG, "en_US.UTF-8");
  assert.equal(env.LC_CTYPE, "en_US.UTF-8");

  const kept = buildPtyEnvironment({ LANG: "zh_CN.UTF-8", LC_CTYPE: "zh_CN.UTF-8" });
  assert.equal(kept.LANG, "zh_CN.UTF-8");
  assert.equal(kept.LC_CTYPE, "zh_CN.UTF-8");
  assert.equal(kept.ELECTRON_RUN_AS_NODE, undefined);
});

test("spawn-helper chmod rewrites app.asar to app.asar.unpacked and unpacks all of node-pty", () => {
  assert.equal(
    resolveSpawnHelperRoot("/App/Ctx.app/Contents/Resources/app.asar/node_modules/node-pty"),
    "/App/Ctx.app/Contents/Resources/app.asar.unpacked/node_modules/node-pty",
  );
  assert.equal(
    resolveSpawnHelperRoot("/App/Ctx.app/Contents/Resources/app.asar.unpacked/node_modules/node-pty"),
    "/App/Ctx.app/Contents/Resources/app.asar.unpacked/node_modules/node-pty",
  );
  assert.match(serviceSource, /resolveSpawnHelperRoot\(ptyRoot\)/);
  assert.match(packageSource, /"\*\*\/node-pty\/\*\*"/);
});

function pathJoin(): string {
  return `${os.tmpdir()}/ctx-terminal-`;
}

async function waitUntil(predicate: () => boolean, timeoutMs = 6_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("timed out waiting for terminal output");
}
