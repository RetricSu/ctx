import { pageTrayMessages } from "../../../../shared/tray-history.js";
import type { TrayHistoryWindow } from "../../../../shared/ipc.js";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { TrayPreview, TrayPreviewAgent } from "../../../../shared/ipc.js";
import { TrayPreviewCard } from "../../components/TrayPreviewCard.js";
import type { FixtureSection } from "../types.js";
import { now, generalist } from "../shared.js";

const trayAgent: TrayPreviewAgent = {
  name: generalist.name,
  icon: generalist.icon,
  color: generalist.color,
  avatar: null,
};

const emptyTrayPreview: TrayPreview = { tasks: [], task: null, tier: null, messages: [], notifications: [], live: false, agent: null };

const chattingTrayPreview: TrayPreview = {
  tasks: [
    { id: "task-fixture", title: "Tray preview card", status: "needs_input", updatedAt: now, projectName: "Product Lines" },
    { id: "task-second", title: "Polish the delivery check", status: "running", updatedAt: now, projectName: "Product Lines" },
  ],
  task: { id: "task-fixture", title: "Tray preview card", status: "needs_input", updatedAt: now, projectName: "Product Lines" },
  tier: "running",
  messages: [
    { id: "u1", role: "user", text: "Clicking the tray should show a small chat card." },
    { id: "a1", role: "assistant", text: "Left click toggles a preview of the latest task. Right click still shows Show Ctx and Quit." },
    { id: "u2", role: "user", text: "Can I read the earlier turns here?" },
    { id: "a2", role: "assistant", text: "Yes. Load earlier messages above the conversation, or open the task in Ctx." },
  ],
  notifications: [
    { id: "task:task-fixture", title: "Tray preview card", detail: "Waiting for an answer · Product Lines", tone: "info", taskId: "task-fixture" },
  ],
  live: false,
  agent: trayAgent,
};

const liveTrayPreview: TrayPreview = {
  tasks: [{ id: "task-fixture", title: "Tray preview card", status: "running", updatedAt: now, projectName: "Product Lines" }],
  task: { id: "task-fixture", title: "Tray preview card", status: "running", updatedAt: now, projectName: "Product Lines" },
  tier: "running",
  messages: [
    { id: "u1", role: "user", text: "Clicking the tray should show a small chat card." },
    { id: "a1", role: "assistant", text: "Building the tray window and wiring inspectTrayPreview." },
  ],
  notifications: [],
  live: true,
  agent: trayAgent,
};

function TrayHistoryFixture(): ReactElement {
  const [tick, setTick] = useState(0);
  const [history, setHistory] = useState<TrayHistoryWindow>({});
  const [selected, setSelected] = useState("task-fixture");
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, []);
  const messages: TrayPreview["messages"] = [
    ...Array.from({ length: 65 }, (_, index) => ({ id: `history-${index}`, role: "assistant" as const, text: `History ${index + 1}: preserved conversation, available by loading earlier messages.` })),
    { id: "long", role: "assistant", text: "## Complete response\n\n" + "This paragraph remains available in full, including its spacing and the final verification result. ".repeat(12) + "\n\nEND OF LONG RESPONSE" },
    { id: "tool-done", role: "assistant", text: "", tool: { name: "bash", status: "completed", title: "pnpm run typecheck:desktop", detail: "Input:\npnpm run typecheck:desktop\n\nOutput:\nTypeScript checks passed.\nExit code: 0" } },
    { id: "tool-error", role: "assistant", text: "", tool: { name: "read_file", status: "error", title: "missing-config.json", detail: "Error:\nFile not found. Select an existing configuration file." } },
    { id: "tool-live", role: "assistant", text: "", tool: { name: "bash", status: "running", title: "pnpm run test:desktop", detail: `Output:\n${tick} test batches completed.` } },
  ];
  const tasks = chattingTrayPreview.tasks;
  const page = pageTrayMessages(selected === "task-fixture" ? messages : [{ id: "other", role: "assistant", text: "A separate task conversation." }], history);
  return <TrayPreviewCard preview={{ ...chattingTrayPreview, tasks, task: tasks.find((task) => task.id === selected) ?? tasks[0]!, ...page, live: true }}
    onLoadEarlier={() => setHistory(page.messages[0] ? { beforeId: page.messages[0].id } : {})}
    onFollowChange={(following) => setHistory(!following && page.messages[0] ? { fromId: page.messages[0].id } : {})}
    onSelect={(id) => { setSelected(id); setHistory({}); }} onOpen={() => undefined} onOpenTask={() => undefined} />;
}

const queuedTrayPreview: TrayPreview = {
  tasks: [
    { id: "task-a", title: "Ship the tray popover", status: "ready_to_run", updatedAt: now, projectName: "Product Lines" },
    { id: "task-b", title: "Fix a typo in the readme", status: "ready_to_run", updatedAt: now, projectName: "Product Lines" },
  ],
  task: { id: "task-a", title: "Ship the tray popover", status: "ready_to_run", updatedAt: now, projectName: "Product Lines" },
  tier: "todo",
  messages: [],
  notifications: [],
  live: false,
  agent: trayAgent,
};

const doneTrayPreview: TrayPreview = {
  tasks: [{ id: "task-done", title: "Land the sidebar refresh", status: "accepted", updatedAt: now, projectName: "Product Lines" }],
  task: { id: "task-done", title: "Land the sidebar refresh", status: "accepted", updatedAt: now, projectName: "Product Lines" },
  tier: "done",
  messages: [
    { id: "u1", role: "user", text: "The sidebar now refreshes after a new task is created." },
    { id: "a1", role: "assistant", text: "Landed and verified against the follow-up fixtures." },
  ],
  notifications: [],
  live: false,
  agent: trayAgent,
};

const notificationTrayPreview: TrayPreview = {
  ...chattingTrayPreview,
  notifications: [
    ...chattingTrayPreview.notifications,
    { id: "task:task-second", title: "Polish the delivery check", detail: "Ready for delivery review · Product Lines", tone: "warning", taskId: "task-second" },
  ],
};

export const section: FixtureSection = {
  id: "tray-preview",
  title: "Tray preview",
  component: "TrayPreviewCard",
  files: ["TrayPreviewCard.tsx"],
  fixtures: [
    { id: "history-tools", title: "History and live tools", note: "65 earlier messages, complete long text, live/completed/error tools", frame: "tray", render: () => <TrayHistoryFixture /> },
    {
      id: "empty",
      title: "Empty",
      note: "no project tasks",
      frame: "tray",
      render: () => <TrayPreviewCard preview={emptyTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
    },
    {
      id: "chatting",
      title: "Chatting",
      note: "running selector, last turns",
      frame: "tray",
      render: () => <TrayPreviewCard preview={chattingTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
    },
    {
      id: "live",
      title: "Live",
      note: "agent still running",
      frame: "tray",
      render: () => <TrayPreviewCard preview={liveTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
    },
    {
      id: "queued",
      title: "Queued",
      note: "no running, todo fallback",
      frame: "tray",
      render: () => <TrayPreviewCard preview={queuedTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
    },
    {
      id: "done",
      title: "Done",
      note: "only finished history",
      frame: "tray",
      render: () => <TrayPreviewCard preview={doneTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} />,
    },
    {
      id: "notifications",
      title: "Reminders",
      note: "separate view with unseen badge",
      frame: "tray",
      render: () => <TrayPreviewCard preview={notificationTrayPreview} onSelect={() => undefined} onOpen={() => undefined} onOpenTask={() => undefined} initialView="notifications" />,
    },
  ],
};
