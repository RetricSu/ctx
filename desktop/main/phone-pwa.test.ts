import assert from "node:assert/strict";
import test from "node:test";
import { PHONE_PWA_HTML, PHONE_PWA_SERVICE_WORKER } from "./phone-pwa.js";

test("phone PWA keeps full-rate playback and uses explicit tap-to-send recording", () => {
  const script = PHONE_PWA_HTML.match(/<script>([\s\S]*)<\/script>/u)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
  assert.match(PHONE_PWA_SERVICE_WORKER, /caches\.keys\(\)/);
  assert.match(PHONE_PWA_SERVICE_WORKER, /self\.skipWaiting\(\)/);
  assert.match(PHONE_PWA_SERVICE_WORKER, /caches\.open\(CACHE\).*cache\.match/);
  assert.doesNotMatch(PHONE_PWA_HTML, /new AudioContext\(\{sampleRate:16000\}\)/);
  assert.match(PHONE_PWA_HTML, /id="talk"/);
  assert.match(PHONE_PWA_HTML, /role="log" aria-live="polite"/);
  assert.match(PHONE_PWA_HTML, /id="replay"/);
  assert.match(PHONE_PWA_HTML, /id="statusDetail"/);
  assert.match(PHONE_PWA_HTML, /id="stateError"/);
  assert.match(PHONE_PWA_HTML, /id="retry"/);
  assert.match(PHONE_PWA_HTML, /replayLastReply/);
  assert.match(PHONE_PWA_HTML, /talk\.disabled=!canRecord/);
  assert.match(PHONE_PWA_HTML, /needsSpace\?" ":""/);
  assert.match(PHONE_PWA_HTML, /MIN_TURN_MS=350,MAX_TURN_MS=120000/);
  assert.match(PHONE_PWA_HTML, /type:"audio:turn_start"/);
  assert.match(PHONE_PWA_HTML, /type:"audio:turn_end"/);
  assert.match(PHONE_PWA_HTML, /recordedMs\+=frameMs; socket\.send\(pcm\.buffer\)/);
  assert.doesNotMatch(PHONE_PWA_HTML, /audio:vad_end/);
  assert.doesNotMatch(PHONE_PWA_HTML, /noiseFloor/);
  assert.match(PHONE_PWA_HTML, /mixed\/\(to-from\)/);
  assert.match(PHONE_PWA_HTML, /event\.data instanceof ArrayBuffer/);
  assert.match(PHONE_PWA_HTML, /getInt16\(i\*2,true\)/);
  assert.match(PHONE_PWA_HTML, /createBuffer\(1,samples\.length,item\.sampleRate\)/);
  assert.doesNotMatch(PHONE_PWA_HTML, /decodeAudioData/);
  assert.doesNotMatch(PHONE_PWA_HTML, /atob\(/);
});

test("phone PWA offers a new-chat control that resets the Manager conversation", () => {
  const script = PHONE_PWA_HTML.match(/<script>([\s\S]*)<\/script>/u)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
  assert.match(PHONE_PWA_HTML, /id="newChat"/);
  assert.match(PHONE_PWA_HTML, /type:"call:new_chat"/);
  assert.match(PHONE_PWA_HTML, /newChat\.disabled=!\(socket&&socket\.readyState===1\)/);
  assert.match(PHONE_PWA_HTML, /msg\.type==="call:new_chat"&&msg\.ok/);
});

test("phone PWA routes tool and connection failures to recovery actions", () => {
  assert.match(PHONE_PWA_HTML, /msg\.state==="tool"/);
  assert.match(PHONE_PWA_HTML, /showCallError\(msg\.message\)/);
  assert.match(PHONE_PWA_HTML, /retry\.onclick=retryCall/);
});

function createMockElement(id = "", tagName = "div") {
  const classListSet = new Set<string>();
  const children: any[] = [];
  const attributes = new Map<string, string>();
  const listeners = new Map<string, Array<(ev: any) => void>>();
  let ownText = "";

  const elem: any = {
    id,
    tagName: tagName.toUpperCase(),
    dataset: {} as Record<string, string>,
    get textContent(): string {
      if (ownText !== "") return ownText;
      if (children.length > 0) return children.map((c) => c.textContent).join(" ");
      return "";
    },
    set textContent(v: string) {
      ownText = String(v ?? "");
    },
    value: "",
    disabled: false,
    selectedOptions: [{ textContent: "Inbox", value: "inbox" }],
    children,
    get firstElementChild() { return children[0] ?? null; },
    scrollTop: 0,
    scrollHeight: 100,
    classList: {
      add: (cls: string) => classListSet.add(cls),
      remove: (cls: string) => classListSet.delete(cls),
      toggle: (cls: string, force?: boolean) => {
        if (force === true) classListSet.add(cls);
        else if (force === false) classListSet.delete(cls);
        else if (classListSet.has(cls)) classListSet.delete(cls);
        else classListSet.add(cls);
        return classListSet.has(cls);
      },
      contains: (cls: string) => classListSet.has(cls),
    },
    style: {
      setProperty: (_k: string, _v: any) => {},
    },
    replaceChildren: (...newChildren: any[]) => {
      children.length = 0;
      children.push(...newChildren);
      ownText = "";
    },
    append: (...newChildren: any[]) => {
      children.push(...newChildren);
    },
    querySelector: (sel: string) => {
      const tag = sel.toLowerCase();
      const found = children.find((c) => c.tagName.toLowerCase() === tag);
      if (found) return found;
      return createMockElement("", sel);
    },
    querySelectorAll: (sel: string) => {
      const tag = sel.toLowerCase();
      return children.filter((c) => c.tagName.toLowerCase() === tag);
    },
    setAttribute: (k: string, v: any) => attributes.set(k, String(v)),
    removeAttribute: (k: string) => attributes.delete(k),
    getAttribute: (k: string) => attributes.get(k) ?? null,
    addEventListener: (evt: string, fn: any) => {
      if (!listeners.has(evt)) listeners.set(evt, []);
      listeners.get(evt)!.push(fn);
    },
    removeEventListener: (evt: string, fn: any) => {
      const list = listeners.get(evt);
      if (list) {
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }
    },
    dispatch: (evt: string, arg?: any) => {
      listeners.get(evt)?.forEach((fn) => fn(arg));
    },
    onclick: null as any,
    onsubmit: null as any,
    onchange: null as any,
  };
  return elem;
}

class FakeTimerHarness {
  private id = 0;
  private timers = new Map<number, { fn: () => void; time: number; interval?: number }>();
  currentTime = 0;

  setTimeout = (fn: () => void, ms = 0): number => {
    const timerId = ++this.id;
    this.timers.set(timerId, { fn, time: this.currentTime + ms });
    return timerId;
  };

  clearTimeout = (timerId: number): void => {
    this.timers.delete(timerId);
  };

  setInterval = (fn: () => void, ms = 0): number => {
    const timerId = ++this.id;
    this.timers.set(timerId, { fn, time: this.currentTime + ms, interval: ms });
    return timerId;
  };

  clearInterval = (timerId: number): void => {
    this.timers.delete(timerId);
  };

  async flush(): Promise<void> {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setImmediate(r));
    }
  }

  async tick(ms: number): Promise<void> {
    await this.flush();
    const target = this.currentTime + ms;
    while (this.currentTime < target) {
      let earliestId: number | null = null;
      let earliestTime = Infinity;
      for (const [id, timer] of this.timers) {
        if (timer.time <= target && timer.time < earliestTime) {
          earliestTime = timer.time;
          earliestId = id;
        }
      }
      if (earliestId === null) {
        this.currentTime = target;
        break;
      }
      this.currentTime = earliestTime;
      const timer = this.timers.get(earliestId)!;
      if (timer.interval !== undefined) {
        timer.time = this.currentTime + timer.interval;
      } else {
        this.timers.delete(earliestId);
      }
      timer.fn();
      await this.flush();
    }
    await this.flush();
  }

  get activeTimersCount() {
    return this.timers.size;
  }
}

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  url: string;
  readyState = 0;
  binaryType = "blob";
  onopen: ((ev?: unknown) => void) | null = null;
  onclose: ((ev?: { code?: number; reason?: string }) => void) | null = null;
  onmessage: ((ev?: { data: unknown }) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  sentMessages: unknown[] = [];
  delayCloseEvent = false;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: unknown) {
    if (this.readyState === 0) {
      const err = new Error("WebSocket is not open: readyState " + this.readyState);
      err.name = "InvalidStateError";
      throw err;
    }
    if (this.readyState === 2 || this.readyState === 3) {
      return;
    }
    this.sentMessages.push(data);
  }

  close(code = 1000, reason = "") {
    if (this.readyState === 3) return;
    if (this.delayCloseEvent) {
      this.readyState = 2;
      return;
    }
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  triggerCloseEvent(code = 1000, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  receiveMessage(data: unknown) {
    this.onmessage?.({ data });
  }
}

function setupPwaHarness(options?: {
  initialToken?: string;
  initialRepoId?: string;
  sessionOk?: boolean;
  sessionStatus?: number;
  customGetUserMedia?: () => Promise<any>;
  customResume?: () => Promise<void>;
  customWakeLock?: () => Promise<any>;
  customFetch?: (url: string, opts?: any) => Promise<any>;
  isSecureContext?: boolean;
}) {
  MockWebSocket.instances = [];
  const elements = new Map<string, any>();
  const getOrCreateElem = (id: string, tag = "div") => {
    if (!elements.has(id)) elements.set(id, createMockElement(id, tag));
    return elements.get(id);
  };

  const main = getOrCreateElem("main", "main");
  getOrCreateElem("auth", "section");
  getOrCreateElem("callStage", "section");
  getOrCreateElem("readyControls", "div");
  const liveControls = getOrCreateElem("liveControls", "div");
  liveControls.classList.add("hidden");
  const project = getOrCreateElem("project", "select");
  project.value = options?.initialRepoId ?? "inbox";
  project.selectedOptions = [{ textContent: "Inbox", value: "inbox" }];

  const pathSteps = [createMockElement("", "div"), createMockElement("", "div"), createMockElement("", "div"), createMockElement("", "div")];
  const windowListeners = new Map<string, Array<() => void>>();
  const docListeners = new Map<string, Array<() => void>>();

  const mockWindow = {
    isSecureContext: options?.isSecureContext ?? true,
    addEventListener: (evt: string, fn: () => void) => {
      if (!windowListeners.has(evt)) windowListeners.set(evt, []);
      windowListeners.get(evt)!.push(fn);
    },
    dispatch: (evt: string) => {
      windowListeners.get(evt)?.forEach((fn) => fn());
    },
  };

  let visibilityState = "visible";
  const mockDocument = {
    getElementById: (id: string) => getOrCreateElem(id),
    querySelector: (sel: string) => {
      if (sel === "main") return main;
      return getOrCreateElem(sel.replace(/[^a-zA-Z0-9]/g, ""));
    },
    querySelectorAll: (sel: string) => {
      if (sel === ".path-step") return pathSteps;
      return [];
    },
    createElement: (tag: string) => createMockElement("", tag),
    get visibilityState() { return visibilityState; },
    set visibilityState(v: string) { visibilityState = v; },
    addEventListener: (evt: string, fn: () => void) => {
      if (!docListeners.has(evt)) docListeners.set(evt, []);
      docListeners.get(evt)!.push(fn);
    },
    dispatch: (evt: string) => {
      docListeners.get(evt)?.forEach((fn) => fn());
    },
  };

  const storage = new Map<string, string>();
  if (options?.initialToken !== undefined) storage.set("ctx-phone-token", options.initialToken);
  else storage.set("ctx-phone-token", "valid-test-token");
  if (options?.initialRepoId) storage.set("ctx-phone-repo", options.initialRepoId);

  const mockLocalStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, String(v)),
    removeItem: (k: string) => storage.delete(k),
  };

  let sessionOk = options?.sessionOk ?? true;
  let sessionStatus = options?.sessionStatus ?? 200;

  const mockFetch = async (url: string, opts?: any) => {
    if (options?.customFetch) return options.customFetch(url, opts);
    if (url.startsWith("/api/session")) {
      return {
        ok: sessionOk,
        status: sessionStatus,
        json: async () => ({ ok: sessionOk }),
      };
    }
    if (url.startsWith("/api/projects")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ projects: [{ repoId: "inbox", name: "Inbox", branch: "main" }] }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  let audioContextState = "running";
  const createdSources: any[] = [];
  const createdProcessors: any[] = [];
  class MockAudioContext {
    get state() { return audioContextState; }
    set state(v: string) { audioContextState = v; }
    currentTime = 0;
    destination = {};
    createMediaStreamSource(str: any) {
      const s = {
        stream: str,
        disconnected: false,
        connect() {},
        disconnect() { this.disconnected = true; },
      };
      createdSources.push(s);
      return s;
    }
    createScriptProcessor() {
      const p = {
        disconnected: false,
        connect() {},
        disconnect() { this.disconnected = true; },
        onaudioprocess: null,
      };
      createdProcessors.push(p);
      return p;
    }
    createBuffer() { return { copyToChannel() {}, duration: 0.1 }; }
    createBufferSource() { return { connect() {}, start() {}, stop() {}, onended: null }; }
    async resume() {
      if (options?.customResume) await options.customResume();
      audioContextState = "running";
    }
  }

  const timers = new FakeTimerHarness();
  const createdStreams: any[] = [];

  const mockNavigator = {
    vibrate() {},
    mediaDevices: {
      getUserMedia: async () => {
        if (options?.customGetUserMedia) return options.customGetUserMedia();
        const track = { stopped: false, stop() { this.stopped = true; } };
        const audioTrack = { enabled: true, stopped: false, stop() { this.stopped = true; } };
        const s = {
          tracks: [track],
          audioTracks: [audioTrack],
          getTracks: () => [track],
          getAudioTracks: () => [audioTrack],
        };
        createdStreams.push(s);
        return s;
      },
    },
    wakeLock: {
      request: async () => {
        if (options?.customWakeLock) return options.customWakeLock();
        return { release: async () => {} };
      },
    },
    serviceWorker: { register: async () => {} },
  };

  const mockLocation = {
    protocol: "http:",
    host: "127.0.0.1:4100",
    search: "",
  };

  const startTime = 1700000000000;
  class MockDate extends Date {
    constructor(...args: any[]) {
      if (args.length === 0) super(startTime + timers.currentTime);
      else super(...(args as [any]));
    }
    static override now(): number {
      return startTime + timers.currentTime;
    }
  }

  const script = PHONE_PWA_HTML.match(/<script>([\s\S]*)<\/script>/u)?.[1]!;
  const runner = new Function(
    "document", "window", "navigator", "localStorage", "location",
    "WebSocket", "AudioContext", "fetch", "requestAnimationFrame",
    "setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date",
    script
  );
  runner(
    mockDocument, mockWindow, mockNavigator, mockLocalStorage, mockLocation,
    MockWebSocket, MockAudioContext, mockFetch, (cb: () => void) => cb(),
    timers.setTimeout, timers.clearTimeout, timers.setInterval, timers.clearInterval, MockDate
  );

  return {
    elements,
    getElem: (id: string) => getOrCreateElem(id),
    mockWindow,
    mockDocument,
    timers,
    mockLocalStorage,
    createdStreams,
    createdSources,
    createdProcessors,
    setSessionAuth: (ok: boolean, status: number) => {
      sessionOk = ok;
      sessionStatus = status;
    },
    setAudioContextState: (st: string) => { audioContextState = st; },
    getAudioContextState: () => audioContextState,
  };
}

test("phone PWA refuses microphone calls on insecure LAN pages before opening a socket", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox", isSecureContext: false });
  await harness.timers.flush();
  harness.getElem("call").onclick();
  await harness.timers.flush();
  assert.equal(MockWebSocket.instances.length, 0);
  assert.equal(harness.createdStreams.length, 0);
  assert.match(harness.getElem("stateError").textContent, /HTTPS/);
  await harness.timers.tick(30_000);
  assert.equal(MockWebSocket.instances.length, 0, "An insecure origin cannot recover by reconnecting");
});

test("phone PWA behavioral: dial timeout on unresponsive connection triggers bounded backoff retry", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  const callBtn = harness.getElem("call");
  assert.equal(callBtn.disabled, false);

  // Click call to dial
  callBtn.onclick();
  await harness.timers.flush();
  assert.equal(MockWebSocket.instances.length, 1, "Should initiate WebSocket");
  const ws1 = MockWebSocket.instances[0]!;
  assert.equal(ws1.readyState, 0, "Socket is in connecting state");

  const status = harness.getElem("status");
  assert.equal(status.textContent, "正在连接");

  // Advance time past dial timeout (15s) without open
  await harness.timers.tick(15_000);

  // ws1 should be closed by dial timeout, and reconnect scheduled
  assert.equal(ws1.readyState, 3, "Unresponsive socket must be closed on dial timeout");
  assert.match(harness.getElem("stateError").textContent, /连接已断开，正在重新连接/);

  // Advance time by backoff delay (1500ms)
  await harness.timers.tick(1500);

  // A second WebSocket connection should have been initiated
  assert.equal(MockWebSocket.instances.length, 2, "Reconnection attempt should spawn new socket");
  const ws2 = MockWebSocket.instances[1]!;
  assert.equal(ws2.readyState, 0);

  // Now simulate successful open for ws2
  ws2.open();
  await harness.timers.flush();
  assert.equal(ws2.readyState, 1);
  assert.ok(ws2.sentMessages.some((msg) => typeof msg === "string" && msg.includes("call:start")));
});

test("phone PWA behavioral: generation protection isolates old socket callbacks from new connection", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  // Initiate call and connect successfully
  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  ws1.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));
  assert.equal(harness.getElem("main").classList.contains("in-call"), true);

  // ws1 drops
  ws1.close(1006, "Abnormal closure");
  await harness.timers.flush();
  assert.equal(harness.getElem("status").textContent, "通话遇到问题");

  // Advance timer for reconnect
  await harness.timers.tick(1500);
  assert.equal(MockWebSocket.instances.length, 2);
  const ws2 = MockWebSocket.instances[1]!;
  ws2.open();
  await harness.timers.flush();
  ws2.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));
  assert.equal(harness.getElem("status").textContent, "正在听你说");

  // Simulate late messages and close from stale ws1
  const captionsElem = harness.getElem("captions");
  const captionCountBefore = captionsElem.children.length;
  ws1.receiveMessage(JSON.stringify({ type: "transcript:agent", textChunk: "Stale ghost reply" }));
  ws1.onclose?.({ code: 1006 });
  await harness.timers.flush();

  // Captions must not have received stale text
  assert.equal(captionsElem.children.length, captionCountBefore, "Stale socket messages must not pollute captions");
  assert.equal(MockWebSocket.instances.length, 2, "Stale socket close must not spawn additional duplicate connections");
  assert.equal(harness.getElem("status").textContent, "正在听你说", "Stale socket close must not alter active connection state");
});

test("phone PWA behavioral: explicit hangup clears timers and never resurrects", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  // Call and connect
  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();
  ws1.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));

  // Socket drops, triggering reconnect backoff timer
  ws1.close(1006, "Network lost");
  await harness.timers.flush();
  assert.equal(MockWebSocket.instances.length, 1);

  // While reconnect timer is ticking, user explicitly hangs up
  harness.getElem("hang").onclick();
  await harness.timers.flush();
  assert.equal(harness.getElem("main").classList.contains("in-call"), false);
  assert.equal(harness.getElem("status").textContent, "准备呼叫");

  // Advance time substantially (e.g. 60 seconds)
  await harness.timers.tick(60_000);

  // No new socket should have been opened
  assert.equal(MockWebSocket.instances.length, 1, "Call must never resurrect after explicit hangup");
  assert.equal(harness.getElem("main").classList.contains("in-call"), false);
});

test("phone PWA behavioral: invalid auth on reconnect halts retry and returns to PIN view", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox", initialToken: "expired-token" });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  // Next session check will return 401 (e.g. PIN was reset on server)
  harness.setSessionAuth(false, 401);
  // Socket closes
  ws1.close(4001, "PIN reset");

  // Advance time to fire reconnect handler
  await harness.timers.tick(1500);

  // Should have cleared token and returned to PIN screen
  assert.equal(harness.mockLocalStorage.getItem("ctx-phone-token"), null, "Token must be cleared");
  assert.equal(harness.getElem("auth").classList.contains("hidden"), false, "Auth view must be displayed");
  assert.match(harness.getElem("authError").textContent, /PIN 已失效/);
  assert.equal(MockWebSocket.instances.length, 1, "Must not keep blindly retrying on 401");
});

test("phone PWA behavioral: reconnect preserves accumulated transcript and timer", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();
  ws1.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));
  const callSessionId = new URL(ws1.url).searchParams.get("callSessionId");
  assert.ok(callSessionId && callSessionId.length >= 8);

  // Advance 5 seconds into call
  await harness.timers.tick(5_000);
  assert.equal(harness.getElem("callTimer").textContent, "00:05");

  // Agent speaks
  ws1.receiveMessage(JSON.stringify({ type: "transcript:agent", textChunk: "Hello CEO." }));
  const captions = harness.getElem("captions");
  assert.ok(captions.children.some((c: any) => c.textContent?.includes("Hello CEO.")));

  // Socket drops
  ws1.close(1006, "Dropped");
  await harness.timers.tick(1500);

  // ws2 connects
  const ws2 = MockWebSocket.instances[1]!;
  assert.equal(new URL(ws2.url).searchParams.get("callSessionId"), callSessionId, "Reconnect must retain the resumable call identity");
  ws2.open();
  await harness.timers.flush();
  ws2.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));

  // Verify transcript is retained
  assert.ok(captions.children.some((c: any) => c.textContent?.includes("Hello CEO.")), "Captions must be preserved across reconnect");

  // Advance timer by 3 more seconds
  await harness.timers.tick(3_000);
  // Accumulated time: 5s + 1.5s reconnect + 3s = 9s
  assert.equal(harness.getElem("callTimer").textContent, "00:09", "Timer must accumulate, not reset to 00:00");
});

test("phone PWA behavioral: foreground visibility change resumes AudioContext and verifies connection", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();
  ws1.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));

  // Simulate mobile OS suspending AudioContext in background
  harness.setAudioContextState("suspended");
  assert.equal(harness.getAudioContextState(), "suspended");

  // Page returns to foreground
  harness.mockDocument.visibilityState = "visible";
  harness.mockDocument.dispatch("visibilitychange");
  await harness.timers.flush();

  // AudioContext should be resumed
  assert.equal(harness.getAudioContextState(), "running", "AudioContext should resume on foreground");

  // Link should have been pinged to check health
  assert.ok(ws1.sentMessages.some((msg) => typeof msg === "string" && msg.includes("call:ping")), "Socket should be pinged on foreground");
});

test("phone PWA behavioral: hangup during pending getUserMedia stops tracks immediately and prevents call setup", async () => {
  let resolveUserMedia: ((stream: any) => void) | null = null;
  let tracksStopped = false;
  const mockTrack = { stop: () => { tracksStopped = true; } };
  const mockStream = { getTracks: () => [mockTrack], getAudioTracks: () => [{ enabled: true, stop: () => { tracksStopped = true; } }] };

  const harness = setupPwaHarness({
    initialRepoId: "inbox",
    customGetUserMedia: async () => {
      return new Promise<any>((resolve) => { resolveUserMedia = resolve; });
    },
  });
  await harness.timers.flush();

  // User clicks call
  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  // getUserMedia is pending in startCapture. User now hangs up!
  harness.getElem("hang").onclick();
  await harness.timers.flush();
  assert.equal(harness.getElem("main").classList.contains("in-call"), false);

  // Now getUserMedia finally resolves
  resolveUserMedia!(mockStream);
  await harness.timers.flush();

  // Tracks must have been immediately stopped, and UI stays idle
  assert.equal(tracksStopped, true, "Local stream tracks must be stopped when getUserMedia resolves after hangup");
  assert.equal(harness.getElem("main").classList.contains("in-call"), false, "Must not resurrect into call");
  assert.equal(harness.getElem("status").textContent, "准备呼叫");
});

test("phone PWA behavioral: hangup during pending audioContext.resume does not open websocket", async () => {
  let resolveResume: (() => void) | null = null;
  const harness = setupPwaHarness({
    initialRepoId: "inbox",
    customResume: async () => {
      return new Promise<void>((resolve) => { resolveResume = resolve; });
    },
  });
  harness.setAudioContextState("suspended");
  await harness.timers.flush();

  // User clicks call
  harness.getElem("call").onclick();
  await harness.timers.flush();
  assert.equal(MockWebSocket.instances.length, 0, "WebSocket not yet created while resume is pending");

  // User hangs up before resume resolves
  harness.getElem("hang").onclick();
  await harness.timers.flush();

  // Now resume resolves
  resolveResume!();
  await harness.timers.flush();

  assert.equal(MockWebSocket.instances.length, 0, "WebSocket must not be created after hangup");
  assert.equal(harness.getElem("main").classList.contains("in-call"), false);
});

test("phone PWA behavioral: wakeLock resolving after hangup is released immediately", async () => {
  let resolveWakeLock: ((lock: any) => void) | null = null;
  let lockReleased = false;
  const mockLock = { release: async () => { lockReleased = true; } };

  const harness = setupPwaHarness({
    initialRepoId: "inbox",
    customWakeLock: async () => {
      return new Promise<any>((resolve) => { resolveWakeLock = resolve; });
    },
  });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  // wakeLock is pending. User hangs up!
  harness.getElem("hang").onclick();
  await harness.timers.flush();

  // Now wakeLock resolves
  resolveWakeLock!(mockLock);
  await harness.timers.flush();

  assert.equal(lockReleased, true, "Late wakeLock must be released immediately");
});

test("phone PWA behavioral: 503 during session check preserves token and continues retry", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox", initialToken: "valid-token" });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  // Server gives 503 (e.g. gateway error)
  harness.setSessionAuth(false, 503);
  ws1.close(1006, "Network drop");

  // Advance time to reconnect
  await harness.timers.tick(1500);

  // Token must still be present!
  assert.equal(harness.mockLocalStorage.getItem("ctx-phone-token"), "valid-token", "Token must be kept on 503");
  // A second WebSocket attempt should be spawned
  assert.equal(MockWebSocket.instances.length, 2, "Reconnect should continue despite 503");
});

test("phone PWA behavioral: hanging session fetch aborts on timeout and preserves token", async () => {
  let abortSignalReceived: any = null;
  const harness = setupPwaHarness({
    initialRepoId: "inbox",
    initialToken: "persisted-token",
    customFetch: async (url: string, opts?: any) => {
      if (url.startsWith("/api/session")) {
        abortSignalReceived = opts?.signal;
        return new Promise<any>((_resolve, reject) => {
          opts?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  // Socket closes, starts checkAuthBeforeReconnect which hangs on fetch
  ws1.close(1006);
  await harness.timers.flush();

  assert.ok(abortSignalReceived, "AbortSignal must be passed to fetch");
  assert.equal(abortSignalReceived.aborted, false);

  // Advance 5000ms: AbortController timeout fires
  await harness.timers.tick(5000);
  assert.equal(abortSignalReceived.aborted, true, "Hanging fetch must be aborted by timeout");

  // Token must be preserved!
  assert.equal(harness.mockLocalStorage.getItem("ctx-phone-token"), "persisted-token");
});

test("phone PWA behavioral: stale 401 from old session does not revoke new token", async () => {
  let resolveSessionFetch: ((res: any) => void) | null = null;
  const harness = setupPwaHarness({
    initialRepoId: "inbox",
    initialToken: "token-1",
    customFetch: async (url: string) => {
      if (url.startsWith("/api/session")) {
        return new Promise<any>((resolve) => { resolveSessionFetch = resolve; });
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  // ws1 drops, triggers reconnect check
  ws1.close(1006);
  await harness.timers.flush();

  // Session check is pending. Now user sets a new token and hangs up!
  harness.mockLocalStorage.setItem("ctx-phone-token", "token-2");
  harness.getElem("hang").onclick();
  await harness.timers.flush();

  // Now old session check returns 401
  resolveSessionFetch!({ status: 401, ok: false });
  await harness.timers.flush();

  // New token must NOT have been wiped by the old epoch's 401!
  assert.equal(harness.mockLocalStorage.getItem("ctx-phone-token"), "token-2", "New token must be preserved against stale 401");
});

test("phone PWA behavioral: open socket without call:status keeps retrying beyond six attempts", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();

  // Seven failed attempts must not permanently park the call in an error state.
  for (let attempt = 1; attempt <= 7; attempt++) {
    const ws = MockWebSocket.instances[attempt - 1]!;
    ws.open();
    await harness.timers.flush();
    await harness.timers.tick(30_000);
    assert.equal(ws.readyState, 3);
    const delay = Math.min(10000, Math.floor(1500 * Math.pow(1.5, attempt - 1)));
    await harness.timers.tick(delay);
  }

  assert.equal(MockWebSocket.instances.length, 8, "The eighth socket must be attempted without requiring user input");

  const ws8 = MockWebSocket.instances[7]!;
  ws8.open();
  await harness.timers.flush();
  ws8.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));
  assert.equal(harness.getElem("main").dataset.state, "listening");
  assert.equal(harness.getElem("talk").disabled, false);
});

test("phone PWA behavioral: late resume from old capture does not kill new call active stream or audio nodes", async () => {
  let resolveOldResume: (() => void) | undefined;
  let resumeCallCount = 0;

  const harness = setupPwaHarness({
    initialRepoId: "inbox",
    customResume: async () => {
      resumeCallCount++;
      if (resumeCallCount === 1) {
        // First call's resume hangs
        return new Promise<void>((resolve) => { resolveOldResume = resolve; });
      }
      // Subsequent calls resolve immediately
    },
  });
  await harness.timers.flush();

  // Call 1 initiates
  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  // Call 1 is now awaiting audioContext.resume() inside startCapture!
  assert.equal(harness.createdStreams.length, 1, "Stream 1 created for Call 1");
  const stream1 = harness.createdStreams[0];

  // Now Call 1 drops or reconnect occurs!
  ws1.close(1006, "Network drop");
  await harness.timers.flush();

  // Advance time to fire reconnect timer -> Call 2 connects!
  await harness.timers.tick(1500);
  assert.equal(MockWebSocket.instances.length, 2, "Call 2 initiated");
  const ws2 = MockWebSocket.instances[1]!;
  ws2.open();
  await harness.timers.flush();
  ws2.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));

  // Call 2 has established Stream 2 and its audio nodes
  assert.equal(harness.createdStreams.length, 2, "Stream 2 created for Call 2");
  const stream2 = harness.createdStreams[1];
  assert.equal(stream2.tracks[0].stopped, false, "Stream 2 must be active");
  assert.equal(harness.createdProcessors.length >= 1, true);
  const processor2 = harness.createdProcessors[harness.createdProcessors.length - 1];
  assert.equal(processor2.disconnected, false, "Call 2 processor must be active");

  // NOW: Old Call 1's resume() finally resolves late!
  resolveOldResume?.();
  await harness.timers.flush();

  // VERIFY:
  // 1. Old Call 1's stream1 tracks were stopped
  assert.equal(stream1.tracks[0].stopped, true, "Old stream 1 tracks must be stopped");
  // 2. New Call 2's stream2 tracks were NOT stopped!
  assert.equal(stream2.tracks[0].stopped, false, "New Call 2 stream tracks must NOT be stopped by old late resume");
  // 3. New Call 2's processor was NOT disconnected!
  assert.equal(processor2.disconnected, false, "New Call 2 processor must NOT be disconnected by old late resume");
  // 4. Call 2 remains in-call and listening
  assert.equal(harness.getElem("main").classList.contains("in-call"), true);
  assert.equal(harness.getElem("status").textContent, "正在听你说");
});

test("phone PWA behavioral: socket close invalidates pending getUserMedia and wakeLock, preventing resource commit and closed send", async () => {
  let resolveUserMedia: ((stream: any) => void) | undefined;
  let resolveWakeLock: ((lock: any) => void) | undefined;
  let stream1TracksStopped = false;
  let lock1Released = false;
  let mediaCallCount = 0;

  const mockTrack = { stopped: false, stop() { this.stopped = true; stream1TracksStopped = true; } };
  const mockStream = {
    tracks: [mockTrack],
    getTracks: () => [mockTrack],
    getAudioTracks: () => [{ enabled: true, stop() { mockTrack.stop(); } }],
  };
  const mockLock = {
    released: false,
    release: async () => { mockLock.released = true; lock1Released = true; },
  };

  const harness = setupPwaHarness({
    initialRepoId: "inbox",
    customGetUserMedia: async () => {
      mediaCallCount++;
      if (mediaCallCount === 1) {
        return new Promise<any>((resolve) => { resolveUserMedia = resolve; });
      }
      return {
        tracks: [{ stop() {} }],
        getTracks: () => [{ stop() {} }],
        getAudioTracks: () => [{ enabled: true, stop() {} }],
      };
    },
    customWakeLock: async () => {
      return new Promise<any>((resolve) => { resolveWakeLock = resolve; });
    },
  });
  await harness.timers.flush();

  // Call initiates
  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();

  // getUserMedia is pending!
  assert.ok(resolveUserMedia);

  // Now socket 1 closes unexpectedly (e.g. network failure) while getUserMedia is still pending
  ws1.close(1006, "Connection dropped");
  await harness.timers.flush();

  // Now getUserMedia resolves AFTER socket 1 closed!
  resolveUserMedia?.(mockStream);
  await harness.timers.flush();

  // VERIFY:
  // 1. stream1 tracks were immediately stopped
  assert.equal(stream1TracksStopped, true, "Pending stream tracks must be stopped when resolving after socket close");
  // 2. ws1 did NOT send call:start after closing (MockWebSocket.send would throw InvalidStateError on closed socket!)
  assert.equal(ws1.sentMessages.length, 0, "No messages should be sent on closed socket");

  // Reconnect fires: ws2 connects
  await harness.timers.tick(1500);
  assert.equal(MockWebSocket.instances.length, 2);
  const ws2 = MockWebSocket.instances[1]!;
  ws2.open();
  await harness.timers.flush();
  assert.ok(resolveWakeLock);

  // While wakeLock is pending on ws2, ws2 closes
  ws2.close(1006, "Drop again");
  await harness.timers.flush();

  // Now wakeLock resolves after ws2 closed!
  resolveWakeLock?.(mockLock);
  await harness.timers.flush();

  // Lock must be released immediately and not retained
  assert.equal(lock1Released, true, "WakeLock resolving after socket close must be released immediately");
});

test("phone PWA behavioral: returning to foreground during reconnect backoff redials immediately", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();
  await harness.timers.tick(30_000);
  assert.equal(ws1.readyState, 3);
  assert.equal(MockWebSocket.instances.length, 1);

  harness.mockDocument.visibilityState = "visible";
  harness.mockDocument.dispatch("visibilitychange");
  await harness.timers.flush();

  assert.equal(MockWebSocket.instances.length, 2, "Foreground return must bypass the remaining backoff delay");
  const ws2 = MockWebSocket.instances[1]!;
  ws2.open();
  await harness.timers.flush();
  ws2.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));
  assert.equal(harness.getElem("main").dataset.state, "listening");
  assert.equal(harness.getElem("talk").disabled, false);
});

test("phone PWA behavioral: explicit hangup never resurrects on foreground visibility change or online", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  ws1.open();
  await harness.timers.flush();
  ws1.receiveMessage(JSON.stringify({ type: "call:status", state: "listening" }));

  // User explicitly hangs up
  harness.getElem("hang").onclick();
  await harness.timers.flush();
  assert.equal(harness.getElem("main").classList.contains("in-call"), false);
  assert.equal(harness.getElem("status").textContent, "准备呼叫");

  // Foreground and online events fire
  harness.mockDocument.visibilityState = "visible";
  harness.mockDocument.dispatch("visibilitychange");
  harness.mockWindow.dispatch("online");
  await harness.timers.flush();

  // No new socket must be spawned
  assert.equal(MockWebSocket.instances.length, 1, "Must never resurrect on foreground when explicitly hung up");
  assert.equal(harness.getElem("status").textContent, "准备呼叫");

  const previousSessionId = new URL(ws1.url).searchParams.get("callSessionId");
  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws2 = MockWebSocket.instances[1]!;
  assert.notEqual(new URL(ws2.url).searchParams.get("callSessionId"), previousSessionId, "A deliberate new call must not resume the hung-up session");
});

test("phone PWA behavioral: connecting socket is not duplicated by foreground or online events", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  // User initiates call -> socket is in CONNECTING (0)
  harness.getElem("call").onclick();
  await harness.timers.flush();
  assert.equal(MockWebSocket.instances.length, 1);
  const ws1 = MockWebSocket.instances[0]!;
  assert.equal(ws1.readyState, 0);

  // While CONNECTING, foreground and online fire simultaneously
  harness.mockDocument.visibilityState = "visible";
  harness.mockDocument.dispatch("visibilitychange");
  harness.mockWindow.dispatch("online");
  await harness.timers.flush();

  // Must NOT spawn a second socket!
  assert.equal(MockWebSocket.instances.length, 1, "Must not duplicate connection while already CONNECTING");
});

test("phone PWA behavioral: dial timeout with delayed close does not lose reconnection scheduling", async () => {
  const harness = setupPwaHarness({ initialRepoId: "inbox" });
  await harness.timers.flush();

  harness.getElem("call").onclick();
  await harness.timers.flush();
  const ws1 = MockWebSocket.instances[0]!;
  assert.equal(ws1.readyState, 0);

  // Enable delayed close event (CLOSING state before close event)
  ws1.delayCloseEvent = true;

  // Advance to dial timeout (15s)
  await harness.timers.tick(15_000);

  // ws1 is in CLOSING (2)
  assert.equal(ws1.readyState, 2);

  // Now close event fires from the network/browser
  ws1.triggerCloseEvent(1006, "Timeout handshake finished");
  await harness.timers.flush();
  assert.equal(ws1.readyState, 3);

  // Advance backoff delay (1500ms)
  await harness.timers.tick(1500);

  // Socket 2 must have connected!
  assert.equal(MockWebSocket.instances.length, 2, "Reconnection must not be lost when close event is delayed");
  const ws2 = MockWebSocket.instances[1]!;
  ws2.open();
  await harness.timers.flush();
  assert.ok(ws2.sentMessages.some((m) => typeof m === "string" && m.includes("call:start")));
});
