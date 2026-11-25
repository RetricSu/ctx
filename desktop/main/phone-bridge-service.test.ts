import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { deskTaskId, type TaskRunEvent } from "../shared/ipc.js";
import { extractTextDelta, phoneLanUrls, PhoneBridgeService } from "./phone-bridge-service.js";

test("phone LAN addresses include private IPv4 adapters and exclude loopback, VPN and unsupported networks", () => {
  const ipv4 = (address: string, internal = false) => ({ address, internal, family: "IPv4" as const, netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null });
  const interfaces = {
    lo0: [ipv4("127.0.0.1", true)],
    en0: [ipv4("192.168.1.24"), { ...ipv4("fe80::1"), family: "IPv6" as const, scopeid: 1 }],
    en1: [ipv4("10.0.0.24"), ipv4("192.168.1.24")],
    en2: [ipv4("172.16.0.24"), ipv4("172.31.0.24")],
    utun4: [ipv4("10.9.0.1")],
    tailscale0: [ipv4("10.9.0.2")],
    tun0: [ipv4("192.168.4.1")],
    fake: [ipv4("198.18.0.1"), ipv4("169.254.1.1"), ipv4("172.32.0.1")],
  };
  assert.deepEqual(phoneLanUrls(4100, interfaces), [
    "http://10.0.0.24:4100", "http://172.16.0.24:4100", "http://172.31.0.24:4100", "http://192.168.1.24:4100",
  ]);
  assert.deepEqual(phoneLanUrls(4200, interfaces, "192.168.1.24"), ["http://192.168.1.24:4200"]);
  assert.deepEqual(phoneLanUrls(4100, interfaces, "127.0.0.1"), []);
  assert.deepEqual(phoneLanUrls(4100, {}), []);
});

test("Phone Bridge authenticates a PWA call and carries speech through Manager Desk", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  let listener: ((event: TaskRunEvent) => void) | null = null;
  const managerMessages: string[] = [];
  const managerRepoIds: string[] = [];
  let markRecognitionStarted!: () => void;
  const recognitionStarted = new Promise<void>((resolve) => { markRecognitionStarted = resolve; });
  const speech = {
    streamOpen: false,
    chunks: 0,
    turns: 0,
    synthesized: [] as string[],
    speakerIds: [] as Array<number | undefined>,
    languages: [] as string[],
    refineModes: [] as boolean[],
    prepared: 0,
    async prepareSynthesis() {
      this.prepared++;
      // The call can finish warming only if recognition starts independently.
      await recognitionStarted;
    },
    async startStream() { this.streamOpen = true; markRecognitionStarted(); },
    pushStreamChunk() { this.chunks++; },
    async endStream(options?: { refine?: boolean }) {
      this.streamOpen = false;
      this.refineModes.push(options?.refine !== false);
      this.turns++;
      return { text: this.turns === 1 ? "现在项目怎么样" : "KPI 那项是什么意思", provider: "fake", model: "fake" };
    },
    async cancelStream() { this.streamOpen = false; },
    async synthesizeStream(
      text: string,
      language: string | undefined,
      speakerId: number | undefined,
      options: { signal?: AbortSignal; onChunk(chunk: { pcm: Uint8Array; sampleRate: number; progress: number }): void },
    ) {
      this.synthesized.push(text);
      this.speakerIds.push(speakerId);
      this.languages.push(language ?? "");
      if (options.signal?.aborted) return;
      options.onChunk({ pcm: new Uint8Array([1, 0, 2, 0]), sampleRate: 24_000, progress: 0.5 });
      options.onChunk({ pcm: new Uint8Array([3, 0, 4, 0]), sampleRate: 24_000, progress: 1 });
    },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [
      { repoId: "inbox", kind: "inbox", name: "Inbox", branch: "main", repoRoot: "/private/inbox" },
      { repoId: "repo_1", kind: "repo", name: "Ctx", branch: "phone-project-picker", repoRoot: "/private/ctx" },
      { repoId: "repo_2", kind: "repo", name: "Voice", branch: null, repoRoot: "/private/voice" },
    ] } as never,
    runService: {
      subscribe(callback: (event: TaskRunEvent) => void) { listener = callback; return () => { listener = null; }; },
      async sendManagerDesk(input: { repoId: string; message: string }) {
        managerRepoIds.push(input.repoId);
        managerMessages.push(input.message);
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_1", agentId: "manager", kind: "tool", sessionId: "session_1", tool: "inspect_task", status: "running", title: "inspect_task", detail: null });
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_1", agentId: "manager", kind: "tool", sessionId: "session_1", tool: "inspect_task", status: "completed", title: "inspect_task", detail: null });
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_1", agentId: "manager", kind: "text", sessionId: "session_1", text: "Ready! The project is on track, with one item still needing confirmation." });
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_1", agentId: "manager", kind: "idle", sessionId: "session_1" });
        return { id: "run_1" };
      },
    } as never,
    speechService: speech,
    phoneSynthesis: {
      prepare: () => speech.prepareSynthesis(),
      synthesizeStream: (...args: Parameters<typeof speech.synthesizeStream>) => speech.synthesizeStream(...args),
    },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const page = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Manager 专线/);
    assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /id="project"/);

    const unauthorizedProjects = await fetch(`http://127.0.0.1:${port}/api/projects`);
    assert.equal(unauthorizedProjects.status, 401);

    const wrong = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: "000000" }),
    });
    assert.equal(wrong.status, service.status().pin === "000000" ? 200 : 401);

    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    assert.equal(auth.status, 200);
    const token = String((await auth.json() as { token: unknown }).token);
    const session = await fetch(`http://127.0.0.1:${port}/api/session`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(session.status, 200);
    const projects = await fetch(`http://127.0.0.1:${port}/api/projects`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(projects.status, 200);
    assert.deepEqual(await projects.json(), { projects: [
      { repoId: "inbox", name: "Inbox", branch: "main" },
      { repoId: "repo_1", name: "Ctx", branch: "phone-project-picker" },
      { repoId: "repo_2", name: "Voice", branch: null },
    ] });

    const messages = await runCall(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`, "repo_2");
    assert.ok(messages.some((message) => message.type === "call:status" && message.state === "tool" && message.detail === "inspect_task"));
    assert.ok(messages.some((message) => message.type === "transcript:user" && message.text === "现在项目怎么样"));
    assert.ok(messages.some((message) => message.type === "transcript:user" && message.text === "KPI 那项是什么意思"));
    assert.ok(messages.some((message) => message.type === "transcript:agent" && message.textChunk === "Ready!"));
    assert.equal(messages.filter((message) => message.type === "audio:pcm").length >= 4, true);
    assert.ok(messages.some((message) => message.type === "audio:start" && Number(message.sampleRate) === 24_000));
    const finalListening = messages.map((message) => message.type === "call:status" && message.state === "listening").lastIndexOf(true);
    const finalAudio = messages.map((message) => message.type === "audio:end").lastIndexOf(true);
    assert.ok(finalAudio >= 0 && finalListening > finalAudio, "the call becomes available only after the reply audio is complete");
    assert.equal(managerMessages.length, 2);
    assert.deepEqual(managerRepoIds, ["repo_2", "repo_2"]);
    assert.match(managerMessages[0]!, /Always reply in English/);
    assert.match(managerMessages[0]!, /transcript may mix Chinese and English/);
    assert.match(managerMessages[0]!, /The CEO said: 现在项目怎么样/);
    assert.equal(managerMessages[1], "The CEO said: KPI 那项是什么意思");
    assert.equal(speech.chunks, 2);
    assert.equal(speech.prepared, 1);
    assert.equal(speech.synthesized[0], "Ready!");
    assert.deepEqual(speech.refineModes, [true, true]);
    assert.equal(speech.languages.every((language) => language === "en"), true);
    assert.equal(speech.speakerIds.every((speakerId) => speakerId === undefined), true);
    await service.update({ resetPin: true });
    const revoked = await fetch(`http://127.0.0.1:${port}/api/session`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(revoked.status, 401);
  } finally {
    await service.stop();
  }
});

test("Phone Bridge lists the default inbox and lands a call without a project on it", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-inbox-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  const managerRepoIds: string[] = [];
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [
      { repoId: "inbox", kind: "inbox", name: "Inbox", branch: "main", repoRoot: "/private/inbox" },
      { repoId: "repo_1", kind: "repo", name: "Ctx", branch: "phone-project-picker", repoRoot: "/private/ctx" },
    ] } as never,
    runService: {
      subscribe() { return () => {}; },
      async sendManagerDesk(input: { repoId: string }) { managerRepoIds.push(input.repoId); return { id: "run_1" }; },
    } as never,
    speechService: {
      async startStream() {},
      pushStreamChunk() {},
      async endStream() { return { text: "现在项目怎么样", provider: "fake", model: "fake" }; },
      async cancelStream() {},
    },
    phoneSynthesis: { async prepare() {}, async synthesizeStream() {} },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);
    const projects = await fetch(`http://127.0.0.1:${port}/api/projects`, { headers: { authorization: `Bearer ${token}` } });
    assert.deepEqual(await projects.json(), { projects: [
      { repoId: "inbox", name: "Inbox", branch: "main" },
      { repoId: "repo_1", name: "Ctx", branch: "phone-project-picker" },
    ] });

    const url = `ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`;
    await runDialCall(url, { type: "call:start" });
    await waitForIdleCall(service);
    assert.deepEqual(managerRepoIds, ["inbox"], "a call without a project targets the default inbox");

    await runDialCall(url, { type: "call:start", repoId: "inbox" });
    await waitForIdleCall(service);
    assert.deepEqual(managerRepoIds, ["inbox", "inbox"], "the inbox stays callable when selected explicitly");

    const unavailable = await runDialCall(url, { type: "call:start", repoId: "repo_missing" });
    assert.ok(unavailable.some((message) => message.type === "call:error" && String(message.message).includes("no longer available")));
    assert.deepEqual(managerRepoIds, ["inbox", "inbox"], "an unknown project never reaches the Manager desk");
  } finally {
    await service.stop();
  }
});

test("Phone Bridge releases the live Manager desk on call:new_chat and opens a fresh conversation for the next send", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-new-chat-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  let listener: ((event: TaskRunEvent) => void) | null = null;
  const events: string[] = [];
  const managerMessages: string[] = [];
  const managerRunIds: Array<string | undefined> = [];
  const speech = {
    turns: 0,
    async startStream() {},
    pushStreamChunk() {},
    async endStream() {
      this.turns++;
      return { text: `turn ${this.turns} question`, provider: "fake", model: "fake" };
    },
    async cancelStream() {},
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [
      { repoId: "repo_1", kind: "repo", name: "Ctx", branch: "main", repoRoot: "/private/ctx" },
    ] } as never,
    runService: {
      subscribe(callback: (event: TaskRunEvent) => void) { listener = callback; return () => { listener = null; }; },
      async releaseManagerDesk(repoId: string) { events.push(`release:${repoId}`); return { id: "run_1" }; },
      async sendManagerDesk(input: { repoId: string; message: string; runId?: string }) {
        events.push(`send:${input.repoId}`);
        managerMessages.push(input.message);
        managerRunIds.push(input.runId);
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_1", agentId: "manager", kind: "text", sessionId: "session_1", text: "Reply." });
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_1", agentId: "manager", kind: "idle", sessionId: "session_1" });
        return { id: "run_1" };
      },
    } as never,
    speechService: speech,
    phoneSynthesis: {
      async prepare() {},
      async synthesizeStream(
        _text: string,
        _language: string | undefined,
        _speakerId: number | undefined,
        options: { signal?: AbortSignal; onChunk(chunk: { pcm: Uint8Array; sampleRate: number; progress: number }): void },
      ) {
        if (options.signal?.aborted) return;
        options.onChunk({ pcm: new Uint8Array([1, 0]), sampleRate: 24_000, progress: 1 });
      },
    },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);
    const messages = await runNewChatCall(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`, "repo_1");
    assert.ok(messages.some((message) => message.type === "call:new_chat" && message.ok === true), "the bridge confirms the new-chat request");
    assert.deepEqual(events, ["send:repo_1", "release:repo_1", "send:repo_1", "send:repo_1"], "release lands between the pre-reset send and the fresh send");
    assert.equal(managerMessages.length, 3);
    assert.deepEqual(managerRunIds, [undefined, undefined, "run_1"], "new-chat drops the old run binding before the fresh send");
    assert.match(managerMessages[0]!, /Always reply in English/);
    assert.match(managerMessages[1]!, /Always reply in English/, "the fresh conversation receives the phone persona again");
    assert.equal(managerMessages[2], "The CEO said: turn 3 question", "follow-up turns reuse the fresh conversation without the persona");
  } finally {
    await service.stop();
  }
});

test("Phone Bridge acquires power blocker when listening and releases it on stop or disable", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-power-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  let acquired = 0;
  let released = 0;
  const powerBlocker = {
    acquire() { acquired++; },
    release() { released++; },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [] } as never,
    runService: {
      subscribe() { return () => {}; },
      async sendManagerDesk() { return { id: "run_1" }; },
    } as never,
    speechService: {
      async startStream() {},
      pushStreamChunk() {},
      async endStream() { return { text: "", provider: "fake", model: "fake" }; },
      async cancelStream() {},
    },
    phoneSynthesis: {
      async prepare() {},
      async synthesizeStream() {},
    },
    powerBlocker,
    host: "127.0.0.1",
  });

  await service.initialize();
  assert.equal(acquired, 0);
  assert.equal(released, 0);

  await service.update({ port, enabled: true });
  assert.equal(acquired, 1);
  assert.equal(released, 0);

  await service.update({ enabled: false });
  assert.equal(acquired, 1);
  assert.equal(released, 1);

  await service.update({ enabled: true });
  assert.equal(acquired, 2);
  assert.equal(released, 1);

  await service.stop();
  assert.equal(acquired, 2);
  assert.equal(released, 2);
});

test("extractTextDelta extracts incremental deltas from cumulative and delta events", () => {
  const state = { lastRecordId: null, lastRecordText: "" };
  assert.equal(extractTextDelta({ kind: "text", text: "Done. ", recordId: "rec1", delta: "Done. " }, state), "Done. ");
  assert.equal(extractTextDelta({ kind: "text", text: "Done. The tests passed.", recordId: "rec1", delta: "The tests passed." }, state), "The tests passed.");

  const state2 = { lastRecordId: null, lastRecordText: "" };
  assert.equal(extractTextDelta({ kind: "text", text: "Done. ", recordId: "rec1" }, state2), "Done. ");
  assert.equal(extractTextDelta({ kind: "text", text: "Done. The tests passed.", recordId: "rec1" }, state2), "The tests passed.");

  // New recordId after a tool call
  assert.equal(extractTextDelta({ kind: "text", text: "Next answer.", recordId: "rec2" }, state2), "Next answer.");
  assert.equal(extractTextDelta({ kind: "text", text: "Next answer. Everything looks clean.", recordId: "rec2" }, state2), " Everything looks clean.");

  // Without recordId, cumulative text
  const state3 = { lastRecordId: null, lastRecordText: "" };
  assert.equal(extractTextDelta({ kind: "text", text: "Done. " }, state3), "Done. ");
  assert.equal(extractTextDelta({ kind: "text", text: "Done. All good." }, state3), "All good.");
});

test("Phone Bridge streams cumulative text events without duplicating text or repeating initial words", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-stream-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  let listener: ((event: TaskRunEvent) => void) | null = null;
  const synthesized: string[] = [];
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [
      { repoId: "repo_stream", kind: "repo", name: "Stream", branch: "main", repoRoot: "/private/stream" },
    ] } as never,
    runService: {
      subscribe(callback: (event: TaskRunEvent) => void) { listener = callback; return () => { listener = null; }; },
      async sendManagerDesk(input: { repoId: string; message: string }) {
        // Stream cumulative text events as RunEventStore produces them
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_stream", agentId: "manager", kind: "text", sessionId: "session_1", recordId: "rec_1", text: "Done. ", delta: "Done. " });
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_stream", agentId: "manager", kind: "text", sessionId: "session_1", recordId: "rec_1", text: "Done. I have reviewed all changes, ", delta: "I have reviewed all changes, " });
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_stream", agentId: "manager", kind: "text", sessionId: "session_1", recordId: "rec_1", text: "Done. I have reviewed all changes, and tests are passing.", delta: "and tests are passing." });
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_stream", agentId: "manager", kind: "idle", sessionId: "session_1" });
        return { id: "run_stream" };
      },
    } as never,
    speechService: {
      async startStream() {},
      pushStreamChunk() {},
      async endStream() { return { text: "What is the status?", provider: "fake", model: "fake" }; },
      async cancelStream() {},
    },
    phoneSynthesis: {
      async prepare() {},
      async synthesizeStream(text: string, _lang, _speaker, options) {
        synthesized.push(text);
        options.onChunk({ pcm: new Uint8Array([1, 0]), sampleRate: 24_000, progress: 1 });
      },
    },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);

    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    const agentChunks: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { socket.close(); reject(new Error("Timeout")); }, 3000);
      socket.on("open", () => socket.send(JSON.stringify({ type: "call:start", repoId: "repo_stream" })));
      socket.on("message", (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString()) as { type: string; textChunk?: string; state?: string };
        if (msg.type === "transcript:agent" && msg.textChunk) agentChunks.push(msg.textChunk);
        if (msg.type === "call:status" && msg.state === "listening") {
          if (agentChunks.length === 0) {
            socket.send(JSON.stringify({ type: "audio:turn_start" }));
            socket.send(new Uint8Array([1, 0, 2, 0]));
            socket.send(JSON.stringify({ type: "audio:turn_end" }));
          } else {
            clearTimeout(timer);
            socket.close();
            resolve();
          }
        }
      });
      socket.on("error", reject);
    });

    const fullTranscript = agentChunks.join(" ");
    // Verify no repeated "Done" or duplicated phrases
    assert.doesNotMatch(fullTranscript, /Done.*Done/i, `Transcript should not contain duplicated Done: ${fullTranscript}`);
    assert.equal(fullTranscript.startsWith("Done."), true, `Transcript should start cleanly with Done: ${fullTranscript}`);
    for (const chunk of synthesized) {
      assert.doesNotMatch(chunk, /Done.*Done/i, `Synthesized chunk should not contain duplicated Done: ${chunk}`);
    }
  } finally {
    await service.stop();
  }
});

test("Phone Bridge preserves exclusivity for healthy active call and rejects second connection with 409", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  const speech = {
    streamOpen: false,
    async startStream() { this.streamOpen = true; },
    pushStreamChunk() {},
    async endStream() { this.streamOpen = false; return { text: "hello", provider: "fake", model: "fake" }; },
    async cancelStream() { this.streamOpen = false; },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [{ repoId: "repo_1", kind: "repo", name: "Ctx", branch: "main", repoRoot: "/private/ctx" }] } as never,
    runService: {
      subscribe() { return () => {}; },
      async sendManagerDesk() { return { id: "run_1" }; },
      async releaseManagerDesk() { return { id: "run_1" }; },
    } as never,
    speechService: speech,
    phoneSynthesis: { async prepare() {}, async synthesizeStream() {} },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);

    // First call connects
    const socket1 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      socket1.once("open", () => {
        socket1.send(JSON.stringify({ type: "call:start", repoId: "repo_1" }));
      });
      socket1.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
      });
      socket1.once("error", reject);
    });

    assert.equal(service.status().activeCall, true, "First call should be active");

    // Second call attempts to connect while first call is healthy -> Expect 409
    const secondCallResult = await new Promise<{ status?: number | undefined; error?: Error | undefined }>((resolve) => {
      const socket2 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
      socket2.on("unexpected-response", (_req, res) => {
        resolve({ status: res.statusCode });
      });
      socket2.on("error", (err) => {
        resolve({ error: err });
      });
      socket2.on("open", () => {
        socket2.close();
        resolve({ status: 200 });
      });
    });

    assert.equal(secondCallResult.status, 409, "Second connection must be rejected with 409 Conflict");
    assert.equal(socket1.readyState, WebSocket.OPEN, "First call must remain OPEN and unaffected");

    socket1.close();
  } finally {
    await service.stop();
  }
});

test("Phone Bridge restores the exact Manager run and revokes offline snapshots on PIN reset", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  let streamOpen = false;
  let turnCount = 0;
  let liveRunId = "run_phone";
  const listeners = new Set<(event: TaskRunEvent) => void>();
  const managerInputs: Array<{ message: string; runId?: string }> = [];
  const speech = {
    async startStream() { streamOpen = true; },
    pushStreamChunk() { assert.equal(streamOpen, true); },
    async endStream() { streamOpen = false; turnCount++; return { text: `question-${turnCount}`, provider: "fake", model: "fake" }; },
    async cancelStream() { streamOpen = false; },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [{ repoId: "repo_1", kind: "repo", name: "Ctx", branch: "main", repoRoot: "/private/ctx" }] } as never,
    runService: {
      subscribe(listener: (event: TaskRunEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
      async sendManagerDesk(input: { message: string; runId?: string }) {
        managerInputs.push(input);
        liveRunId = input.runId ?? liveRunId;
        return { id: liveRunId };
      },
      async releaseManagerDesk() { return { id: "released" }; },
    } as never,
    speechService: speech,
    phoneSynthesis: { async prepare() {}, async synthesizeStream() {} },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const authenticate = async () => {
      const response = await fetch(`http://127.0.0.1:${port}/api/auth`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
      });
      return String((await response.json() as { token: unknown }).token);
    };
    const callSessionId = "call-session-0001";
    const openCall = (token: string) => new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}&callSessionId=${callSessionId}`);
      socket.on("open", () => socket.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
      socket.on("message", (data) => {
        const message = JSON.parse(data.toString()) as { type?: string; state?: string };
        if (message.type === "call:status" && message.state === "listening") resolve(socket);
      });
      socket.once("error", reject);
    });
    const sendTurn = (socket: WebSocket) => {
      socket.send(JSON.stringify({ type: "audio:turn_start" }));
      socket.send(new Uint8Array([1, 0, 2, 0]));
      socket.send(JSON.stringify({ type: "audio:turn_end" }));
    };
    const waitForManagerInputs = async (count: number) => {
      for (let attempt = 0; attempt < 100 && managerInputs.length < count; attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(managerInputs.length, count);
    };

    const socket1 = await openCall(await authenticate());
    sendTurn(socket1);
    await waitForManagerInputs(1);
    assert.equal(socket1.readyState, WebSocket.OPEN);

    // Another Desk conversation becoming live must not capture this phone's
    // next turn. The same call also takes over its old socket immediately.
    liveRunId = "run_other";
    const socket2 = await openCall(await authenticate());
    assert.equal(socket2.readyState, WebSocket.OPEN);
    assert.notEqual(socket1.readyState, WebSocket.OPEN);
    sendTurn(socket2);
    await waitForManagerInputs(2);
    assert.equal(managerInputs[1]!.runId, "run_phone");
    assert.match(managerInputs[0]!.message, /You are giving the CEO a spoken project update/);
    assert.equal(managerInputs[1]!.message, "The CEO said: question-2");

    const agentChunks: string[] = [];
    socket2.on("message", (data) => {
      const message = JSON.parse(data.toString()) as { type?: string; textChunk?: string };
      if (message.type === "transcript:agent") agentChunks.push(String(message.textChunk));
    });
    for (const [runId, text] of [["run_other", "Wrong conversation."], ["run_phone", "Right conversation."]] as const) {
      const identity = { taskId: deskTaskId("repo_1"), runId, sessionId: `session_${runId}` };
      for (const listener of listeners) listener({ ...identity, kind: "text", text });
      for (const listener of listeners) listener({ ...identity, kind: "idle" });
    }
    for (let attempt = 0; attempt < 100 && agentChunks.length === 0; attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(agentChunks, ["Right conversation."]);

    socket2.close();
    await waitForIdleCall(service);
    await service.update({ resetPin: true });
    liveRunId = "run_other";
    const socket3 = await openCall(await authenticate());
    sendTurn(socket3);
    await waitForManagerInputs(3);
    assert.equal(managerInputs[2]!.runId, undefined, "PIN rotation must discard the offline run binding");
    assert.match(managerInputs[2]!.message, /You are giving the CEO a spoken project update/, "The revoked session starts a fresh phone context");
    socket3.close();
  } finally {
    await service.stop();
  }
});

test("Phone Bridge detects dead ghost socket on heartbeat timeout, terminates it, and allows new connection to listen and stream audio", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();

  let streamActive = false;
  let audioChunksPushed = 0;
  const speech = {
    get streamOpen() { return streamActive; },
    async startStream() {
      if (streamActive) throw new Error("A speech stream is already active.");
      streamActive = true;
    },
    pushStreamChunk(_chunk: Uint8Array) {
      if (!streamActive) throw new Error("No active speech stream for chunk.");
      audioChunksPushed++;
    },
    async endStream() {
      if (!streamActive) throw new Error("No active speech stream to finish.");
      streamActive = false;
      return { text: "reconnected speech input", provider: "fake", model: "fake" };
    },
    async cancelStream() {
      streamActive = false;
    },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [{ repoId: "repo_1", kind: "repo", name: "Ctx", branch: "main", repoRoot: "/private/ctx" }] } as never,
    runService: {
      subscribe() { return () => {}; },
      async sendManagerDesk() { return { id: "run_1" }; },
      async releaseManagerDesk() { return { id: "run_1" }; },
    } as never,
    speechService: speech,
    phoneSynthesis: { async prepare() {}, async synthesizeStream() {} },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);

    // First call connects
    const socket1 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      socket1.once("open", () => socket1.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
      socket1.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
      });
      socket1.once("error", reject);
    });

    assert.equal(service.status().activeCall, true);
    assert.equal(speech.streamOpen, true, "Socket 1 has open speech stream");

    // Simulate ghost socket: heartbeat last seen > 30s ago
    (service as unknown as { activeSocketLastSeen: number }).activeSocketLastSeen = Date.now() - 35_000;

    // Second call connects: since socket1 is dead, upgrade should terminate socket1 and accept socket2
    const socket2 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      socket2.once("open", () => socket2.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
      socket2.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
      });
      socket2.once("error", reject);
    });

    assert.equal(service.status().activeCall, true, "New call must be active");
    assert.equal(socket2.readyState, WebSocket.OPEN, "Second socket must be connected");
    assert.equal(speech.streamOpen, true, "Socket 2 has acquired speech stream");

    // Verify Socket 2 turn can be started, audio pushed, and finalized without error
    const turnResult = new Promise<string>((resolve, reject) => {
      socket2.on("message", (data) => {
        if (typeof data === "string" || Buffer.isBuffer(data)) {
          try {
            const msg = JSON.parse(data.toString()) as { type?: string; text?: string };
            if (msg.type === "transcript:user" && msg.text) resolve(msg.text);
          } catch {}
        }
      });
      socket2.once("error", reject);
    });

    socket2.send(JSON.stringify({ type: "audio:turn_start" }));
    socket2.send(new Uint8Array([1, 0, 2, 0]));
    socket2.send(JSON.stringify({ type: "audio:turn_end" }));

    const recognizedText = await turnResult;
    assert.equal(recognizedText, "reconnected speech input");
    assert.ok(audioChunksPushed > 0, "Socket 2 successfully pushed audio chunk to speech stream");

    socket2.close();
  } finally {
    await service.stop();
  }
});

test("Phone Bridge checkHeartbeats terminates stale ghost socket and releases active call", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();

  let streaming = false;
  const speech = {
    get streamOpen() { return streaming; },
    async startStream() {
      if (streaming) throw new Error("A speech stream is already active.");
      streaming = true;
    },
    pushStreamChunk() {},
    async endStream() { streaming = false; return { text: "done", provider: "fake", model: "fake" }; },
    async cancelStream() { streaming = false; },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [{ repoId: "repo_1", kind: "repo", name: "Ctx", branch: "main", repoRoot: "/private/ctx" }] } as never,
    runService: {
      subscribe() { return () => {}; },
      async sendManagerDesk() { return { id: "run_1" }; },
      async releaseManagerDesk() { return { id: "run_1" }; },
    } as never,
    speechService: speech,
    phoneSynthesis: { async prepare() {}, async synthesizeStream() {} },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);

    const socket1 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      socket1.once("open", () => socket1.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
      socket1.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
      });
      socket1.once("error", reject);
    });

    assert.equal(service.status().activeCall, true);
    assert.equal(speech.streamOpen, true);

    // Make socket 1 stale (> 30s)
    (service as unknown as { activeSocketLastSeen: number }).activeSocketLastSeen = Date.now() - 35_000;

    // Trigger checkHeartbeats directly
    (service as unknown as { checkHeartbeats(): void }).checkHeartbeats();

    // Verify socket 1 is terminated and activeCall released
    assert.equal(service.status().activeCall, false);

    // Subsequent call can connect cleanly and reach listening
    const socket2 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      socket2.once("open", () => socket2.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
      socket2.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
      });
      socket2.once("error", reject);
    });

    assert.equal(service.status().activeCall, true);
    assert.equal(speech.streamOpen, true);
    socket2.close();
  } finally {
    await service.stop();
  }
});

test("Phone Bridge prevents stale socket close from cancelling new socket's speech stream", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  let cancelStreamCalls = 0;
  const speech = {
    streamOpen: false,
    async startStream() { this.streamOpen = true; },
    pushStreamChunk() {},
    async endStream() { this.streamOpen = false; return { text: "hello", provider: "fake", model: "fake" }; },
    async cancelStream() {
      cancelStreamCalls++;
      this.streamOpen = false;
    },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [{ repoId: "repo_1", kind: "repo", name: "Ctx", branch: "main", repoRoot: "/private/ctx" }] } as never,
    runService: {
      subscribe() { return () => {}; },
      async sendManagerDesk() { return { id: "run_1" }; },
      async releaseManagerDesk() { return { id: "run_1" }; },
    } as never,
    speechService: speech,
    phoneSynthesis: { async prepare() {}, async synthesizeStream() {} },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);

    // Connect socket 1
    const socket1 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      socket1.once("open", () => socket1.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
      socket1.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
      });
      socket1.once("error", reject);
    });

    assert.equal(speech.streamOpen, true);

    // Simulate socket 1 becoming dead, then socket 2 connecting
    (service as unknown as { activeSocketLastSeen: number }).activeSocketLastSeen = Date.now() - 35_000;

    const socket2 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      socket2.once("open", () => socket2.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
      socket2.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
      });
      socket2.once("error", reject);
    });

    assert.equal(speech.streamOpen, true, "Socket 2 has opened stream");
    const cancelsBeforeSocket1Close = cancelStreamCalls;

    // Now trigger socket1 close manually to simulate late close event
    socket1.close();
    await new Promise((resolve) => setTimeout(resolve, 50));

    // cancelStreamCalls must NOT have incremented, because activeCallId is now socket 2's callId!
    assert.equal(cancelStreamCalls, cancelsBeforeSocket1Close, "Socket 1 close must not cancel socket 2's speech stream");
    assert.equal(speech.streamOpen, true, "Speech stream remains open for socket 2");

    socket2.close();
  } finally {
    await service.stop();
  }
});

test("Phone Bridge serializes speech operations so a pending startStream during reconnect cleans up and does not throw already active", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();

  let streamingState = false;
  let deferredStartResolve: (() => void) | null = null;
  const speech = {
    get streamOpen() { return streamingState; },
    async startStream() {
      if (streamingState) throw new Error("A speech stream is already active.");
      if (deferredStartResolve) {
        await new Promise<void>((resolve) => { deferredStartResolve = resolve; });
      }
      streamingState = true;
    },
    pushStreamChunk() {},
    async endStream() {
      if (!streamingState) throw new Error("No active speech stream to finish.");
      streamingState = false;
      return { text: "hello", provider: "fake", model: "fake" };
    },
    async cancelStream() {
      streamingState = false;
    },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [{ repoId: "repo_1", kind: "repo", name: "Ctx", branch: "main", repoRoot: "/private/ctx" }] } as never,
    runService: {
      subscribe() { return () => {}; },
      async sendManagerDesk() { return { id: "run_1" }; },
      async releaseManagerDesk() { return { id: "run_1" }; },
    } as never,
    speechService: speech,
    phoneSynthesis: { async prepare() {}, async synthesizeStream() {} },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);

    // Make socket 1's startStream hang pending
    deferredStartResolve = () => {};

    const socket1 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve) => socket1.once("open", resolve));
    socket1.send(JSON.stringify({ type: "call:start", repoId: "repo_1" }));

    // Wait until socket 1 is waiting on startStream
    await new Promise((r) => setTimeout(r, 20));

    // While socket 1's startStream is pending, socket 1 disconnects (e.g. network dropped)
    socket1.close();
    await new Promise((r) => setTimeout(r, 20));

    // Socket 2 arrives (reconnect)
    const socket2 = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve) => socket2.once("open", resolve));

    // Now resolve socket 1's hanging startStream, and socket 2 calls startStream
    const resolver = deferredStartResolve;
    deferredStartResolve = null; // socket 2 should resolve immediately
    resolver?.();

    // Socket 2 sends call:start
    const socket2Ready = new Promise<void>((resolve, reject) => {
      socket2.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
        if (msg.type === "call:error") reject(new Error(msg.state));
      });
      socket2.once("error", reject);
    });
    socket2.send(JSON.stringify({ type: "call:start", repoId: "repo_1" }));

    await socket2Ready;
    assert.equal(speech.streamOpen, true, "Socket 2 successfully opened stream without already active error");

    socket2.close();
  } finally {
    await service.stop();
  }
});

test("Phone Bridge drops in-flight turn if socket disconnects during pending endStream, not calling sendManagerDesk", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();

  let managerDeskCalls = 0;
  let deferredEnd = false;
  let resolveEnd: ((val: { text: string; provider: string; model: string }) => void) | undefined;
  const speech = {
    streaming: false,
    async startStream() { this.streaming = true; },
    pushStreamChunk() {},
    async endStream() {
      this.streaming = false;
      if (deferredEnd) {
        return await new Promise<{ text: string; provider: string; model: string }>((resolve) => {
          resolveEnd = resolve;
        });
      }
      return { text: "immediate", provider: "fake", model: "fake" };
    },
    async cancelStream() { this.streaming = false; },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [{ repoId: "repo_1", kind: "repo", name: "Ctx", branch: "main", repoRoot: "/private/ctx" }] } as never,
    runService: {
      subscribe() { return () => {}; },
      async sendManagerDesk() { managerDeskCalls++; return { id: "run_1" }; },
      async releaseManagerDesk() { return { id: "run_1" }; },
    } as never,
    speechService: speech,
    phoneSynthesis: { async prepare() {}, async synthesizeStream() {} },
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const auth = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: service.status().pin }),
    });
    const token = String((await auth.json() as { token: unknown }).token);

    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => socket.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
      socket.on("message", (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; state?: string };
        if (msg.type === "call:status" && msg.state === "listening") resolve();
      });
      socket.once("error", reject);
    });

    // Setup deferred endStream
    deferredEnd = true;

    // Send audio turn_end
    socket.send(JSON.stringify({ type: "audio:turn_end" }));
    await new Promise((r) => setTimeout(r, 20));

    // While endStream is pending, socket closes
    socket.close();
    await new Promise((r) => setTimeout(r, 20));

    // Now resolve endStream
    resolveEnd?.({ text: "CEO message that should be dropped", provider: "fake", model: "fake" });
    await new Promise((r) => setTimeout(r, 50));

    assert.equal(managerDeskCalls, 0, "sendManagerDesk must NOT be called for a socket that closed during endStream");
  } finally {
    await service.stop();
  }
});

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function runDialCall(url: string, start: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    const timer = setTimeout(() => { socket.close(); reject(new Error("Timed out waiting for phone dial flow")); }, 3_000);
    socket.on("open", () => socket.send(JSON.stringify(start)));
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      const message = JSON.parse(data.toString()) as Record<string, unknown>;
      messages.push(message);
      if (message.type === "call:status" && message.state === "listening") socket.send(JSON.stringify({ type: "audio:turn_end" }));
      if (message.type === "call:status" && message.state === "thinking") socket.close();
      if (message.type === "call:error") socket.close();
    });
    socket.on("close", () => { clearTimeout(timer); resolve(messages); });
    socket.on("error", reject);
  });
}

async function waitForIdleCall(service: PhoneBridgeService): Promise<void> {
  for (let attempt = 0; attempt < 50 && service.status().activeCall; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(service.status().activeCall, false, "the previous call released the single live socket");
}

function runNewChatCall(url: string, repoId: string): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    let stage: "turn1" | "await-reply1" | "await-confirm" | "await-reply2" | "await-reply3" | "done" = "turn1";
    const sendTurn = () => {
      socket.send(JSON.stringify({ type: "audio:turn_start" }));
      socket.send(new Uint8Array([1, 0, 2, 0]));
      socket.send(JSON.stringify({ type: "audio:turn_end" }));
    };
    const replies = () => messages.filter((message) => message.type === "transcript:agent").length;
    const timer = setTimeout(() => { socket.close(); reject(new Error("Timed out waiting for phone new-chat flow")); }, 5_000);
    socket.on("open", () => socket.send(JSON.stringify({ type: "call:start", repoId })));
    socket.on("message", (data, isBinary) => {
      if (isBinary) { messages.push({ type: "audio:pcm" }); return; }
      const message = JSON.parse(data.toString()) as Record<string, unknown>;
      messages.push(message);
      if (message.type === "call:status" && message.state === "listening") {
        if (stage === "turn1") { stage = "await-reply1"; sendTurn(); }
        else if (stage === "await-reply1" && replies() >= 1) { stage = "await-confirm"; socket.send(JSON.stringify({ type: "call:new_chat" })); }
        else if (stage === "await-reply2" && replies() >= 2) { stage = "await-reply3"; sendTurn(); }
        else if (stage === "await-reply3" && replies() >= 3) { stage = "done"; clearTimeout(timer); socket.close(); resolve(messages); }
      }
      if (message.type === "call:new_chat" && message.ok === true && stage === "await-confirm") { stage = "await-reply2"; sendTurn(); }
    });
    socket.on("error", reject);
  });
}

function runCall(url: string, repoId: string): Promise<Array<Record<string, string>>> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const messages: Array<Record<string, string>> = [];
    let firstTurnSent = false;
    let secondTurnSent = false;
    const timer = setTimeout(() => { socket.close(); reject(new Error("Timed out waiting for phone response")); }, 3_000);
    socket.on("open", () => socket.send(JSON.stringify({ type: "call:start", repoId })));
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        messages.push({ type: "audio:pcm", audio: Buffer.from(data as Buffer).toString("hex") });
        if (!secondTurnSent) {
          secondTurnSent = true;
          socket.send(JSON.stringify({ type: "call:interrupt" }));
          setTimeout(() => {
            socket.send(new Uint8Array([3, 0, 4, 0]));
            socket.send(JSON.stringify({ type: "audio:vad_end" }));
          }, 10);
        }
        return;
      }
      const message = JSON.parse(data.toString()) as Record<string, string>;
      messages.push(message);
      if (message.type === "call:status" && message.state === "listening" && !firstTurnSent) {
        firstTurnSent = true;
        socket.send(JSON.stringify({ type: "audio:turn_start" }));
        socket.send(new Uint8Array([1, 0, 2, 0]));
        socket.send(JSON.stringify({ type: "audio:turn_end" }));
      } else if (message.type === "call:status" && message.state === "listening"
        && messages.some((item) => item.type === "transcript:user" && item.text === "KPI 那项是什么意思")
        && messages.some((item) => item.type === "audio:end")) {
        clearTimeout(timer); socket.close(); resolve(messages);
      }
    });
    socket.on("error", reject);
  });
}
