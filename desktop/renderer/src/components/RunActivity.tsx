import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { AgentRun } from "../../../shared/ipc.js";
import type { TaskTimelineItem } from "../task-timeline.js";
import { LoaderCircle } from "lucide-react";
import { activityLabel, activityElapsed, runActivity } from "../run-activity.js";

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
  const label = activityLabel(activity);
  return (
    <p className="run-activity" title="Observed by ctx. Runtime waiting includes network, provider queues and model work; provider internals are not measured.">
      <LoaderCircle className="tool-event-spinner" size={13} aria-hidden="true" />
      <span className="run-activity-label" role="status">{label}</span>
      <span className="run-activity-time" aria-label="Time in this stage">{activityElapsed(activity.since ?? new Date(localSince).toISOString(), now)}</span>
    </p>
  );
}
