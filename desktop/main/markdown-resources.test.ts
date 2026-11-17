import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { MAX_IMAGE_ATTACHMENT_BYTES } from "../shared/ipc.js";
import { readMarkdownImage, resolveMarkdownFile } from "./markdown-resources.js";

test("Markdown resources resolve relative, absolute and file URLs within their task", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "ctx-markdown-"));
  try {
    const root = path.join(temp, "task");
    await mkdir(path.join(root, "docs"), { recursive: true });
    const image = path.join(root, "contact card.png");
    const bytes = Buffer.from("89504e470d0a1a0a", "hex");
    await writeFile(image, bytes);
    await writeFile(path.join(root, "docs", "sales.md"), "# Sales");
    for (const destination of ["contact%20card.png", image, pathToFileURL(image).href]) {
      const result = await readMarkdownImage(root, destination);
      assert.equal(result.name, "contact card.png");
      assert.equal(result.mimeType, "image/png");
      assert.deepEqual(Buffer.from(result.data), bytes);
    }
    assert.equal(await resolveMarkdownFile(root, "docs/sales.md#faq"), await resolveMarkdownFile(root, "docs/sales.md:12"));
    const outside = path.join(temp, "outside.png");
    await writeFile(outside, bytes);
    await symlink(outside, path.join(root, "escape.png"));
    for (const destination of ["../outside.png", "%2e%2e/outside.png", outside, "escape.png", "docs", "missing.png", "https://example.com/x", "javascript:alert(1)"]) {
      await assert.rejects(resolveMarkdownFile(root, destination), /./, destination);
    }
    await assert.rejects(readMarkdownImage(root, "docs/sales.md"), /Unsupported/);
    await writeFile(path.join(root, "empty.png"), "");
    await assert.rejects(readMarkdownImage(root, "empty.png"), /empty or too large/);
    await writeFile(path.join(root, "large.png"), Buffer.alloc(MAX_IMAGE_ATTACHMENT_BYTES + 1));
    await assert.rejects(readMarkdownImage(root, "large.png"), /empty or too large/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
