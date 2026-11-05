#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const fixturesSourcePath = path.join(root, "desktop/renderer/src/fixtures.tsx");
export const shotsDir = path.join(root, ".ctx-ui-shots");
export const serverMetaPath = path.join(shotsDir, "server.json");
export const viteBin = path.join(root, "node_modules/vite/bin/vite.js");
export const viteLogPath = path.join(shotsDir, "vite.log");
/** Overridable so a dev server already holding the default port does not block shots. */
export const fixturesPort = Number.parseInt(process.env.CTX_FIXTURES_PORT ?? "", 10) || 5173;
export const candidateOrigins = [
  `http://127.0.0.1:${fixturesPort}`,
  `http://localhost:${fixturesPort}`,
  `http://[::1]:${fixturesPort}`,
];
const readyMs = 15_000;

export function shotPngPath(fixtureId) {
  return path.join(shotsDir, `${fixtureId.replaceAll("/", "__")}.png`);
}

export function parseFixtureIds(text) {
  const sectionStart = text.indexOf("export const section: FixtureSection = {");
  const start = sectionStart >= 0 ? sectionStart : text.indexOf("const catalog: FixtureSection[] = [");
  const end = sectionStart >= 0 ? text.length : text.indexOf("const fixtureIndex");
  if (start < 0 || end < 0 || end <= start) {
    throw new Error("catalog not found in fixtures.tsx");
  }
  const body = text.slice(start, end);
  const sectionRe = /\n\s*id:\s*"([^"]+)",\s*\n\s*title:\s*"([^"]+)",\s*\n\s*component:\s*"([^"]+)"/g;
  const sections = [];
  for (const match of body.matchAll(sectionRe)) {
    sections.push({ id: match[1], index: match.index });
  }
  const ids = [];
  const fixtureRe = /\{\s*id:\s*"([^"]+)",\s*(?:\n\s*)?title:/g;
  for (let i = 0; i < sections.length; i++) {
    const chunk = body.slice(sections[i].index, i + 1 < sections.length ? sections[i + 1].index : body.length);
    const fixturesAt = chunk.indexOf("fixtures:");
    const fixtures = fixturesAt >= 0 ? chunk.slice(fixturesAt) : chunk;
    for (const match of fixtures.matchAll(fixtureRe)) {
      ids.push(`${sections[i].id}/${match[1]}`);
    }
  }
  return ids;
}

export function loadFixtureIds() {
  const sectionsDir = path.join(path.dirname(fixturesSourcePath), "fixtures/sections");
  if (existsSync(sectionsDir)) {
    const typesPath = path.join(path.dirname(fixturesSourcePath), "fixtures/types.ts");
    const orderSource = readFileSync(typesPath, "utf8").match(/export const SECTION_ORDER: readonly string\[\] = \[([\s\S]*?)\];/);
    if (!orderSource) throw new Error("SECTION_ORDER not found in fixtures/types.ts");
    const order = [...orderSource[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    const rank = (id) => order.includes(id) ? order.indexOf(id) : order.length;
    const sections = readdirSync(sectionsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"))
      .map((entry) => {
        const ids = parseFixtureIds(readFileSync(path.join(sectionsDir, entry.name), "utf8"));
        if (!ids.length) throw new Error(`parsed zero fixture ids from fixtures/sections/${entry.name}`);
        return { id: ids[0].split("/")[0], ids };
      });
    const ids = sections.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id)).flatMap((section) => section.ids);
    if (!ids.length) throw new Error("parsed zero fixture ids from fixtures/sections");
    return ids;
  }
  if (!existsSync(fixturesSourcePath)) {
    throw new Error(`missing ${path.relative(root, fixturesSourcePath)}`);
  }
  const ids = parseFixtureIds(readFileSync(fixturesSourcePath, "utf8"));
  if (ids.length === 0) throw new Error("parsed zero fixture ids from fixtures.tsx");
  return ids;
}

export function normalizeFixtureId(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/^(?:\?shot=|#\/?|\/)/, "")
    .replace(/\/+$/, "");
}

export function parseExactFixtureId(raw) {
  const id = normalizeFixtureId(raw);
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(id)) return null;
  return id;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function listeningPid(port) {
  const result = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
    encoding: "utf8",
  });
  const pid = Number.parseInt(String(result.stdout || "").trim().split("\n")[0], 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function pidCwd(pid) {
  const result = spawnSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
    encoding: "utf8",
  });
  const line = String(result.stdout || "")
    .split("\n")
    .find((row) => row.startsWith("n"));
  return line ? line.slice(1) : null;
}

function pidCommand(pid) {
  const result = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  return String(result.stdout || "").trim();
}

function readServerMeta() {
  try {
    return JSON.parse(readFileSync(serverMetaPath, "utf8"));
  } catch {
    return null;
  }
}

function writeServerMeta(meta) {
  mkdirSync(shotsDir, { recursive: true });
  writeFileSync(serverMetaPath, `${JSON.stringify(meta)}\n`);
}

export async function probeFixtures(origin, ms = 1500) {
  try {
    const res = await fetch(`${origin.replace(/\/$/, "")}/fixtures.html`, { signal: AbortSignal.timeout(ms) });
    if (!res.ok) return false;
    const html = await res.text();
    return html.includes("fixtures.tsx") || html.includes("UI fixtures");
  } catch {
    return false;
  }
}

async function portHasHttp(origin, ms = 400) {
  try {
    await fetch(origin, { signal: AbortSignal.timeout(ms) });
    return true;
  } catch (err) {
    const code = err?.cause?.code || err?.code;
    if (code === "ECONNREFUSED" || code === "ECONNRESET") return false;
    return true;
  }
}

async function describeExisting(origin, pid) {
  const livePid = pidAlive(pid) ? pid : listeningPid(fixturesPort);
  const cwd = livePid ? pidCwd(livePid) : null;
  if (cwd && path.resolve(cwd) !== path.resolve(root)) {
    throw new Error(
      `port ${fixturesPort} is serving fixtures from another worktree (pid ${livePid}, cwd ${cwd}). Stop it and retry.`,
    );
  }
  return { origin: origin.replace(/\/$/, ""), pid: livePid, reused: true };
}

async function findRunningOrigin() {
  for (const origin of candidateOrigins) {
    if (await probeFixtures(origin)) return origin;
  }
  return null;
}

async function findHttpOrigin() {
  for (const origin of candidateOrigins) {
    if (await portHasHttp(origin)) return origin;
  }
  return null;
}

export async function ensureFixturesServer() {
  const meta = readServerMeta();
  if (meta?.origin && pidAlive(meta.pid) && (await probeFixtures(meta.origin))) {
    return describeExisting(meta.origin, meta.pid);
  }

  const running = await findRunningOrigin();
  if (running) {
    const found = await describeExisting(running, listeningPid(fixturesPort));
    writeServerMeta({ pid: found.pid, origin: found.origin });
    return found;
  }

  if (await findHttpOrigin()) {
    const pid = listeningPid(fixturesPort);
    const command = pid ? pidCommand(pid) : "";
    if (command.includes("vite.fixtures.config.ts")) {
      const started = Date.now();
      while (Date.now() - started < readyMs) {
        const origin = await findRunningOrigin();
        if (origin) {
          const found = await describeExisting(origin, pid);
          writeServerMeta({ pid: found.pid, origin: found.origin });
          return found;
        }
        await delay(100);
      }
      throw new Error(`fixtures server on port ${fixturesPort} did not become ready.`);
    }
    throw new Error(
      `port ${fixturesPort} is in use by a non-fixtures process${pid ? ` (pid ${pid})` : ""}. Stop it, or pick another port with CTX_FIXTURES_PORT=<port>.`,
    );
  }

  if (!existsSync(viteBin)) {
    throw new Error("missing node_modules (vite). Run pnpm install.");
  }

  mkdirSync(shotsDir, { recursive: true });
  const logFd = openSync(viteLogPath, "w");
  const child = spawn(process.execPath, [viteBin, "--config", "desktop/renderer/vite.fixtures.config.ts", "--port", String(fixturesPort)], {
    cwd: root,
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
  closeSync(logFd);
  if (child.pid == null) {
    throw new Error("ui:fixtures:bg failed to spawn vite.");
  }
  child.unref();

  const started = Date.now();
  while (Date.now() - started < readyMs) {
    const text = readFileSync(viteLogPath, "utf8");
    const match = text.match(/Local:\s+(https?:\/\/\S+)/);
    if (match?.[1]) {
      const origin = match[1].replace(/\/$/, "");
      writeServerMeta({ pid: child.pid, origin });
      return { origin, pid: child.pid, reused: false };
    }
    if (child.exitCode != null) {
      const textNow = readFileSync(viteLogPath, "utf8").trim();
      throw new Error(`ui:fixtures:bg: vite exited before ready (${child.exitCode}).${textNow ? `\n${textNow}` : ""}`);
    }
    await delay(100);
  }

  try {
    process.kill(child.pid, "SIGTERM");
  } catch {
    // already gone
  }
  const text = readFileSync(viteLogPath, "utf8").trim();
  throw new Error(`ui:fixtures:bg: vite did not become ready.${text ? `\n${text}` : ""}`);
}

export function findChrome() {
  const fromEnv = process.env.CHROME_PATH || process.env.GOOGLE_CHROME_BIN;
  if (fromEnv) return fromEnv;
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export function isIpcError(err, extra = "") {
  const text = `${err?.message || err}\n${extra}`.toLowerCase();
  return /eperm|operation not permitted|cannot create ipc|devtoolsactiveport|failed to create|not allowed to connect/.test(
    text,
  );
}
