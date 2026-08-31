import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RunEventRecord } from "../shared/ipc.js";

const DEFAULT_MAX_EVENTS = 1_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

export interface RunEventStoreOptions {
  stateRoot: string;
  maxEvents?: number;
  maxBytes?: number;
  now?: () => Date;
  idGenerator?: () => string;
}

export class RunEventStore {
  private readonly maxEvents: number;
  private readonly maxBytes: number;
  private readonly now: () => Date;
  private readonly idGenerator: () => string;
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly options: RunEventStoreOptions) {
    this.maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.now = options.now ?? (() => new Date());
    this.idGenerator = options.idGenerator ?? (() => randomBytes(6).toString("hex"));
  }

  append(input: Omit<RunEventRecord, "id" | "createdAt">): Promise<RunEventRecord> {
    return this.serialized(async () => {
      const record: RunEventRecord = {
        ...structuredClone(input),
        id: `event_${this.idGenerator()}`,
        createdAt: this.now().toISOString(),
      };
      const filePath = this.eventsPath(record.runId);
      await mkdir(path.dirname(filePath), { recursive: true });
      await appendFile(filePath, `${JSON.stringify(record)}\n`, "utf8");
      const info = await stat(filePath);
      const records = await this.read(record.runId, false);
      if (info.size > this.maxBytes || records.length > this.maxEvents) await this.compact(record.runId, records);
      return record;
    });
  }

  list(runId: string): Promise<RunEventRecord[]> {
    return this.serialized(async () => this.read(runId));
  }

  private async compact(runId: string, suppliedRecords?: RunEventRecord[]): Promise<void> {
    const records = suppliedRecords ?? await this.read(runId, false);
    const retained: RunEventRecord[] = [];
    let bytes = 0;
    for (const record of records.slice(-this.maxEvents).reverse()) {
      const size = Buffer.byteLength(JSON.stringify(record)) + 1;
      if (retained.length > 0 && bytes + size > this.maxBytes) break;
      retained.push(record);
      bytes += size;
    }
    retained.reverse();
    const filePath = this.eventsPath(runId);
    const temporary = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      await writeFile(temporary, retained.map((record) => JSON.stringify(record)).join("\n") + (retained.length ? "\n" : ""), "utf8");
      await rename(temporary, filePath);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async read(runId: string, bounded = true): Promise<RunEventRecord[]> {
    const raw = await readFile(this.eventsPath(runId), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    const records = raw.split(/\r?\n/).filter(Boolean).flatMap((line) => {
      try {
        const value = JSON.parse(line) as unknown;
        return isRunEventRecord(value) ? [value] : [];
      } catch {
        return [];
      }
    });
    return bounded ? records.slice(-this.maxEvents) : records;
  }

  private eventsPath(runId: string): string {
    if (!/^[a-zA-Z0-9_-]+$/.test(runId)) throw new Error("Run id has an invalid format.");
    return path.join(this.options.stateRoot, "runs", runId, "events.jsonl");
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation, operation);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}

function isRunEventRecord(value: unknown): value is RunEventRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string"
    && typeof record.runId === "string"
    && typeof record.taskId === "string"
    && ["status", "task-renamed", "text", "tool", "followup", "permission", "permission-replied", "question", "question-replied", "side-review-report", "error", "terminal"].includes(String(record.kind))
    && typeof record.payload === "object"
    && record.payload !== null
    && !Array.isArray(record.payload)
    && typeof record.createdAt === "string";
}
