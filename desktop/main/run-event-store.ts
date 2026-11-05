import { createHash, randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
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
  physicalLast: RunEventRecord;
  streamId?: string | undefined;
  nextPartIndex: number;
  lastLineBytes: number;
  fileSize: number;
  physicalCount: number;
  logicalCount: number;
  count: number;
  /** False when the last line is torn or not the parseable tail; never merge chunks then. */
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
      const id = `event_${this.idGenerator()}`;
      const sequence = await this.reserveSequence(now);
      const incomingText = incomingTextPayload(input);
      const isText = incomingText !== null;
      const record: RunEventRecord = {
        ...structuredClone(input),
        id,
        sequence,
        createdAt: now.toISOString(),
        ...(isText
          ? {
              payload: {
                ...structuredClone(input.payload),
                partIndex: 0,
                streamId: id,
              },
            }
          : {}),
      };
      const filePath = this.eventsPath(record.runId);
      await mkdir(path.dirname(filePath), { recursive: true });
      fileTail = await this.sealUnterminatedTail(filePath, fileTail);
      const line = `${JSON.stringify(record)}\n`;
      const lineBytes = Buffer.byteLength(line);
      await appendFile(filePath, line, "utf8");

      const returnedRecord: RunEventRecord = isText
        ? {
            ...record,
            payload: {
              ...structuredClone(input.payload),
              sessionId: incomingText.sessionId,
              text: incomingText.text,
            },
          }
        : record;

      const physicalCount = (fileTail?.physicalCount ?? 0) + 1;
      const logicalCount = (fileTail?.logicalCount ?? 0) + 1;
      this.fileTails.set(record.runId, {
        last: returnedRecord,
        physicalLast: record,
        streamId: isText ? id : undefined,
        nextPartIndex: isText ? 1 : 0,
        lastLineBytes: lineBytes,
        fileSize: (fileTail?.fileSize ?? 0) + lineBytes,
        physicalCount,
        logicalCount,
        count: logicalCount,
        replaceable: true,
        terminated: true,
      });
      await this.compactIfNeeded(record.runId);
      return returnedRecord;
    });
  }

  list(runId: string): Promise<RunEventRecord[]> {
    return this.serialized(async () => this.read(runId));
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

  compact(runId: string): Promise<void> {
    return this.serialized(async () => this.compactInternal(runId));
  }

  private async compactIfNeeded(runId: string): Promise<void> {
    const fileTail = this.fileTails.get(runId);
    if (!fileTail) return;
    if (fileTail.logicalCount <= this.maxEvents && fileTail.fileSize <= this.maxBytes) return;
    await this.compactInternal(runId);
  }

  private async compactInternal(runId: string, suppliedRecords?: RunEventRecord[]): Promise<void> {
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
    const lastLineBytes = Buffer.byteLength(`${JSON.stringify(last)}\n`);
    const fileSize = Buffer.byteLength(contents);
    const lastText = textPayload(last);
    this.fileTails.set(runId, {
      last,
      physicalLast: last,
      streamId: lastText ? (lastText.streamId ?? last.id) : undefined,
      nextPartIndex: lastText ? 1 : 0,
      lastLineBytes,
      fileSize,
      physicalCount: records.length,
      logicalCount: records.length,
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
      const now = this.now();
      const streamId = fileTail.streamId ?? fileTail.last.id;
      const partIndex = fileTail.nextPartIndex;
      const chunkRecord: RunEventRecord = {
        ...structuredClone(input),
        id: `event_${this.idGenerator()}`,
        sequence: fileTail.last.sequence,
        createdAt: now.toISOString(),
        payload: {
          ...structuredClone(input.payload),
          sessionId: nextText.sessionId,
          text: nextText.text,
          partIndex,
          streamId,
        },
      };
      const filePath = this.eventsPath(input.runId);
      const line = `${JSON.stringify(chunkRecord)}\n`;
      const lineBytes = Buffer.byteLength(line);
      try {
        await appendFile(filePath, line, "utf8");
      } catch (error) {
        this.fileTails.delete(input.runId);
        throw error;
      }

      const cumulativeText = `${previousText.text}${nextText.text}`;
      const { partIndex: _p, streamId: _s, ...cleanPayload } = fileTail.last.payload;
      cleanPayload.sessionId = nextText.sessionId;
      cleanPayload.text = cumulativeText;
      const merged: RunEventRecord = {
        ...fileTail.last,
        payload: cleanPayload,
      };

      this.fileTails.set(input.runId, {
        last: merged,
        physicalLast: chunkRecord,
        streamId,
        nextPartIndex: partIndex + 1,
        lastLineBytes: lineBytes,
        fileSize: fileTail.fileSize + lineBytes,
        physicalCount: fileTail.physicalCount + 1,
        logicalCount: fileTail.logicalCount,
        count: fileTail.logicalCount,
        replaceable: true,
        terminated: true,
      });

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
    const isTerminated = newlineBytes > 0;
    const isReplaceable = (parsedLastLine?.id === last.id) && isTerminated;

    const tailTextInfo = textPayload(last);
    let logicalTailLast = last;
    let streamId: string | undefined = undefined;
    let nextPartIndex = 0;

    if (tailTextInfo && isReplaceable) {
      streamId = tailTextInfo.streamId ?? last.id;
      const targetSessionId = tailTextInfo.sessionId;
      const tailChunks: Array<{ record: RunEventRecord; text: string; partIndex: number }> = [];

      for (let i = records.length - 1; i >= 0; i--) {
        const rec = records[i]!;
        const p = textPayload(rec);
        if (!p || p.sessionId !== targetSessionId) break;
        if (tailTextInfo.streamId !== undefined && p.streamId !== streamId) break;
        const partIdx = p.partIndex ?? tailChunks.length;
        tailChunks.unshift({ record: rec, text: p.text, partIndex: partIdx });
        if (p.partIndex === 0) break;
      }

      if (tailChunks.length > 0) {
        tailChunks.sort((a, b) => a.partIndex - b.partIndex);
        const firstChunk = tailChunks[0]!.record;
        const combinedText = tailChunks.map((c) => c.text).join("");
        const highestPartIndex = Math.max(...tailChunks.map((c) => c.partIndex));
        nextPartIndex = highestPartIndex + 1;
        const { partIndex: _p, streamId: _s, ...cleanPayload } = firstChunk.payload;
        cleanPayload.sessionId = targetSessionId;
        cleanPayload.text = combinedText;
        logicalTailLast = {
          ...firstChunk,
          payload: cleanPayload,
        };
      }
    }

    const coalesced = coalesceConsecutiveText(records);
    const tail: RunEventFileTail = {
      last: logicalTailLast,
      physicalLast: last,
      streamId,
      nextPartIndex,
      lastLineBytes: Buffer.byteLength(lastLine) + newlineBytes,
      fileSize: Buffer.byteLength(raw),
      physicalCount: records.length,
      logicalCount: coalesced.length,
      count: coalesced.length,
      replaceable: isReplaceable,
      terminated: isTerminated,
    };
    this.fileTails.set(runId, tail);
    return tail;
  }

  private async read(runId: string, bounded = true): Promise<RunEventRecord[]> {
    const raw = await readFile(this.eventsPath(runId), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    const records = raw.split(/\r?\n/).filter(Boolean).flatMap((line) => parseRunEventLine(line));
    const coalesced = coalesceConsecutiveText(records);
    return bounded ? coalesced.slice(-this.maxEvents) : coalesced;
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
  let currentGroup: {
    first: RunEventRecord;
    streamId: string;
    sessionId: string;
    chunks: Array<{ text: string; partIndex: number }>;
  } | null = null;

  const flushGroup = () => {
    if (!currentGroup) return;
    currentGroup.chunks.sort((a, b) => a.partIndex - b.partIndex);
    const combinedText = currentGroup.chunks.map((c) => c.text).join("");
    const { partIndex: _p, streamId: _s, ...cleanPayload } = currentGroup.first.payload;
    cleanPayload.sessionId = currentGroup.sessionId;
    cleanPayload.text = combinedText;
    coalesced.push({
      ...currentGroup.first,
      payload: cleanPayload,
    });
    currentGroup = null;
  };

  for (const record of records) {
    const textInfo = textPayload(record);
    if (!textInfo) {
      flushGroup();
      coalesced.push(record);
      continue;
    }

    const streamId = textInfo.streamId ?? record.id;
    const partIndex: number = textInfo.partIndex ?? (currentGroup && currentGroup.sessionId === textInfo.sessionId ? currentGroup.chunks.length : 0);

    if (currentGroup) {
      const canMerge = currentGroup.sessionId === textInfo.sessionId
        && (textInfo.streamId !== undefined ? currentGroup.streamId === streamId : true)
        && (textInfo.partIndex !== undefined ? textInfo.partIndex > 0 : true);

      if (canMerge) {
        currentGroup.chunks.push({
          text: textInfo.text,
          partIndex,
        });
        continue;
      }
      flushGroup();
    }

    currentGroup = {
      first: record,
      streamId,
      sessionId: textInfo.sessionId,
      chunks: [{
        text: textInfo.text,
        partIndex,
      }],
    };
  }

  flushGroup();
  return coalesced;
}

interface ParsedTextPayload {
  sessionId: string;
  text: string;
  partIndex?: number | undefined;
  streamId?: string | undefined;
}

function textPayload(record: RunEventRecord): ParsedTextPayload | null {
  return parseTextPayload(record.kind, record.payload);
}

function incomingTextPayload(
  record: Omit<RunEventRecord, "id" | "sequence" | "createdAt">,
): ParsedTextPayload | null {
  return parseTextPayload(record.kind, record.payload);
}

function parseTextPayload(
  kind: RunEventRecord["kind"],
  payload: Record<string, unknown>,
): ParsedTextPayload | null {
  if (kind !== "text") return null;
  const sessionId = payload.sessionId;
  const text = payload.text;
  if (typeof sessionId !== "string" || typeof text !== "string") return null;
  const partIndex = typeof payload.partIndex === "number" && Number.isSafeInteger(payload.partIndex) && payload.partIndex >= 0
    ? payload.partIndex
    : undefined;
  const streamId = typeof payload.streamId === "string" && payload.streamId.length > 0
    ? payload.streamId
    : undefined;
  return { sessionId, text, partIndex, streamId };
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
    && ["status", "task-renamed", "task-deleted", "text", "tool", "image", "text-preview", "followup", "permission", "permission-replied", "question", "question-replied", "side-chat-summary", "side-review-report", "error", "terminal"].includes(String(record.kind))
    && typeof record.payload === "object"
    && record.payload !== null
    && !Array.isArray(record.payload)
    && typeof record.createdAt === "string";
}
