import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TrayPreview } from "../../shared/ipc.js";
import { TrayPreviewCard } from "./components/TrayPreviewCard.js";
import { ToolEvent } from "./components/Conversation.js";

// The CLI test runner uses classic JSX; Vite uses the automatic JSX runtime.
Object.assign(globalThis, { React });

const task: NonNullable<TrayPreview["task"]> = { id: "task", title: "Tray", status: "running", updatedAt: "2026-09-09", projectName: "Repo" };
const preview: TrayPreview = { tasks: [task], task, tier: "running", messages: [], notifications: [], live: true, agent: null };
const render = (messages: TrayPreview["messages"]) => renderToStaticMarkup(createElement(TrayPreviewCard, {
  preview: { ...preview, messages }, onSelect: () => undefined, onOpen: () => undefined, onOpenTask: () => undefined,
}));

test("tray bounds initial rendered history", () => {
  const html = render(Array.from({ length: 1000 }, (_, index) => ({ id: String(index), role: "assistant", text: `Message number ${index}.` })));
  assert.doesNotMatch(html, /Message number 969\./);
  assert.match(html, /Message number 970\./);
  assert.match(html, /Message number 999\./);
  assert.equal((html.match(/class="thread-message/g) ?? []).length, 30);
});

test("tray renders full long text and shared running/completed/error tool details", () => {
  const text = "Full paragraph. ".repeat(200) + "END_OF_MESSAGE";
  const html = render([
    { id: "text", role: "assistant", text },
    ...["running", "completed", "error"].map((status) => ({ id: status, role: "assistant" as const, text: "", tool: { name: "bash", status, title: "pnpm test", detail: `Output:\n${status} result END_OF_TOOL` } })),
  ]);
  assert.match(html, /END_OF_MESSAGE/);
  assert.match(html, /status-running/);
  assert.match(html, /status-completed/);
  assert.match(html, /status-error/);
  // Error cards auto-open; the other cards mount their full output on expansion.
  assert.equal((html.match(/END_OF_TOOL/g) ?? []).length, 2);
  for (const status of ["running", "completed", "error"]) {
    const expanded = renderToStaticMarkup(createElement(ToolEvent, {
      tool: "bash", status, title: "pnpm test", detail: `Output:\n${status} result END_OF_TOOL`, defaultOpen: true,
    }));
    assert.equal((expanded.match(/END_OF_TOOL/g) ?? []).length, 2);
  }
});

test("tray preview card renders a resize separator for user height adjustment", () => {
  const html = render([]);
  assert.match(html, /role="separator"/);
});
