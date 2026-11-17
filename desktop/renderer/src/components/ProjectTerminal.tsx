import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";
import { LoaderCircle, RotateCcw, SquareTerminal, X } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { ProjectTerminalEvent, ProjectTerminalSession } from "../../../shared/ipc.js";
import { TERMINAL_FONT_FAMILY } from "../terminal-font.js";

interface ProjectTerminalProps {
  open: boolean;
  repoId: string;
  taskId: string | null;
  onClose(): void;
}

const DEFAULT_HEIGHT = 280;
const MIN_HEIGHT = 160;
const MAX_WRITE_CHARS = 8_192;

export function ProjectTerminal(props: ProjectTerminalProps): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<ProjectTerminalSession | null>(null);
  const replayingRef = useRef(false);
  const startQueueRef = useRef(Promise.resolve());
  const generationRef = useRef(0);
  const pendingEventsRef = useRef<ProjectTerminalEvent[]>([]);
  const applyEventRef = useRef<(event: ProjectTerminalEvent) => void>(() => undefined);
  const openRef = useRef(props.open);
  const exitedRef = useRef(false);
  const lastSizeRef = useRef({ cols: 0, rows: 0 });
  const restartRef = useRef<() => Promise<void>>(async () => undefined);
  const [session, setSession] = useState<ProjectTerminalSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [exited, setExited] = useState(false);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [resizing, setResizing] = useState(false);

  openRef.current = props.open;
  exitedRef.current = exited;

  const fitToPty = useCallback(() => {
    const term = termRef.current;
    const fitAddon = fitAddonRef.current;
    const api = window.ctxDesktop;
    const current = sessionRef.current;
    if (!term || !fitAddon || !openRef.current) return;
    const proposed = fitAddon.proposeDimensions();
    if (!proposed || proposed.cols < 2 || proposed.rows < 1) return;
    fitAddon.fit();
    if (!api || !current || exitedRef.current) return;
    if (term.cols === lastSizeRef.current.cols && term.rows === lastSizeRef.current.rows) return;
    lastSizeRef.current = { cols: term.cols, rows: term.rows };
    void api.resizeProjectTerminal({
      sessionId: current.sessionId,
      cols: term.cols,
      rows: term.rows,
    }).catch((caught: unknown) => {
      const message = caught instanceof Error ? caught.message : String(caught);
      term.write(`\r\n${message}\r\n`);
    });
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const css = getComputedStyle(container);
    const terminalColor = (name: string) => css.getPropertyValue(name).trim();
    const readTheme = () => ({
      background: terminalColor("--terminal-background"), foreground: terminalColor("--terminal-foreground"),
      scrollbarSliderBackground: terminalColor("--scrollbar-thumb"),
      scrollbarSliderHoverBackground: terminalColor("--scrollbar-thumb"),
      scrollbarSliderActiveBackground: terminalColor("--scrollbar-thumb"),
      cursor: terminalColor("--terminal-cursor"), cursorAccent: terminalColor("--terminal-background"),
      selectionBackground: terminalColor("--terminal-selection"), selectionForeground: terminalColor("--terminal-foreground"),
      black: terminalColor("--terminal-black"), red: terminalColor("--terminal-red"), green: terminalColor("--terminal-green"),
      yellow: terminalColor("--terminal-yellow"), blue: terminalColor("--terminal-blue"), magenta: terminalColor("--terminal-magenta"),
      cyan: terminalColor("--terminal-cyan"), white: terminalColor("--terminal-white"), brightBlack: terminalColor("--terminal-bright-black"),
      brightRed: terminalColor("--terminal-bright-red"), brightGreen: terminalColor("--terminal-bright-green"),
      brightYellow: terminalColor("--terminal-bright-yellow"), brightBlue: terminalColor("--terminal-bright-blue"),
      brightMagenta: terminalColor("--terminal-bright-magenta"), brightCyan: terminalColor("--terminal-bright-cyan"),
      brightWhite: terminalColor("--terminal-bright-white"),
    });
    const term = new Terminal({
      convertEol: false,
      cursorBlink: true,
      // A blinking block cursor repaints the first ghost character as input.
      // Keep the insertion boundary visible without recoloring shell hints.
      cursorStyle: "bar",
      cursorInactiveStyle: "bar",
      // Avoid mapping bold shell input to bright white on paper-white background.
      drawBoldTextInBrightColors: false,
      // Allow Powerline / Nerd font icons to render without clipping across cells.
      rescaleOverlappingGlyphs: true,
      // Preserve shell-provided ghost colors (ANSI gray and dim).
      minimumContrastRatio: 1,
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: 13,
      scrollback: 5_000,
      theme: readTheme(),
      macOptionIsMeta: true,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    const themeObserver = new MutationObserver(() => { term.options.theme = readTheme(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    termRef.current = term;
    fitAddonRef.current = fitAddon;
    hardenTerminalTextarea(container);
    const focusTerminal = () => term.focus();
    container.addEventListener("pointerdown", focusTerminal);

    const dataDisposable = term.onData((data) => {
      if (replayingRef.current) return;
      if (exitedRef.current) {
        if (data === "\r" || data === "\n" || data === "\r\n") void restartRef.current();
        return;
      }
      const api = window.ctxDesktop;
      const current = sessionRef.current;
      if (!api || !current) return;
      for (let offset = 0; offset < data.length; offset += MAX_WRITE_CHARS) {
        const chunk = data.slice(offset, offset + MAX_WRITE_CHARS);
        if (chunk.length === 0) continue;
        void api.writeProjectTerminal({ sessionId: current.sessionId, data: chunk }).catch((caught: unknown) => {
          const message = caught instanceof Error ? caught.message : String(caught);
          term.write(`\r\n${message}\r\n`);
        });
      }
    });
    let pasteLocked = false;
    const pasteOnce = () => {
      if (pasteLocked) return;
      const api = window.ctxDesktop;
      const current = sessionRef.current;
      if (!api || !current || exitedRef.current) return;
      pasteLocked = true;
      void api.pasteProjectTerminal(current.sessionId).catch((caught: unknown) => {
        const message = caught instanceof Error ? caught.message : String(caught);
        term.write(`\r\n${message}\r\n`);
      }).finally(() => {
        pasteLocked = false;
      });
    };
    term.attachCustomKeyEventHandler((event) => {
      if (event.isComposing || event.key === "Process" || event.keyCode === 229) return false;
      if (event.type !== "keydown" || event.altKey || event.shiftKey) return true;
      const key = event.key.toLowerCase();
      if (event.metaKey && !event.ctrlKey && key === "c") {
        event.preventDefault();
        const selection = term.getSelection();
        if (selection) {
          void navigator.clipboard.writeText(selection).catch((caught: unknown) => {
            const message = caught instanceof Error ? caught.message : String(caught);
            term.write(`\r\n${message}\r\n`);
          });
        }
        return false;
      }
      if ((event.metaKey || event.ctrlKey) && key === "v") {
        event.preventDefault();
        pasteOnce();
        return false;
      }
      return true;
    });

    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      pasteOnce();
    };
    container.addEventListener("paste", onPaste, true);

    const observer = new ResizeObserver(() => {
      if (!openRef.current) return;
      fitToPty();
    });
    observer.observe(container);

    return () => {
      themeObserver.disconnect();
      observer.disconnect();
      container.removeEventListener("pointerdown", focusTerminal);
      container.removeEventListener("paste", onPaste, true);
      dataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, [fitToPty]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    const applyEvent = (event: ProjectTerminalEvent) => {
      const current = sessionRef.current;
      const term = termRef.current;
      if (!current || event.sessionId !== current.sessionId || !term) return;
      if (event.kind === "data") {
        if (event.sequence !== undefined && event.sequence <= (current.sequence ?? 0)) return;
        if (event.sequence !== undefined) current.sequence = event.sequence;
        term.write(event.data);
        return;
      }
      if (exitedRef.current) return;
      setExited(true);
      exitedRef.current = true;
      term.write(`\r\n[process exited with ${event.exitCode ?? "null"}]\r\nPress Enter to restart.\r\n`);
    };
    applyEventRef.current = applyEvent;
    return api.onTerminalEvent((event) => {
      if (!sessionRef.current) {
        // Only events emitted after the start snapshot need replaying. Bound this
        // short IPC handoff queue even when a command produces continuous output.
        pendingEventsRef.current.push(event);
        if (pendingEventsRef.current.length > 128) pendingEventsRef.current.shift();
        return;
      }
      applyEvent(event);
    });
  }, []);

  const startSession = useCallback(async () => {
    const generation = ++generationRef.current;
    sessionRef.current = null;
    setSession(null);
    const run = async () => {
      if (generation !== generationRef.current) return;
      const api = window.ctxDesktop;
      const term = termRef.current;
      const fitAddon = fitAddonRef.current;
      if (!api || !term || !fitAddon) return;
      // Drain queued xterm writes before resetting the shared view, otherwise
      // old task output can be parsed after the new task's screen is restored.
      await new Promise<void>((resolve) => term.write("", resolve));
      if (generation !== generationRef.current) return;
      const proposed = fitAddon.proposeDimensions();
      if (proposed && proposed.cols >= 2 && proposed.rows >= 1) fitAddon.fit();
      pendingEventsRef.current = [];
      setBusy(true);
      setExited(false);
      exitedRef.current = false;
      try {
        const next = await api.startProjectTerminal({
          repoId: props.repoId,
          ...(props.taskId ? { taskId: props.taskId } : {}),
          cols: Math.max(2, term.cols),
          rows: Math.max(1, term.rows),
        });
        if (generation !== generationRef.current) {
          await api.detachProjectTerminal(next.sessionId);
          return;
        }
        term.reset();
        replayingRef.current = true;
        term.write(next.output ?? "", () => { replayingRef.current = false; });
        setSession(next);
        sessionRef.current = next;
        if (next.exitCode !== undefined) applyEventRef.current({ kind: "exit", sessionId: next.sessionId, exitCode: next.exitCode });
        for (const event of pendingEventsRef.current) applyEventRef.current(event);
        pendingEventsRef.current = [];
        lastSizeRef.current = { cols: term.cols, rows: term.rows };
        requestAnimationFrame(() => term.focus());
      } catch (caught) {
        if (generation !== generationRef.current) return;
        term.reset();
        const message = caught instanceof Error ? caught.message : String(caught);
        term.write(`\r\n${message}\r\n`);
      } finally {
        if (generation === generationRef.current) setBusy(false);
      }
    };
    const queued = startQueueRef.current.then(run);
    startQueueRef.current = queued;
    await queued;
  }, [props.repoId, props.taskId]);

  useEffect(() => {
    if (props.open) void startSession();
    return () => {
      generationRef.current += 1;
      const current = sessionRef.current;
      if (current) void window.ctxDesktop?.detachProjectTerminal(current.sessionId).catch(() => undefined);
      sessionRef.current = null;
    };
  }, [props.open, startSession]);

  useEffect(() => {
    if (!props.open) return;
    const frame = requestAnimationFrame(() => {
      fitToPty();
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [fitToPty, props.open]);

  const restart = async () => {
    const generation = generationRef.current;
    const api = window.ctxDesktop;
    const current = sessionRef.current;
    const term = termRef.current;
    if (!api || !term) return;
    term.reset();
    sessionRef.current = null;
    setSession(null);
    setExited(false);
    exitedRef.current = false;
    if (current) {
      try {
        await api.stopProjectTerminal(current.sessionId);
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught);
        if (!/not running/i.test(message)) term.write(`\r\n${message}\r\n`);
      }
    }
    if (generation === generationRef.current) await startSession();
  };
  restartRef.current = restart;

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const startHeight = height;
    setResizing(true);
    const onMove = (move: PointerEvent) => {
      const next = Math.round(startHeight + (startY - move.clientY));
      const maxHeight = Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.7));
      setHeight(Math.min(maxHeight, Math.max(MIN_HEIGHT, next)));
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      setResizing(false);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  return (
    <section
      className={`terminal-panel${props.open ? "" : " is-collapsed"}${resizing ? " is-resizing" : ""}`}
      aria-label="Project terminal"
      hidden={!props.open}
      style={props.open ? { height, flexBasis: height } : undefined}
    >
      <div
        className="terminal-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal"
        onPointerDown={onResizePointerDown}
      />
      <header className="terminal-heading">
        {busy ? <LoaderCircle size={14} className="spin" /> : <SquareTerminal size={14} />}
        <span>
          <strong>Terminal</strong>
          <small>{session ? shortPath(session.cwd) : "Project path"}</small>
        </span>
        <div className="terminal-heading-actions">
          <button
            className="icon-button compact"
            type="button"
            onClick={() => void restart()}
            disabled={busy}
            aria-label="Restart terminal"
            title="Restart"
          >
            <RotateCcw size={15} />
          </button>
          <button className="icon-button compact" type="button" onClick={props.onClose} aria-label="Close terminal">
            <X size={15} />
          </button>
        </div>
      </header>
      <div className="terminal-xterm" ref={containerRef} />
    </section>
  );
}

function shortPath(value: string): string {
  const home = value.match(/^\/Users\/[^/]+/);
  return home ? `~${value.slice(home[0].length)}` : value;
}

function hardenTerminalTextarea(root: HTMLElement): void {
  const textarea = root.querySelector("textarea.xterm-helper-textarea");
  if (!(textarea instanceof HTMLTextAreaElement)) return;
  textarea.spellcheck = false;
  textarea.autocomplete = "off";
  textarea.setAttribute("autocorrect", "off");
  textarea.setAttribute("autocapitalize", "none");
  textarea.setAttribute("aria-autocomplete", "none");
  textarea.style.setProperty("writing-suggestions", "disabled");
}
