import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { deskTaskId, type TaskRunEvent } from "../shared/ipc.js";
import { PhoneBridgeService } from "./phone-bridge-service.js";

test("Phone Bridge authenticates a PWA call and carries speech through Manager Desk", async () => {
  const stateRoot = await mkdtemp(path.join(os.tmpdir(), "ctx-phone-bridge-"));
  const iconPath = path.join(stateRoot, "icon.png");
  await writeFile(iconPath, Buffer.from([137, 80, 78, 71]));
  const port = await unusedPort();
  let listener: ((event: TaskRunEvent) => void) | null = null;
  let managerMessage = "";
  const speech = {
    streamOpen: false,
    chunks: 0,
    async startStream() { this.streamOpen = true; },
    pushStreamChunk() { this.chunks++; },
    async endStream() { this.streamOpen = false; return { text: "现在项目怎么样", provider: "fake", model: "fake" }; },
    async cancelStream() { this.streamOpen = false; },
    async synthesize(text: string) { return { audio: new Uint8Array([1, 2, 3]), mimeType: "audio/wav" as const, provider: "fake", model: "fake", text }; },
  };
  const service = new PhoneBridgeService({
    stateRoot,
    iconPath,
    projectService: { listProjects: async () => [{ repoId: "repo_1", kind: "repo" }] } as never,
    runService: {
      subscribe(callback: (event: TaskRunEvent) => void) { listener = callback; return () => { listener = null; }; },
      async sendManagerDesk(input: { repoId: string; message: string }) {
        managerMessage = input.message;
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_1", agentId: "manager", kind: "text", sessionId: "session_1", text: "结论是进展正常。" });
        listener?.({ taskId: deskTaskId(input.repoId), runId: "run_1", agentId: "manager", kind: "idle", sessionId: "session_1" });
        return { id: "run_1" };
      },
    } as never,
    speechService: speech,
    host: "127.0.0.1",
  });

  await service.initialize();
  await service.update({ port, enabled: true });
  try {
    const page = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Manager 专线/);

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

    const messages = await runCall(`ws://127.0.0.1:${port}/ws/call?token=${encodeURIComponent(token)}`);
    assert.ok(messages.some((message) => message.type === "transcript:user" && message.text === "现在项目怎么样"));
    assert.ok(messages.some((message) => message.type === "transcript:agent" && message.textChunk === "结论是进展正常。"));
    assert.ok(messages.some((message) => message.type === "audio:chunk" && message.audio === "AQID"));
    assert.match(managerMessage, /只用自然口语/);
    assert.match(managerMessage, /CEO 说：现在项目怎么样/);
    assert.equal(speech.chunks, 1);
    await service.update({ resetPin: true });
    const revoked = await fetch(`http://127.0.0.1:${port}/api/session`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(revoked.status, 401);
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

function runCall(url: string): Promise<Array<Record<string, string>>> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const messages: Array<Record<string, string>> = [];
    const timer = setTimeout(() => { socket.close(); reject(new Error("Timed out waiting for phone response")); }, 3_000);
    socket.on("open", () => socket.send(JSON.stringify({ type: "call:start", repoId: "repo_1" })));
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString()) as Record<string, string>;
      messages.push(message);
      if (message.type === "call:status" && message.state === "listening" && !messages.some((item) => item.type === "transcript:user")) {
        socket.send(new Uint8Array([1, 0, 2, 0]));
        socket.send(JSON.stringify({ type: "audio:vad_end" }));
      }
      if (message.type === "audio:chunk") {
        clearTimeout(timer); socket.close(); resolve(messages);
      }
    });
    socket.on("error", reject);
  });
}
