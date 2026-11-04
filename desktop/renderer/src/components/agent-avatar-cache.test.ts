import assert from "node:assert/strict";
import test from "node:test";
import { createAgentAvatarUrlCache } from "./agent-avatar-cache.js";

const STORAGE_ID = "a".repeat(64);

test("avatar loads are shared and resolved URLs are available synchronously", async () => {
  let reads = 0;
  let finishRead!: (bytes: Uint8Array) => void;
  const cache = createAgentAvatarUrlCache(
    () => {
      reads += 1;
      return new Promise<Uint8Array>((resolve) => { finishRead = resolve; });
    },
    () => "blob:avatar",
  );

  const first = cache.load(STORAGE_ID, "image/png");
  const second = cache.load(STORAGE_ID, "image/png");
  assert.equal(first, second, "concurrent marks share one read");
  assert.equal(reads, 1);
  assert.equal(cache.peek(STORAGE_ID, "image/png"), undefined);

  finishRead(new Uint8Array([1, 2, 3]));
  assert.equal(await first, "blob:avatar");
  assert.equal(cache.peek(STORAGE_ID, "image/png"), "blob:avatar");
  assert.equal(await cache.load(STORAGE_ID, "image/png"), "blob:avatar");
  assert.equal(reads, 1, "remounted marks reuse the resolved URL");
});

test("missing avatars stay cached without rereading", async () => {
  let reads = 0;
  const cache = createAgentAvatarUrlCache(
    async () => { reads += 1; return null; },
    () => "blob:unused",
  );

  assert.equal(await cache.load(STORAGE_ID, "image/png"), null);
  assert.equal(cache.peek(STORAGE_ID, "image/png"), null);
  assert.equal(await cache.load(STORAGE_ID, "image/png"), null);
  assert.equal(reads, 1);
});

test("failed avatar reads can be retried", async () => {
  let reads = 0;
  const cache = createAgentAvatarUrlCache(
    async () => {
      reads += 1;
      if (reads === 1) throw new Error("IPC unavailable");
      return new Uint8Array([1]);
    },
    () => "blob:recovered",
  );

  await assert.rejects(cache.load(STORAGE_ID, "image/png"), /IPC unavailable/);
  assert.equal(cache.peek(STORAGE_ID, "image/png"), undefined);
  assert.equal(await cache.load(STORAGE_ID, "image/png"), "blob:recovered");
  assert.equal(reads, 2);
});
