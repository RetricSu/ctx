import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

// cloudflared's Quick Tunnel HTTP transport ignores system and environment
// proxies. Forward only its provisioning request through Desktop's net.fetch.
// This is not a general proxy and never forwards caller-supplied destinations.
export async function createPhoneTunnelProvisioner(fetch: typeof globalThis.fetch): Promise<{
  url: string;
  close(): void;
}> {
  const token = randomBytes(24).toString("hex");
  const pending = new Set<AbortController>();
  let used = false;
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== `/${token}/tunnel` || used) {
      res.writeHead(404).end();
      return;
    }
    used = true;
    req.resume();
    const controller = new AbortController();
    pending.add(controller);
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch("https://api.trycloudflare.com/tunnel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        signal: controller.signal,
      });
      // The response contains tunnel credentials. Keep it out of status/logs.
      const body = await response.arrayBuffer();
      res.writeHead(response.status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(Buffer.from(body));
    } catch {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end('{"success":false,"errors":[{"message":"Desktop could not reach the Cloudflare API through the system network proxy."}]}');
    } finally {
      clearTimeout(timer);
      pending.delete(controller);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not start phone address provisioner.");
  return {
    url: `http://127.0.0.1:${address.port}/${token}`,
    close() {
      for (const controller of pending) controller.abort();
      server.close();
      server.closeAllConnections();
    },
  };
}
