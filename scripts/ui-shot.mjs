#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  ensureFixturesServer,
  findChrome,
  isIpcError,
  loadFixtureIds,
  parseExactFixtureId,
  shotPngPath,
  shotsDir,
} from "./ui-fixtures-lib.mjs";

const captureMs = 20_000;
const watchdogMs = 40_000;

function usage() {
  return `Usage: pnpm ui:shot <section/id>
       pnpm ui:fixtures:list

Writes a PNG of one fixtures state, prints PNG_PATH, and exits.
Do not launch Electron or pnpm dev:desktop for visuals.`;
}

function fail(message, extra, code = 1) {
  console.error(message);
  if (extra) console.error(extra);
  process.exit(code);
}

function listFixtures() {
  const ids = loadFixtureIds();
  for (const id of ids) console.log(id);
  console.error(`# ${ids.length} fixtures`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function connectWs(wsUrl, deadline) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const onError = () => reject(new Error(`websocket error ${wsUrl}`));
    ws.addEventListener("open", () => {
      ws.removeEventListener("error", onError);
      resolve(ws);
    });
    ws.addEventListener("error", onError);
    const remain = Math.max(500, deadline - Date.now());
    setTimeout(() => reject(new Error(`websocket timeout ${wsUrl}`)), remain).unref();
  });
}

function rpc(ws, deadline) {
  let next = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  });
  return (method, params) =>
    new Promise((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
      const remain = Math.max(500, deadline - Date.now());
      setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error(`CDP timeout ${method}`));
      }, remain).unref();
    });
}

function killProc(child) {
  if (!child?.pid || child.exitCode != null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    // already gone
  }
}

async function capturePng({ chromePath, origin, fixtureId, outFile, deadline }) {
  const port = await freePort();
  const userData = mkdtempSync(path.join(os.tmpdir(), "ctx-ui-shot-"));
  const url = `${origin.replace(/\/$/, "")}/fixtures.html?shot=${fixtureId}`;
  let chromeErr = "";
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--remote-allow-origins=*",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userData}`,
      "--window-size=1280,2400",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  chrome.stderr.on("data", (buf) => {
    chromeErr += buf.toString();
  });
  chrome.stdout?.on("data", (buf) => {
    chromeErr += buf.toString();
  });
  let spawnError = null;
  chrome.on("error", (err) => {
    spawnError = err;
  });

  const failChrome = (message) => {
    const err = new Error(message);
    err.chromeErr = chromeErr.trim();
    throw err;
  };

  try {

    const getJson = async (pathname) => {
      const res = await fetch(`http://127.0.0.1:${port}${pathname}`);
      if (!res.ok) throw new Error(`${pathname} ${res.status}`);
      return res.json();
    };

    while (Date.now() < deadline) {
      try {
        await getJson("/json/version");
        break;
      } catch {
        if (spawnError) failChrome(`chrome spawn failed: ${spawnError.message}`);
        if (chrome.exitCode != null) failChrome(`chrome exited before CDP (${chrome.exitCode})`);
        await delay(100);
      }
    }
    if (Date.now() >= deadline) failChrome("chrome CDP not ready");

    const pages = await getJson("/json/list");
    const page = pages.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
    if (!page) failChrome("no CDP page target");

    const ws = await connectWs(page.webSocketDebuggerUrl, deadline);
    const call = rpc(ws, deadline);
    await call("Page.enable");
    await call("Runtime.enable");
    const nav = await call("Page.navigate", { url });
    if (nav.errorText) failChrome(`navigate failed: ${nav.errorText} url=${url}`);

    const waitMs = Math.max(1000, deadline - Date.now());
    const waitExpr = `new Promise((resolve, reject) => {
      const want = ${JSON.stringify(fixtureId)};
      const t0 = Date.now();
      const tick = async () => {
        const el = document.querySelector("[data-fixture]");
        const attr = el && el.getAttribute("data-fixture");
        if (attr === want) {
          if (document.fonts && document.fonts.ready) await document.fonts.ready;
          const frame = el.querySelector(".fixture-frame") || el;
          const cap = el.querySelector("figcaption");
          const r = frame.getBoundingClientRect();
          const c = cap ? cap.getBoundingClientRect() : null;
          const pad = 16;
          const x = r.x;
          const y = c ? Math.min(r.y, c.y) : r.y;
          resolve({
            ok: true,
            attr,
            x: Math.max(0, x - pad),
            y: Math.max(0, y - pad),
            width: r.width + pad * 2,
            height: r.y + r.height - y + pad * 2,
            title: document.title,
          });
          return;
        }
        if (Date.now() - t0 > ${waitMs}) {
          reject(new Error("timeout waiting for [data-fixture=\\"" + want + "\\"] got=" + (attr || "none") + " title=" + document.title));
          return;
        }
        setTimeout(tick, 50);
      };
      tick();
    })`;

    let box;
    try {
      const ev = await call("Runtime.evaluate", {
        expression: waitExpr,
        awaitPromise: true,
        returnByValue: true,
      });
      if (ev.exceptionDetails) {
        const text = ev.exceptionDetails.exception?.description || JSON.stringify(ev.exceptionDetails);
        failChrome(`wait [data-fixture="${fixtureId}"] failed: ${text}`);
      }
      box = ev.result.value;
    } catch (err) {
      failChrome(`wait [data-fixture="${fixtureId}"] failed: ${err.message}`);
    }
    if (!box?.ok || box.width < 8 || box.height < 8) {
      failChrome(`fixture box empty or missing: ${JSON.stringify(box)}`);
    }

    const shot = await call("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: {
        x: Math.max(0, box.x),
        y: Math.max(0, box.y),
        width: box.width,
        height: box.height,
        scale: 1,
      },
    });
    mkdirSync(path.dirname(outFile), { recursive: true });
    const buf = Buffer.from(shot.data, "base64");
    if (buf.length < 200) failChrome(`png too small (${buf.length} bytes) — likely blank`);
    writeFileSync(outFile, buf);
    try {
      ws.close();
    } catch {
      // ignore
    }
  } finally {
    killProc(chrome);
    try {
      rmSync(userData, { recursive: true, force: true });
    } catch {
      // leftover tmp dir is fine
    }
  }
}

const args = process.argv.slice(2).filter((arg) => arg !== "--");
if (args[0] === "--list" || args[0] === "list") {
  try {
    listFixtures();
  } catch (err) {
    fail(`ui:fixtures:list: ${err.message}`);
  }
  process.exit(0);
}

if (args[0] === "--help" || args[0] === "-h") {
  console.log(usage());
  process.exit(0);
}

if (args.length === 0) {
  fail("ui:shot: missing fixture id.", usage(), 2);
}

const fixtureId = parseExactFixtureId(args[0]);
if (!fixtureId) {
  fail(`ui:shot: expected <section/id>, got ${JSON.stringify(args[0])}. Run pnpm ui:fixtures:list.`, usage(), 2);
}

let ids;
try {
  ids = loadFixtureIds();
} catch (err) {
  fail(`ui:shot: ${err.message}`);
}
if (!ids.includes(fixtureId)) {
  fail(`ui:shot: unknown fixture "${fixtureId}". Run pnpm ui:fixtures:list.`);
}

const chromePath = findChrome();
if (!chromePath || !existsSync(chromePath)) {
  fail("ui:shot: Google Chrome not found. Install Chrome or set CHROME_PATH.");
}

const watchdog = setTimeout(() => {
  fail(`ui:shot: timed out (${watchdogMs / 1000}s).`);
}, watchdogMs);
watchdog.unref();

let server;
try {
  server = await ensureFixturesServer();
} catch (err) {
  fail(`ui:shot: ${err.message}`);
}

const outFile = shotPngPath(fixtureId);
mkdirSync(shotsDir, { recursive: true });
const deadline = Date.now() + captureMs;
try {
  await capturePng({ chromePath, origin: server.origin, fixtureId, outFile, deadline });
} catch (err) {
  if (isIpcError(err, err.chromeErr)) {
    fail("ui:shot: Chrome/CDP cannot start (cannot create IPC). Request permission and retry once.", err.chromeErr);
  }
  fail(`ui:shot: ${err.message}`, err.chromeErr);
}

clearTimeout(watchdog);
console.log(`PNG_PATH=${outFile}`);
console.log(`URL=${server.origin}/fixtures.html?shot=${fixtureId}`);
if (server.pid) console.log(`pid ${server.pid}`);
if (server.reused) console.log("already running");
process.exit(0);
