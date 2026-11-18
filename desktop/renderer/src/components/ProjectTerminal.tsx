import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";
import { LoaderCircle, RotateCcw, Square, SquareTerminal, X } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { ProjectTerminalSession } from "../../../shared/ipc.js";
import { TerminalAttachment } from "../terminal-attachment.js";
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
  const attachmentRef = useRef<TerminalAttachment | null>(null);
  const openRef = useRef(props.open);
  const exitedRef = useRef(false);
  const lastSizeRef = useRef({ cols: 0, rows: 0 });
  const restartRef = useRef<() => Promise<void>>(async () => undefined);
  const [session, setSession] = useState<ProjectTerminalSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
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
    if (!api || !current || exitedRef.current || !attachmentRef.current?.canInput) return;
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
    const focusTerminal = () => { if (attachmentRef.current?.canInput) term.focus(); };
    container.addEventListener("pointerdown", focusTerminal);

    const dataDisposable = term.onData((data) => {
      if (!attachmentRef.current?.canInput) return;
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
      if (pasteLocked || !attachmentRef.current?.canInput) return;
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
      if (!attachmentRef.current?.canInput) { event.preventDefault(); return false; }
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

  if (!attachmentRef.current) {
    attachmentRef.current = new TerminalAttachment({
      loading: () => {
        sessionRef.current = null;
        setSession(null);
        setBusy(true);
        if (termRef.current) { termRef.current.options.disableStdin = true; termRef.current.blur(); }
        setExited(false);
        exitedRef.current = false;
      },
      restore: async (next) => {
        const term = termRef.current;
        if (!term) throw new Error("Terminal view is unavailable.");
        const revision = attachmentRef.current?.revision;
        term.reset();
        term.options.disableStdin = true;
        setSession(next);
        sessionRef.current = next;
        lastSizeRef.current = { cols: term.cols, rows: term.rows };
        setExited(next.exitCode !== undefined);
        exitedRef.current = next.exitCode !== undefined;
        await new Promise<void>((resolve) => term.write(next.output, resolve));
        if (revision !== attachmentRef.current?.revision) return;
        if (next.exitCode !== undefined) await writeTerminal(`\r\n[process exited with ${next.exitCode}]\r\nPress Enter to restart.\r\n`);
      },
      event: async (event) => {
        if (event.kind === "data") await writeTerminal(event.data);
        else if (event.kind === "exit") await showExit(event.exitCode);
        else if (event.kind === "stopped") {
          if (termRef.current) termRef.current.options.disableStdin = true;
          setExited(true);
          exitedRef.current = true;
          await writeTerminal(`\r\n[${event.reason}]\r\n`);
        } else await writeTerminal(`\r\n${event.message}\r\n`);
      },
      error: (caught) => {
        const term = termRef.current;
        term?.reset();
        term?.write(`\r\n${caught instanceof Error ? caught.message : String(caught)}\r\n`);
      },
      settled: () => {
        setBusy(false);
        const term = termRef.current;
        if (term && attachmentRef.current?.canInput) {
          term.options.disableStdin = false;
          if (openRef.current) term.focus();
        }
      },
    }, async (id) => { await window.ctxDesktop?.detachProjectTerminal(id); });
  }

  async function writeTerminal(data: string): Promise<void> {
    const term = termRef.current;
    if (term) await new Promise<void>((resolve) => term.write(data, resolve));
  }

  async function showExit(exitCode: number | null) {
    if (exitedRef.current) return;
    setExited(true);
    exitedRef.current = true;
    await writeTerminal(`\r\n[process exited with ${exitCode ?? "null"}]\r\nPress Enter to restart.\r\n`);
  }

  useEffect(() => window.ctxDesktop?.onTerminalEvent((event) => attachmentRef.current?.onEvent(event)), []);

  const startSession = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    await attachmentRef.current?.attach(async () => {
      const term = termRef.current!;
      return api.startProjectTerminal({
        repoId: props.repoId,
        ...(props.taskId ? { taskId: props.taskId } : {}),
        cols: Math.max(2, term.cols),
        rows: Math.max(1, term.rows),
      });
    }, async () => {
      const term = termRef.current;
      if (!term) throw new Error("Terminal view is unavailable.");
      await new Promise<void>((resolve) => term.write("", resolve));
      const proposed = fitAddonRef.current?.proposeDimensions();
      if (proposed && proposed.cols >= 2 && proposed.rows >= 1) fitAddonRef.current?.fit();
    });
  }, [props.repoId, props.taskId]);

  useEffect(() => {
    if (props.open) void startSession();
    return () => {
      attachmentRef.current?.detach();
      sessionRef.current = null;
    };
  }, [props.open, startSession]);

  useEffect(() => {
    if (!props.open) return;
    const frame = requestAnimationFrame(() => {
      fitToPty();
      if (attachmentRef.current?.canInput) termRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [fitToPty, props.open]);

  const stop = async () => {
    const api = window.ctxDesktop;
    const current = sessionRef.current;
    if (!api || !current || stopping) return;
    attachmentRef.current?.detach();
    const revision = attachmentRef.current?.revision;
    setStopping(true);
    setBusy(true);
    if (termRef.current) termRef.current.options.disableStdin = true;
    try {
      await api.stopProjectTerminal(current.sessionId);
      if (revision !== attachmentRef.current?.revision) return;
      setExited(true);
      exitedRef.current = true;
      await writeTerminal("\r\n[Terminal stopped.] Use Restart to open a new shell.\r\n");
    } catch (caught) {
      if (revision !== attachmentRef.current?.revision) return;
      // Reattach on failure so a surviving shell stays observable and usable.
      await startSession();
      await writeTerminal(`\r\n${caught instanceof Error ? caught.message : String(caught)}\r\n`);
    } finally {
      setStopping(false);
      if (revision === attachmentRef.current?.revision) setBusy(false);
    }
  };

  const restart = async () => {
    const revision = attachmentRef.current?.revision;
    const api = window.ctxDesktop;
    const current = sessionRef.current;
    const term = termRef.current;
    if (!api || !term) return;
    setBusy(true);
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
    if (revision === attachmentRef.current?.revision && openRef.current) await startSession();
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
      aria-busy={busy}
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
            onClick={() => void stop()}
            disabled={stopping || !session || exited}
            aria-label="Stop terminal"
            title="Stop"
          >
            <Square size={15} />
          </button>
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
