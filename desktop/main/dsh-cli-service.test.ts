import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentRuntimeEvent } from "./agent-runtime.js";
import { DshCliService, inspectDshInstallation } from "./dsh-cli-service.js";

test("DeepSeek Harness accepts the installed release candidate and newer versions", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-version-"));
  const binaryPath = path.join(root, "fake-dsh");

  for (const version of ["0.1.1-rc.2", "0.1.1-rc.3", "0.1.1", "0.2.0"]) {
    writeFileSync(binaryPath, versionOnlyDshBinary(version));
    chmodSync(binaryPath, 0o755);
    const inspection = await inspectDshInstallation(binaryPath);
    assert.equal(inspection.compatible, true, version);
    assert.equal(inspection.issue, null, version);
    assert.equal(inspection.id, "dsh");
    assert.equal(inspection.supportsConversationResume, false);
  }
});

test("DeepSeek Harness rejects releases older than the supported CLI contract", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-version-"));
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, versionOnlyDshBinary("0.1.1-rc.1"));
  chmodSync(binaryPath, 0o755);

  const inspection = await inspectDshInstallation(binaryPath);
  assert.equal(inspection.compatible, false);
  assert.equal(inspection.issue, "DeepSeek Harness 0.1.1-rc.2 or newer is required; found 0.1.1-rc.1.");
});

test("DeepSeek Harness runs headless turns, enforces read-only mode, and carries text continuity", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-runtime-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, fakeDshBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_DSH_LOG;
  process.env.FAKE_DSH_LOG = logPath;

  const service = new DshCliService({ binaryPath });
  const events: AgentRuntimeEvent[] = [];
  service.subscribe((event) => events.push(event));
  try {
    await service.start({
      cwd: root,
      mode: "review",
      accessMode: "full",
      workspaceMode: "read_only",
      target: { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Dsh task");
    const catalog = await service.listModels();
    assert.equal(catalog.runtimeId, "dsh");
    assert.deepEqual(catalog.models, []);

    const firstIdle = waitForEvent(events, service, (event) => event.kind === "idle");
    await service.prompt(sessionId, "Do the work.", "System contract.");
    await firstIdle;
    const second = await service.promptText(sessionId, "Check it again.");

    assert.equal(second, "done");
    assert.equal(events.some((event) => event.kind === "text" && event.text === "done"), true);
    const requests = readLoggedRequests(logPath);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0]?.argv?.slice(0, 2), ["--profile", "headless"]);
    assert.equal(requests[0]?.permissionMode, "read-only");
    assert.match(String(requests[0]?.task), /System contract\.\n\nDo the work\./);
    assert.match(String(requests[1]?.task), /Conversation transcript:/);
    assert.match(String(requests[1]?.task), /Assistant:\ndone/);
    assert.match(String(requests[1]?.task), /Current user request:\nCheck it again\./);
  } finally {
    await service.stop();
    if (previousLog === undefined) delete process.env.FAKE_DSH_LOG;
    else process.env.FAKE_DSH_LOG = previousLog;
  }
});

test("DeepSeek Harness implementation mode injects a rename_task plugin when a rename hook is provided", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-rename-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, fakeDshBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_DSH_LOG;
  process.env.FAKE_DSH_LOG = logPath;
  const service = new DshCliService({ binaryPath });
  try {
    await service.start({
      cwd: root,
      mode: "implementation",
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null },
      onRenameTask: async (title) => `Renamed to ${title.trim()}`,
    });
    const sessionId = await service.createSession("Rename task");
    assert.equal(await service.promptText(sessionId, "Finish."), "done");
    const argv = readLoggedRequests(logPath)[0]?.argv ?? [];
    const patchIndex = argv.indexOf("--patch");
    assert.ok(patchIndex >= 0);
    const patchPath = argv[patchIndex + 1];
    assert.ok(patchPath);
    const patch = readFileSync(patchPath, "utf8");
    assert.match(patch, /ctx-rename-task/);
    const pluginPath = patch.match(/name: "(.+)"/)?.[1];
    assert.ok(pluginPath);
    const pluginSource = readFileSync(pluginPath, "utf8");
    assert.match(pluginSource, /^import \{ defineTool \} from "@deepseek-ai\/dsh-tools";/);
    assert.match(pluginSource, /rename_task/);
  } finally {
    await service.stop();
    if (previousLog === undefined) delete process.env.FAKE_DSH_LOG;
    else process.env.FAKE_DSH_LOG = previousLog;
  }
});

test("DeepSeek Harness maps full access and rejects unsupported headless capabilities", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-capabilities-"));
  const logPath = path.join(root, "requests.jsonl");
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, fakeDshBinary());
  chmodSync(binaryPath, 0o755);
  const previousLog = process.env.FAKE_DSH_LOG;
  process.env.FAKE_DSH_LOG = logPath;

  const service = new DshCliService({ binaryPath });
  try {
    await service.start({
      cwd: root,
      mode: "implementation",
      accessMode: "full",
      workspaceMode: "read_write",
      target: { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await service.createSession("Dsh full task");
    await assert.rejects(
      () => service.promptText(sessionId, "Look at this.", undefined, { providerId: "deepseek-official", modelId: "deepseek-v4-flash" }),
      /model selection is owned by the active dsh profile/,
    );
    await assert.rejects(
      () => service.prompt(sessionId, "Look at this.", undefined, undefined, [{ name: "image.png", mimeType: "image/png", data: new Uint8Array([1]) }]),
      /does not support image attachments/,
    );
    assert.equal(await service.promptText(sessionId, "Finish."), "done");
    assert.equal(readLoggedRequests(logPath)[0]?.permissionMode, "danger-full-access");
  } finally {
    await service.stop();
    if (previousLog === undefined) delete process.env.FAKE_DSH_LOG;
    else process.env.FAKE_DSH_LOG = previousLog;
  }
});

test("DeepSeek Harness surfaces failed turns and suppresses errors for an explicit abort", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-dsh-lifecycle-"));
  const binaryPath = path.join(root, "fake-dsh");
  writeFileSync(binaryPath, fakeDshBinary());
  chmodSync(binaryPath, 0o755);
  const previousFail = process.env.FAKE_DSH_FAIL;
  const previousDelay = process.env.FAKE_DSH_DELAY_MS;

  process.env.FAKE_DSH_FAIL = "1";
  const failed = new DshCliService({ binaryPath });
  const failedEvents: AgentRuntimeEvent[] = [];
  failed.subscribe((event) => failedEvents.push(event));
  try {
    await failed.start({
      cwd: root,
      mode: "implementation",
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await failed.createSession("Dsh failure");
    const errorEvent = waitForEvent(failedEvents, failed, (event) => event.kind === "error");
    await failed.prompt(sessionId, "Fail this turn.");
    const error = await errorEvent;
    assert.equal(error.kind, "error");
    assert.match(error.message, /dsh failed/);
    assert.equal(failedEvents.some((event) => event.kind === "idle"), false);
  } finally {
    await failed.stop();
    if (previousFail === undefined) delete process.env.FAKE_DSH_FAIL;
    else process.env.FAKE_DSH_FAIL = previousFail;
  }

  delete process.env.FAKE_DSH_FAIL;
  process.env.FAKE_DSH_DELAY_MS = "10000";
  const aborted = new DshCliService({ binaryPath });
  const abortedEvents: AgentRuntimeEvent[] = [];
  aborted.subscribe((event) => abortedEvents.push(event));
  try {
    await aborted.start({
      cwd: root,
      mode: "implementation",
      accessMode: "ask",
      workspaceMode: "read_write",
      target: { runtimeId: "dsh", profileId: null, model: null, reasoningEffort: null },
    });
    const sessionId = await aborted.createSession("Dsh abort");
    await aborted.prompt(sessionId, "Wait.");
    assert.equal(await aborted.abort(sessionId), true);
    assert.equal(abortedEvents.some((event) => event.kind === "error"), false);
  } finally {
    await aborted.stop();
    if (previousFail === undefined) delete process.env.FAKE_DSH_FAIL;
    else process.env.FAKE_DSH_FAIL = previousFail;
    if (previousDelay === undefined) delete process.env.FAKE_DSH_DELAY_MS;
    else process.env.FAKE_DSH_DELAY_MS = previousDelay;
  }
});

function waitForEvent(
  events: AgentRuntimeEvent[],
  service: DshCliService,
  predicate: (event: AgentRuntimeEvent) => boolean,
): Promise<AgentRuntimeEvent> {
  const existing = events.find(predicate);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    const unsubscribe = service.subscribe((event) => {
      if (!predicate(event)) return;
      unsubscribe();
      resolve(event);
    });
  });
}

function readLoggedRequests(logPath: string): Array<{ argv?: string[]; permissionMode?: string; task?: string }> {
  return readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { argv?: string[]; permissionMode?: string; task?: string });
}

function fakeDshBinary(): string {
  return `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write("0.1.1-rc.2\\n");
  process.exit(0);
}
const argv = process.argv.slice(2);
if (process.env.FAKE_DSH_LOG) {
  fs.appendFileSync(process.env.FAKE_DSH_LOG, JSON.stringify({ argv, permissionMode: process.env.DSH_PERMISSION_MODE, task: argv.at(-1) }) + "\\n");
}
if (process.env.FAKE_DSH_FAIL === "1") {
  process.stderr.write("dsh failed\\n");
  process.exit(2);
}
setTimeout(() => process.stdout.write("done\\n"), Number(process.env.FAKE_DSH_DELAY_MS || 10));
`;
}

function versionOnlyDshBinary(version: string): string {
  return `#!/usr/bin/env node
process.stdout.write(${JSON.stringify(`${version}\n`)});
`;
}
