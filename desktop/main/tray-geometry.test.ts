import assert from "node:assert/strict";
import test from "node:test";
import { clampTrayHeight, DEFAULT_TRAY_HEIGHT, MIN_TRAY_HEIGHT } from "../shared/tray-geometry.js";

test("clampTrayHeight falls back to default when input is non-finite", () => {
  const workArea = { y: 25, height: 900 };
  const trayBounds = { y: 0, height: 25 };
  assert.equal(clampTrayHeight(NaN, workArea, trayBounds, "below"), DEFAULT_TRAY_HEIGHT);
  assert.equal(clampTrayHeight(Infinity, workArea, trayBounds, "below"), DEFAULT_TRAY_HEIGHT);
});

test("clampTrayHeight enforces MIN_TRAY_HEIGHT floor", () => {
  const workArea = { y: 25, height: 900 };
  const trayBounds = { y: 0, height: 25 };
  assert.equal(clampTrayHeight(100, workArea, trayBounds, "below"), MIN_TRAY_HEIGHT);
  assert.equal(clampTrayHeight(0, workArea, trayBounds, "below"), MIN_TRAY_HEIGHT);
});

test("clampTrayHeight clamps to maximum available space below the menu bar", () => {
  const workArea = { y: 25, height: 600 };
  const trayBounds = { y: 0, height: 25 };
  // available = (25 + 600) - 25 - 8 = 592
  assert.equal(clampTrayHeight(700, workArea, trayBounds, "below"), 592);
  assert.equal(clampTrayHeight(500, workArea, trayBounds, "below"), 500);
});

test("clampTrayHeight clamps to maximum available space above bottom taskbar", () => {
  const workArea = { y: 0, height: 760 };
  const trayBounds = { y: 760, height: 40 };
  // available = 760 - 0 - 8 = 752
  assert.equal(clampTrayHeight(800, workArea, trayBounds, "above"), 752);
  assert.equal(clampTrayHeight(450, workArea, trayBounds, "above"), 450);
});
