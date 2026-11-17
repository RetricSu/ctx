import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { DesktopApi, ProjectTerminalEvent } from "../../../../shared/ipc.js";
import { ProjectTerminal } from "../../components/ProjectTerminal.js";
import type { FixtureSection } from "../types.js";

function TerminalPanelFixture(props: { open: boolean }): ReactElement {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!props.open) { setReady(true); return; }
    const previous = window.ctxDesktop;
    const listeners = new Set<(event: ProjectTerminalEvent) => void>();
    let input = "l";
    let sequence = 0;
    const emit = (data: string) => listeners.forEach((listener) => listener({
      kind: "data", sessionId: "terminal-fixture", data, sequence: ++sequence,
    }));
    const prompt = () => {
      const hint = "ls".startsWith(input) ? "ls".slice(input.length) : "";
      emit(`\r\x1b[2K$ \x1b[1m${input}\x1b[0m\x1b[90m${hint}\x1b[0m${hint ? `\x1b[${hint.length}D` : ""}`);
    };
    const api: Pick<DesktopApi, "startProjectTerminal" | "onTerminalEvent" | "writeProjectTerminal" | "resizeProjectTerminal" | "stopProjectTerminal" | "detachProjectTerminal" | "pasteProjectTerminal"> = {
      startProjectTerminal: async () => {
        setTimeout(() => {
          emit("Shell hint samples (typed prefix: l)\r\n\r\nANSI 90    $ l\x1b[90ms\x1b[0m\r\nANSI 244   $ l\x1b[38;5;244ms\x1b[0m\r\nDim        $ l\x1b[2ms\x1b[0m\r\nBold typed $ \x1b[1ml\x1b[0m\x1b[90ms\x1b[0m (bold input stays dark)\r\nPrompt     ~/ctx \ue0b0 master \ue0a0 (Nerd/Powerline glyphs)\r\n\r\nType, Backspace, or Right Arrow to accept:\r\n");
          prompt();
        }, 0);
        return { sessionId: "terminal-fixture", cwd: "/Users/demo/ctx", shell: "/bin/zsh", output: "", sequence };
      },
      onTerminalEvent: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      writeProjectTerminal: async ({ data }) => {
        if (data === "\x1b[C" && "ls".startsWith(input)) input = "ls";
        else if (data === "\x7f") input = input.slice(0, -1);
        else if (data === "\r") { emit("\r\n"); input = ""; }
        else if (!/[\x00-\x1f\x7f]/.test(data)) input += data;
        prompt();
      },
      resizeProjectTerminal: async () => undefined,
      stopProjectTerminal: async () => undefined,
      detachProjectTerminal: async () => undefined,
      pasteProjectTerminal: async () => undefined,
    };
    window.ctxDesktop = { ...previous, ...api } as DesktopApi;
    setReady(true);
    return () => {
      if (previous) window.ctxDesktop = previous;
      else delete window.ctxDesktop;
    };
  }, [props.open]);
  return (
    <div className="workspace-main" style={{ height: 420, width: "100%" }}>
      <div className="main-scroll" style={{ flex: 1, minHeight: 0, background: "var(--surface-subtle)" }} />
      {ready && <ProjectTerminal
        open={props.open}
        repoId="repo-fixture"
        taskId="task-fixture"
        onClose={() => undefined}
      />}
    </div>
  );
}

export const section: FixtureSection = {
  id: "terminal",
  title: "Terminal",
  component: "ProjectTerminal",
  files: ["ProjectTerminal.tsx"],
  fixtures: [
    {
      id: "open",
      title: "Open",
      note: "paper-white PTY; l + ghost s in ANSI 90, ANSI 244, dim, and bold typed; type or accept with Right Arrow",
      width: 720,
      frame: "terminal",
      render: () => <TerminalPanelFixture open />,
    },
    {
      id: "open-dark",
      title: "Open · dark",
      note: "terminal surface and ANSI palette follow theme tokens",
      width: 720,
      frame: "terminal",
      theme: "dark",
      render: () => <TerminalPanelFixture open />,
    },
    {
      id: "closed",
      title: "Closed",
      note: "collapsed; same-task session kept",
      width: 720,
      frame: "terminal",
      render: () => <TerminalPanelFixture open={false} />,
    },
  ],
};
