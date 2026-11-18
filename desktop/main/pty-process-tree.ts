import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
interface ProcessRow { pid: number; parent: number; session: number; state: string }

let inspection: Promise<ProcessRow[]> | null = null;
function processes(): Promise<ProcessRow[]> {
  // Batch simultaneous stopAll() inspections instead of launching a system
  // process per terminal. There is no polling while terminals are idle.
  if (!inspection) inspection = readProcesses().finally(() => { inspection = null; });
  return inspection;
}

async function readProcesses(): Promise<ProcessRow[]> {
  const columns = process.platform === "darwin" ? "pid=,ppid=,stat=" : "pid=,ppid=,sid=,stat=";
  const { stdout } = await execFileAsync("ps", ["-axo", columns], {
    encoding: "utf8", timeout: 2000, maxBuffer: 4 * 1024 * 1024,
  });
  const rows = stdout.trim().split("\n").map((line) => line.trim().split(/\s+/));
  if (process.platform === "darwin") {
    // macOS ps exposes a redacted kernel session pointer rather than the SID.
    // Use its built-in JavaScript/ObjC bridge to call libc getsid for these PIDs.
    const script = "ObjC.bindFunction('getsid', ['int', ['int']]); function run(pids) { return JSON.stringify(pids.map(function(pid) { return [Number(pid), $.getsid(Number(pid))]; })); }";
    const result = await execFileAsync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, ...rows.map((row) => row[0]!)], {
      encoding: "utf8", timeout: 2000, maxBuffer: 4 * 1024 * 1024,
    });
    const sessions = new Map<number, number>(JSON.parse(result.stdout));
    return rows.map(([pid, parent, state]) => ({ pid: Number(pid), parent: Number(parent), session: sessions.get(Number(pid)) ?? -1, state: state ?? "" }));
  }
  return rows.map(([pid, parent, session, state]) => ({ pid: Number(pid), parent: Number(parent), session: Number(session), state: state ?? "" }));
}

function signal(pid: number, name: NodeJS.Signals): void {
  if (pid <= 1 || pid === process.pid) throw new Error("Refusing to signal a non-terminal process.");
  try { process.kill(pid, name); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
}

/** Tracks the dedicated PTY and descendants, including separate job-control groups. */
export class PtyProcessTree {
  private finished = false;
  private stopping: Promise<void> | null = null;
  private readonly tracked = new Set<number>();

  constructor(private readonly pid: number) {
    this.tracked.add(pid);
  }

  private async inspect(): Promise<ProcessRow[]> {
    const table = await processes();
    const host = table.find((row) => row.pid === this.pid);
    if (host && host.session >= 0 && host.session !== this.pid) throw new Error("Cannot identify the dedicated terminal session.");
    // Session IDs cover background jobs in other process groups, even after
    // reparenting. Track descendants too if they detach from the PTY session.
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of table) {
        if ((row.session === this.pid || this.tracked.has(row.parent)) && !this.tracked.has(row.pid)) {
          this.tracked.add(row.pid);
          changed = true;
        }
      }
    }
    return table.filter((row) => this.tracked.has(row.pid) && !row.state.startsWith("Z"));
  }

  stop(): Promise<void> {
    if (this.finished) return Promise.resolve();
    if (this.stopping) return this.stopping;
    this.stopping = this.stopTree().then(() => { this.finished = true; this.tracked.clear(); }).finally(() => { this.stopping = null; });
    return this.stopping;
  }

  private async stopTree(): Promise<void> {
    let live = await this.inspect();
    const frozen = new Set<number>();
    try {
      // Freeze the shell before enumeration/termination so it cannot launch a
      // new job between the process-tree snapshot and the first signal.
      if (live.some((row) => row.pid === this.pid)) {
        signal(this.pid, "SIGSTOP");
        frozen.add(this.pid);
      }
      live = await this.inspect();
      for (const row of live) { signal(row.pid, "SIGSTOP"); frozen.add(row.pid); }
      for (const row of live) signal(row.pid, "SIGTERM");
    } finally {
      for (const pid of frozen) signal(pid, "SIGCONT");
    }
    const began = Date.now();
    while ((live = await this.inspect()).length) {
      if (Date.now() - began >= 5000) throw new Error("Terminal commands did not exit; workspace removal was cancelled.");
      if (Date.now() - began >= 500) for (const row of live) signal(row.pid, "SIGKILL");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}
