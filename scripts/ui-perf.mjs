#!/usr/bin/env node
// Real-browser UI probe for one fixtures state: reports how long the page was
// blocked, the longest frame gap, and what the fixture rendered.
//
// Chrome needs its own sandbox, so this cannot run under a restricted DSH
// sandbox ("Chrome/CDP cannot start"). Run it in a normal terminal.
//
// Usage: node scripts/ui-perf.mjs <section/id> [--json]
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ensureFixturesServer, findChrome, loadFixtureIds, parseExactFixtureId } from "./ui-fixtures-lib.mjs";

const captureMs = 30_000;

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
    ws.addEventListener("open", () => resolve(ws));
    ws.addEventListener("error", () => reject(new Error(`websocket error ${wsUrl}`)));
    setTimeout(() => reject(new Error(`websocket timeout ${wsUrl}`)), Math.max(500, deadline - Date.now()));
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
      setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error(`CDP timeout ${method}`));
      }, Math.max(500, deadline - Date.now()));
    });
}

// Installed before any page script: frame deltas expose main-thread freezes.
const sampler = `
window.__ctxPerf = { frames: [] };
let last = performance.now();
const tick = () => {
  const now = performance.now();
  window.__ctxPerf.frames.push(Math.round(now - last));
  last = now;
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
`;

const probe = `(() => {
  const frames = window.__ctxPerf ? window.__ctxPerf.frames : [];
  const gaps = frames.filter((delta) => delta >= 50);
  const nav = performance.getEntriesByType("navigation")[0];
  const text = (selector) => Array.from(document.querySelectorAll(selector)).map((el) => (el.textContent || "").trim());
  const fixture = document.querySelector("[data-fixture]");
  return {
    readyMs: Math.round(performance.now()),
    navigationMs: nav ? { domContentLoaded: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd || 0) } : null,
    frames: { samples: frames.length, longestGapMs: frames.length ? Math.max(...frames) : 0, frozenFrames: gaps.length, frozenMs: gaps.reduce((sum, gap) => sum + gap, 0) },
    dom: {
      elements: document.querySelectorAll("*").length,
      fixture: fixture ? fixture.getAttribute("data-fixture") : null,
      diffLines: document.querySelectorAll(".file-preview-diff .file-preview-line").length,
      diffPane: Boolean(document.querySelector(".file-preview-diff")),
      codePane: Boolean(document.querySelector(".file-preview-code")),
      banners: text(".file-preview-banner"),
      empties: text(".file-preview-empty"),
    },
  };
})()`;

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const asJson = args.includes("--json");
  const rawId = args.find((arg) => !arg.startsWith("--"));
  if (!rawId) {
    console.error("usage: node scripts/ui-perf.mjs <section/id> [--json]");
    process.exit(2);
  }
  const fixtureId = parseExactFixtureId(rawId);
  if (!fixtureId || !loadFixtureIds().includes(fixtureId)) {
    console.error(`ui-perf: unknown fixture "${rawId}". Run pnpm ui:fixtures:list.`);
    process.exit(2);
  }
  const chromePath = findChrome();
  if (!chromePath || !existsSync(chromePath)) {
    console.error("ui-perf: Google Chrome not found. Install Chrome or set CHROME_PATH.");
    process.exit(2);
  }

  const server = await ensureFixturesServer();
  const url = `${server.origin.replace(/\/$/, "")}/fixtures.html?shot=${fixtureId}`;
  const port = await freePort();
  const userData = mkdtempSync(path.join(os.tmpdir(), "ctx-ui-perf-"));
  const deadline = Date.now() + captureMs;
  let chromeErr = "";
  const chrome = spawn(chromePath, [
    "--headless=new",
    "--disable-gpu",
    "--remote-allow-origins=*",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userData}`,
    "--window-size=1280,2400",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  chrome.stderr.on("data", (buf) => { chromeErr += buf.toString(); });
  chrome.stdout?.on("data", (buf) => { chromeErr += buf.toString(); });

  try {
    const getJson = async (pathname) => {
      const res = await fetch(`http://127.0.0.1:${port}${pathname}`);
      if (!res.ok) throw new Error(`${pathname} ${res.status}`);
      return res.json();
    };
    while (Date.now() < deadline) {
      try { await getJson("/json/version"); break; } catch { await delay(100); }
    }
    if (Date.now() >= deadline) throw new Error(`chrome CDP not ready. ${chromeErr.trim()}`);
    const page = (await getJson("/json/list")).find((target) => target.type === "page" && target.webSocketDebuggerUrl);
    if (!page) throw new Error("no CDP page target");

    const ws = await connectWs(page.webSocketDebuggerUrl, deadline);
    const call = rpc(ws, deadline);
    await call("Page.enable");
    await call("Runtime.enable");
    await call("Page.addScriptToEvaluateOnNewDocument", { source: sampler });
    const nav = await call("Page.navigate", { url });
    if (nav.errorText) throw new Error(`navigate failed: ${nav.errorText} ${url}`);

    const waitMs = Math.max(1000, deadline - Date.now());
    const wait = await call("Runtime.evaluate", {
      awaitPromise: true,
      returnByValue: true,
      expression: `new Promise((resolve) => {
        const want = ${JSON.stringify(fixtureId)};
        const t0 = Date.now();
        const tick = () => {
          const el = document.querySelector("[data-fixture]");
          if (el && el.getAttribute("data-fixture") === want) { resolve({ ok: true }); return; }
          if (Date.now() - t0 > ${waitMs}) { resolve({ ok: false, saw: el ? el.getAttribute("data-fixture") : null }); return; }
          setTimeout(tick, 20);
        };
        tick();
      })`,
    });
    if (!wait.result.value?.ok) throw new Error(`fixture never rendered: ${JSON.stringify(wait.result.value)}`);

    let chatLatency;
    if (fixtureId.startsWith("chat-latency/")) {
      const chat = await call("Runtime.evaluate", {
        expression: "window.__ctxChatLatency.run()", awaitPromise: true, returnByValue: true,
      });
      if (chat.exceptionDetails) throw new Error(`chat probe failed: ${JSON.stringify(chat.exceptionDetails)}`);
      chatLatency = chat.result.value;
    }
    const measured = await call("Runtime.evaluate", { expression: probe, returnByValue: true });
    if (measured.exceptionDetails) throw new Error(`probe failed: ${JSON.stringify(measured.exceptionDetails)}`);
    const result = { fixture: fixtureId, origin: server.origin, ...measured.result.value, ...(chatLatency ? { chatLatency } : {}) };
    if (asJson) console.log(JSON.stringify(result));
    else {
      console.log(`fixture          ${result.fixture}`);
      console.log(`ready at         ${result.readyMs} ms after navigation start`);
      console.log(`longest frame    ${result.frames.longestGapMs} ms (${result.frames.frozenFrames} frames >= 50 ms, ${result.frames.frozenMs} ms total)`);
      console.log(`dom elements     ${result.dom.elements}`);
      console.log(`diff pane        ${result.dom.diffPane ? `${result.dom.diffLines} line nodes` : "none"}${result.dom.codePane ? ", plain code pane" : ""}`);
      for (const banner of result.dom.banners) console.log(`banner           ${banner}`);
      for (const empty of result.dom.empties) console.log(`empty state      ${empty}`);
    }
    try { ws.close(); } catch { /* ignore */ }
  } finally {
    if (chrome.pid && chrome.exitCode == null) {
      try { chrome.kill("SIGTERM"); } catch { /* already gone */ }
    }
    try { rmSync(userData, { recursive: true, force: true }); } catch { /* leftover tmp dir is fine */ }
  }
  process.exit(0);
}

await main();
