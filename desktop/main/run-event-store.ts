import { createHash, randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, stat, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import { MAX_IMAGE_ATTACHMENT_BYTES, type ImageAttachmentInput, type ImageAttachmentMetadata, type RunEventRecord } from "../shared/ipc.js";

const DEFAULT_MAX_EVENTS = 1_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

export interface RunEventStoreOptions {
  stateRoot: string;
  maxEvents?: number;
  maxBytes?: number;
  now?: () => Date;
  idGenerator?: () => string;
}

interface RunEventFileTail {
  last: RunEventRecord;
  lastLineBytes: number;
  fileSize: number;
  count: number;
  /** False when the last line is torn or not the parseable tail; never truncate then. */
  replaceable: boolean;
  terminated: boolean;
}

export class RunEventStore {
  private readonly maxEvents: number;
  private readonly maxBytes: number;
  private readonly now: () => Date;
  private readonly idGenerator: () => string;
  private tail: Promise<void> = Promise.resolve();
  private lastSequence: number | null = null;
  private readonly fileTails = new Map<string, RunEventFileTail>();

  constructor(private readonly options: RunEventStoreOptions) {
    this.maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.now = options.now ?? (() => new Date());
    this.idGenerator = options.idGenerator ?? (() => randomBytes(6).toString("hex"));
  }

  append(input: Omit<RunEventRecord, "id" | "sequence" | "createdAt">): Promise<RunEventRecord> {
    return this.serialized(async () => {
      let fileTail = await this.loadFileTail(input.runId);
      const merged = await this.mergeConsecutiveText(input, fileTail);
      if (merged) return merged;
      fileTail = this.fileTails.get(input.runId) ?? await this.loadFileTail(input.runId);
      const now = this.now();
      const record: RunEventRecord = {
        ...structuredClone(input),
        id: `event_${this.idGenerator()}`,
        sequence: await this.reserveSequence(now),
        createdAt: now.toISOString(),
      };
      const filePath = this.eventsPath(record.runId);
      await mkdir(path.dirname(filePath), { recursive: true });
      fileTail = await this.sealUnterminatedTail(filePath, fileTail);
      const line = `${JSON.stringify(record)}\n`;
      const lineBytes = Buffer.byteLength(line);
      await appendFile(filePath, line, "utf8");
      this.fileTails.set(record.runId, {
        last: record,
        lastLineBytes: lineBytes,
        fileSize: (fileTail?.fileSize ?? 0) + lineBytes,
        count: (fileTail?.count ?? 0) + 1,
        replaceable: true,
        terminated: true,
      });
      await this.compactIfNeeded(record.runId);
      return record;
    });
  }

  list(runId: string): Promise<RunEventRecord[]> {
    return this.serialized(async () => this.read(runId));
  }

  async rewriteRecord(
    runId: string,
    predicate: (record: RunEventRecord) => boolean,
    updater: (record: RunEventRecord) => RunEventRecord,
  ): Promise<boolean> {
    return this.serialized(async () => {
      const records = await this.read(runId, false);
      let changed = false;
      const updatedRecords = records.map((record) => {
        if (predicate(record)) {
          changed = true;
          return updater(record);
        }
        return record;
      });
      if (!changed) return false;
      const filePath = this.eventsPath(runId);
      const contents = updatedRecords.map((record) => `${JSON.stringify(record)}\n`).join("");
      await writeFile(filePath, contents, "utf8");
      this.fileTails.delete(runId);
      return true;
    });
  }

  eventsFile(runId: string): string {
    return this.eventsPath(runId);
  }

  runDirectory(runId: string): string {
    return path.dirname(this.eventsPath(runId));
  }

  async saveImageAttachments(attachments: ImageAttachmentInput[]): Promise<ImageAttachmentMetadata[]> {
    if (attachments.length === 0) return [];
    await mkdir(this.attachmentsPath(), { recursive: true });
    return Promise.all(attachments.map(async (attachment) => {
      const storageId = createHash("sha256").update(attachment.data).digest("hex");
      try {
        await writeFile(this.attachmentsPath(storageId), attachment.data, { flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      return {
        name: attachment.name,
        mimeType: attachment.mimeType,
        size: attachment.data.byteLength,
        storageId,
      };
    }));
  }

  async readImageAttachment(storageId: string): Promise<Uint8Array> {
    const filePath = this.attachmentsPath(storageId);
    const info = await stat(filePath);
    if (!info.isFile() || info.size === 0 || info.size > MAX_IMAGE_ATTACHMENT_BYTES) {
      throw new Error("Stored image attachment is invalid.");
    }
    return new Uint8Array(await readFile(filePath));
  }

  private async compactIfNeeded(runId: string): Promise<void> {
    const fileTail = this.fileTails.get(runId);
    if (!fileTail) return;
    if (fileTail.count <= this.maxEvents && fileTail.fileSize <= this.maxBytes) return;
    await this.compact(runId);
  }

  private async compact(runId: string, suppliedRecords?: RunEventRecord[]): Promise<void> {
    const records = compactRunEvents(suppliedRecords ?? await this.read(runId, false), this.maxEvents, this.maxBytes);
    const filePath = this.eventsPath(runId);
    const temporary = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    const contents = records.map((record) => JSON.stringify(record)).join("\n") + (records.length ? "\n" : "");
    try {
      await writeFile(temporary, contents, "utf8");
      await rename(temporary, filePath);
    } catch (error) {
      this.fileTails.delete(runId);
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
    const last = records.at(-1);
    if (!last) {
      this.fileTails.delete(runId);
      return;
    }
    this.fileTails.set(runId, {
      last,
      lastLineBytes: Buffer.byteLength(`${JSON.stringify(last)}\n`),
      fileSize: Buffer.byteLength(contents),
      count: records.length,
      replaceable: true,
      terminated: true,
    });
  }

  private async sealUnterminatedTail(filePath: string, fileTail: RunEventFileTail | null): Promise<RunEventFileTail | null> {
    if (!fileTail || fileTail.terminated || fileTail.fileSize <= 0) return fileTail;
    await appendFile(filePath, "\n", "utf8");
    return { ...fileTail, fileSize: fileTail.fileSize + 1, lastLineBytes: fileTail.lastLineBytes + 1, terminated: true };
  }

  private async mergeConsecutiveText(
    input: Omit<RunEventRecord, "id" | "sequence" | "createdAt">,
    fileTail: RunEventFileTail | null,
  ): Promise<RunEventRecord | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const previousText = fileTail?.replaceable ? textPayload(fileTail.last) : null;
      const nextText = incomingTextPayload(input);
      if (!fileTail || !previousText || !nextText || previousText.sessionId !== nextText.sessionId) return null;
      if (!await this.tailStillOnDisk(input.runId, fileTail)) {
        fileTail = await this.loadFileTail(input.runId);
        continue;
      }
      const merged: RunEventRecord = {
        ...fileTail.last,
        payload: { ...fileTail.last.payload, text: `${previousText.text}${nextText.text}` },
      };
      await this.replaceLastRecord(input.runId, fileTail, merged);
      await this.compactIfNeeded(input.runId);
      return merged;
    }
    return null;
  }

  private async tailStillOnDisk(runId: string, fileTail: RunEventFileTail): Promise<boolean> {
    const info = await stat(this.eventsPath(runId)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (info?.size === fileTail.fileSize) return true;
    this.fileTails.delete(runId);
    return false;
  }

  private async loadFileTail(runId: string): Promise<RunEventFileTail | null> {
    const cached = this.fileTails.get(runId);
    if (cached) return cached;
    const filePath = this.eventsPath(runId);
    const raw = await readFile(filePath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    if (!raw) return null;
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const records = lines.flatMap((line) => parseRunEventLine(line));
    const last = records.at(-1);
    const lastLine = lines.at(-1);
    if (!last || lastLine === undefined) return null;
    const parsedLastLine = parseRunEventLine(lastLine)[0];
    const newlineBytes = trailingNewlineBytes(raw);
    const tail: RunEventFileTail = {
      last,
      lastLineBytes: Buffer.byteLength(lastLine) + newlineBytes,
      fileSize: Buffer.byteLength(raw),
      count: records.length,
      replaceable: parsedLastLine?.id === last.id,
      terminated: newlineBytes > 0,
    };
    this.fileTails.set(runId, tail);
    return tail;
  }

  private async replaceLastRecord(runId: string, fileTail: RunEventFileTail, merged: RunEventRecord): Promise<void> {
    const filePath = this.eventsPath(runId);
    const start = fileTail.fileSize - fileTail.lastLineBytes;
    const line = `${JSON.stringify(merged)}\n`;
    const lineBytes = Buffer.byteLength(line);
    try {
      if (start < 0) throw new Error("Run event tail is invalid.");
      // Truncate-then-append is not crash-atomic: a crash can drop or tear the last
      // line. Readers skip invalid JSONL, and the next append only merges when that
      // last line still parses as `last`.
      await truncate(filePath, start);
      await appendFile(filePath, line, "utf8");
    } catch (error) {
      this.fileTails.delete(runId);
      throw error;
    }
    this.fileTails.set(runId, {
      last: merged,
      lastLineBytes: lineBytes,
      fileSize: start + lineBytes,
      count: fileTail.count,
      replaceable: true,
      terminated: true,
    });
  }

  private async read(runId: string, bounded = true): Promise<RunEventRecord[]> {
    const raw = await readFile(this.eventsPath(runId), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    const records = raw.split(/\r?\n/).filter(Boolean).flatMap((line) => parseRunEventLine(line));
    return bounded ? records.slice(-this.maxEvents) : records;
  }

  private eventsPath(runId: string): string {
    if (!/^[a-zA-Z0-9_-]+$/.test(runId)) throw new Error("Run id has an invalid format.");
    return path.join(this.options.stateRoot, "runs", runId, "events.jsonl");
  }

  private attachmentsPath(storageId?: string): string {
    if (storageId !== undefined && !/^[a-f0-9]{64}$/.test(storageId)) {
      throw new Error("Image attachment id has an invalid format.");
    }
    return path.join(this.options.stateRoot, "image-attachments", storageId ?? "");
  }

  private async reserveSequence(now: Date): Promise<number> {
    const filePath = path.join(this.options.stateRoot, "run-event-sequence");
    if (this.lastSequence === null) {
      const raw = await readFile(filePath, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "";
        throw error;
      });
      const stored = Number(raw.trim());
      this.lastSequence = Number.isSafeInteger(stored) && stored >= 0 ? stored : 0;
    }
    const sequence = Math.max(this.lastSequence + 1, now.getTime() * 1_000);
    const temporary = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await mkdir(this.options.stateRoot, { recursive: true });
    try {
      await writeFile(temporary, String(sequence), "utf8");
      await rename(temporary, filePath);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
    this.lastSequence = sequence;
    return sequence;
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation, operation);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}

const CONVERSATION_EVENT_KINDS = new Set<RunEventRecord["kind"]>([
  "followup",
  "text",
  "image",
  "text-preview",
  "side-chat-summary",
  "side-review-report",
  "error",
  "permission",
  "question",
  "question-replied",
]);

function compactRunEvents(records: RunEventRecord[], maxEvents: number, maxBytes: number): RunEventRecord[] {
  const coalesced = coalesceConsecutiveText(records);
  const conversation: RunEventRecord[] = [];
  const optional: RunEventRecord[] = [];
  for (const record of coalesced) {
    if (CONVERSATION_EVENT_KINDS.has(record.kind)) conversation.push(record);
    else optional.push(record);
  }
  const selected = new Set<string>();
  let bytes = 0;
  const consider = (record: RunEventRecord): boolean => {
    if (selected.size >= maxEvents) return false;
    const size = Buffer.byteLength(JSON.stringify(record)) + 1;
    if (selected.size > 0 && bytes + size > maxBytes) return false;
    selected.add(record.id);
    bytes += size;
    return true;
  };
  for (const record of conversation.slice().reverse()) consider(record);
  for (const record of optional.slice().reverse()) consider(record);
  return coalesced.filter((record) => selected.has(record.id));
}

function coalesceConsecutiveText(records: RunEventRecord[]): RunEventRecord[] {
  const coalesced: RunEventRecord[] = [];
  for (const record of records) {
    const previous = coalesced.at(-1);
    const previousText = previous ? textPayload(previous) : null;
    const nextText = textPayload(record);
    if (previous && previousText && nextText && previousText.sessionId === nextText.sessionId) {
      coalesced[coalesced.length - 1] = {
        ...previous,
        payload: { ...previous.payload, text: `${previousText.text}${nextText.text}` },
      };
      continue;
    }
    coalesced.push(record);
  }
  return coalesced;
}

function textPayload(record: RunEventRecord): { sessionId: string; text: string } | null {
  return parseTextPayload(record.kind, record.payload);
}

function incomingTextPayload(
  record: Omit<RunEventRecord, "id" | "sequence" | "createdAt">,
): { sessionId: string; text: string } | null {
  return parseTextPayload(record.kind, record.payload);
}

function parseTextPayload(
  kind: RunEventRecord["kind"],
  payload: Record<string, unknown>,
): { sessionId: string; text: string } | null {
  if (kind !== "text") return null;
  const sessionId = payload.sessionId;
  const text = payload.text;
  if (typeof sessionId !== "string" || typeof text !== "string") return null;
  return { sessionId, text };
}

function parseRunEventLine(line: string): RunEventRecord[] {
  try {
    const value = JSON.parse(line) as unknown;
    return isRunEventRecord(value) ? [value] : [];
  } catch {
    return [];
  }
}

function trailingNewlineBytes(raw: string): number {
  if (raw.endsWith("\r\n")) return 2;
  if (raw.endsWith("\n")) return 1;
  return 0;
}

function isRunEventRecord(value: unknown): value is RunEventRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string"
    && (record.sequence === undefined || (typeof record.sequence === "number" && Number.isSafeInteger(record.sequence) && record.sequence >= 0))
    && typeof record.runId === "string"
    && typeof record.taskId === "string"
    && ["status", "task-renamed", "text", "tool", "image", "text-preview", "followup", "permission", "permission-replied", "question", "question-replied", "side-chat-summary", "side-review-report", "error", "terminal"].includes(String(record.kind))
    && typeof record.payload === "object"
    && record.payload !== null
    && !Array.isArray(record.payload)
    && typeof record.createdAt === "string";
}
