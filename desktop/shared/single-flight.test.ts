import assert from "node:assert/strict";
import test from "node:test";
import { createSingleFlight } from "./single-flight.js";

const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test("a burst collapses into one in-flight run plus one queued run", async () => {
  let runs = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const request = createSingleFlight(async () => {
    runs += 1;
    await gate;
  });
  const calls = [request(), request(), request()];
  assert.equal(runs, 1, "only one run starts while the burst arrives");
  release();
  await Promise.all(calls);
  assert.equal(runs, 2, "the burst costs one in-flight run and one queued run");
});

test("callers arriving during a run wait for the queued run, not the in-flight result", async () => {
  let runs = 0;
  const request = createSingleFlight(async () => {
    runs += 1;
    await pause(5);
  });
  const first = request().then(() => runs);
  await pause(1);
  const second = request().then(() => runs);
  assert.deepEqual(await Promise.all([first, second]), [2, 2]);
});

test("sequential requests each run once", async () => {
  let runs = 0;
  const request = createSingleFlight(async () => { runs += 1; });
  await request();
  await request();
  await request();
  assert.equal(runs, 3);
});

test("a failing run rejects its caller and keeps the gate open", async () => {
  let runs = 0;
  const request = createSingleFlight(async () => {
    runs += 1;
    throw new Error("workspace offline");
  });
  await assert.rejects(request(), /workspace offline/);
  assert.equal(runs, 1);
  await assert.rejects(request(), /workspace offline/);
  assert.equal(runs, 2);
});

test("every caller waiting on a failing round observes the failure", async () => {
  let runs = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const request = createSingleFlight(async () => {
    runs += 1;
    await gate;
    throw new Error("workspace offline");
  });
  const calls = [request(), request()];
  release();
  const settled = await Promise.allSettled(calls);
  assert.equal(runs, 2);
  assert.deepEqual(settled.map((entry) => entry.status), ["rejected", "rejected"]);
});

test("a failure superseded by a queued run is not reported", async () => {
  let runs = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const request = createSingleFlight(async () => {
    runs += 1;
    await gate;
    if (runs === 1) throw new Error("transient");
  });
  const calls = [request(), request()];
  release();
  await Promise.all(calls);
  assert.equal(runs, 2, "the queued run retried the superseded failure");
});
