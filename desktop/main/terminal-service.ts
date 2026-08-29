import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { ProjectTerminalEvent, ProjectTerminalSession } from "../shared/ipc.js";

const MAX_WRITE_BYTES = 8_192;

export class TerminalService {
  private readonly sessions = new Map<string, {
    child: ChildProcessWithoutNullStreams;
    webContentsId: number;
    cwd: string;
    repoId: string;
    shell: string;
  }>();

  constructor(
    private readonly emit: (webContentsId: number, event: ProjectTerminalEvent) => void,
    private readonly shellPath = process.env.SHELL && process.env.SHELL.trim() ? process.env.SHELL : "/bin/zsh",
  ) {}

  start(input: { webContentsId: number; repoId: string; cwd: string }): ProjectTerminalSession {
    for (const [sessionId, session] of this.sessions) {
      if (session.webContentsId === input.webContentsId && session.repoId === input.repoId && session.cwd === input.cwd) {
        return { sessionId, cwd: session.cwd, shell: session.shell };
      }
    }
    for (const [sessionId, session] of [...this.sessions]) {
      if (session.webContentsId === input.webContentsId) void this.stop(sessionId);
    }

    const shell = this.shellPath;
    const child = spawn(shell, ["-s"], {
      cwd: input.cwd,
      env: {
        ...process.env,
        TERM: "dumb",
        NO_COLOR: "1",
        GIT_TERMINAL_PROMPT: "0",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const sessionId = `term_${randomBytes(6).toString("hex")}`;
    this.sessions.set(sessionId, {
      child,
      webContentsId: input.webContentsId,
      cwd: input.cwd,
      repoId: input.repoId,
      shell,
    });

    const forward = (chunk: Buffer) => {
      const data = chunk.toString("utf8");
      if (!data) return;
      this.emit(input.webContentsId, { kind: "data", sessionId, data });
    };
    child.stdout.on("data", forward);
    child.stderr.on("data", forward);
    child.on("error", (error) => {
      this.emit(input.webContentsId, { kind: "data", sessionId, data: `${error.message}\n` });
    });
    child.on("close", (code) => {
      this.sessions.delete(sessionId);
      this.emit(input.webContentsId, { kind: "exit", sessionId, exitCode: code });
    });

    return { sessionId, cwd: input.cwd, shell };
  }

  write(sessionId: string, data: string): void {
    if (data.length === 0 || data.length > MAX_WRITE_BYTES) {
      throw new Error("Terminal write must be between 1 and 8192 characters.");
    }
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error("Terminal session is not running.");
    session.child.stdin.write(data);
  }

  async stop(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    session.child.stdin.end();
    session.child.kill("SIGTERM");
    await wait(80);
    if (session.child.exitCode === null && session.child.signalCode === null) {
      session.child.kill("SIGKILL");
    }
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((sessionId) => this.stop(sessionId)));
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
