import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ProjectFilePreview, TaskDiffLedgerFile } from "../shared/ipc.js";
import { DiffPreviewStore } from "./diff-preview-store.js";

test("previews survive restart, compress source, deduplicate recaptures, and prune replaced content", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-diff-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new DiffPreviewStore(root);
  const file: TaskDiffLedgerFile = { path: "src/app.ts", status: "modified", additions: 1, deletions: 1 };
  const before = preview(file.path, "old source\n".repeat(10_000));
  const first = await store.capture("task", [file], async () => before);
  const hash = first[0]!.previewHash!;
  const directory = path.join(root, "diff-previews", createHash("sha256").update("task").digest("hex"));
  assert.deepEqual(await new DiffPreviewStore(root).read("task", hash), before);
  assert.ok((await readFile(path.join(directory, `${hash}.json.gz`))).length < before.content!.length / 10);
  assert.deepEqual(await store.capture("task", [file], async () => before), first);
  assert.equal((await readdir(directory)).length, 1);

  const second = await store.capture("task", [file], async () => preview(file.path, "replacement\n"));
  await store.prune("task", second);
  assert.equal((await readdir(directory)).length, 1);
  assert.equal((await store.read("task", second[0]!.previewHash!)).content, "replacement\n");
  await assert.rejects(() => store.read("task", hash), /ENOENT/);
  await store.remove("task");
  await assert.rejects(() => readdir(directory), /ENOENT/);
});

test("images round trip as bytes and invalid, mismatched, or corrupt hashes cannot be read", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-diff-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new DiffPreviewStore(root);
  const image: ProjectFilePreview = { ...preview("image.png", null), kind: "image", image: new Uint8Array([0, 1, 255]), mimeType: "image/png" };
  const files = await store.capture("task", [{ path: image.path, status: "added", additions: 0, deletions: 0 }], async () => image);
  const hash = files[0]!.previewHash!;
  assert.deepEqual(await store.read("task", hash), image);
  await assert.rejects(() => store.read("task", "../secret"), /Invalid/);
  await assert.rejects(() => store.read("another-task", hash), /ENOENT/);
  const directory = path.join(root, "diff-previews", createHash("sha256").update("task").digest("hex"));
  await writeFile(path.join(directory, `${"a".repeat(64)}.json.gz`), await readFile(path.join(directory, `${hash}.json.gz`)));
  await assert.rejects(() => store.read("task", "a".repeat(64)), /corrupt/);
  await writeFile(path.join(directory, `${hash}.json.gz`), "not gzip");
  await assert.rejects(() => store.read("task", hash));
  await store.capture("task", [{ path: image.path, status: "added", additions: 0, deletions: 0 }], async () => image);
  assert.deepEqual(await store.read("task", hash), image);
});

test("failed captures preserve existing blobs and limit concurrent preview reads", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctx-diff-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new DiffPreviewStore(root);
  const files = Array.from({ length: 12 }, (_, i) => ({ path: `${i}.ts`, status: "modified" as const, additions: 1, deletions: 1 }));
  let active = 0;
  let peak = 0;
  const captured = await store.capture("task", files, async (file) => {
    peak = Math.max(peak, ++active);
    await new Promise<void>((resolve) => setImmediate(resolve));
    active--;
    return preview(file.path, file.path);
  });
  assert.ok(peak > 1 && peak <= 4);
  let pending = 0;
  const failed = store.withTask("task", () => store.capture("task", files, async (file) => {
    if (file.path === "0.ts") throw new Error("disk unavailable");
    pending++;
    await new Promise<void>((resolve) => setImmediate(resolve));
    pending--;
    return preview(file.path, "new content");
  }));
  const next = store.withTask("task", async () => assert.equal(pending, 0));
  await assert.rejects(() => failed, /disk unavailable/);
  await next;
  assert.equal((await store.read("task", captured[0]!.previewHash!)).content, files[0]!.path);
});

function preview(filePath: string, content: string | null): ProjectFilePreview {
  return {
    repoId: "repo", path: filePath, name: path.basename(filePath), status: "modified", kind: "text",
    bytes: content?.length ?? 0, truncated: false, content, original: "original\n",
    additions: 1, deletions: 1, mimeType: null, image: null,
  };
}
