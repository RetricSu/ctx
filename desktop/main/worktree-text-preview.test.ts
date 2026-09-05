import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MAX_TEXT_PREVIEW_BYTES, readWorktreeTextPreview } from "./worktree-text-preview.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

function makeWorktree(): string {
  return mkdtempSync(path.join(os.tmpdir(), "ctx-show-text-"));
}

test("readWorktreeTextPreview returns worktree text with an optional truncation mark", async () => {
  const worktree = makeWorktree();
  const note = path.join(worktree, "notes", "readme.md");
  mkdirSync(path.dirname(note), { recursive: true });
  writeFileSync(note, "# Hello\nworld\n");

  assert.deepEqual(await readWorktreeTextPreview(worktree, note), {
    name: "readme.md",
    content: "# Hello\nworld\n",
    truncated: false,
  });
});

test("readWorktreeTextPreview rejects relative paths, escapes, directories, images, and binary", async () => {
  const worktree = makeWorktree();
  const note = path.join(worktree, "note.txt");
  writeFileSync(note, "ok");
  mkdirSync(path.join(worktree, "docs"));
  writeFileSync(path.join(worktree, "shot.png"), PNG);
  writeFileSync(path.join(worktree, "photo.jpg"), "not-an-image");
  writeFileSync(path.join(worktree, "hidden.txt"), PNG);
  writeFileSync(path.join(worktree, "blob.bin"), Buffer.from([0x00, 0x01, 0x02, 0x03]));

  const outside = path.join(os.tmpdir(), `ctx-show-text-outside-${process.pid}.txt`);
  writeFileSync(outside, "secret");
  const escapeLink = path.join(worktree, "escape.txt");
  symlinkSync(outside, escapeLink);

  await assert.rejects(readWorktreeTextPreview(worktree, "note.txt"), /absolute/);
  await assert.rejects(readWorktreeTextPreview(worktree, outside), /inside the task worktree/);
  await assert.rejects(readWorktreeTextPreview(worktree, escapeLink), /inside the task worktree/);
  await assert.rejects(readWorktreeTextPreview(worktree, path.join(worktree, "docs")), /not a file/);
  await assert.rejects(readWorktreeTextPreview(worktree, path.join(worktree, "shot.png")), /images or binary/);
  await assert.rejects(readWorktreeTextPreview(worktree, path.join(worktree, "photo.jpg")), /images or binary/);
  await assert.rejects(readWorktreeTextPreview(worktree, path.join(worktree, "hidden.txt")), /images or binary/);
  await assert.rejects(readWorktreeTextPreview(worktree, path.join(worktree, "blob.bin")), /images or binary/);
});

test("readWorktreeTextPreview truncates long text and marks truncated", async () => {
  const worktree = makeWorktree();
  const filePath = path.join(worktree, "long.txt");
  const body = `${"a".repeat(MAX_TEXT_PREVIEW_BYTES)}TAIL`;
  writeFileSync(filePath, body);

  const preview = await readWorktreeTextPreview(worktree, filePath);
  assert.equal(preview.name, "long.txt");
  assert.equal(preview.truncated, true);
  assert.equal(preview.content, "a".repeat(MAX_TEXT_PREVIEW_BYTES));
  assert.equal(preview.content.includes("TAIL"), false);
});
