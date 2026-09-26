/**
 * Collapse a burst of refresh requests into one in-flight run plus at most one
 * queued run. A caller never observes data older than its own call: callers that
 * arrive while a run is in flight wait for the queued run instead of the result
 * already being produced. A failure that a queued run supersedes is not reported,
 * so a burst of events cannot surface the same transient error many times.
 */
export function createSingleFlight(task: () => Promise<void>): () => Promise<void> {
  let active = false;
  let queued = false;
  let waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];

  const runRounds = async (): Promise<void> => {
    let failure: unknown;
    let failed = false;
    active = true;
    do {
      queued = false;
      failed = false;
      try {
        await task();
      } catch (error) {
        failed = true;
        failure = error;
      }
    } while (queued);
    active = false;
    const settled = waiters;
    waiters = [];
    for (const waiter of settled) {
      if (failed) waiter.reject(failure);
      else waiter.resolve();
    }
    if (failed) throw failure;
  };

  return () => {
    if (!active) return runRounds();
    queued = true;
    return new Promise<void>((resolve, reject) => { waiters.push({ resolve, reject }); });
  };
}
