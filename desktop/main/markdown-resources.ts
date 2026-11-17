import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_IMAGE_ATTACHMENT_BYTES, type ImageAttachmentInput } from "../shared/ipc.js";
import { markdownDestination } from "../shared/markdown-resources.js";
import { imageMimeTypeForPath } from "./run-helpers.js";

export async function resolveMarkdownFile(worktreePath: string, destination: string): Promise<string> {
  const target = markdownDestination(destination);
  if (target?.kind !== "local") throw new Error("Expected a local Markdown file path.");
  const filePath = /^file:/i.test(target.value)
    ? fileURLToPath(target.value)
    : decodeURIComponent(target.value.split("#")[0]!).replace(/:\d+(?::\d+)?$/, "");
  if (/[\u0000-\u001f\u007f\\]/.test(filePath)) throw new Error("Invalid Markdown file path.");
  const root = await realpath(worktreePath);
  const resolved = await realpath(path.resolve(root, filePath));
  if (!resolved.startsWith(root + path.sep)) throw new Error("Markdown files must be inside the task worktree.");
  if (!(await stat(resolved)).isFile()) throw new Error("Markdown path is not a regular file.");
  return resolved;
}

export async function readMarkdownImage(worktreePath: string, destination: string): Promise<ImageAttachmentInput> {
  const resolved = await resolveMarkdownFile(worktreePath, destination);
  const mimeType = imageMimeTypeForPath(resolved);
  if (!mimeType) throw new Error("Unsupported Markdown image format.");
  const handle = await open(resolved, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0 || info.size > MAX_IMAGE_ATTACHMENT_BYTES) throw new Error("Markdown image is empty or too large.");
    // Bounded read even if the file grows after stat.
    const buffer = Buffer.alloc(Math.min(info.size + 1, MAX_IMAGE_ATTACHMENT_BYTES + 1));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead === 0 || bytesRead > MAX_IMAGE_ATTACHMENT_BYTES) throw new Error("Markdown image is empty or too large.");
    return { name: path.basename(resolved), mimeType, data: buffer.subarray(0, bytesRead) };
  } finally { await handle.close(); }
}
