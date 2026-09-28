import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { findCloudflared, PhoneTunnelService, type TunnelChild } from "./phone-tunnel-service.js";

class FakeTunnelChild extends EventEmitter implements TunnelChild {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  signals: NodeJS.Signals[] = [];

  override once(event: "error" | "exit", listener: ((error: Error) => void) | ((code: number | null, signal: NodeJS.Signals | null) => void)): this {
    return super.once(event, listener);
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.signals.push(signal);
    queueMicrotask(() => this.emit("exit", 0, signal));
    return true;
  }
}

test("findCloudflared discovers an executable from the supplied PATH", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-cloudflared-"));
  const binary = path.join(root, "cloudflared");
  await writeFile(binary, "#!/bin/sh\n", "utf8");
  await chmod(binary, 0o755);
  assert.equal(await findCloudflared({ envPath: root, platform: "linux" }), binary);
});

test("Quick Tunnel captures its public URL and stops the owned child", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-cloudflared-"));
  const binary = path.join(root, "cloudflared");
  await writeFile(binary, "#!/bin/sh\n", "utf8");
  await chmod(binary, 0o755);
  const child = new FakeTunnelChild();
  let args: string[] = [];
  const service = new PhoneTunnelService({
    binaryPath: binary,
    envPath: "",
    platform: "linux",
    spawn: (_binary, nextArgs) => {
      args = nextArgs;
      queueMicrotask(() => child.stderr.write("INF Your quick Tunnel has been created https://quiet-field-ctx.trycloudflare.com\n"));
      return child;
    },
    startTimeoutMs: 1_000,
  });

  const running = await service.start("http://127.0.0.1:4100");
  assert.deepEqual(args, ["tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:4100"]);
  assert.equal(running.state, "running");
  assert.equal(running.publicUrl, "https://quiet-field-ctx.trycloudflare.com");

  const stopped = await service.stop();
  assert.equal(stopped.state, "stopped");
  assert.deepEqual(child.signals, ["SIGTERM"]);
});

test("missing cloudflared returns installation guidance without spawning", async () => {
  const service = new PhoneTunnelService({ envPath: "/path/that/does/not/exist", platform: "darwin" });
  const status = await service.inspect();
  assert.equal(status.state, "unavailable");
  assert.equal(status.installCommand, "brew install cloudflared");
});
