import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { networkInterfaces } from "node:os";
import { WebSocket, WebSocketServer } from "ws";
import { deskTaskId, type TaskRunEvent } from "../shared/ipc.js";
import type { ProjectService } from "./project-service.js";
import type { TaskRunService } from "./run-service.js";
import type { LocalSpeechService, SpeechSynthesisStreamOptions } from "./speech-service.js";
import { PHONE_PWA_HTML, PHONE_PWA_MANIFEST, PHONE_PWA_SERVICE_WORKER } from "./phone-pwa.js";
import { PhoneTunnelService, type PhoneTunnelStatus } from "./phone-tunnel-service.js";

const DEFAULT_PORT = 4100;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const HEARTBEAT_INTERVAL_MS = 10_000;
const HEARTBEAT_TIMEOUT_MS = 30_000;
const PHONE_PERSONA = `You are giving the CEO a spoken project update over a phone call. Always reply in English. Sound like a real person: lead with the conclusion or exception without announcing that you are doing so, and never use Markdown, lists, code, or formatting. Use one or two complete, natural sentences under 45 words. If a decision is needed, end with one short question. The transcript may mix Chinese and English; if a term is unclear, ask one brief clarifying question instead of guessing.`;
const FIRST_SPEECH_CHUNK_MIN_LENGTH = 10;
const FIRST_SPEECH_CHUNK_MAX_LENGTH = 32;
const FOLLOWUP_SPEECH_CHUNK_MIN_LENGTH = 24;
const FOLLOWUP_SPEECH_CHUNK_MAX_LENGTH = 64;

export interface PhoneBridgeStatus {
  enabled: boolean;
  listening: boolean;
  port: number;
  localUrl: string;
  lanUrls: string[];
  pin: string;
  activeCall: boolean;
  error: string | null;
  tunnel: PhoneTunnelStatus;
}

export interface UpdatePhoneBridgeInput {
  enabled?: boolean;
  port?: number;
  resetPin?: boolean;
}

export interface PhonePowerBlocker {
  acquire: () => void;
  release: () => void;
}

export interface PhoneBridgeServiceOptions {
  stateRoot: string;
  iconPath: string;
  projectService: Pick<ProjectService, "listProjects">;
  runService: Pick<TaskRunService, "sendManagerDesk" | "subscribe" | "releaseManagerDesk">;
  speechService: Pick<LocalSpeechService, "startStream" | "pushStreamChunk" | "endStream" | "cancelStream">;
  phoneSynthesis: {
    prepare?(): Promise<void>;
    synthesizeStream(
      text: string,
      language: string | undefined,
      speakerId: number | undefined,
      options: SpeechSynthesisStreamOptions,
    ): Promise<void>;
  };
  tunnelService?: PhoneTunnelService;
  host?: string;
  powerBlocker?: PhonePowerBlocker;
}

interface PersistedPhoneBridgeConfig { enabled: boolean; port: number; pin: string }
interface FailureWindow { count: number; firstAt: number; lockedUntil: number }
interface ResumablePhoneCall { id: string; repoId: string; managerRunId: string | null; phonePersonaSent: boolean }

export class PhoneBridgeService {
  private config: PersistedPhoneBridgeConfig = { enabled: false, port: DEFAULT_PORT, pin: createPin() };
  private secret = randomBytes(32);
  private readonly failures = new Map<string, FailureWindow>();
  private server: Server | null = null;
  private socketServer: WebSocketServer | null = null;
  private activeSocket: WebSocket | null = null;
  private activeSocketLastSeen = 0;
  private activeCallId = 0;
  private activeCallSessionId = "";
  private resumableCall: ResumablePhoneCall | null = null;
  private currentStreamCallId: number | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private speechQueue: Promise<void> = Promise.resolve();
  private error: string | null = null;
  private readonly tunnel: PhoneTunnelService;
  private readonly listeners = new Set<(status: PhoneBridgeStatus) => void>();

  constructor(private readonly options: PhoneBridgeServiceOptions) {
    this.tunnel = options.tunnelService ?? new PhoneTunnelService();
    this.tunnel.subscribe(() => this.emit());
  }

  async initialize(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.configPath, "utf8")) as Partial<PersistedPhoneBridgeConfig>;
      this.config = normalizeConfig(parsed);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.error = errorMessage(error);
      await this.persist();
    }
    await this.tunnel.inspect();
    if (this.config.enabled) await this.start().catch((error) => { this.error = errorMessage(error); });
  }

  status(): PhoneBridgeStatus {
    return {
      enabled: this.config.enabled,
      listening: Boolean(this.server?.listening),
      port: this.config.port,
      localUrl: `http://127.0.0.1:${this.config.port}`,
      lanUrls: this.server?.listening ? phoneLanUrls(this.config.port, networkInterfaces(), this.options.host) : [],
      pin: this.config.pin,
      activeCall: this.activeSocket?.readyState === WebSocket.OPEN,
      error: this.error,
      tunnel: this.tunnel.status(),
    };
  }

  subscribe(listener: (status: PhoneBridgeStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async update(input: UpdatePhoneBridgeInput): Promise<PhoneBridgeStatus> {
    const next = { ...this.config };
    if (input.enabled !== undefined) next.enabled = input.enabled;
    if (input.port !== undefined) next.port = validPort(input.port);
    if (input.resetPin) {
      next.pin = createPin();
      this.secret = randomBytes(32);
      this.activeCallSessionId = "";
      this.resumableCall = null;
      if (this.activeSocket) {
        const stale = this.activeSocket;
        const staleCallId = this.activeCallId;
        this.activeSocket = null;
        this.activeCallSessionId = "";
        this.cleanupCallSpeech(staleCallId);
        try { stale.close(4001, "Phone PIN reset"); } catch {}
      }
    }
    const needsRestart = next.port !== this.config.port && Boolean(this.server);
    this.config = next;
    await this.persist();
    try {
      if (!next.enabled) await this.stop();
      else if (needsRestart) { await this.stop(); await this.start(); }
      else if (!this.server) await this.start();
      this.error = null;
    } catch (error) {
      this.error = errorMessage(error);
    }
    return this.emit();
  }

  async startTunnel(): Promise<PhoneBridgeStatus> {
    if (!this.config.enabled || !this.server?.listening) await this.update({ enabled: true });
    if (!this.server?.listening) throw new Error(this.error ?? "Phone Bridge is not listening.");
    await this.tunnel.start(`http://127.0.0.1:${this.config.port}`);
    return this.emit();
  }

  async stopTunnel(): Promise<PhoneBridgeStatus> {
    await this.tunnel.stop();
    return this.emit();
  }

  private runSpeechTask<T>(task: () => Promise<T>): Promise<T> {
    const result = this.speechQueue.then(task, task);
    this.speechQueue = result.then(() => {}, () => {});
    return result;
  }

  private cleanupCallSpeech(callId: number): void {
    void this.runSpeechTask(async () => {
      if (this.currentStreamCallId === callId) {
        this.currentStreamCallId = null;
        await this.options.speechService.cancelStream().catch(() => undefined);
      }
    });
  }

  private terminateStaleActiveSocket(): void {
    if (!this.activeSocket) return;
    const stale = this.activeSocket;
    const staleCallId = this.activeCallId;
    this.activeSocket = null;
    this.activeCallSessionId = "";
    this.cleanupCallSpeech(staleCallId);
    try { stale.terminate(); } catch {}
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    try { this.options.powerBlocker?.release(); } catch {}
    await this.tunnel.stop();
    this.resumableCall = null;
    if (this.activeSocket) {
      const stale = this.activeSocket;
      const staleCallId = this.activeCallId;
      this.activeSocket = null;
      this.activeCallSessionId = "";
      this.cleanupCallSpeech(staleCallId);
      try { stale.close(1001, "Phone Bridge stopped"); } catch {}
    }
    this.socketServer?.close();
    this.socketServer = null;
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await this.runSpeechTask(async () => {
      this.currentStreamCallId = null;
      await this.options.speechService.cancelStream().catch(() => undefined);
    });
  }

  private async start(): Promise<void> {
    if (this.server) return;
    const server = createServer((request, response) => void this.handleHttp(request, response));
    const socketServer = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
    server.on("upgrade", (request, socket, head) => {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      const callSessionId = validCallSessionId(url.searchParams.get("callSessionId"));
      if (url.pathname !== "/ws/call" || !this.verifyToken(url.searchParams.get("token") ?? "")) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"); socket.destroy(); return;
      }
      if (this.activeSocket) {
        const isDead = this.activeSocket.readyState !== WebSocket.OPEN ||
          (Date.now() - this.activeSocketLastSeen > HEARTBEAT_TIMEOUT_MS);
        const isSameCall = Boolean(callSessionId) && callSessionId === this.activeCallSessionId;
        if (isDead || isSameCall) {
          this.terminateStaleActiveSocket();
        } else {
          socket.write("HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n"); socket.destroy(); return;
        }
      }
      socketServer.handleUpgrade(request, socket, head, (webSocket) => socketServer.emit("connection", webSocket, request));
    });
    socketServer.on("connection", (socket, request) => {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      this.acceptCall(socket, validCallSessionId(url.searchParams.get("callSessionId")));
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.config.port, this.options.host ?? "0.0.0.0", () => { server.off("error", reject); resolve(); });
    });
    this.server = server;
    this.socketServer = socketServer;
    this.heartbeatTimer = setInterval(() => this.checkHeartbeats(), HEARTBEAT_INTERVAL_MS);
    try { this.options.powerBlocker?.acquire(); } catch {}
  }

  private checkHeartbeats(): void {
    if (!this.activeSocket) return;
    const now = Date.now();
    if (this.activeSocket.readyState !== WebSocket.OPEN || now - this.activeSocketLastSeen > HEARTBEAT_TIMEOUT_MS) {
      this.terminateStaleActiveSocket();
      this.emit();
      return;
    }
    try {
      this.activeSocket.ping();
    } catch {}
  }

  private async handleHttp(request: IncomingMessage, response: ServerResponse): Promise<void> {
    setSecurityHeaders(response);
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (request.method === "GET" && url.pathname === "/") return send(response, 200, "text/html; charset=utf-8", PHONE_PWA_HTML);
    if (request.method === "GET" && url.pathname === "/manifest.json") return send(response, 200, "application/manifest+json", PHONE_PWA_MANIFEST);
    if (request.method === "GET" && url.pathname === "/sw.js") return send(response, 200, "text/javascript; charset=utf-8", PHONE_PWA_SERVICE_WORKER);
    if (request.method === "GET" && url.pathname === "/icon.png") {
      try { return send(response, 200, "image/png", await readFile(this.options.iconPath)); }
      catch { return sendJson(response, 404, { error: "Icon unavailable" }); }
    }
    if (request.method === "GET" && url.pathname === "/api/session") return sendJson(response, this.authorized(request) ? 200 : 401, { ok: this.authorized(request) });
    if (request.method === "GET" && url.pathname === "/api/projects") {
      if (!this.authorized(request)) return sendJson(response, 401, { error: "Unauthorized" });
      const projects = await this.options.projectService.listProjects();
      return sendJson(response, 200, {
        projects: projects.map(({ repoId, name, branch }) => ({ repoId, name, branch })),
      });
    }
    if (request.method === "POST" && url.pathname === "/api/auth") return this.authenticate(request, response);
    sendJson(response, 404, { error: "Not found" });
  }

  private async authenticate(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const ip = request.socket.remoteAddress ?? "unknown";
    const failure = this.failures.get(ip);
    if (failure && failure.lockedUntil > Date.now()) return sendJson(response, 429, { error: "尝试次数过多，请十五分钟后再试。" });
    try {
      const body = JSON.parse(await readBody(request)) as { pin?: unknown };
      if (!safeEqual(String(body.pin ?? ""), this.config.pin)) {
        this.recordFailure(ip); return sendJson(response, 401, { error: "PIN 不正确。" });
      }
      this.failures.delete(ip);
      return sendJson(response, 200, { token: this.createToken() });
    } catch { return sendJson(response, 400, { error: "请求无效。" }); }
  }

  private acceptCall(socket: WebSocket, callSessionId = ""): void {
    if (this.activeSocket && this.activeSocket !== socket) {
      this.terminateStaleActiveSocket();
    }
    const resumedCall = callSessionId && this.resumableCall?.id === callSessionId ? this.resumableCall : null;
    if (!resumedCall) this.resumableCall = null;
    const callId = ++this.activeCallId;
    this.activeSocket = socket;
    this.activeCallSessionId = callSessionId;
    this.activeSocketLastSeen = Date.now();
    this.emit();
    socket.on("pong", () => {
      if (this.activeSocket === socket) this.activeSocketLastSeen = Date.now();
    });
    socket.on("error", (error) => {
      reportError(errorMessage(error));
    });
    let repoId = resumedCall?.repoId ?? "";
    let streamOpen = false;
    let turn = 0;
    let replyText = "";
    let pendingText = "";
    let speechChunkCount = 0;
    let phonePersonaSent = resumedCall?.phonePersonaSent ?? false;
    let managerRunId = resumedCall?.managerRunId ?? null;
    let managerRunPending = false;
    const pendingManagerEvents: TaskRunEvent[] = [];
    let synthesisChain = Promise.resolve();
    let activeSynthesis: AbortController | null = null;
    let failedTurn = -1;
    const textDeltaState: TextDeltaState = { lastRecordId: null, lastRecordText: "" };
    const resetTurnText = () => {
      replyText = "";
      pendingText = "";
      speechChunkCount = 0;
      textDeltaState.lastRecordId = null;
      textDeltaState.lastRecordText = "";
    };
    const saveCallSnapshot = () => {
      if (callSessionId && repoId) this.resumableCall = { id: callSessionId, repoId, managerRunId, phonePersonaSent };
    };
    const sendJsonMessage = (value: unknown) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value)); };
    const status = (state: string, detail?: string) => sendJsonMessage({ type: "call:status", state, ...(detail ? { detail } : {}) });
    const reportError = (message: string, currentTurn = turn) => { failedTurn = currentTurn; sendJsonMessage({ type: "call:error", message }); status("error", message); };
    const speak = (text: string, currentTurn: number) => {
      if (!text.trim()) return;
      sendJsonMessage({ type: "transcript:agent", textChunk: text });
      synthesisChain = synthesisChain.then(async () => {
        if (currentTurn !== turn || socket.readyState !== WebSocket.OPEN) return;
        status("speaking");
        const controller = new AbortController();
        activeSynthesis = controller;
        let started = false;
        try {
          await this.options.phoneSynthesis.synthesizeStream(text, "en", undefined, {
            signal: controller.signal,
            onChunk: ({ pcm, sampleRate }) => {
              if (currentTurn !== turn || socket.readyState !== WebSocket.OPEN) return;
              if (!started) {
                started = true;
                sendJsonMessage({ type: "audio:start", sampleRate });
              }
              socket.send(pcm, { binary: true });
            },
          });
          if (started && currentTurn === turn && socket.readyState === WebSocket.OPEN) {
            sendJsonMessage({ type: "audio:end" });
          }
        } finally {
          if (activeSynthesis === controller) activeSynthesis = null;
        }
      }).catch((error) => {
        if ((error as Error)?.name !== "AbortError" && currentTurn === turn) {
          reportError(errorMessage(error), currentTurn);
        }
      });
    };
    const handleManagerEvent = (event: TaskRunEvent) => {
      if (!managerRunId || event.runId !== managerRunId) return;
      if (event.kind === "text") {
        if (failedTurn !== turn) status("thinking");
        const delta = extractTextDelta(event, textDeltaState);
        if (!delta) return;
        replyText += delta;
        pendingText += delta;
        const split = splitSpeechChunks(pendingText, speechChunkCount === 0);
        pendingText = split.rest;
        for (const chunk of split.chunks) {
          speechChunkCount++;
          speak(chunk, turn);
        }
      }
      if (event.kind === "tool") {
        if (event.status === "pending" || event.status === "running") {
          status("tool", event.title || event.tool);
        } else if (event.status === "error") {
          reportError(event.detail || `${event.title || event.tool} 调用失败`);
        } else if (failedTurn !== turn) {
          status("thinking");
        }
      }
      if (event.kind === "idle") {
        textDeltaState.lastRecordId = null;
        textDeltaState.lastRecordText = "";
        if (failedTurn === turn) return;
        if (pendingText.trim()) speak(pendingText.trim(), turn);
        pendingText = "";
        if (!replyText.trim()) {
          status("listening");
        } else {
          const completedTurn = turn;
          synthesisChain = synthesisChain.then(() => {
            if (completedTurn === turn && socket.readyState === WebSocket.OPEN) status("listening");
          });
        }
      }
      if (event.kind === "error") reportError(event.message);
    };
    const unsubscribe = this.options.runService.subscribe((event: TaskRunEvent) => {
      if (!repoId || event.taskId !== deskTaskId(repoId)) return;
      if (managerRunPending) {
        pendingManagerEvents.push(event);
        return;
      }
      handleManagerEvent(event);
    });
    socket.on("message", async (data, isBinary) => {
      if (this.activeSocket === socket) this.activeSocketLastSeen = Date.now();
      try {
        if (isBinary) {
          if (streamOpen) this.options.speechService.pushStreamChunk(new Uint8Array(data as Buffer));
          return;
        }
        const message = JSON.parse(data.toString()) as { type?: string; repoId?: string };
        if (message.type === "call:start") {
          const projects = await this.options.projectService.listProjects();
          if (this.activeCallId !== callId || socket.readyState !== WebSocket.OPEN) return;
          const requestedRepoId = message.repoId?.trim();
          if (requestedRepoId && !projects.some((project) => project.repoId === requestedRepoId)) {
            throw new Error("Selected project is no longer available. Choose another project and call again.");
          }
          // A call without a selected project lands on the default Inbox, the
          // same target the Desktop pins for work outside a project.
          repoId = resumedCall?.repoId ?? requestedRepoId ?? projects.find((project) => project.kind === "inbox")?.repoId ?? projects[0]?.repoId ?? "";
          if (!repoId) throw new Error("No project is available for this call.");
          saveCallSnapshot();
          const preparation = await Promise.allSettled([
            this.options.phoneSynthesis.prepare?.(),
            this.runSpeechTask(async () => {
              if (this.activeCallId !== callId || socket.readyState !== WebSocket.OPEN) return;
              await this.options.speechService.startStream();
              if (this.activeCallId !== callId || socket.readyState !== WebSocket.OPEN) {
                await this.options.speechService.cancelStream().catch(() => undefined);
                return;
              }
              streamOpen = true;
              this.currentStreamCallId = callId;
            }),
          ]);
          const failure = preparation.find((result) => result.status === "rejected");
          if (failure) {
            streamOpen = false;
            this.cleanupCallSpeech(callId);
            throw failure.reason;
          }
          if (this.activeCallId !== callId || socket.readyState !== WebSocket.OPEN) return;
          status("connected"); status("listening"); return;
        }
        if (message.type === "audio:turn_start") {
          turn++; failedTurn = -1; activeSynthesis?.abort(); activeSynthesis = null; resetTurnText();
          sendJsonMessage({ type: "call:interrupted" });
          if (!streamOpen) {
            await this.runSpeechTask(async () => {
              if (this.activeCallId === callId && socket.readyState === WebSocket.OPEN && !streamOpen) {
                await this.options.speechService.startStream();
                streamOpen = true;
                this.currentStreamCallId = callId;
              }
            });
          }
          if (streamOpen && this.activeCallId === callId && socket.readyState === WebSocket.OPEN) {
            status("recording");
          }
          return;
        }
        if ((message.type === "audio:turn_end" || message.type === "audio:vad_end") && streamOpen) {
          streamOpen = false; status("recognizing");
          let currentTurn = turn;
          let transcriptionText: string | null = null;
          try {
            await this.runSpeechTask(async () => {
              if (this.activeCallId !== callId) return;
              const transcription = await this.options.speechService.endStream({ refine: true });
              this.currentStreamCallId = null;
              if (this.activeCallId === callId && socket.readyState === WebSocket.OPEN) {
                transcriptionText = transcription.text;
              }
            });
            if (transcriptionText === null || this.activeCallId !== callId || socket.readyState !== WebSocket.OPEN) {
              return;
            }
            sendJsonMessage({ type: "transcript:user", text: transcriptionText, isFinal: true });
            resetTurnText(); currentTurn = ++turn;
            const managerMessage = phonePersonaSent
              ? `The CEO said: ${transcriptionText}`
              : `${PHONE_PERSONA}\n\nThe CEO said: ${transcriptionText}`;
            status("thinking");
            pendingManagerEvents.length = 0;
            managerRunPending = true;
            try {
              const managerRun = await this.options.runService.sendManagerDesk({
                repoId,
                message: managerMessage,
                ...(managerRunId ? { runId: managerRunId } : {}),
              });
              if (this.activeCallId === callId) {
                managerRunId = managerRun.id;
                phonePersonaSent = true;
                saveCallSnapshot();
              }
            } catch (error) {
              pendingManagerEvents.length = 0;
              throw error;
            } finally {
              managerRunPending = false;
            }
            const queuedEvents = pendingManagerEvents.splice(0);
            for (const event of queuedEvents) handleManagerEvent(event);
          } finally {
            if (currentTurn === turn && this.activeCallId === callId && socket.readyState === WebSocket.OPEN && !streamOpen) {
              try {
                await this.runSpeechTask(async () => {
                  if (currentTurn === turn && this.activeCallId === callId && socket.readyState === WebSocket.OPEN && !streamOpen) {
                    await this.options.speechService.startStream();
                    streamOpen = true;
                    this.currentStreamCallId = callId;
                  }
                });
              } catch (error) {
                if (currentTurn === turn && this.activeCallId === callId) {
                  reportError(errorMessage(error), currentTurn);
                }
              }
            }
          }
          return;
        }
        if (message.type === "call:interrupt") {
          turn++; activeSynthesis?.abort(); activeSynthesis = null; resetTurnText(); sendJsonMessage({ type: "call:interrupted" });
          if (!streamOpen) {
            await this.runSpeechTask(async () => {
              if (this.activeCallId === callId && socket.readyState === WebSocket.OPEN && !streamOpen) {
                await this.options.speechService.startStream();
                streamOpen = true;
                this.currentStreamCallId = callId;
              }
            });
          }
          if (streamOpen && this.activeCallId === callId && socket.readyState === WebSocket.OPEN) {
            status("listening");
          }
          return;
        }
        if (message.type === "call:new_chat") {
          if (!repoId) throw new Error("Start the call before asking for a new conversation.");
          // Drop any in-flight reply, then park the live desk session so the
          // next message opens a fresh Manager conversation; later turns in
          // the call reuse it as usual.
          turn++; activeSynthesis?.abort(); activeSynthesis = null; resetTurnText();
          sendJsonMessage({ type: "call:interrupted" });
          if (!streamOpen) {
            await this.runSpeechTask(async () => {
              if (this.activeCallId === callId && socket.readyState === WebSocket.OPEN && !streamOpen) {
                await this.options.speechService.startStream();
                streamOpen = true;
                this.currentStreamCallId = callId;
              }
            });
          }
          await this.options.runService.releaseManagerDesk(repoId);
          if (this.activeCallId !== callId || socket.readyState !== WebSocket.OPEN) return;
          phonePersonaSent = false;
          managerRunId = null;
          pendingManagerEvents.length = 0;
          saveCallSnapshot();
          sendJsonMessage({ type: "call:new_chat", ok: true });
          if (streamOpen && this.activeCallId === callId && socket.readyState === WebSocket.OPEN) {
            status("listening");
          }
          return;
        }
        if (message.type === "call:end") {
          if (this.resumableCall?.id === callSessionId) this.resumableCall = null;
          socket.close(1000, "Call ended");
        }
        if (message.type === "call:ping") {
          sendJsonMessage({ type: "call:pong" });
          return;
        }
      } catch (error) { reportError(errorMessage(error)); }
    });
    socket.on("close", () => {
      unsubscribe(); turn++; activeSynthesis?.abort(); activeSynthesis = null; resetTurnText();
      if (this.activeSocket === socket) {
        this.activeSocket = null;
        this.activeCallSessionId = "";
      }
      this.emit();
      this.cleanupCallSpeech(callId);
    });
  }

  private createToken(): string {
    const payload = Buffer.from(JSON.stringify({ exp: Date.now() + TOKEN_TTL_MS })).toString("base64url");
    const signature = createHmac("sha256", this.secret).update(payload).digest("base64url");
    return `${payload}.${signature}`;
  }

  private verifyToken(token: string): boolean {
    const [payload, signature] = token.split(".");
    if (!payload || !signature) return false;
    const expected = createHmac("sha256", this.secret).update(payload).digest("base64url");
    if (!safeEqual(signature, expected)) return false;
    try { return Number((JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown }).exp) > Date.now(); }
    catch { return false; }
  }

  private authorized(request: IncomingMessage): boolean {
    return this.verifyToken(request.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "");
  }

  private recordFailure(ip: string): void {
    const now = Date.now(); const previous = this.failures.get(ip);
    const next = !previous || now - previous.firstAt > 15 * 60_000 ? { count: 1, firstAt: now, lockedUntil: 0 } : { ...previous, count: previous.count + 1 };
    if (next.count >= 5) next.lockedUntil = now + 15 * 60_000;
    this.failures.set(ip, next);
  }

  private async persist(): Promise<void> {
    await mkdir(path.dirname(this.configPath), { recursive: true });
    await writeFile(this.configPath, `${JSON.stringify(this.config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  }

  private get configPath(): string { return path.join(this.options.stateRoot, "phone-bridge.json"); }

  private emit(): PhoneBridgeStatus {
    const status = this.status();
    for (const listener of this.listeners) listener(status);
    return status;
  }
}

function normalizeConfig(value: Partial<PersistedPhoneBridgeConfig>): PersistedPhoneBridgeConfig {
  return { enabled: value.enabled === true, port: validPort(value.port ?? DEFAULT_PORT), pin: /^\d{6}$/.test(value.pin ?? "") ? value.pin! : createPin() };
}
function validCallSessionId(value: unknown): string { return typeof value === "string" && /^[a-z0-9-]{8,128}$/i.test(value) ? value : ""; }
function validPort(value: number): number { if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error("Phone Bridge port must be between 1024 and 65535."); return value; }
function createPin(): string { return String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0"); }
function safeEqual(left: string, right: string): boolean { const a = Buffer.from(left); const b = Buffer.from(right); return a.length === b.length && timingSafeEqual(a, b); }
function readBody(request: IncomingMessage): Promise<string> { return new Promise((resolve, reject) => { const chunks: Buffer[] = []; let size = 0; request.on("data", (chunk: Buffer) => { size += chunk.length; if (size > 4096) { reject(new Error("Body too large")); request.destroy(); } else chunks.push(chunk); }); request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8"))); request.on("error", reject); }); }
function send(response: ServerResponse, status: number, contentType: string, body: string | Buffer): void { response.writeHead(status, { "content-type": contentType, "content-length": Buffer.byteLength(body) }); response.end(body); }
function sendJson(response: ServerResponse, status: number, value: unknown): void { send(response, status, "application/json; charset=utf-8", JSON.stringify(value)); }
function setSecurityHeaders(response: ServerResponse): void { response.setHeader("content-security-policy", "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self' ws: wss:; media-src 'self' blob:"); response.setHeader("x-content-type-options", "nosniff"); response.setHeader("referrer-policy", "no-referrer"); response.setHeader("cache-control", "no-store"); }
function splitSpeechChunks(text: string, firstChunk: boolean): { chunks: string[]; rest: string } {
  const chunks: string[] = [];
  let rest = text;
  while (rest) {
    const minLength = firstChunk ? FIRST_SPEECH_CHUNK_MIN_LENGTH : FOLLOWUP_SPEECH_CHUNK_MIN_LENGTH;
    const maxLength = firstChunk ? FIRST_SPEECH_CHUNK_MAX_LENGTH : FOLLOWUP_SPEECH_CHUNK_MAX_LENGTH;
    const boundary = firstChunk ? /[。.!！？?；;：:，,]\s*/gu : /[。.!！？?；;]\s*/gu;
    let end = -1;
    for (const match of rest.matchAll(boundary)) {
      const candidate = (match.index ?? 0) + match[0].length;
      if (candidate >= minLength || (firstChunk && /^[。!！？?]/u.test(match[0]))) {
        end = candidate;
        break;
      }
    }
    if (end < 0 && rest.length >= maxLength) {
      const window = rest.slice(0, maxLength);
      const preferred = Math.max(
        window.lastIndexOf(" "),
        window.lastIndexOf("、"),
        window.lastIndexOf("，"),
        window.lastIndexOf(","),
      );
      end = preferred >= minLength ? preferred + 1 : maxLength;
    }
    if (end < 0) break;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end);
    firstChunk = false;
  }
  return { chunks: chunks.filter(Boolean), rest };
}
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }

export function phoneLanUrls(port: number, interfaces: ReturnType<typeof networkInterfaces>, host = "0.0.0.0"): string[] {
  const addresses = new Set<string>();
  for (const [name, entries] of Object.entries(interfaces)) {
    // VPN/TUN adapters are not a same-Wi-Fi connection. Include all physical
    // adapters rather than guessing which Ethernet/Wi-Fi interface is active.
    if (/^(?:utun|tun|tap|wg|tailscale)\d*/i.test(name)) continue;
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== "IPv4") continue;
      if (host !== "0.0.0.0" && entry.address !== host) continue;
      if (!/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(entry.address)) continue;
      addresses.add(`http://${entry.address}:${port}`);
    }
  }
  return [...addresses].sort();
}

export interface TextDeltaState {
  lastRecordId: string | null;
  lastRecordText: string;
}

export interface ExtractTextDeltaInput {
  text: string;
  delta?: string | undefined;
  recordId?: string | undefined;
  kind?: string | undefined;
}

export function extractTextDelta(
  event: ExtractTextDeltaInput,
  state: TextDeltaState,
): string {
  if (typeof event.delta === "string") {
    state.lastRecordId = event.recordId ?? null;
    state.lastRecordText = event.text;
    return event.delta;
  }
  let delta = "";
  if (event.recordId) {
    if (event.recordId === state.lastRecordId) {
      delta = event.text.startsWith(state.lastRecordText)
        ? event.text.slice(state.lastRecordText.length)
        : event.text;
    } else {
      delta = event.text;
    }
  } else if (state.lastRecordText && event.text.startsWith(state.lastRecordText)) {
    delta = event.text.slice(state.lastRecordText.length);
  } else {
    delta = event.text;
  }
  state.lastRecordId = event.recordId ?? null;
  state.lastRecordText = event.text;
  return delta;
}
