import type { TrayHistoryWindow, TrayPreviewMessage } from "./ipc.js";

/** Page by stable record identity so new events do not move a reader's start. */
export function pageTrayMessages(messages: TrayPreviewMessage[], history: TrayHistoryWindow = {}) {
  const anchorId = history.beforeId ?? history.fromId;
  const anchor = anchorId ? messages.findIndex((message) => message.id === anchorId) : -1;
  const start = anchor >= 0
    ? Math.max(0, anchor - (history.beforeId ? 30 : 0))
    : Math.max(0, messages.length - 30);
  return { messages: messages.slice(start), hasEarlierMessages: start > 0 };
}
