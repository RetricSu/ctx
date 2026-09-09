import assert from "node:assert/strict";
import test from "node:test";
import { affectsTrayPreview, createTrayRefresh } from "./tray-refresh.js";

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test("tray serializes requests, ignores old selections and retries the newest choice", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const requests: (string | null)[] = [];
  const received: string[] = [];
  const pending: ((value: string) => void)[] = [];
  const refresh = createTrayRefresh({
    request: (id) => { requests.push(id); return new Promise<string>((resolve) => pending.push(resolve)); },
    receive: (value) => { received.push(value); return value; },
    onError: assert.fail,
  });
  refresh.setActive(true); t.mock.timers.tick(0);
  refresh.select("B"); refresh.select("C");
  for (let i = 0; i < 100; i++) refresh.invalidate();
  t.mock.timers.tick(1000);
  assert.deepEqual(requests, [null]);
  pending.shift()!("A"); await flush(); t.mock.timers.tick(0);
  assert.deepEqual(requests, [null, "C"]);
  assert.deepEqual(received, []);
  pending.shift()!("C"); await flush();
  assert.deepEqual(received, ["C"]);
  refresh.setActive(false); refresh.invalidate(); t.mock.timers.tick(10000);
  assert.equal(requests.length, 2);
  refresh.setActive(true); t.mock.timers.tick(0);
  refresh.dispose(); pending.shift()!("stale"); await flush();
  assert.deepEqual(received, ["C"]);
});

test("tray continuous events cannot starve refresh; workload is bounded", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let calls = 0;
  let oldCalls = 0;
  let oldTimer: ReturnType<typeof setTimeout> | undefined;
  const refresh = createTrayRefresh({ request: async () => { calls++; return "task"; }, receive: (id) => id, onError: assert.fail });
  refresh.setActive(true); t.mock.timers.tick(0); await flush();
  for (let i = 0; i < 500; i++) {
    clearTimeout(oldTimer);
    oldTimer = setTimeout(() => oldCalls++, 80);
    refresh.invalidate();
    t.mock.timers.tick(20); await flush();
  }
  assert.equal(oldCalls, 0);
  assert.ok(calls >= 20 && calls <= 21, String(calls));
  t.diagnostic(`10s / 500 events: old debounce ${oldCalls} updates (starved); new ${calls} updates.`);
  refresh.dispose();
});

test("tray limits slow-request concurrency and suppresses unrelated task streams", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let oldCalls = 0, oldActive = 0, oldPeak = 0, calls = 0, active = 0, peak = 0;
  const refresh = createTrayRefresh({
    request: () => { calls++; active++; peak = Math.max(peak, active); return new Promise<string>((resolve) => setTimeout(() => { active--; resolve("selected"); }, 300)); },
    receive: (id) => id, onError: assert.fail,
  });
  refresh.select("selected"); refresh.setActive(true);
  for (let i = 0; i < 100; i++) {
    setTimeout(() => { oldCalls++; oldActive++; oldPeak = Math.max(oldPeak, oldActive); setTimeout(() => oldActive--, 300); }, 80);
    refresh.invalidate(); t.mock.timers.tick(100); await flush();
  }
  assert.equal(oldCalls, 100); assert.ok(oldPeak >= 3 && oldPeak <= 4);
  assert.ok(calls <= 21); assert.equal(peak, 1);
  assert.equal(affectsTrayPreview({ taskId: "other", kind: "text", sessionId: "s", text: "chunk" }, "selected"), false);
  assert.equal(affectsTrayPreview({ taskId: "other", kind: "status", status: "needs_input", message: "question" }, "selected"), true);
  t.diagnostic(`10s / 100 events, 300ms IPC: old ${oldCalls} requests / peak ${oldPeak}; new ${calls} / peak ${peak}.`);
  refresh.dispose();
});

test("tray retries transient errors and ignores completion while hidden", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let calls = 0, errors = 0, received = 0;
  const refresh = createTrayRefresh({ request: async () => { if (++calls === 1) throw new Error("offline"); return "task"; }, receive: (id) => { received++; return id; }, onError: () => errors++ });
  refresh.setActive(true); t.mock.timers.tick(0); await flush();
  assert.equal(errors, 1);
  t.mock.timers.tick(2000); await flush(); assert.equal(received, 1);
  refresh.invalidate(); t.mock.timers.tick(500); refresh.setActive(false); await flush();
  assert.equal(received, 1);
  refresh.dispose();
});

test("tray history paging stays anchored while new messages arrive and returns every earlier turn", async () => {
  const { pageTrayMessages } = await import("../../shared/tray-history.js");
  const messages = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), role: "assistant" as const, text: `Message ${i}` }));
  let page = pageTrayMessages(messages);
  assert.equal(page.messages.length, 30);
  assert.equal(page.messages[0]?.id, "970");
  const incoming = [...messages, { id: "1000", role: "assistant" as const, text: "New message" }];
  page = pageTrayMessages(incoming, { fromId: page.messages[0]!.id });
  assert.equal(page.messages[0]?.id, "970");
  assert.equal(page.messages.at(-1)?.id, "1000");
  while (page.hasEarlierMessages) page = pageTrayMessages(incoming, { beforeId: page.messages[0]!.id });
  assert.deepEqual(page.messages, incoming);
  assert.equal(pageTrayMessages(incoming).messages.length, 30, "jump to latest releases history");
  assert.equal(pageTrayMessages(incoming, { fromId: "another-task" }).messages.length, 30);
});
