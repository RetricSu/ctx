import { useLayoutEffect, useState } from "react";
import { App } from "../../App.js";
import type { DesktopApi, RunEventRecord, TaskRunEvent } from "../../../../shared/ipc.js";
import { DEFAULT_APP_SETTINGS } from "../../../../shared/ipc.js";
import { contextFixtureSnapshot, fixtureSideChatModelCatalog, generalist, makeRun, makeRuntimeInventory, makeTask, now, sidebarProject } from "../shared.js";
import type { FixtureSection } from "../types.js";

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
async function until(predicate: () => boolean) {
  const deadline = performance.now() + 15_000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`Chat latency fixture did not become ready: ${document.querySelector(".thread")?.textContent?.slice(-400) ?? document.body.textContent?.slice(-400)}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function ChatLatencyFixture({ historySize }: { historySize: number }) {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const previous = window.ctxDesktop;
    const run = makeRun(1, "idle", { sessionId: "session-fixture" });
    const task = { ...makeTask("running"), title: "Local chat latency fixture", agentSnapshot: run.agent };
    const history: RunEventRecord[] = Array.from({ length: historySize }, (_, index) => ({
      id: `history-${index}`, runId: run.id, taskId: task.id, sequence: index + 1,
      createdAt: new Date(Date.parse(now) + index * 1_000).toISOString(),
      kind: index % 2 === 0 ? "followup" : "text",
      payload: index % 2 === 0
        ? { messageId: `message-${index}`, message: `Question ${index}`, status: "sent", source: "followup" }
        : { sessionId: run.sessionId, text: `Reply ${index}: **project evidence** and a short explanation.\n\n- Check the current state.\n- Keep the next step bounded.` },
    }));
    let taskListener: ((event: TaskRunEvent) => void) | undefined;
    let trayListener: ((taskId: string) => void) | undefined;
    let counter = historySize + 1;
    let lastSend = 0;
    let historyLoaded = false;
    const unsupported = new Set<string>();
    const methods: Record<string, unknown> = {
      getAppInfo: async () => ({ version: "fixture", commit: "fixture" }),
      getAppSettings: async () => DEFAULT_APP_SETTINGS,
      inspectPhoneBridge: async () => null,
      inspectRuntimes: async () => makeRuntimeInventory(true),
      listRuntimeModels: async () => fixtureSideChatModelCatalog,
      listProjects: async () => [sidebarProject], refreshProject: async () => sidebarProject,
      listTasks: async () => [task], listAgents: async () => [generalist], listSquads: async () => [],
      getAgentPreferences: async () => ({ defaultAgentId: generalist.id, defaultOwner: { type: "agent", id: generalist.id } }),
      getProjectContext: async () => contextFixtureSnapshot,
      listCandidates: async () => [], listProjectCandidates: async () => [],
      listTaskAgentRuns: async () => [run], listTaskAssignments: async () => [], getTaskHandoff: async () => null,
      listTaskFloorRuns: async () => [], listManagerFollowups: async () => [],
      listLiveSessions: async () => ({ revision: 1, sessions: [] }),
      listRunEvents: async () => { historyLoaded = true; return history; },
      inspectAgentRunConversation: async () => null,
      listWorktreeDiffSummary: async () => ({ repoId: task.repoId, cwd: task.worktreePath, changed: 0,
        additions: 0, deletions: 0, untracked: 0, dirty: false, frozen: false }),
      onTaskEvent: (listener: typeof taskListener) => { taskListener = listener; return () => { taskListener = undefined; }; },
      onTrayTaskOpened: (listener: typeof trayListener) => { trayListener = listener; return () => { trayListener = undefined; }; },
      sendTaskFollowup: async () => { lastSend = performance.now(); },
    };
    window.ctxDesktop = new Proxy(methods, { get(target, key: string) {
      if (key in target) return target[key];
      if (/^on[A-Z]/.test(key)) return () => () => undefined;
      unsupported.add(key);
      throw new Error(`Unmocked Desktop API: ${key}`);
    } }) as unknown as DesktopApi;

    const probe = {
      async run() {
        await until(() => Boolean(trayListener && taskListener));
        trayListener!(task.id);
        await until(() => Boolean(document.querySelector('textarea[aria-label="Message"]')) && document.body.textContent!.includes(task.title));
        await until(() => historyLoaded);
        if (historySize) await until(() => document.body.textContent!.includes(`Reply ${historySize - 1}:`));
        await frame(); await frame();
        const samples = [];
        let lastText = "";
        let lastRecordId = "";
        for (let round = -1; round < 30; round++) {
          taskListener!({ kind: "followup", taskId: task.id, runId: run.id, agentId: generalist.id, lane: "main",
            messageId: `question-${counter}`, message: "Continue the local probe.", status: "sent", source: "followup",
            recordId: `question-${counter}`, sequence: counter++, occurredAt: new Date().toISOString() });
          await frame(); await frame();
          // Each independent first-text sample starts with the human at the bottom.
          // Do not let overlapping smooth scrolls from earlier synthetic turns skew visibility.
          const scroller = document.querySelector<HTMLElement>(".main-scroll")!;
          scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
          const text = `LOCAL_FIRST_TEXT_${counter++}`;
          lastText = text;
          lastRecordId = `probe-${counter}`;
          const start = performance.now();
          let domAt = 0;
          const committed = new Promise<void>((resolve) => {
            const observer = new MutationObserver(() => {
              if (!document.querySelector(".thread")?.textContent?.includes(text)) return;
              domAt = performance.now();
              clearTimeout(timeout);
              observer.disconnect(); resolve();
            });
            observer.observe(document.querySelector(".app") ?? document.body, { childList: true, subtree: true, characterData: true });
            const timeout = setTimeout(() => { observer.disconnect(); resolve(); }, 10_000);
          });
          taskListener!({ kind: "text", taskId: task.id, runId: run.id, agentId: generalist.id, lane: "main",
            sessionId: run.sessionId!, text, delta: text, recordId: lastRecordId, sequence: counter, occurredAt: new Date().toISOString() });
          const handlerEnd = performance.now();
          await committed;
          if (!domAt) throw new Error("First text never reached the thread DOM");
          await frame(); await frame();
          const paintOpportunityAt = performance.now();
          const node = [...document.querySelectorAll(".thread p")].find((element) => element.textContent?.includes(text));
          const rect = node?.getBoundingClientRect();
          const clip = scroller.getBoundingClientRect();
          if (!rect || rect.width <= 0 || rect.height <= 0) throw new Error("First text has no rendered geometry");
          if (round >= 0) samples.push({ handlerMs: handlerEnd - start, domMs: domAt - start,
            paintOpportunityMs: paintOpportunityAt - start, inViewport: rect.bottom > Math.max(0, clip.top) && rect.top < Math.min(innerHeight, clip.bottom) });
        }
        // Existing streaming messages must still update through the memo boundary.
        taskListener!({ kind: "text", taskId: task.id, runId: run.id, agentId: generalist.id, lane: "main",
          sessionId: run.sessionId!, text: `${lastText} CONTINUED`, delta: " CONTINUED", recordId: lastRecordId,
          sequence: counter, occurredAt: new Date().toISOString() });
        await until(() => document.querySelector(".thread")?.textContent?.includes(`${lastText} CONTINUED`) === true);
        const lastMessage = [...document.querySelectorAll(".thread .role-assistant")].at(-1)!;
        if (!lastMessage.querySelector('button[aria-label="Copy response"]')) throw new Error("Copy action missing");
        lastMessage.querySelector<HTMLButtonElement>('button[aria-label="Quote in follow-up"]')!.click();
        await until(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.value.includes(lastText) === true);
        // Use the real textarea input + Send button path to measure renderer preparation up to Desktop API invocation.
        const textarea = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Local send probe");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        await frame(); await frame();
        lastSend = 0;
        const submit = performance.now();
        document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click();
        await until(() => lastSend > 0);
        if (unsupported.size) throw new Error(`Unmocked API calls: ${[...unsupported].join(", ")}`);
        return { historySize, samples, submitToApiMs: lastSend - submit,
          behaviorChecks: { streamingUpdate: true, copyAction: true, quoteToComposer: true },
          domElements: document.querySelectorAll("*").length,
          note: "DOM commit and two animation frames are paint opportunities, not a compositor pixel timestamp; fake Desktop API excludes Electron IPC." };
      },
    };
    Object.assign(window, { __ctxChatLatency: probe });
    setReady(true);
    return () => {
      if (previous) window.ctxDesktop = previous;
      else delete window.ctxDesktop;
      delete (window as unknown as Record<string, unknown>).__ctxChatLatency;
    };
  }, [historySize]);
  return <div style={{ height: 850, width: 1280 }}>{ready ? <App /> : null}</div>;
}

function IsolatedChatLatencyFixture(props: { historySize: number; id: string }) {
  // The gallery can mount many fixtures at once. Only an isolated performance
  // page may install this fake global API and mount the complete Desktop App.
  const fixture = `chat-latency/${props.id}`;
  if (new URLSearchParams(window.location.search).get("shot") !== fixture) {
    return <p><a href={`?shot=${fixture}`}>Open the isolated chat performance fixture</a></p>;
  }
  return <ChatLatencyFixture historySize={props.historySize} />;
}

export const section: FixtureSection = {
  id: "chat-latency",
  title: "Chat local latency",
  component: "App",
  files: ["App.tsx", "TaskThread.tsx", "task-timeline.ts"],
  fixtures: [
    { id: "short", title: "Short chat", width: 1280, render: () => <IsolatedChatLatencyFixture id="short" historySize={0} /> },
    { id: "history-400", title: "400 history events", width: 1280, render: () => <IsolatedChatLatencyFixture id="history-400" historySize={400} /> },
    { id: "history-2000", title: "2000 history events", width: 1280, render: () => <IsolatedChatLatencyFixture id="history-2000" historySize={2000} /> },
  ],
};
