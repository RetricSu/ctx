import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactElement } from "react";
import { LoaderCircle, SquareTerminal, X } from "lucide-react";
import type { ProjectTerminalSession } from "../../../shared/ipc.js";

interface ProjectTerminalProps {
  open: boolean;
  repoId: string;
  taskId: string | null;
  onClose(): void;
}

const MAX_OUTPUT = 200_000;

export function ProjectTerminal(props: ProjectTerminalProps): ReactElement {
  const outputRef = useRef<HTMLPreElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sessionRef = useRef<ProjectTerminalSession | null>(null);
  const [session, setSession] = useState<ProjectTerminalSession | null>(null);
  const [output, setOutput] = useState("");
  const [command, setCommand] = useState("");
  const [busy, setBusy] = useState(false);
  const [exited, setExited] = useState(false);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    return api.onTerminalEvent((event) => {
      const current = sessionRef.current;
      if (!current || event.sessionId !== current.sessionId) return;
      if (event.kind === "data") {
        setOutput((value) => trimOutput(value + event.data));
        return;
      }
      setExited(true);
      setOutput((value) => trimOutput(`${value}\n[process exited with ${event.exitCode ?? "null"}]\n`));
    });
  }, []);

  useEffect(() => {
    if (!props.open) return;
    void startSession();
  }, [props.open, props.repoId, props.taskId]);

  useEffect(() => {
    if (!props.open) return;
    outputRef.current?.scrollTo(0, outputRef.current.scrollHeight);
  }, [output, props.open]);

  const startSession = async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusy(true);
    setExited(false);
    try {
      const next = await api.startProjectTerminal({
        repoId: props.repoId,
        ...(props.taskId ? { taskId: props.taskId } : {}),
      });
      const reused = sessionRef.current?.sessionId === next.sessionId;
      setSession(next);
      if (!reused) setOutput(`$  ${shortPath(next.cwd)}\n`);
    } catch (caught) {
      setOutput((value) => trimOutput(`${value}${caught instanceof Error ? caught.message : String(caught)}\n`));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const api = window.ctxDesktop;
    const current = sessionRef.current;
    const text = command;
    if (!api || !current || exited || !text.trim()) {
      setCommand("");
      return;
    }
    setCommand("");
    setOutput((value) => trimOutput(`${value}$ ${text}\n`));
    try {
      await api.writeProjectTerminal({ sessionId: current.sessionId, data: `${text}\n` });
    } catch (caught) {
      setOutput((value) => trimOutput(`${value}${caught instanceof Error ? caught.message : String(caught)}\n`));
    }
  };

  const onInputKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "c" && event.ctrlKey) {
      event.preventDefault();
      const api = window.ctxDesktop;
      const current = sessionRef.current;
      if (api && current && !exited) void api.writeProjectTerminal({ sessionId: current.sessionId, data: "\u0003" });
    }
  };

  return (
    <section className={`terminal-panel${props.open ? "" : " is-collapsed"}`} aria-label="Project terminal" hidden={!props.open}>
      <header className="terminal-heading">
        <SquareTerminal size={14} />
        <span>
          <strong>Terminal</strong>
          <small>{session ? shortPath(session.cwd) : "Project path"}</small>
        </span>
        <button className="icon-button compact" type="button" onClick={props.onClose} aria-label="Close terminal">
          <X size={15} />
        </button>
      </header>
      <pre className="terminal-output" ref={outputRef} onClick={() => inputRef.current?.focus()}>{output || (busy ? "Starting shell…" : "")}</pre>
      <form className="terminal-input-row" onSubmit={(event) => void submit(event)}>
        <span>{busy ? <LoaderCircle size={13} className="spin" /> : "$"}</span>
        <input
          ref={inputRef}
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          onKeyDown={onInputKey}
          placeholder={exited ? "Shell exited" : "Run a command in this project"}
          disabled={busy || exited || !session}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
        />
      </form>
    </section>
  );
}

function trimOutput(value: string): string {
  return value.length > MAX_OUTPUT ? value.slice(value.length - MAX_OUTPUT) : value;
}

function shortPath(value: string): string {
  const home = value.match(/^\/Users\/[^/]+/);
  return home ? `~${value.slice(home[0].length)}` : value;
}
