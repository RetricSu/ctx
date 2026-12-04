import assert from "node:assert/strict";
import test from "node:test";
import { evaluateGovernor, freshGovernorState, governorDayKey, recordGovernorAction, FALLBACK_DAILY_ACTION_LIMIT, HARD_CEILING_USED_PERCENT, GOVERNOR_CHECK_MS, THROTTLED_CHECK_MS, type GovernorWindow } from "./entrustment-governor.js";

const now = Date.parse("2026-11-11T10:00:00.000Z");
const day = governorDayKey(now);
const window = (overrides: Partial<GovernorWindow> = {}): GovernorWindow => ({
  usedPercent: 20,
  resetsAt: now + 2 * 60 * 60_000,
  windowDurationMinutes: 5 * 60,
  confidence: "reported",
  ...overrides,
});

test("normal tier within pace; throttled ahead of pace; paused at inner budget and hard ceiling", () => {
  // First observation baselines the window at the current usage; the inner
  // budget only meters what the entrustment consumes from there.
  let decision = evaluateGovernor({ state: null, window: window({ usedPercent: 5 }), budgetSharePercent: 50, now, day });
  assert.equal(decision.tier, "normal");
  assert.equal(decision.allowExpensiveAction, true);
  assert.equal(decision.intervalMs, GOVERNOR_CHECK_MS);
  let state = decision.state;
  // Usage far ahead of the paced line (cap 55, 60% elapsed → line ≈ 35): throttled.
  decision = evaluateGovernor({ state, window: window({ usedPercent: 45 }), budgetSharePercent: 50, now: now + 60_000, day });
  assert.equal(decision.tier, "throttled");
  assert.equal(decision.allowExpensiveAction, false);
  assert.equal(decision.allowAnyAction, true);
  assert.equal(decision.intervalMs, THROTTLED_CHECK_MS);
  // Inner budget (baseline 5 + share 50 = 55) exhausted: paused.
  decision = evaluateGovernor({ state, window: window({ usedPercent: 60 }), budgetSharePercent: 50, now: now + 60_000, day });
  assert.equal(decision.tier, "paused");
  assert.equal(decision.allowAnyAction, false);
  // Hard ceiling protects the human's remainder regardless of share.
  decision = evaluateGovernor({ state: null, window: window({ usedPercent: HARD_CEILING_USED_PERCENT }), budgetSharePercent: 100, now, day });
  assert.equal(decision.tier, "paused");
});

test("window reset re-baselines and restores the normal tier", () => {
  let state = evaluateGovernor({ state: null, window: window({ usedPercent: 5 }), budgetSharePercent: 50, now, day }).state;
  const capped = evaluateGovernor({ state, window: window({ usedPercent: 60 }), budgetSharePercent: 50, now: now + 60_000, day });
  assert.equal(capped.tier, "paused");
  const resetWindow = window({ usedPercent: 3, resetsAt: now + 5 * 60 * 60_000 });
  const second = evaluateGovernor({ state: capped.state, window: resetWindow, budgetSharePercent: 50, now: now + 120_000, day });
  assert.equal(second.tier, "normal");
  assert.equal(second.state.windowStartPercent, 3);
});

test("rolling action cost is learned from observed window deltas", () => {
  let state = evaluateGovernor({ state: null, window: window({ usedPercent: 10 }), budgetSharePercent: 50, now, day }).state;
  state = recordGovernorAction(state, now, day);
  state = recordGovernorAction(state, now, day);
  // Two actions later the window moved 4 points: 2 points per action.
  const decision = evaluateGovernor({ state, window: window({ usedPercent: 14 }), budgetSharePercent: 50, now: now + 60_000, day });
  assert.equal(decision.state.avgActionCostPercent, 2);
  assert.equal(decision.state.actionsSinceObservation, 0);
});

test("unreadable or missing windows fall back to a conservative daily action count", () => {
  let decision = evaluateGovernor({ state: null, window: null, budgetSharePercent: null, now, day });
  assert.equal(decision.tier, "normal");
  let state = decision.state;
  for (let i = 0; i < FALLBACK_DAILY_ACTION_LIMIT; i++) state = recordGovernorAction(state, now, day);
  decision = evaluateGovernor({ state, window: window({ usedPercent: 5, confidence: "unavailable" }), budgetSharePercent: null, now, day });
  assert.equal(decision.tier, "paused");
  // The next day the count budget rolls over.
  const tomorrow = governorDayKey(now + 24 * 60 * 60_000);
  decision = evaluateGovernor({ state, window: null, budgetSharePercent: null, now: now + 24 * 60 * 60_000, day: tomorrow });
  assert.equal(decision.tier, "normal");
  assert.equal(decision.state.dayActions, 0);
});

test("paused interval waits for the window reset within bounds", () => {
  const decision = evaluateGovernor({ state: null, window: window({ usedPercent: 95, resetsAt: now + 20 * 60_000 }), budgetSharePercent: 50, now, day });
  assert.equal(decision.tier, "paused");
  assert.equal(decision.intervalMs, 20 * 60_000);
  const far = evaluateGovernor({ state: null, window: window({ usedPercent: 95, resetsAt: now + 10 * 60 * 60_000 }), budgetSharePercent: 50, now, day });
  assert.equal(far.intervalMs, THROTTLED_CHECK_MS);
});

test("governor day key is stable per local day", () => {
  assert.equal(governorDayKey(now), governorDayKey(now + 60_000));
  assert.notEqual(governorDayKey(now), governorDayKey(now + 24 * 60 * 60_000));
  assert.ok(freshGovernorState(now, day).tier === "normal");
});
