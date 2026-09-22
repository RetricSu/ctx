import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const tokens = readFileSync(path.join(root, "tokens.css"), "utf8");
const primitives = readFileSync(path.join(root, "desktop", "renderer", "src", "primitives.css"), "utf8");
const appStyles = readFileSync(path.join(root, "desktop", "renderer", "src", "app.css"), "utf8");
const fixturesSource = readFileSync(path.join(root, "desktop", "renderer", "src", "fixtures.tsx"), "utf8");
const appSource = readFileSync(path.join(root, "desktop", "renderer", "src", "App.tsx"), "utf8");
const terminalSource = readFileSync(path.join(root, "desktop", "renderer", "src", "components", "ProjectTerminal.tsx"), "utf8");

const requiredTokens = [
  "--font-ui",
  "--font-mono",
  "--text-base",
  "--weight-medium",
  "--space-3",
  "--surface-main",
  "--surface-inverse",
  "--surface-popover",
  "--text-primary",
  "--text-icon",
  "--border-subtle",
  "--accent",
  "--accent-text",
  "--todo",
  "--success-soft",
  "--access-full",
  "--radius-row",
  "--radius-panel",
  "--shadow-sidebar",
  "--focus-ring",
  "--control-md",
  "--z-popover",
];

test("desktop tokens cover the design-language ladder", () => {
  for (const token of requiredTokens) {
    assert.match(tokens, new RegExp(`${token.replace(/-/g, "\\-")}\\s*:`));
  }
});

test("app.css loads tokens and primitives, and accent refs resolve", () => {
  assert.match(appStyles, /@import "\.\.\/\.\.\/\.\.\/tokens\.css"/);
  assert.match(appStyles, /@import "\.\/primitives\.css"/);
  assert.match(primitives, /\.menu-panel/);
  assert.match(primitives, /\.status-dot/);
  assert.match(primitives, /\.field-input/);
  assert.match(primitives, /\.segmented/);
  assert.match(appStyles, /var\(--accent\)/);
  assert.match(appStyles, /var\(--success-soft\)/);
});

test("light and dark themes provide distinct semantic and terminal palettes", () => {
  assert.match(tokens, /:root\s*\{[\s\S]*--surface-main:\s*#ffffff/);
  assert.match(tokens, /:root\[data-theme="dark"\]\s*\{[\s\S]*--surface-main:\s*#1c1d1f/);
  assert.match(tokens, /:root\[data-theme="dark"\][\s\S]*--terminal-bright-white:/);
  assert.match(tokens, /--text:\s*var\(--text-primary\)/);
});

test("renderer applies the persisted theme and updates terminal colors in place", () => {
  assert.match(appSource, /root\.dataset\.theme = appSettings\.theme/);
  assert.match(terminalSource, /new MutationObserver/);
  assert.match(terminalSource, /term\.options\.theme = readTheme\(\)/);
  assert.match(terminalSource, /attributeFilter: \["data-theme"\]/);
});

test("design-language fixtures expose tokens and primitives", () => {
  assert.match(fixturesSource, /id: "design-language"/);
  assert.match(fixturesSource, /id: "tokens"/);
  assert.match(fixturesSource, /id: "parts"/);
  assert.match(fixturesSource, /<DesignLanguageTokens/);
  assert.match(fixturesSource, /<DesignLanguageParts/);
});
