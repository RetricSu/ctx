import { isAgentRunBusy, type AgentRun } from "../../shared/ipc.js";
import type { TaskTimelineItem } from "./task-timeline.js";

export interface RunActivity {
  phase: "preparing" | "starting" | "waiting" | "receiving" | "tool_pending" | "tools" | "checking" | "working";
  since: string | null;
  tools?: string[];
}

/** Project observed boundaries, never infer provider internals from silence. */
export function runActivity(runs: readonly AgentRun[], timeline: readonly TaskTimelineItem[], sending = false): RunActivity | null {
  const run = runs.at(-1);
  if (run?.status === "needs_permission" || run?.status === "needs_input") return null;
  const tail = timeline.at(-1);
  const pendingLocal = tail?.kind === "local" && !tail.queued && (!run || tail.createdAt > run.updatedAt);
  if (!run || !isAgentRunBusy(run.status)) {
    if (run?.status === "pending") return { phase: "preparing", since: run.updatedAt };
    return sending || pendingLocal ? { phase: "preparing", since: pendingLocal ? tail.createdAt : null } : null;
  }
  if (run.status === "checking") return { phase: "checking", since: run.updatedAt };
  if (run.status === "starting") return { phase: "starting", since: run.startedAt ?? run.updatedAt };
  const boundary = run.promptStartedAt;
  let activity: RunActivity = { phase: boundary ? "waiting" : "working", since: boundary ?? run.busyStartedAt ?? run.startedAt };
  const tools = new Map<string, { name: string; since: string; status: "pending" | "running" }>();
  for (const item of timeline) {
    if (item.kind === "local") {
      // Queued messages do not replace the currently executing turn.
      if (!item.queued && boundary && item.createdAt > boundary) activity = { phase: "preparing", since: item.createdAt };
      continue;
    }
    const event = item.event;
    if (event.runId !== run.id || (boundary && item.createdAt < boundary)) continue;
    if (event.kind === "followup" && event.status === "sent" && (!boundary || item.createdAt > boundary)) {
      tools.clear();
      activity = { phase: "preparing", since: item.createdAt };
    } else if (event.kind === "tool") {
      const key = event.callId ?? event.tool;
      if (event.status === "pending" || event.status === "running") {
        const previous = tools.get(key);
        if (!previous || previous.status !== event.status) {
          tools.set(key, { name: event.title || event.tool, since: item.createdAt, status: event.status });
        }
      } else {
        tools.delete(key);
      }
      activity = { phase: "waiting", since: item.createdAt };
    } else if (event.kind === "text" && activity.phase !== "receiving") {
      activity = { phase: "receiving", since: item.createdAt };
    } else if (event.kind === "permission-replied" || event.kind === "question-replied") {
      activity = { phase: "waiting", since: item.createdAt };
    }
  }
  if (tools.size) {
    const running = [...tools.values()].filter((tool) => tool.status === "running");
    const active = running.length ? running : [...tools.values()];
    return { phase: running.length ? "tools" : "tool_pending", since: active[0]!.since, tools: active.map((tool) => tool.name) };
  }
  return activity;
}

export function activityElapsed(since: string | null, now: number): string {
  const elapsed = since ? Math.max(0, Math.floor((now - Date.parse(since)) / 1000)) : 0;
  if (!Number.isFinite(elapsed)) return "0s";
  return elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`;
}
