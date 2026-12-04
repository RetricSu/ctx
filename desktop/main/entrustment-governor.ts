/**
 * Entrustment token governor: deterministic pacing for standing entrustments.
 *
 * Pure arithmetic over provider usage windows — no LLM involvement. The
 * governor answers two questions before the supervisor dispatches an
 * automatic action: which tier are we in (normal / throttled / paused), and
 * how long should the next check sleep. It paces entrustment consumption
 * against the provider window reset so an entrustment slows down instead of
 * exhausting the account quota.
 */
export type GovernorTier = "normal" | "throttled" | "paused";
export type GovernorConfidence = "reported" | "estimated" | "unavailable";

export interface GovernorWindow {
  usedPercent: number | null;
  resetsAt: number | null;
  windowDurationMinutes: number | null;
  confidence: GovernorConfidence;
}

export interface GovernorState {
  /** Identifies the current usage window; a change means the window reset. */
  windowKey: string | null;
  windowStartPercent: number | null;
  lastObservedPercent: number | null;
  actionsSinceObservation: number;
  /** Rolling average of observed window-percent cost per dispatched action. */
  avgActionCostPercent: number | null;
  /** Local day key (YYYY-MM-DD) for the count-based fallback budget. */
  day: string | null;
  dayActions: number;
  tier: GovernorTier;
  reason: string;
  updatedAt: string;
}

export interface GovernorDecision {
  tier: GovernorTier;
  reason: string;
  /** Recommended sleep before the next deterministic check. */
  intervalMs: number;
  /** Expensive dispatches (start / repair) are allowed only in the normal tier. */
  allowExpensiveAction: boolean;
  /** Any automatic action (including cheap ones) is allowed unless paused. */
  allowAnyAction: boolean;
  state: GovernorState;
}

export const GOVERNOR_CHECK_MS = 15 * 60_000;
export const THROTTLED_CHECK_MS = 60 * 60_000;
/** Never let entrustments push a window past this usage; the rest belongs to the human. */
export const HARD_CEILING_USED_PERCENT = 90;
/** Conservative count budget when no reliable window data exists. */
export const FALLBACK_DAILY_ACTION_LIMIT = 24;
/** Assumed percent-of-window cost per action until observations exist. */
export const DEFAULT_ACTION_COST_PERCENT = 1;
export const DEFAULT_BUDGET_SHARE = 50;

export function freshGovernorState(now: number, day: string): GovernorState {
  return {
    windowKey: null,
    windowStartPercent: null,
    lastObservedPercent: null,
    actionsSinceObservation: 0,
    avgActionCostPercent: null,
    day,
    dayActions: 0,
    tier: "normal",
    reason: "托管按正常节奏跟进。",
    updatedAt: new Date(now).toISOString(),
  };
}

export function governorDayKey(now: number): string {
  const d = new Date(now);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function withDayRollover(state: GovernorState, day: string, now: number): GovernorState {
  if (state.day === day) return state;
  return { ...state, day, dayActions: 0, updatedAt: new Date(now).toISOString() };
}

/** Record a dispatched automatic action against the fallback budget and cost attribution. */
export function recordGovernorAction(state: GovernorState, now: number, day: string): GovernorState {
  const rolled = withDayRollover(state, day, now);
  return { ...rolled, actionsSinceObservation: rolled.actionsSinceObservation + 1, dayActions: rolled.dayActions + 1, updatedAt: new Date(now).toISOString() };
}

export function evaluateGovernor(options: {
  state: GovernorState | null;
  window: GovernorWindow | null;
  budgetSharePercent: number | null;
  now: number;
  day: string;
}): GovernorDecision {
  const nowIso = new Date(options.now).toISOString();
  let state = withDayRollover(options.state ?? freshGovernorState(options.now, options.day), options.day, options.now);
  const share = options.budgetSharePercent ?? DEFAULT_BUDGET_SHARE;
  const window = options.window;

  const finish = (tier: GovernorTier, reason: string, intervalMs: number): GovernorDecision => {
    state = { ...state, tier, reason, updatedAt: nowIso };
    return { tier, reason, intervalMs, allowExpensiveAction: tier === "normal", allowAnyAction: tier !== "paused", state };
  };

  // Fallback: no reliable window data. Never treat "unreadable" as "unlimited".
  if (!window || window.usedPercent === null || window.confidence === "unavailable") {
    if (state.dayActions >= FALLBACK_DAILY_ACTION_LIMIT)
      return finish("paused", `额度读数不可用，今日托管动作已达 ${FALLBACK_DAILY_ACTION_LIMIT} 次保守上限；明天或额度可读后继续。`, THROTTLED_CHECK_MS);
    return finish("normal", `额度读数不可用，按每日 ${FALLBACK_DAILY_ACTION_LIMIT} 次保守预算跟进（今日已 ${state.dayActions} 次）。`, GOVERNOR_CHECK_MS);
  }

  const used = Math.max(0, Math.min(100, window.usedPercent));
  const windowKey = window.resetsAt === null ? "no-reset" : String(window.resetsAt);
  if (state.windowKey !== windowKey || state.windowStartPercent === null || (state.lastObservedPercent !== null && used < state.lastObservedPercent)) {
    // New window (reset), or an unexplained drop: re-baseline without cost attribution.
    state = { ...state, windowKey, windowStartPercent: used, lastObservedPercent: used, actionsSinceObservation: 0 };
  } else if (used > (state.lastObservedPercent ?? used)) {
    const delta = used - (state.lastObservedPercent ?? used);
    if (state.actionsSinceObservation > 0) {
      const cost = delta / state.actionsSinceObservation;
      state = { ...state, avgActionCostPercent: state.avgActionCostPercent === null ? cost : 0.7 * state.avgActionCostPercent + 0.3 * cost };
    }
    state = { ...state, lastObservedPercent: used, actionsSinceObservation: 0 };
  }

  const start = state.windowStartPercent ?? used;
  const cap = Math.min(start + share, HARD_CEILING_USED_PERCENT);
  const estimatedNext = state.avgActionCostPercent ?? DEFAULT_ACTION_COST_PERCENT;
  // Paced allowance: linear from the window baseline to the cap at reset time,
  // with at least one estimated action of headroom so a fresh window never
  // throttles its first dispatch.
  let allowed = cap;
  if (window.resetsAt !== null && window.windowDurationMinutes !== null && window.windowDurationMinutes > 0) {
    const durationMs = window.windowDurationMinutes * 60_000;
    const windowStartMs = window.resetsAt - durationMs;
    const elapsed = Math.max(0, Math.min(1, (options.now - windowStartMs) / durationMs));
    allowed = start + Math.max((cap - start) * elapsed, estimatedNext);
  }

  if (used >= HARD_CEILING_USED_PERCENT)
    return finish("paused", `额度已用 ${used.toFixed(0)}%，达到 ${HARD_CEILING_USED_PERCENT}% 硬底线；进入额度保护，窗口重置后恢复。`, pausedInterval(window.resetsAt, options.now));
  if (used >= cap)
    return finish("paused", `托管已用满内侧预算（窗口 ${used.toFixed(0)}% ≥ 上限 ${cap.toFixed(0)}%）；窗口重置后恢复。`, pausedInterval(window.resetsAt, options.now));
  if (used + estimatedNext > allowed)
    return finish("throttled", `消耗超出配速（窗口 ${used.toFixed(0)}%，配速线 ${allowed.toFixed(0)}%）；已放慢检查并暂停启动新任务。`, THROTTLED_CHECK_MS);
  return finish("normal", `托管按正常节奏跟进（窗口已用 ${used.toFixed(0)}%，配速线 ${allowed.toFixed(0)}%）。`, GOVERNOR_CHECK_MS);
}

function pausedInterval(resetsAt: number | null, now: number): number {
  if (resetsAt === null) return THROTTLED_CHECK_MS;
  return Math.min(Math.max(resetsAt - now, 5 * 60_000), THROTTLED_CHECK_MS);
}
