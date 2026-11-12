import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { DESKTOP_IPC, type DesktopApi, type TaskRunEvent } from "./ipc.js";
import * as transport from "./task-event-transport.js";

// Execute the actual preload entry point with an in-memory Electron boundary.
// No Electron process, private state, source-pattern imitation or provider calls.
const preload = ts.transpileModule(readFileSync(new URL("../preload/index.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function loadPreload(activation: Promise<void>) {
  let api!: DesktopApi;
  let onPacket!: (event: unknown, envelope: transport.TaskEventEnvelope) => void;
  const calls: string[] = [];
  const errors: unknown[] = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (_name: string, value: DesktopApi) => { api = value; } },
    ipcRenderer: {
      on: (channel: string, listener: typeof onPacket) => {
        assert.equal(channel, DESKTOP_IPC.taskEvent);
        onPacket = listener;
      },
      invoke: (channel: string) => {
        calls.push(channel);
        return channel === DESKTOP_IPC.subscribeTaskEvents ? activation : Promise.resolve([]);
      },
    },
  };
  runInNewContext(preload, {
    exports: {}, crypto: { randomUUID: () => "preload-id" },
    console: { error: (error: unknown) => errors.push(error) },
    require: (name: string) => {
      if (name === "electron") return electron;
      if (name === "../shared/ipc.js") return { DESKTOP_IPC };
      if (name === "../shared/task-event-transport.js") return transport;
      throw new Error(`Unexpected preload import: ${name}`);
    },
  });
  return { api, calls, errors, send: (envelope: transport.TaskEventEnvelope) => onPacket({}, envelope) };
}

test("real preload activates before history, decodes events during activation and shares the stream across listeners", async () => {
  let ready!: () => void;
  const { api, calls, errors, send } = loadPreload(new Promise<void>((resolve) => { ready = resolve; }));
  const history = api.listRunEvents("run");
  await Promise.resolve();
  assert.deepEqual(calls, [DESKTOP_IPC.subscribeTaskEvents]);
  const received: TaskRunEvent[] = [];
  const stop = api.onTaskEvent((event) => received.push(event));
  const encoder = new transport.TaskEventEncoder();
  const emit = (value: string, delta: string) => {
    const event: TaskRunEvent = { kind: "text", taskId: "task", runId: "run", recordId: "record",
      sequence: 1, sessionId: "session", text: value, delta };
    send({ subscriptionId: "preload-id", event: encoder.encode(event) });
  };
  emit("a", "a");
  emit("ab", "b");
  ready();
  await history;
  assert.deepEqual(calls, [DESKTOP_IPC.subscribeTaskEvents, DESKTOP_IPC.listRunEvents]);
  stop();
  emit("abc", "c");
  api.onTaskEvent((event) => received.push(event));
  emit("abcd", "d");
  send({ subscriptionId: "previous-preload", event: { kind: "text", taskId: "task", runId: "run",
    recordId: "record", sessionId: "session", textDelta: "stale", textOffset: 99 } });
  assert.deepEqual(received.map((event) => event.kind === "text" ? event.text : ""), ["a", "ab", "abcd"]);
  assert.deepEqual(errors, []);
});

test("preload surfaces activation failures to history callers instead of reading across a live-event gap", async () => {
  const { api, calls, errors } = loadPreload(Promise.reject(new Error("activation failed")));
  await assert.rejects(api.listRunEvents("run"), /activation failed/);
  assert.deepEqual(calls, [DESKTOP_IPC.subscribeTaskEvents]);
  assert.equal(errors.length, 1);
});
