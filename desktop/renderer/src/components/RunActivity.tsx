import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { AgentRun } from "../../../shared/ipc.js";
import type { TaskTimelineItem } from "../task-timeline.js";
import { activityElapsed, runActivity } from "../run-activity.js";

const labels = {
  preparing: "ctx · Preparing message",
  starting: "ctx · Starting runtime",
  waiting: "Waiting for model / runtime",
  receiving: "Receiving response",
  tool_pending: "Preparing tool",
  tools: "Running tool",
  checking: "ctx · Checking results",
  working: "Agent working",
};

export function RunActivity(props: { runs: readonly AgentRun[]; timeline: readonly TaskTimelineItem[]; sending?: boolean }): ReactElement | null {
  const activity = useMemo(() => runActivity(props.runs, props.timeline, props.sending), [props.runs, props.timeline, props.sending]);
  const [now, setNow] = useState(Date.now);
  const [localSince, setLocalSince] = useState(Date.now);
  const phase = activity?.phase;
  const since = activity?.since;
  useEffect(() => {
    setLocalSince(Date.now());
    setNow(Date.now());
    if (!phase) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phase, since]);
  if (!activity) return null;
  const label = activity.tools?.length ? `${labels[activity.phase]} · ${activity.tools.join(", ")}` : labels[activity.phase];
  return (
    <p className="run-activity" title="Observed by ctx. Runtime waiting includes network, provider queues and model work; provider internals are not measured.">
      <span className="status-dot is-live" aria-hidden="true" />
      <span className="run-activity-label" role="status">{label}</span>
      <span className="run-activity-time" aria-label="Time in this stage">{activityElapsed(activity.since ?? new Date(localSince).toISOString(), now)}</span>
    </p>
  );
}
