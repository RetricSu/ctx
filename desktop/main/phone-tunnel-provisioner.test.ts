import assert from "node:assert/strict";
import test from "node:test";
import { createPhoneTunnelProvisioner } from "./phone-tunnel-provisioner.js";

test("phone provisioning forwards only one authorized POST to the fixed Cloudflare API", async () => {
  const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
  const relay = await createPhoneTunnelProvisioner(async (input, init) => {
    requests.push({ url: String(input), init });
    return new Response('{"success":true,"result":{"secret":"credential"}}');
  });
  try {
    const url = `${relay.url}/tunnel`;
    for (const [target, method] of [
      [url, "GET"],
      [url.replace(/\/[a-f0-9]+\/tunnel$/, "/wrong/tunnel"), "POST"],
      [`${url}?target=https://example.com`, "POST"],
    ]) {
      assert.equal((await fetch(target!, { method: method! })).status, 404);
    }
    assert.equal(requests.length, 0);
    const response = await fetch(url, { method: "POST", headers: { "X-Private": "ignored" }, body: "ignored" });
    assert.deepEqual(await response.json(), { success: true, result: { secret: "credential" } });
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.url, "https://api.trycloudflare.com/tunnel");
    assert.equal(requests[0]!.init?.method, "POST");
    assert.equal(requests[0]!.init?.body, undefined);
    assert.equal(requests[0]!.init?.redirect, "error");
    assert.deepEqual(requests[0]!.init?.headers, { "Content-Type": "application/json" });
    assert.equal((await fetch(url, { method: "POST" })).status, 404);
  } finally {
    relay.close();
  }
  await assert.rejects(fetch(`${relay.url}/tunnel`, { method: "POST" }));
});

test("phone provisioning preserves API failures and hides network exception secrets", async () => {
  for (const fail of [false, true]) {
    const relay = await createPhoneTunnelProvisioner(async () => {
      if (fail) throw new Error("private proxy password");
      return new Response('{"success":false}', { status: 429 });
    });
    try {
      const response = await fetch(`${relay.url}/tunnel`, { method: "POST" });
      assert.equal(response.status, fail ? 502 : 429);
      const body = await response.text();
      assert.ok(!body.includes("private proxy password"));
      if (!fail) assert.equal(body, '{"success":false}');
    } finally {
      relay.close();
    }
  }
});

test("closing phone provisioning aborts an in-flight upstream request", async () => {
  let signal: AbortSignal | null | undefined;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const relay = await createPhoneTunnelProvisioner(async (_input, init) => {
    signal = init?.signal;
    started();
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  });
  const request = fetch(`${relay.url}/tunnel`, { method: "POST" }).catch(() => null);
  await ready;
  relay.close();
  assert.equal(signal?.aborted, true);
  await request;
});
