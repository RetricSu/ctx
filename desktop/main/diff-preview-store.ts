import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import type { ProjectFilePreview, TaskDiffLedgerFile } from "../shared/ipc.js";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const HASH = /^[0-9a-f]{64}$/;
// The largest preview is an 8 MiB image encoded as base64, plus metadata.
const MAX_PREVIEW_JSON_BYTES = 12 * 1024 * 1024;

/** Cold, independently compressed previews. No source text lives in desktop-state.json. */
export class DiffPreviewStore {
  private readonly tails = new Map<string, Promise<unknown>>();
  constructor(private readonly stateRoot: string) {}

  /** Keep capture, ledger commit and pruning together for each task. */
  async withTask<T>(taskId: string, operation: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(taskId) ?? Promise.resolve()).then(operation, operation);
    this.tails.set(taskId, result);
    try {
      return await result;
    } finally {
      if (this.tails.get(taskId) === result) this.tails.delete(taskId);
    }
  }

  async capture(
    taskId: string,
    files: TaskDiffLedgerFile[],
    preview: (file: TaskDiffLedgerFile) => Promise<ProjectFilePreview>,
  ): Promise<TaskDiffLedgerFile[]> {
    const captured = [...files];
    let next = 0;
    let failed = false;
    // Bound both Git subprocesses and in-flight image buffers.
    const results = await Promise.allSettled(Array.from({ length: Math.min(4, files.length) }, async () => {
      try {
        while (!failed && next < files.length) {
          const index = next++;
          const file = files[index]!;
          captured[index] = { ...file, previewHash: await this.put(taskId, await preview(file)) };
        }
      } catch (error) {
        failed = true;
        throw error;
      }
    }));
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
    return captured;
  }

  async read(taskId: string, hash: string): Promise<ProjectFilePreview> {
    if (!HASH.test(hash)) throw new Error("Invalid diff preview hash.");
    const filePath = path.join(this.directory(taskId), `${hash}.json.gz`);
    const entry = await stat(filePath);
    if (!entry.isFile() || entry.size > MAX_PREVIEW_JSON_BYTES + 65_536) throw new Error("Invalid diff preview snapshot size.");
    const json = await decompress(await readFile(filePath), {
      maxOutputLength: MAX_PREVIEW_JSON_BYTES,
    });
    if (digest(json) !== hash) throw new Error("Diff preview snapshot is corrupt.");
    const stored = JSON.parse(json.toString("utf8"));
    return { ...stored, image: stored.image === null ? null : new Uint8Array(Buffer.from(stored.image, "base64")) };
  }

  /** Call only after the new ledger has been committed; failed captures leave the old one readable. */
  async prune(taskId: string, files: TaskDiffLedgerFile[]): Promise<void> {
    const directory = this.directory(taskId);
    const keep = new Set(files.flatMap((file) => file.previewHash ? [`${file.previewHash}.json.gz`] : []));
    const names = await readdir(directory).catch(() => []);
    await Promise.all(names.filter((name) => /^[0-9a-f]{64}\.json\.gz$/.test(name) && !keep.has(name))
      .map((name) => rm(path.join(directory, name), { force: true })));
  }

  async remove(taskId: string): Promise<void> {
    await rm(this.directory(taskId), { recursive: true, force: true });
  }

  private directory(taskId: string): string {
    return path.join(this.stateRoot, "diff-previews", digest(taskId));
  }

  private async put(taskId: string, preview: ProjectFilePreview): Promise<string> {
    const json = Buffer.from(JSON.stringify({
      ...preview,
      image: preview.image ? Buffer.from(preview.image).toString("base64") : null,
    }));
    if (json.length > MAX_PREVIEW_JSON_BYTES) throw new Error("Diff preview exceeds the snapshot size limit.");
    const hash = digest(json);
    const directory = this.directory(taskId);
    const destination = path.join(directory, `${hash}.json.gz`);
    await mkdir(directory, { recursive: true });
    // Repeated terminal captures reuse the exact same blob.
    if (await this.read(taskId, hash).then(() => true, () => false)) return hash;
    const temporary = `${destination}.${randomBytes(8).toString("hex")}.tmp`;
    try {
      await writeFile(temporary, await compress(json, { level: 1 }), { mode: 0o600 });
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
    return hash;
  }
}

function digest(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
