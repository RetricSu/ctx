export { affectsTrayPreview } from "../../shared/tray-events.js";

/** One request in flight and one trailing refresh, even during a continuous stream. */
export function createTrayRefresh<T>(options: {
  request(taskId: string | null): Promise<T>;
  receive(value: T): string | null;
  onError(error: unknown): void;
  interval?: number;
}) {
  const interval = options.interval ?? 1000;
  let selected: string | null = null;
  let active = false;
  let disposed = false;
  let inFlight = false;
  let dirty = false;
  let generation = 0;
  let nextAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (!active || disposed || inFlight || !dirty || timer !== undefined) return;
    timer = setTimeout(() => { timer = undefined; void refresh(); }, Math.max(0, nextAt - Date.now()));
  };
  const refresh = async () => {
    if (!active || disposed || inFlight || !dirty) return;
    dirty = false;
    inFlight = true;
    nextAt = Date.now() + interval;
    const token = generation;
    try {
      const result = await options.request(selected);
      if (!disposed && active && token === generation) selected = options.receive(result);
    } catch (error) {
      if (!disposed && active && token === generation) {
        options.onError(error);
        dirty = true;
        nextAt = Date.now() + Math.max(interval, 2000);
      }
    } finally {
      inFlight = false;
      schedule();
    }
  };
  return {
    selected: () => selected,
    invalidate() { dirty = true; schedule(); },
    select(taskId: string) {
      selected = taskId;
      generation += 1;
      dirty = true;
      nextAt = 0;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      schedule();
    },
    setActive(value: boolean) {
      if (value === active || disposed) return;
      active = value;
      generation += 1;
      dirty = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (active) { nextAt = 0; schedule(); }
    },
    dispose() {
      disposed = true;
      generation += 1;
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
