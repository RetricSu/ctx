import { PtyProcessTree } from "./pty-process-tree.js";
import { chmodSync, existsSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import path from "node:path";
import type { ProjectTerminalEvent, ProjectTerminalSession } from "../shared/ipc.js";

const MAX_SESSIONS_PER_WINDOW = 16;
const MAX_OUTPUT_CHARS = 256 * 1024;

const MAX_WRITE_CHARS = 8_192;
const MIN_SIZE = 1;
const MAX_SIZE = 512;
const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const DEFAULT_LANG = "en_US.UTF-8";

interface PtyProcess {
  readonly pid: number;
  write(data: string): void;
  resize(columns: number, rows: number): void;
  kill(signal?: string): void;
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): { dispose(): void };
}

type PtySpawn = (
  file: string,
  args: string[] | string,
  options: {
    name?: string;
    cols?: number;
    rows?: number;
    cwd?: string;
    env?: Record<string, string>;
    encoding?: string | null;
  },
) => PtyProcess;

let ptySpawn: PtySpawn | undefined;

export type TerminalTeardown = <T>(
  owner: { repoId?: string; taskId?: string },
  operation: (stop: () => Promise<void>) => Promise<T>,
) => Promise<T>;

export class TerminalService {
  private readonly sessions = new Map<string, {
    pty: PtyProcess;
    tree: PtyProcessTree;
    webContentsId: number;
    cwd: string;
    repoId: string;
    shell: string;
    taskId: string | null;
    output: string[];
    outputChars: number;
    sequence: number;
    exitCode?: number;
    exitOrder?: number;
    stopping?: Promise<void>;
  }>();
  private exitOrder = 0;
  private teardownQueue = Promise.resolve();
  private readonly removingOwners = new Map<string, number>();
  private readonly removingWorkspaces = new Map<string, number>();
  private readonly activeSessions = new Map<number, string>();

  constructor(
    private readonly emit: (webContentsId: number, event: ProjectTerminalEvent) => void,
    private readonly shellPath = process.env.SHELL && process.env.SHELL.trim() ? process.env.SHELL : "/bin/zsh",
    private readonly terminate = (tree: PtyProcessTree) => tree.stop(),
  ) {}

  async start(input: {
    webContentsId: number;
    repoId: string;
    taskId?: string | null;
    cwd: string;
    cols?: number;
    rows?: number;
  }): Promise<ProjectTerminalSession> {
    const cols = input.cols ?? DEFAULT_COLS;
    const rows = input.rows ?? DEFAULT_ROWS;
    assertTerminalSize(cols, rows);
    if (this.removingOwners.has(`repo:${input.repoId}`) || (input.taskId && this.removingOwners.has(`task:${input.taskId}`))) {
      throw new Error("This terminal owner is being removed.");
    }
    if ([...this.removingWorkspaces.keys()].some((root) => containsWorkspace(root, input.cwd))) {
      throw new Error("This terminal workspace is being removed.");
    }

    for (const [sessionId, session] of this.sessions) {
      if (
        session.webContentsId === input.webContentsId
        && session.repoId === input.repoId
        && session.taskId === (input.taskId ?? null)
        && session.cwd === input.cwd
      ) {
        if (session.stopping) throw new Error("Terminal session is being stopped.");
        if (session.exitCode === undefined) session.pty.resize(cols, rows);
        this.activeSessions.set(input.webContentsId, sessionId);
        return {
          sessionId, cwd: session.cwd, shell: session.shell,
          output: session.output.join(""), sequence: session.sequence,
          ...(session.exitCode === undefined ? {} : { exitCode: session.exitCode }),
        };
      }
    }
    // Finished shells can be reclaimed safely; never evict running commands.
    const windowSessions = [...this.sessions].filter(([, session]) => session.webContentsId === input.webContentsId);
    if (windowSessions.length >= MAX_SESSIONS_PER_WINDOW) {
      const oldest = windowSessions.filter(([, session]) => session.exitCode !== undefined)
        .sort((a, b) => a[1].exitOrder! - b[1].exitOrder!)[0];
      if (oldest) await this.stop(oldest[0]);
    }

    if ([...this.sessions.values()].filter((session) => session.webContentsId === input.webContentsId).length >= MAX_SESSIONS_PER_WINDOW) {
      throw new Error("Up to 16 terminal sessions can be kept. Use Stop in an unused terminal to free a session.");
    }

    if ([...this.removingWorkspaces.keys()].some((root) => containsWorkspace(root, input.cwd))) {
      throw new Error("This terminal workspace is being removed.");
    }
    if (this.removingOwners.has(`repo:${input.repoId}`) || (input.taskId && this.removingOwners.has(`task:${input.taskId}`))) {
      throw new Error("This terminal owner is being removed.");
    }
    const shell = this.shellPath;
    const pty = loadPtySpawn()(shell, shellLaunchArgs(shell), {
      name: "xterm-256color",
      cols,
      rows,
      cwd: input.cwd,
      env: buildPtyEnvironment(),
      encoding: "utf8",
    });
    const tree = new PtyProcessTree(pty.pid);
    const sessionId = `term_${randomBytes(6).toString("hex")}`;
    this.sessions.set(sessionId, {
      pty,
      tree,
      webContentsId: input.webContentsId,
      cwd: input.cwd,
      repoId: input.repoId,
      shell,
      taskId: input.taskId ?? null,
      output: [],
      outputChars: 0,
      sequence: 0,
    });
    this.activeSessions.set(input.webContentsId, sessionId);

    pty.onData((data) => {
      if (!data) return;
      const session = this.sessions.get(sessionId);
      if (!session) return;
      // Batch small writes so retaining output neither copies the whole buffer
      // on every event nor accumulates an unbounded array of tiny chunks.
      const tail = session.output.length - 1;
      if (tail >= 0 && session.output[tail]!.length < 4096) session.output[tail] = session.output[tail]! + data;
      else session.output.push(data);
      session.outputChars += data.length;
      while (session.outputChars > MAX_OUTPUT_CHARS) {
        const first = session.output[0]!;
        const excess = session.outputChars - MAX_OUTPUT_CHARS;
        if (first.length <= excess) {
          session.output.shift();
          session.outputChars -= first.length;
        } else {
          session.output[0] = first.slice(excess);
          session.outputChars -= excess;
        }
      }
      session.sequence += 1;
      if (this.activeSessions.get(input.webContentsId) === sessionId) {
        this.emit(input.webContentsId, { kind: "data", sessionId, data, sequence: session.sequence });
      }
    });
    pty.onExit(({ exitCode }) => {
      const session = this.sessions.get(sessionId);
      if (!session) return;
      // Reap the PTY session's background jobs even when the shell exits on
      // its own. The process-tree helper shares in-flight cleanup with stop().
      const explicitStop = session.stopping !== undefined;
      void session.tree.stop().catch((error: unknown) => {
        if (!explicitStop && !session.stopping && this.activeSessions.get(input.webContentsId) === sessionId) {
          this.emit(input.webContentsId, { kind: "stop-error", sessionId,
            message: error instanceof Error ? error.message : String(error), sequence: ++session.sequence });
        }
      });
      session.exitCode = exitCode;
      session.exitOrder = ++this.exitOrder;
      if (this.activeSessions.get(input.webContentsId) === sessionId && !session.stopping) {
        this.emit(input.webContentsId, { kind: "exit", sessionId, exitCode, sequence: ++session.sequence });
      }
    });

    const session = this.sessions.get(sessionId)!;
    return {
      sessionId, cwd: input.cwd, shell, output: session.output.join(""), sequence: session.sequence,
      ...(session.exitCode === undefined ? {} : { exitCode: session.exitCode }),
    };
  }

  write(sessionId: string, data: string, webContentsId: number): void {
    if (data.length === 0 || data.length > MAX_WRITE_CHARS) {
      throw new Error("Terminal write must be between 1 and 8192 characters.");
    }
    this.requireOwnedSession(sessionId, webContentsId).pty.write(data);
  }

  paste(sessionId: string, webContentsId: number, data: string): void {
    if (data.length === 0) return;
    for (let offset = 0; offset < data.length; offset += MAX_WRITE_CHARS) {
      const chunk = data.slice(offset, offset + MAX_WRITE_CHARS);
      if (chunk.length === 0) continue;
      this.write(sessionId, chunk, webContentsId);
    }
  }

  resize(sessionId: string, cols: number, rows: number, webContentsId: number): void {
    assertTerminalSize(cols, rows);
    this.requireOwnedSession(sessionId, webContentsId).pty.resize(cols, rows);
  }

  detach(sessionId: string, webContentsId: number): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (session.webContentsId !== webContentsId) throw new Error("Terminal session is not running.");
    if (this.activeSessions.get(webContentsId) === sessionId) this.activeSessions.delete(webContentsId);
  }

  async stop(sessionId: string, webContentsId?: number): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (webContentsId !== undefined && session.webContentsId !== webContentsId) {
      throw new Error("Terminal session is not running.");
    }
    if (session.stopping) return session.stopping;
    const stopping = this.terminate(session.tree);
    session.stopping = stopping;
    try {
      await stopping;
      if (this.activeSessions.get(session.webContentsId) === sessionId) {
        this.emit(session.webContentsId, { kind: "stopped", sessionId, reason: "Terminal stopped.", sequence: ++session.sequence });
        this.activeSessions.delete(session.webContentsId);
      }
      this.sessions.delete(sessionId);
    } catch (error) {
      delete session.stopping;
      if (this.activeSessions.get(session.webContentsId) === sessionId) {
        if (session.exitCode !== undefined) {
          this.emit(session.webContentsId, { kind: "exit", sessionId, exitCode: session.exitCode, sequence: ++session.sequence });
        }
        this.emit(session.webContentsId, { kind: "stop-error", sessionId, message: error instanceof Error ? error.message : String(error), sequence: ++session.sequence });
      }
      throw error;
    }
  }

  readonly withTerminalTeardown: TerminalTeardown = async (owner, operation) => {
    const keys = [owner.repoId ? `repo:${owner.repoId}` : null, owner.taskId ? `task:${owner.taskId}` : null]
      .filter((key): key is string => key !== null);
    for (const key of keys) this.removingOwners.set(key, (this.removingOwners.get(key) ?? 0) + 1);
    try {
      // The caller validates inside its state transaction before invoking stop.
      return await operation(() => this.stopMatching(owner));
    } finally {
      for (const key of keys) {
        const count = this.removingOwners.get(key)! - 1;
        if (count) this.removingOwners.set(key, count);
        else this.removingOwners.delete(key);
      }
    }
  };

  async withWorkspaceTeardown(cwd: string, remove: () => Promise<void>): Promise<void> {
    const root = canonicalWorkspace(cwd);
    this.removingWorkspaces.set(root, (this.removingWorkspaces.get(root) ?? 0) + 1);
    const run = async () => {
      await this.stopMatching({ cwd: root });
      await remove();
    };
    const work = this.teardownQueue.then(run, run);
    this.teardownQueue = work.catch(() => undefined);
    try {
      await work;
    } finally {
      const count = this.removingWorkspaces.get(root)! - 1;
      if (count) this.removingWorkspaces.set(root, count);
      else this.removingWorkspaces.delete(root);
    }
  }

  async stopMatching(input: { repoId?: string; taskId?: string; webContentsId?: number; cwd?: string }): Promise<void> {
    await Promise.all([...this.sessions].filter(([, session]) =>
      (input.cwd === undefined || containsWorkspace(input.cwd, session.cwd))
      && (input.repoId === undefined || session.repoId === input.repoId)
      && (input.taskId === undefined || session.taskId === input.taskId)
      && (input.webContentsId === undefined || session.webContentsId === input.webContentsId)
    ).map(([sessionId]) => this.stop(sessionId)));
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((sessionId) => this.stop(sessionId)));
  }

  private requireOwnedSession(sessionId: string, webContentsId: number) {
    const session = this.sessions.get(sessionId);
    if (!session || session.webContentsId !== webContentsId || session.exitCode !== undefined || session.stopping) {
      throw new Error("Terminal session is not running.");
    }
    return session;
  }
}

export function shellLaunchArgs(shellPath: string): string[] {
  const name = path.basename(shellPath).toLowerCase();
  if (name === "zsh" || name === "bash" || name === "sh" || name === "fish") return ["-il"];
  return ["-il"];
}

export function buildPtyEnvironment(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || key === "NO_COLOR" || key.startsWith("ELECTRON_")) continue;
    env[key] = value;
  }
  env.TERM = "xterm-256color";
  if (!env.COLORTERM) env.COLORTERM = "truecolor";
  if (!env.LANG) env.LANG = DEFAULT_LANG;
  if (!env.LC_CTYPE) env.LC_CTYPE = env.LANG;
  return env;
}

export function resolveSpawnHelperRoot(ptyRoot: string): string {
  return ptyRoot.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
}

function assertTerminalSize(cols: number, rows: number): void {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < MIN_SIZE || rows < MIN_SIZE || cols > MAX_SIZE || rows > MAX_SIZE) {
    throw new Error("Terminal size must be integers from 1 to 512.");
  }
}

function loadPtySpawn(): PtySpawn {
  if (ptySpawn) return ptySpawn;
  try {
    const require = createRequire(import.meta.url);
    ensureSpawnHelperExecutable(path.dirname(require.resolve("node-pty/package.json")));
    const loaded: unknown = require("node-pty");
    if (typeof loaded !== "object" || loaded === null || !("spawn" in loaded)) {
      throw new Error("node-pty did not export spawn.");
    }
    const spawn = loaded.spawn;
    if (typeof spawn !== "function") {
      throw new Error("node-pty spawn is unavailable.");
    }
    ptySpawn = spawn as PtySpawn;
    return ptySpawn;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to load node-pty. ${detail}`);
  }
}

function ensureSpawnHelperExecutable(ptyRoot: string): void {
  const root = resolveSpawnHelperRoot(ptyRoot);
  const candidates = [
    path.join(root, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"),
    path.join(root, "build", "Release", "spawn-helper"),
  ];
  for (const helper of candidates) {
    if (!existsSync(helper)) continue;
    try {
      const mode = statSync(helper).mode;
      if ((mode & 0o111) === 0) chmodSync(helper, 0o755);
      return;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
    }
  }
}

function canonicalWorkspace(cwd: string): string {
  try { return realpathSync(cwd); } catch { return path.resolve(cwd); }
}

function containsWorkspace(root: string, cwd: string): boolean {
  const relative = path.relative(canonicalWorkspace(root), canonicalWorkspace(cwd));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}
