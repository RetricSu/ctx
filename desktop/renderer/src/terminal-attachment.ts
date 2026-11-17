import type { ProjectTerminalEvent, ProjectTerminalSession } from "../../shared/ipc.js";

interface AttachmentView {
  loading(): void;
  restore(session: ProjectTerminalSession): void;
  event(event: ProjectTerminalEvent): void;
  error(error: unknown): void;
  settled(): void;
}

/** Owns the snapshot/event handoff independently of React and xterm. */
export class TerminalAttachment {
  private phase: "idle" | "attaching" | "attached" = "idle";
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
    const previous = this.session;
    this.session = null;
    this.view.loading();
    const run = async () => {
      try {
        if (previous) await this.detachSession(previous.sessionId);
        if (generation !== this.generation) return;
        await prepare();
        while (generation === this.generation) {
          this.pending = [];
          this.overflow = false;
          const snapshot = await load();
          if (generation !== this.generation) {
            await this.detachSession(snapshot.sessionId);
            return;
          }
          const events = this.pending.filter((event) => event.sessionId === snapshot.sessionId && event.sequence > snapshot.sequence);
          let sequence = snapshot.sequence;
          const gap = events.some((event) => {
            if (event.sequence <= sequence) return false;
            if (event.sequence !== sequence + 1) return true;
            sequence = event.sequence;
            return false;
          });
          // A bounded queue may overflow while IPC resolves. Never parse a
          // discontinuous ANSI stream: restore a fresh bounded snapshot instead.
          if (this.overflow || gap) continue;
          this.session = { ...snapshot };
          this.phase = "attached";
          this.view.restore(snapshot);
          for (const event of events) this.onEvent(event);
          this.pending = [];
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
    this.view.event(event);
  }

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
