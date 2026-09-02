#!/usr/bin/env node
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const vite = path.join(root, "node_modules/vite/bin/vite.js");

export const REFUSE_MESSAGE = `ui:fixtures is a long-running Vite server and never exits.

Do not start it from an Agent shell — it blocks the turn until someone aborts.

Humans: run \`pnpm ui:fixtures\` in a terminal, then open:
  http://localhost:5173/fixtures.html#component/state

Agents: if that server is already running, use the hash URL (or ?shot=component/state).
If it is not running, ask the human to start it. Do not retry this command.`;

export function shouldRefuseFixturesServer(env = process.env) {
  const agent = env.CTX_DESKTOP_AGENT?.trim();
  const ci = env.CI?.trim().toLowerCase();
  return agent === "1" || ci === "true" || ci === "1";
}

function isMain() {
  return path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);
}

if (isMain()) {
  if (shouldRefuseFixturesServer()) {
    console.error(REFUSE_MESSAGE);
    process.exit(2);
  }
  const child = spawn(process.execPath, [vite, "--config", "desktop/renderer/vite.fixtures.config.ts"], {
    cwd: root,
    stdio: "inherit",
  });
  child.on("exit", (code, signal) => {
    process.exit(code ?? (signal ? 1 : 0));
  });
}
