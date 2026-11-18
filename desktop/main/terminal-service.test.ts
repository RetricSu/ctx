import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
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
  assert.doesNotThrow(() => service.write(first.sessionId, "echo still-running\n", 7));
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
  assert.throws(() => service.detach(session.sessionId, 2), /not running/);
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
  await service.stopAll();
});

test("login shells get -il and PTY env drops Electron while filling locale", () => {
  assert.deepEqual(shellLaunchArgs("/bin/zsh"), ["-il"]);
  assert.deepEqual(shellLaunchArgs("/bin/bash"), ["-il"]);
  assert.deepEqual(shellLaunchArgs("/usr/local/bin/fish"), ["-il"]);
  assert.deepEqual(shellLaunchArgs("/bin/sh"), ["-il"]);
  assert.match(serviceSource, /loadPtySpawn\(\)\(shell, shellLaunchArgs\(shell\)/);
  assert.doesNotMatch(serviceSource, /void this\.stop/);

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

async function waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs = 6_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("timed out waiting for terminal output");
}

test("task switching preserves background commands, bounded output, and exit status", async (t) => {
  const cwd = mkdtempSync(pathJoin());
  const events: ProjectTerminalEvent[] = [];
  const service = new TerminalService((_id, event) => events.push(event), "/bin/sh");
  t.after(() => service.stopAll());
  const a = await service.start({ webContentsId: 1, repoId: "repo", taskId: "a", cwd });
  const b = await service.start({ webContentsId: 1, repoId: "repo", taskId: "b", cwd });
  assert.notEqual(a.sessionId, b.sessionId);
  service.detach(b.sessionId, 1);
  events.length = 0;
  service.write(a.sessionId, "printf 'background-%s\\n' alive; touch complete; exit 23\n", 1);
  // Wait without attaching the background terminal or streaming its output.
  await waitUntil(() => existsSync(path.join(cwd, "complete")));
  assert.equal(events.some((event) => event.sessionId === a.sessionId), false);
  let restored = await service.start({ webContentsId: 1, repoId: "repo", taskId: "a", cwd });
  await waitUntil(async () => {
    restored = await service.start({ webContentsId: 1, repoId: "repo", taskId: "a", cwd });
    return restored.exitCode === 23;
  });
  assert.equal(restored.sessionId, a.sessionId);
  assert.match(restored.output ?? "", /background-alive/);
  assert.equal(restored.exitCode, 23);
  assert.ok((restored.sequence ?? 0) > 0);
  service.write(b.sessionId, "yes x | head -c 400000; printf 'buffer-%s\\n' end\n", 1);
  let buffered = await service.start({ webContentsId: 1, repoId: "repo", taskId: "b", cwd });
  await waitUntil(async () => {
    buffered = await service.start({ webContentsId: 1, repoId: "repo", taskId: "b", cwd });
    return buffered.output?.includes("buffer-end") ?? false;
  });
  assert.ok((buffered.output?.length ?? 0) <= 256 * 1024);
  assert.match(buffered.output ?? "", /buffer-end/);
  await service.stopMatching({ taskId: "b" });
  assert.throws(() => service.write(b.sessionId, "x", 1), /not running/);
});

test("session limit refuses a new task without killing existing commands and cleanup is scoped", async (t) => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  t.after(() => service.stopAll());
  const sessions = [];
  for (let i = 0; i < 16; i++) {
    sessions.push(await service.start({ webContentsId: 1, repoId: "repo", taskId: String(i), cwd }));
  }
  await assert.rejects(service.start({ webContentsId: 1, repoId: "repo", taskId: "overflow", cwd }), /16/);
  const first = await service.start({ webContentsId: 1, repoId: "repo", taskId: "0", cwd });
  assert.equal(first.sessionId, sessions[0]?.sessionId);
  assert.doesNotThrow(() => service.write(first.sessionId, "echo alive\n", 1));
  service.write(first.sessionId, "exit 0\n", 1);
  await waitUntil(async () => (await service.start({ webContentsId: 1, repoId: "repo", taskId: "0", cwd })).exitCode === 0);
  await service.start({ webContentsId: 1, repoId: "repo", taskId: "overflow", cwd });
  assert.throws(() => service.write(first.sessionId, "x", 1), /not running/);
  const second = await service.start({ webContentsId: 1, repoId: "repo", taskId: "1", cwd });
  assert.equal(second.sessionId, sessions[1]?.sessionId);
  const other = await service.start({ webContentsId: 2, repoId: "other", cwd });
  await service.stopMatching({ webContentsId: 1 });
  assert.throws(() => service.write(first.sessionId, "x", 1), /not running/);
  assert.doesNotThrow(() => service.write(other.sessionId, "echo alive\n", 2));
  await service.stopMatching({ repoId: "other" });
  assert.throws(() => service.write(other.sessionId, "x", 2), /not running/);
  await service.start({ webContentsId: 1, repoId: "repo", taskId: "overflow", cwd });
});

test("capacity reclaims only the oldest exited session and preserves other finished history", async (t) => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  t.after(() => service.stopAll());
  const sessions = [];
  for (let i = 0; i < 16; i++) sessions.push(await service.start({ webContentsId: 1, repoId: "repo", taskId: String(i), cwd }));
  // Exit in a different order from creation so reclamation follows exit age.
  service.write(sessions[1]!.sessionId, "exit 0\n", 1);
  await waitUntil(async () => (await service.start({ webContentsId: 1, repoId: "repo", taskId: "1", cwd })).exitCode === 0);
  service.write(sessions[0]!.sessionId, "exit 0\n", 1);
  await waitUntil(async () => (await service.start({ webContentsId: 1, repoId: "repo", taskId: "0", cwd })).exitCode === 0);
  await service.start({ webContentsId: 1, repoId: "repo", taskId: "new", cwd });
  const retained = await service.start({ webContentsId: 1, repoId: "repo", taskId: "0", cwd });
  assert.equal(retained.sessionId, sessions[0]!.sessionId);
  assert.equal(retained.exitCode, 0);
  const replaced = await service.start({ webContentsId: 1, repoId: "repo", taskId: "1", cwd });
  assert.notEqual(replaced.sessionId, sessions[1]!.sessionId);
});

test("workspace teardown serializes overlapping requests and recovers after removal fails", async () => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  const order: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const first = service.withWorkspaceTeardown(cwd, async () => { order.push("first"); await hold; throw new Error("remove failed"); });
  const rejected = assert.rejects(first, /remove failed/);
  const second = service.withWorkspaceTeardown(cwd, async () => { order.push("second"); });
  await assert.rejects(service.start({ webContentsId: 1, repoId: "repo", cwd }), /being removed/);
  release();
  await Promise.all([rejected, second]);
  assert.deepEqual(order, ["first", "second"]);
  await service.start({ webContentsId: 1, repoId: "repo", cwd });
  await service.stopAll();
});

test("stop failure keeps the visible session attached; successful retry notifies it", async (t) => {
  const events: ProjectTerminalEvent[] = [];
  let fail = true;
  const service = new TerminalService((_id, event) => events.push(event), "/bin/sh", async (tree) => {
    if (fail) throw new Error("termination denied");
    await tree.stop();
  });
  t.after(async () => { fail = false; await service.stopAll(); });
  const session = await service.start({ webContentsId: 1, repoId: "repo", cwd: mkdtempSync(pathJoin()) });
  await assert.rejects(service.stop(session.sessionId, 1), /termination denied/);
  assert.equal(events.some((event) => event.kind === "stop-error"), true);
  assert.equal(events.some((event) => event.kind === "stopped"), false);
  service.write(session.sessionId, "printf 'still-%s\\n' alive\n", 1);
  await waitUntil(() => events.some((event) => event.kind === "data" && event.data.includes("still-alive")));
  fail = false;
  await service.stop(session.sessionId, 1);
  assert.equal(events.some((event) => event.kind === "stopped" && event.sessionId === session.sessionId), true);
  assert.equal(events.some((event) => event.kind === "exit"), false, "explicit stop has a distinct notification, without a misleading Enter-to-restart hint");
});

test("teardown terminates background children in separate job-control groups", async (t) => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  t.after(() => service.stopAll());
  const session = await service.start({ webContentsId: 1, repoId: "repo", cwd });
  const pidFile = path.join(cwd, "background.pid");
  service.write(session.sessionId, "sleep 60 & echo $! > background.pid\n", 1);
  await waitUntil(() => existsSync(pidFile));
  const child = Number(readFileSync(pidFile, "utf8").trim());
  assert.ok(child > 1);
  t.after(() => { try { process.kill(child, "SIGKILL"); } catch {} });
  process.kill(child, 0);
  assert.equal(Number(execFileSync("ps", ["-p", String(child), "-o", "pgid="], { encoding: "utf8" }).trim()), child);
  await service.withWorkspaceTeardown(cwd, async () => {
    assert.throws(() => process.kill(child, 0), (error: unknown) => (error as NodeJS.ErrnoException).code === "ESRCH");
  });
});


test("shell exit also cleans up a nohup background child", async (t) => {
  const cwd = mkdtempSync(pathJoin());
  const service = new TerminalService(() => undefined, "/bin/sh");
  t.after(() => service.stopAll());
  const session = await service.start({ webContentsId: 1, repoId: "repo", cwd });
  const pidFile = path.join(cwd, "nohup.pid");
  service.write(session.sessionId, "nohup sleep 60 </dev/null >/dev/null 2>&1 & echo $! > nohup.pid\n", 1);
  await waitUntil(() => existsSync(pidFile));
  const child = Number(readFileSync(pidFile, "utf8").trim());
  t.after(() => { try { process.kill(child, "SIGKILL"); } catch {} });
  service.write(session.sessionId, "exit\n", 1);
  await waitUntil(() => {
    try { process.kill(child, 0); return false; }
    catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
  });
});
