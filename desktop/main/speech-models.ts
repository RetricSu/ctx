import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline as streamPipeline } from "node:stream/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ModelArchiveSpec {
  /** Human-readable model id shown in capability details and errors. */
  modelId: string;
  /** Directory name inside the cache that holds the extracted model. */
  directory: string;
  /** Download URL of the tar.bz2 archive. */
  archiveUrl: string;
  /** Hard download cap; archives beyond this are rejected while downloading. */
  maxArchiveBytes: number;
  /** SHA-256 digest of the downloaded archive, checked before extraction. */
  sha256: string;
  /** Files that must exist (relative to the model root) for the model to be usable. */
  requiredFiles: string[];
  /** Extra archive files the runtime never reads; deleted after extract and on later startups. */
  unusedFiles?: string[];
}

/** Streaming bilingual Chinese-English zipformer for live partial transcripts.
 * The `-mobile` archive still ships a 241 MB fp32 encoder beside the int8 weights. */
export const STREAMING_ZIPFORMER_MODEL: ModelArchiveSpec = {
  modelId: "sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20",
  directory: "sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20-mobile",
  archiveUrl:
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20-mobile.tar.bz2",
  maxArchiveBytes: 400 * 1024 * 1024,
  sha256: "45b8d04fe8faf5146397ff2e71d90ca8effdfcbe9adc30fdce769e92cabd6b03",
  requiredFiles: [
    "encoder-epoch-99-avg-1.int8.onnx",
    // The mobile archive ships the decoder in fp32 only; it is 14 MB.
    "decoder-epoch-99-avg-1.onnx",
    "joiner-epoch-99-avg-1.int8.onnx",
    "tokens.txt",
  ],
  unusedFiles: ["encoder-epoch-99-avg-1.onnx"],
};

/** SenseVoice small for the high-quality final pass after streaming stops. */
export const SENSE_VOICE_MODEL: ModelArchiveSpec = {
  modelId: "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17",
  directory: "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17",
  archiveUrl:
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2",
  maxArchiveBytes: 260 * 1024 * 1024,
  sha256: "7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e",
  requiredFiles: ["model.int8.onnx", "tokens.txt"],
};

/** Pocket TTS int8 English model used by the phone line. */
export const POCKET_TTS_MODEL: ModelArchiveSpec = {
  modelId: "sherpa-onnx-pocket-tts-int8-2026-01-26",
  directory: "sherpa-onnx-pocket-tts-int8-2026-01-26",
  archiveUrl:
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2",
  maxArchiveBytes: 110 * 1024 * 1024,
  sha256: "f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293",
  requiredFiles: [
    "lm_flow.int8.onnx",
    "lm_main.int8.onnx",
    "encoder.onnx",
    "decoder.int8.onnx",
    "text_conditioner.onnx",
    "vocab.json",
    "token_scores.json",
    "test_wavs/bria.wav",
  ],
};

export async function modelIsReady(modelRoot: string, requiredFiles: string[]): Promise<boolean> {
  return Promise.all(
    requiredFiles.map((entry) => access(path.join(modelRoot, entry)).then(() => true, () => false)),
  ).then((results) => results.every(Boolean));
}

/**
 * Ensures a sherpa-onnx model archive is downloaded and extracted under
 * `cacheDir`, returning the model root. Downloads stage in a temporary
 * directory and rename atomically so an interrupted download never leaves a
 * half-extracted model behind.
 */
export async function ensureModelArchive(cacheDir: string, spec: ModelArchiveSpec): Promise<string> {
  const modelRoot = path.join(cacheDir, spec.directory);
  if (await modelIsReady(modelRoot, spec.requiredFiles)) {
    await pruneUnusedModelFiles(modelRoot, spec.unusedFiles);
    return modelRoot;
  }
  await mkdir(cacheDir, { recursive: true });
  const staging = await mkdtemp(path.join(cacheDir, `.${spec.directory}-download-`));
  const archivePath = path.join(staging, "model.tar.bz2");
  try {
    await downloadModelArchive(archivePath, spec);
    const actualSha256 = await sha256File(archivePath);
    if (actualSha256 !== spec.sha256.toLowerCase()) {
      throw new Error(
        `Downloaded speech model ${spec.modelId} failed SHA-256 verification (expected ${spec.sha256}, got ${actualSha256}).`,
      );
    }
    await assertSafeArchiveEntries(archivePath, spec);
    try {
      await execFileAsync("tar", ["-xjf", archivePath, "-C", staging]);
    } catch (error) {
      throw new Error(
        `Could not extract the local speech model ${spec.modelId}. Ensure the system tar command supports bzip2. ${errorMessage(error)}`,
      );
    }
    const extracted = path.join(staging, spec.directory);
    if (!(await modelIsReady(extracted, spec.requiredFiles))) {
      throw new Error(`Downloaded speech model ${spec.modelId} is incomplete.`);
    }
    await pruneUnusedModelFiles(extracted, spec.unusedFiles);
    await rm(modelRoot, { recursive: true, force: true });
    await rename(extracted, modelRoot);
    return modelRoot;
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function pruneUnusedModelFiles(modelRoot: string, unusedFiles: string[] = []): Promise<void> {
  await Promise.all(unusedFiles.map((entry) => {
    if (path.isAbsolute(entry) || entry.split(/[/\\]/).includes("..")) {
      throw new Error(`Invalid unused model file path: ${entry}`);
    }
    return rm(path.join(modelRoot, entry), { force: true });
  }));
}

async function assertSafeArchiveEntries(archivePath: string, spec: ModelArchiveSpec): Promise<void> {
  const [{ stdout: names }, { stdout: verbose }] = await Promise.all([
    execFileAsync("tar", ["-tjf", archivePath], { maxBuffer: 16 * 1024 * 1024 }),
    execFileAsync("tar", ["-tvjf", archivePath], { maxBuffer: 16 * 1024 * 1024 }),
  ]);
  for (const name of names.split("\n")) {
    if (!name) continue;
    const normalized = path.posix.normalize(name);
    if (
      name.startsWith("/") ||
      name.includes("\\") ||
      normalized === ".." ||
      normalized.startsWith("../") ||
      normalized.includes("/../")
    ) {
      throw new Error(`Downloaded speech model ${spec.modelId} contains an unsafe archive path: ${name}`);
    }
  }
  for (const line of verbose.split("\n")) {
    const entryType = line[0];
    if (entryType === "l" || entryType === "h") {
      throw new Error(`Downloaded speech model ${spec.modelId} contains an unsupported link entry.`);
    }
  }
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

async function downloadModelArchive(destination: string, spec: ModelArchiveSpec): Promise<void> {
  const response = await fetch(spec.archiveUrl, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Could not download ${spec.modelId}: HTTP ${response.status}.`);
  }
  const declaredSize = Number(response.headers.get("content-length") ?? "0");
  if (declaredSize > spec.maxArchiveBytes) {
    throw new Error(`Speech model ${spec.modelId} archive exceeds the download limit.`);
  }
  let received = 0;
  const source = Readable.fromWeb(response.body as never);
  source.on("data", (chunk: Buffer) => {
    received += chunk.byteLength;
    if (received > spec.maxArchiveBytes) {
      source.destroy(new Error(`Speech model ${spec.modelId} archive exceeds the download limit.`));
    }
  });
  await streamPipeline(source, createWriteStream(destination, { flags: "wx" }));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
