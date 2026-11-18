import type { ProjectTerminalEvent, ProjectTerminalSession } from "../../shared/ipc.js";

interface AttachmentView {
  loading(): void;
  restore(session: ProjectTerminalSession): void | Promise<void>;
  event(event: ProjectTerminalEvent): void | Promise<void>;
  error(error: unknown): void;
  settled(): void;
}

/** Owns the snapshot/event handoff independently of React and xterm. */
export class TerminalAttachment {
  private phase: "idle" | "attaching" | "attached" = "idle";
  private stopped = false;
  private generation = 0;
  private queue = Promise.resolve();
  private session: ProjectTerminalSession | null = null;
  private pending: ProjectTerminalEvent[] = [];
  private overflow = false;
  private load: (() => Promise<ProjectTerminalSession>) | null = null;
  private prepare: () => Promise<void> = async () => undefined;

  constructor(private readonly view: AttachmentView, private readonly detachSession: (id: string) => Promise<void>) {}

  attach(load: () => Promise<ProjectTerminalSession>, prepare = this.prepare): Promise<void> {
    const generation = ++this.generation;
    this.load = load;
    this.prepare = prepare;
    this.phase = "attaching";
    this.stopped = false;
    const previous = this.session;
    this.session = null;
    this.view.loading();
    const run = async () => {
      try {
        if (previous) await this.detachSession(previous.sessionId);
        if (generation !== this.generation) return;
        await prepare();
        resnapshot: while (generation === this.generation) {
          this.pending = [];
          this.overflow = false;
          const snapshot = await load();
          if (generation !== this.generation) {
            await this.detachSession(snapshot.sessionId);
            return;
          }
          this.session = { ...snapshot };
          if (this.overflow) continue;
          await this.view.restore(snapshot);
          if (generation !== this.generation) return;
          // Remain busy and queue events until xterm has parsed both the
          // snapshot and all subsequent writes. Keyboard and paste share this gate.
          while (this.pending.length || this.overflow) {
            if (this.overflow) continue resnapshot;
            const events = this.pending.splice(0);
            for (const event of events) {
              if (event.sessionId !== snapshot.sessionId || event.sequence <= this.session.sequence) continue;
              if (event.sequence !== this.session.sequence + 1) continue resnapshot;
              this.session.sequence = event.sequence;
              if (event.kind === "stopped") this.stopped = true;
              await this.view.event(event);
              if (generation !== this.generation) return;
            }
          }
          this.phase = "attached";
          return;
        }

      } catch (error) {
        if (generation === this.generation) {
          const current = this.session;
          this.session = null;
          this.phase = "idle";
          if (current) await this.detachSession(current.sessionId).catch(() => undefined);
          this.view.error(error);
        }
      } finally {
        if (generation === this.generation) this.view.settled();
      }
    };
    // Preparation and rendering can fail too. A rejected queue must never
    // permanently disable future task switches.
    const work = this.queue.then(run, run);
    this.queue = work.catch(() => undefined);
    return this.queue;
  }

  onEvent(event: ProjectTerminalEvent): void {
    if (this.phase === "attaching") {
      if (this.pending.length === 128) {
        this.overflow = true;
        this.pending = [];
      }
      this.pending.push(event);
      return;
    }
    const session = this.session;
    if (this.phase !== "attached" || !session || event.sessionId !== session.sessionId || event.sequence <= session.sequence) return;
    if (event.sequence !== session.sequence + 1) {
      if (this.load) void this.attach(this.load);
      return;
    }
    session.sequence = event.sequence;
    if (event.kind === "stopped") this.stopped = true;
    void Promise.resolve(this.view.event(event)).catch((error) => this.view.error(error));
  }

  get canInput(): boolean { return this.phase === "attached" && !this.stopped; }

  get revision(): number { return this.generation; }

  detach(): void {
    ++this.generation;
    const current = this.session;
    this.phase = "idle";
    this.session = null;
    this.pending = [];
    if (current) void this.detachSession(current.sessionId).catch(() => undefined);
  }
}
