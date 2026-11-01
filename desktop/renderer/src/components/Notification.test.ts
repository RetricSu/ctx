import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  calculateToastRemainingMs,
  DEFAULT_TOAST_DURATION_MS,
  NotificationToast,
  resolveToastDuration,
} from "./Notification.js";

test("resolveToastDuration defaults to 5000ms for notices without actions", () => {
  assert.equal(DEFAULT_TOAST_DURATION_MS, 5000);
  assert.equal(resolveToastDuration({}), 5000);
  assert.equal(resolveToastDuration({ duration: undefined }), 5000);
});

test("resolveToastDuration disables auto-dismiss for actionable toasts unless duration is specified", () => {
  const dummyAction = createElement("button", { type: "button" }, "Action");
  assert.equal(resolveToastDuration({ actions: dummyAction }), 0);
  assert.equal(resolveToastDuration({ actions: dummyAction, duration: 8000 }), 8000);
});

test("resolveToastDuration respects explicit duration overrides", () => {
  assert.equal(resolveToastDuration({ duration: 3000 }), 3000);
  assert.equal(resolveToastDuration({ duration: 0 }), 0);
  assert.equal(resolveToastDuration({ duration: -500 }), 0);
  assert.equal(resolveToastDuration({ duration: null }), 0);
});

test("calculateToastRemainingMs handles fresh countdown and resume grace period", () => {
  assert.equal(calculateToastRemainingMs(5000, 5000, false), 5000);
  assert.equal(calculateToastRemainingMs(3000, 5000, false), 3000);
  assert.equal(calculateToastRemainingMs(0, 0, false), 0);

  // Resume with plenty of time left keeps remaining time
  assert.equal(calculateToastRemainingMs(3500, 5000, true), 3500);

  // Resume with low remaining time applies 1000ms grace period
  assert.equal(calculateToastRemainingMs(200, 5000, true), 1000);

  // Grace period never exceeds the total duration
  assert.equal(calculateToastRemainingMs(50, 400, true), 400);
});

test("NotificationToast renders status role, copy, and dismiss button", () => {
  const html = renderToStaticMarkup(createElement(NotificationToast, {
    message: "Saved product claim.",
    onDismiss: () => undefined,
  }));
  assert.match(html, /role="status"/);
  assert.match(html, /Saved product claim\./);
  assert.match(html, /aria-label="Dismiss notification"/);
});

test("NotificationToast renders alert role for danger and warning tones", () => {
  const dangerHtml = renderToStaticMarkup(createElement(NotificationToast, {
    tone: "danger",
    message: "Operation failed.",
    onDismiss: () => undefined,
  }));
  assert.match(dangerHtml, /role="alert"/);

  const warningHtml = renderToStaticMarkup(createElement(NotificationToast, {
    tone: "warning",
    message: "Review dependency first.",
    onDismiss: () => undefined,
  }));
  assert.match(warningHtml, /role="alert"/);
});
