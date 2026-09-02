#!/usr/bin/env node
import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const vite = path.join(root, "node_modules/vite/bin/vite.js");
const logPath = path.join(os.tmpdir(), "ctx-ui-fixtures.log");
const readyMs = 15_000;

const logFd = openSync(logPath, "w");
const child = spawn(process.execPath, [vite, "--config", "desktop/renderer/vite.fixtures.config.ts"], {
  cwd: root,
  detached: true,
  stdio: ["ignore", logFd, logFd],
});
closeSync(logFd);
if (child.pid == null) {
  console.error("ui:fixtures:bg failed to spawn vite.");
  process.exit(1);
}
child.unref();

const started = Date.now();
while (Date.now() - started < readyMs) {
  const text = readFileSync(logPath, "utf8");
  const match = text.match(/Local:\s+(https?:\/\/\S+)/);
  if (match?.[1]) {
    const origin = match[1].replace(/\/$/, "");
    console.log(`${origin}/fixtures.html`);
    console.log(`pid ${child.pid}`);
    console.log(`When finished, kill ${child.pid} to stop the server.`);
    process.exit(0);
  }
  if (child.exitCode != null) {
    console.error(`ui:fixtures:bg: vite exited before ready (${child.exitCode}).`);
    if (text.trim()) console.error(text.trim());
    process.exit(1);
  }
  await delay(100);
}

console.error("ui:fixtures:bg: vite did not become ready.");
const text = readFileSync(logPath, "utf8").trim();
if (text) console.error(text);
try {
  process.kill(child.pid, "SIGTERM");
} catch {
  // already gone
}
process.exit(1);
