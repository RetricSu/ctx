import assert from "node:assert/strict";
import test from "node:test";
import { TerminalAttachment } from "./terminal-attachment.js";
import type { ProjectTerminalSession } from "../../shared/ipc.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const snapshot = (id: string, sequence = 0, output = ""): ProjectTerminalSession => ({ sessionId: id, sequence, output, cwd: "/tmp", shell: "/bin/sh" });
function harness() {
  const screens: string[] = [];
  const errors: unknown[] = [];
  const detached: string[] = [];
  const controller = new TerminalAttachment({
    loading() {}, settled() {},
    restore(session) { screens.push(session.output); },
    event(event) { if (event.kind === "data") screens[screens.length - 1] += event.data; },
    error(error) { errors.push(error); },
  }, async (id) => { detached.push(id); });
  return { controller, screens, errors, detached };
}

test("A → B → A restores continuous output and ignores stale and duplicated events", async () => {
  const { controller, screens, detached } = harness();
  const lateA = deferred<ProjectTerminalSession>();
  const started = deferred<void>();
  const a = controller.attach(() => { started.resolve(); return lateA.promise; });
  await started.promise;
  const b = controller.attach(async () => snapshot("b", 2, "B"));
  const again = controller.attach(async () => snapshot("a", 10, "A history"));
  lateA.resolve(snapshot("a"));
  await Promise.all([a, b, again]);
  controller.onEvent({ kind: "data", sessionId: "a", sequence: 11, data: " next" });
  controller.onEvent({ kind: "data", sessionId: "a", sequence: 11, data: " duplicate" });
  controller.onEvent({ kind: "data", sessionId: "b", sequence: 3, data: " stale" });
  assert.deepEqual(screens, ["A history next"]);
  assert.deepEqual(detached, ["a"]);
});

test("more than 128 events before snapshot resolution triggers a fresh snapshot", async () => {
  const { controller, screens } = harness();
  const delayed = deferred<ProjectTerminalSession>();
  const started = deferred<void>();
  let calls = 0;
  const work = controller.attach(() => {
    calls++;
    if (calls === 1) { started.resolve(); return delayed.promise; }
    return Promise.resolve(snapshot("a", 500, "complete latest screen"));
  });
  await started.promise;
  for (let sequence = 1; sequence <= 500; sequence++) controller.onEvent({ kind: "data", sessionId: "a", sequence, data: "x" });
  delayed.resolve(snapshot("a"));
  await work;
  assert.equal(calls, 2);
  assert.deepEqual(screens, ["complete latest screen"]);
  controller.onEvent({ kind: "data", sessionId: "a", sequence: 501, data: "!" });
  assert.deepEqual(screens, ["complete latest screen!"]);
});

test("a live sequence gap resynchronizes instead of parsing partial ANSI output", async () => {
  const { controller, screens } = harness();
  let calls = 0;
  const restored = deferred<void>();
  await controller.attach(async () => {
    calls++;
    if (calls > 1) restored.resolve();
    return snapshot("a", calls === 1 ? 1 : 4, calls === 1 ? "old" : "restored");
  });
  controller.onEvent({ kind: "data", sessionId: "a", sequence: 4, data: "broken ANSI suffix" });
  await restored.promise;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(screens, ["old", "restored"]);
});

test("preparation rejection does not poison later task switches", async () => {
  const { controller, screens, errors } = harness();
  await controller.attach(async () => snapshot("a"), async () => { throw new Error("disposed view"); });
  await controller.attach(async () => snapshot("b", 1, "recovered"), async () => undefined);
  assert.equal(errors.length, 1);
  assert.deepEqual(screens, ["recovered"]);
});
