import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";

/** Inline conversation preview cap — far below the 10MB image attachment limit. */
export const MAX_TEXT_PREVIEW_BYTES = 64 * 1024;

export interface WorktreeTextPreview {
  name: string;
  content: string;
  truncated: boolean;
}

export async function readWorktreeTextPreview(worktreePath: string, filePath: string): Promise<WorktreeTextPreview> {
  if (!path.isAbsolute(filePath)) throw new Error("show_text path must be absolute.");
  const realRoot = await realpath(worktreePath);
  const resolved = await realpath(path.resolve(filePath)).catch(() => null);
  if (!resolved || (resolved !== realRoot && !resolved.startsWith(realRoot + path.sep))) {
    throw new Error("show_text path must be a file inside the task worktree.");
  }
  if (hasImageExtension(resolved)) {
    throw new Error("show_text supports text files, not images or binary files.");
  }
  const info = await stat(resolved);
  if (!info.isFile()) throw new Error("show_text path is not a file.");
  const name = path.basename(resolved);
  if (info.size === 0) return { name, content: "", truncated: false };

  const toRead = Math.min(info.size, MAX_TEXT_PREVIEW_BYTES + 1);
  const buffer = Buffer.alloc(toRead);
  const handle = await open(resolved, "r");
  try {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const slice = buffer.subarray(0, bytesRead);
    if (slice.includes(0) || looksLikeImage(slice)) {
      throw new Error("show_text supports text files, not images or binary files.");
    }
    const truncated = bytesRead > MAX_TEXT_PREVIEW_BYTES || info.size > MAX_TEXT_PREVIEW_BYTES;
    const payload = truncated ? slice.subarray(0, MAX_TEXT_PREVIEW_BYTES) : slice;
    let content = payload.toString("utf8");
    if (content.startsWith("\uFEFF")) content = content.slice(1);
    return { name, content, truncated };
  } finally {
    await handle.close();
  }
}

function hasImageExtension(filePath: string): boolean {
  const extension = path.extname(filePath).toLowerCase();
  return extension === ".png" || extension === ".jpg" || extension === ".jpeg" || extension === ".webp" || extension === ".gif";
}

function looksLikeImage(buffer: Buffer): boolean {
  if (
    buffer.length >= 8
    && buffer[0] === 0x89
    && buffer[1] === 0x50
    && buffer[2] === 0x4e
    && buffer[3] === 0x47
    && buffer[4] === 0x0d
    && buffer[5] === 0x0a
    && buffer[6] === 0x1a
    && buffer[7] === 0x0a
  ) return true;
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (buffer.length >= 6) {
    const gif = buffer.subarray(0, 6).toString("ascii");
    if (gif === "GIF87a" || gif === "GIF89a") return true;
  }
  return buffer.length >= 12
    && buffer.subarray(0, 4).toString("ascii") === "RIFF"
    && buffer.subarray(8, 12).toString("ascii") === "WEBP";
}
