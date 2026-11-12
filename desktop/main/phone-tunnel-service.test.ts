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

test("Quick Tunnel restarts after an unexpected exit and explicit stop cancels pending retries", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-cloudflared-"));
  const binary = path.join(root, "cloudflared");
  await writeFile(binary, "#!/bin/sh\n", "utf8");
  await chmod(binary, 0o755);
  const children: FakeTunnelChild[] = [];
  const service = new PhoneTunnelService({
    binaryPath: binary,
    envPath: "",
    platform: "linux",
    spawn: () => {
      const child = new FakeTunnelChild();
      children.push(child);
      const index = children.length;
      queueMicrotask(() => child.stderr.write(`INF Your quick Tunnel has been created https://recovery-${index}-ctx.trycloudflare.com\n`));
      return child;
    },
    startTimeoutMs: 1_000,
    restartBaseDelayMs: 5,
  });

  await service.start("http://127.0.0.1:4100");
  assert.equal(children.length, 1);
  children[0]!.emit("exit", 1, null);
  for (let attempt = 0; attempt < 100 && service.status().state !== "running"; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(children.length, 2, "An exited tunnel must be replaced without manual intervention");
  assert.equal(service.status().publicUrl, "https://recovery-2-ctx.trycloudflare.com");
  assert.match(service.status().detail, /new QR code/, "A replacement Quick Tunnel must tell the user to pair the phone again");

  children[1]!.emit("exit", 1, null);
  assert.equal(service.status().state, "failed");
  const stopped = await service.stop();
  assert.equal(stopped.state, "stopped");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(children.length, 2, "Explicit stop must cancel the scheduled reconnect");
});

test("Quick Tunnel retries failed starts with exponential backoff capped at 30 seconds", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-cloudflared-"));
  const binary = path.join(root, "cloudflared");
  await writeFile(binary, "#!/bin/sh\n", "utf8");
  await chmod(binary, 0o755);
  const service = new PhoneTunnelService({
    binaryPath: binary,
    envPath: "",
    platform: "linux",
    spawn: () => {
      const child = new FakeTunnelChild();
      queueMicrotask(() => child.emit("exit", 1, null));
      return child;
    },
    startTimeoutMs: 1_000,
  });

  const retryDelays: number[] = [];
  for (let attempt = 0; attempt < 7; attempt++) {
    await service.start("http://127.0.0.1:4100");
    const seconds = service.status().detail.match(/Retrying automatically in (\d+)s/)?.[1];
    assert.ok(seconds, "A failed child must expose its automatic retry schedule");
    retryDelays.push(Number(seconds));
  }
  assert.deepEqual(retryDelays, [1, 2, 4, 8, 16, 30, 30]);
  await service.stop();
});

test("missing cloudflared returns installation guidance without spawning", async () => {
  const service = new PhoneTunnelService({ envPath: "/path/that/does/not/exist", platform: "darwin" });
  const status = await service.inspect();
  assert.equal(status.state, "unavailable");
  assert.equal(status.installCommand, "brew install cloudflared");
});

test("Desktop provisions cloudflared through its injected system-network fetch and releases the relay", async () => {
  const binary = process.execPath;
  let relayUrl = "";
  let provisioned = false;
  let spawns = 0;
  const service = new PhoneTunnelService({
    binaryPath: binary,
    provisioningFetch: async (input) => {
      assert.equal(String(input), "https://api.trycloudflare.com/tunnel");
      provisioned = true;
      return new Response('{"success":true}');
    },
    spawn: (_binary, args) => {
      spawns++;
      relayUrl = args[args.indexOf("--quick-service") + 1]!;
      assert.match(relayUrl, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]+$/);
      const child = new FakeTunnelChild();
      void fetch(`${relayUrl}/tunnel`, { method: "POST" }).then(async (response) => {
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { success: true });
        child.stderr.write("https://proxy-aware.trycloudflare.com\n");
      });
      return child;
    },
  });
  try {
    const results = await Promise.all([
      service.start("http://127.0.0.1:4100"),
      service.start("http://127.0.0.1:4100"),
    ]);
    assert.ok(results.every((status) => status.state === "running"));
    assert.equal(spawns, 1, "Concurrent starts must share one relay and child");
    assert.equal(provisioned, true);
    await assert.rejects(fetch(`${relayUrl}/tunnel`, { method: "POST" }));
  } finally {
    await service.stop();
  }
});

test("provisioning errors never publish the Cloudflare API as a phone address", async (t) => {
  for (const reason of [
    "context deadline exceeded (Client.Timeout exceeded while awaiting headers)",
    "dial tcp: lookup api.trycloudflare.com: no such host",
  ]) {
    await t.test(reason, async () => {
      const root = await mkdtemp(path.join(os.tmpdir(), "ctx-cloudflared-"));
      const binary = path.join(root, "cloudflared");
      await writeFile(binary, "#!/bin/sh\n", "utf8");
      await chmod(binary, 0o755);
      const observed: string[] = [];
      const service = new PhoneTunnelService({
        binaryPath: binary,
        envPath: "",
        spawn: () => {
          const child = new FakeTunnelChild();
          queueMicrotask(() => {
            child.stderr.write('failed to request quick Tunnel: Post "https://api.try');
            child.stderr.write(`cloudflare.com/tunnel": ${reason}\n`);
            child.emit("exit", 1, null);
          });
          return child;
        },
      });
      service.subscribe((status) => {
        observed.push(status.state);
        assert.equal(status.publicUrl, null);
      });
      try {
        const result = await service.start("http://127.0.0.1:4100");
        assert.equal(result.state, "failed");
        assert.ok(!observed.includes("running"));
        assert.match(service.status().detail, /Retrying automatically in 1s/);
        assert.match(result.detail, reason.startsWith("dial") ? /DNS/ : /VPN\/TUN/);
      } finally {
        await service.stop();
      }
    });
  }
});

test("the provisioning API URL does not hide a later valid tunnel address", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-cloudflared-"));
  const binary = path.join(root, "cloudflared");
  await writeFile(binary, "#!/bin/sh\n", "utf8");
  await chmod(binary, 0o755);
  const service = new PhoneTunnelService({
    binaryPath: binary,
    envPath: "",
    spawn: () => {
      const child = new FakeTunnelChild();
      queueMicrotask(() => {
        child.stderr.write("INF Requesting https://api.trycloudflare.com/tunnel\n");
        child.stderr.write("INF Your quick Tunnel has been created https://quiet-field-");
        child.stderr.write("ctx.trycloudflare.com\n");
      });
      return child;
    },
  });
  try {
    const result = await service.start("http://127.0.0.1:4100");
    assert.equal(result.state, "running");
    assert.equal(result.publicUrl, "https://quiet-field-ctx.trycloudflare.com");
  } finally {
    await service.stop();
  }
});

test("Cloudflare rate limiting waits 30 seconds before another provisioning request", async () => {
  const service = new PhoneTunnelService({
    binaryPath: process.execPath,
    spawn: () => {
      const child = new FakeTunnelChild();
      queueMicrotask(() => {
        child.stderr.write("quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed\n");
        child.emit("exit", 1, null);
      });
      return child;
    },
  });
  try {
    const status = await service.start("http://127.0.0.1:4100");
    assert.equal(status.state, "failed");
    assert.equal(status.publicUrl, null);
    assert.match(service.status().detail, /HTTP 429/);
    assert.match(service.status().detail, /Retrying automatically in 30s/);
  } finally {
    await service.stop();
  }
});
