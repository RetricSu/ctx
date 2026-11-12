import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPhoneTunnelProvisioner } from "./phone-tunnel-provisioner.js";

// Provisioning failures also contain a trycloudflare URL: the API is never a
// phone endpoint. In particular, it must not settle start() as successful.
const QUICK_TUNNEL_URL = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b/i;
const START_TIMEOUT_MS = 30_000;
const RESTART_BASE_DELAY_MS = 1_000;
const RESTART_MAX_DELAY_MS = 30_000;

export type PhoneTunnelState = "unavailable" | "stopped" | "starting" | "running" | "failed";

export interface PhoneTunnelStatus {
  state: PhoneTunnelState;
  publicUrl: string | null;
  detail: string;
  installCommand: string;
}

export interface TunnelChild {
  stdout: Pick<NodeJS.ReadableStream, "on">;
  stderr: Pick<NodeJS.ReadableStream, "on">;
  once(event: "error", listener: (error: Error) => void): this;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  kill(signal?: NodeJS.Signals): boolean;
}

export class PhoneTunnelService {
  private binaryPath: string | null = null;
  private child: TunnelChild | null = null;
  private state: PhoneTunnelState = "stopped";
  private publicUrl: string | null = null;
  private detail = "Ready to create a temporary HTTPS address.";
  private stopping = false;
  private wantsRunning = false;
  private localUrl: string | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private restartAttempts = 0;
  private provisioner: Awaited<ReturnType<typeof createPhoneTunnelProvisioner>> | null = null;
  private startPromise: Promise<PhoneTunnelStatus> | null = null;
  private readonly listeners = new Set<(status: PhoneTunnelStatus) => void>();

  constructor(private readonly options: {
    envPath?: string;
    platform?: NodeJS.Platform;
    binaryPath?: string;
    spawn?: (binaryPath: string, args: string[]) => TunnelChild;
    startTimeoutMs?: number;
    restartBaseDelayMs?: number;
    provisioningFetch?: typeof globalThis.fetch;
  } = {}) {}

  async inspect(): Promise<PhoneTunnelStatus> {
    this.binaryPath = await findCloudflared({
      ...(this.options.envPath !== undefined ? { envPath: this.options.envPath } : {}),
      ...(this.options.platform !== undefined ? { platform: this.options.platform } : {}),
      ...(this.options.binaryPath !== undefined ? { explicitPath: this.options.binaryPath } : {}),
    });
    if (!this.binaryPath && !this.child) {
      this.state = "unavailable";
      this.detail = "Install cloudflared to create the secure phone address.";
    } else if (this.state === "unavailable") {
      this.state = "stopped";
      this.detail = "Ready to create a temporary HTTPS address.";
    }
    return this.status();
  }

  status(): PhoneTunnelStatus {
    return {
      state: this.state,
      publicUrl: this.publicUrl,
      detail: this.detail,
      installCommand: installCommand(this.options.platform ?? process.platform),
    };
  }

  subscribe(listener: (status: PhoneTunnelStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(localUrl: string): Promise<PhoneTunnelStatus> {
    if (this.startPromise) return this.startPromise;
    const attempt = this.startAttempt(localUrl);
    this.startPromise = attempt;
    try {
      return await attempt;
    } finally {
      this.startPromise = null;
    }
  }

  private async startAttempt(localUrl: string): Promise<PhoneTunnelStatus> {
    this.localUrl = localUrl;
    this.wantsRunning = true;
    this.stopping = false;
    if (this.child && (this.state === "starting" || this.state === "running")) return this.status();
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    await this.inspect();
    if (!this.wantsRunning) return this.status();
    if (!this.binaryPath) return this.emit();
    this.state = "starting";
    this.publicUrl = null;
    this.detail = "Connecting to Cloudflare…";
    const recovering = this.restartAttempts > 0;
    this.emit();

    let child: TunnelChild;
    try {
      if (this.options.provisioningFetch) {
        this.provisioner = await createPhoneTunnelProvisioner(this.options.provisioningFetch);
        if (!this.wantsRunning) {
          this.closeProvisioner();
          return this.status();
        }
      }
      child = (this.options.spawn ?? spawnCloudflared)(this.binaryPath, [
        "tunnel",
        "--no-autoupdate",
        ...(this.provisioner ? ["--quick-service", this.provisioner.url] : []),
        "--url",
        localUrl,
      ]);
    } catch (error) {
      this.closeProvisioner();
      this.state = "failed";
      this.detail = error instanceof Error ? error.message : String(error);
      this.scheduleRestart();
      return this.emit();
    }
    this.child = child;
    let output = "";
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    return new Promise<PhoneTunnelStatus>((resolve) => {
      const settle = (status: PhoneTunnelStatus) => {
        if (settled) return;
        settled = true;
        this.closeProvisioner();
        if (timer) clearTimeout(timer);
        resolve(status);
      };
      const receive = (chunk: unknown) => {
        output = `${output}${String(chunk)}`.slice(-16_000);
        const match = output.match(QUICK_TUNNEL_URL)?.[0] ?? null;
        if (!match || this.child !== child) return;
        this.state = "running";
        this.publicUrl = match;
        this.restartAttempts = 0;
        this.detail = recovering
          ? "A new temporary address is live. Scan the new QR code on your phone."
          : "Temporary HTTPS address is live.";
        settle(this.emit());
      };
      child.stdout.on("data", receive);
      child.stderr.on("data", receive);
      child.once("error", (error) => {
        if (this.child !== child) return;
        this.child = null;
        this.publicUrl = null;
        this.state = this.stopping ? "stopped" : "failed";
        this.detail = this.stopping ? "Remote phone address is off." : error.message;
        settle(this.emit());
        if (!this.stopping) this.scheduleRestart();
      });
      child.once("exit", (code, signal) => {
        if (this.child !== child) return;
        this.child = null;
        this.publicUrl = null;
        if (this.stopping) {
          this.state = "stopped";
          this.detail = "Remote phone address is off.";
        } else {
          this.state = "failed";
          this.detail = quickTunnelFailure(output, code, signal);
        }
        settle(this.emit());
        if (!this.stopping) this.scheduleRestart(/quick tunnel provisioning failed with status 429/i.test(output) ? 30_000 : 0);
      });
      timer = setTimeout(() => {
        if (this.child !== child) return;
        child.kill("SIGTERM");
        this.child = null;
        this.state = "failed";
        this.publicUrl = null;
        this.detail = "Cloudflare did not provide an address within 30 seconds.";
        settle(this.emit());
        this.scheduleRestart();
      }, this.options.startTimeoutMs ?? START_TIMEOUT_MS);
      timer.unref?.();
    });
  }

  private scheduleRestart(minDelay = 0): void {
    if (!this.wantsRunning || !this.localUrl || !this.binaryPath || this.child || this.restartTimer) return;
    this.restartAttempts++;
    const baseDelay = this.options.restartBaseDelayMs ?? RESTART_BASE_DELAY_MS;
    const delay = Math.min(RESTART_MAX_DELAY_MS, Math.max(minDelay, baseDelay * 2 ** (this.restartAttempts - 1)));
    this.detail = `${this.detail} Retrying automatically in ${Math.max(1, Math.round(delay / 1_000))}s.`;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      const localUrl = this.localUrl;
      if (this.wantsRunning && localUrl) void this.start(localUrl);
    }, delay);
    this.restartTimer.unref?.();
    this.emit();
  }

  async stop(): Promise<PhoneTunnelStatus> {
    this.wantsRunning = false;
    this.closeProvisioner();
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const child = this.child;
    if (!child) {
      this.stopping = false;
      if (this.state !== "unavailable") this.state = "stopped";
      this.publicUrl = null;
      this.detail = this.state === "unavailable"
        ? "Install cloudflared to create the secure phone address."
        : "Remote phone address is off.";
      return this.emit();
    }
    this.stopping = true;
    child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      let exited = false;
      const timer = setTimeout(() => {
        if (!exited) child.kill("SIGKILL");
        resolve();
      }, 2_000);
      timer.unref?.();
      child.once("exit", () => { exited = true; clearTimeout(timer); resolve(); });
    });
    if (this.child === child) this.child = null;
    this.stopping = false;
    this.state = "stopped";
    this.publicUrl = null;
    this.detail = "Remote phone address is off.";
    return this.emit();
  }

  private emit(): PhoneTunnelStatus {
    const status = this.status();
    for (const listener of this.listeners) listener(status);
    return status;
  }

  private closeProvisioner(): void {
    this.provisioner?.close();
    this.provisioner = null;
  }
}

export async function findCloudflared(options: {
  envPath?: string;
  platform?: NodeJS.Platform;
  explicitPath?: string;
} = {}): Promise<string | null> {
  const platform = options.platform ?? process.platform;
  const binary = platform === "win32" ? "cloudflared.exe" : "cloudflared";
  const candidates = new Set<string>();
  if (options.explicitPath) candidates.add(options.explicitPath);
  for (const dir of (options.envPath ?? process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) candidates.add(path.join(dir, binary));
  // A supplied PATH is an explicit search boundary (and keeps discovery tests
  // deterministic on developer machines that already have cloudflared).
  if (options.envPath === undefined && platform === "darwin") {
    candidates.add(`/opt/homebrew/bin/${binary}`);
    candidates.add(`/usr/local/bin/${binary}`);
  }
  if (options.envPath === undefined && platform !== "win32") candidates.add(path.join(os.homedir(), ".local", "bin", binary));
  for (const candidate of candidates) {
    try { await access(candidate, constants.X_OK); return candidate; }
    catch { /* Keep looking. */ }
  }
  return null;
}

function spawnCloudflared(binaryPath: string, args: string[]): TunnelChild {
  return spawn(binaryPath, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }) as unknown as TunnelChild;
}

function installCommand(platform: NodeJS.Platform): string {
  if (platform === "darwin") return "brew install cloudflared";
  return "https://developers.cloudflare.com/tunnel/downloads/";
}

function quickTunnelFailure(output: string, code: number | null, signal: NodeJS.Signals | null): string {
  if (/config\.ya?ml|quick tunnel.*config/i.test(output)) return "Quick Tunnel cannot start while a default cloudflared config file is active.";
  const serviceFailure = output.match(/quick tunnel provisioning failed with status (429|5\d\d)/i);
  if (serviceFailure) {
    if (/Desktop could not reach the Cloudflare API/i.test(output)) {
      return "Desktop could not reach the Cloudflare API through the system network proxy. Check the proxy connection and rules for api.trycloudflare.com.";
    }
    return `Cloudflare's temporary-address service rejected the request (HTTP ${serviceFailure[1]}). The API was reached; this may be a service error or rate limit. Retrying may help.`;
  }
  if (/failed to request quick Tunnel/i.test(output)) {
    if (/context deadline exceeded|timeout|timed out/i.test(output)) {
      return "Cloudflare timed out while creating the phone address. Check your network, VPN or firewall. If you use a proxy, cloudflared may need VPN/TUN mode to reach api.trycloudflare.com.";
    }
    if (/no such host|lookup .*trycloudflare|name resolution/i.test(output)) {
      return "Could not resolve api.trycloudflare.com to create the phone address. Check your DNS and VPN settings.";
    }
  }
  const line = output.split(/\r?\n/).map((value) => value.trim()).filter(Boolean).at(-1);
  if (line) return line.slice(0, 280);
  return `cloudflared exited before publishing an address (${signal ?? code ?? "unknown"}).`;
}
