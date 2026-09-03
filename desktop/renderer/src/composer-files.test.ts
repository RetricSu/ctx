import assert from "node:assert/strict";
import test from "node:test";
import {
  composerTaskTitle,
  formatFileAttachmentsForMessage,
  imageMimeTypeForFile,
  isProbablyText,
  looksLikeTextFile,
  readTextFileAttachment,
} from "./composer-files.js";

test("images are recognized by mime type or extension when the OS leaves type empty", () => {
  assert.equal(imageMimeTypeForFile({ name: "shot.PNG", type: "" }), "image/png");
  assert.equal(imageMimeTypeForFile({ name: "photo", type: "image/jpeg" }), "image/jpeg");
  assert.equal(imageMimeTypeForFile({ name: "notes.md", type: "" }), null);
});

test("markdown and scripts count as text even without a mime type", () => {
  assert.equal(looksLikeTextFile({ name: "notes.md", type: "" }), true);
  assert.equal(looksLikeTextFile({ name: "setup.sh", type: "" }), true);
  assert.equal(looksLikeTextFile({ name: "app.ts", type: "application/octet-stream" }), true);
  assert.equal(looksLikeTextFile({ name: "Makefile", type: "" }), true);
  assert.equal(looksLikeTextFile({ name: "archive.zip", type: "" }), false);
});

test("null bytes and empty buffers are not treated as text", () => {
  assert.equal(isProbablyText(new Uint8Array([0x68, 0x69, 0x0])), false);
  assert.equal(isProbablyText(new Uint8Array()), false);
  assert.equal(isProbablyText(new TextEncoder().encode("#!/bin/bash\necho hi\n")), true);
});

test("text attachments are decoded and BOM-stripped", async () => {
  const file = new File(["\uFEFF# Title\n"], "notes.md", { type: "" });
  assert.equal(await readTextFileAttachment(file), "# Title\n");
});

test("file attachments are appended as fenced blocks without breaking inner fences", () => {
  const message = formatFileAttachmentsForMessage("Please review", [
    { id: "1", name: "notes.md", text: "Use ```ts\nconst x = 1\n``` inside" },
    { id: "2", name: "setup.sh", text: "echo hi" },
  ]);
  assert.match(message, /^Please review\n\nAttached file `notes.md`:\n\n````markdown\n/);
  assert.match(message, /Attached file `setup.sh`:\n\n```bash\necho hi\n```$/);
});

test("a file-only composer still has a short task title", () => {
  assert.equal(composerTaskTitle("  ship it  ", [{ id: "1", name: "notes.md", text: "x" }], 0), "ship it");
  assert.equal(composerTaskTitle("", [{ id: "1", name: "notes.md", text: "x" }], 2), "Review notes.md");
  assert.equal(composerTaskTitle("", [
    { id: "1", name: "a.md", text: "a" },
    { id: "2", name: "b.sh", text: "b" },
  ], 0), "Review the attached files");
  assert.equal(composerTaskTitle("", [], 1), "Review the attached image");
});
