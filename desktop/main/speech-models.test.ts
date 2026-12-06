import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import {
  POCKET_TTS_MODEL,
  SENSE_VOICE_MODEL,
  STREAMING_ZIPFORMER_MODEL,
  ensureModelArchive,
  pruneUnusedModelFiles,
  type ModelArchiveSpec,
} from "./speech-models.js";

const execFileAsync = promisify(execFile);

test("speech model specs pin archive integrity", () => {
  for (const spec of [STREAMING_ZIPFORMER_MODEL, SENSE_VOICE_MODEL, POCKET_TTS_MODEL]) {
    assert.match(spec.sha256, /^[a-f0-9]{64}$/);
  }
});

test("ensureModelArchive rejects an archive with the wrong SHA-256", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-speech-checksum-"));
  const staging = path.join(root, "fixture-model");
  mkdirSync(staging, { recursive: true });
  writeFileSync(path.join(staging, "model.onnx"), "fixture");
  const archive = path.join(root, "fixture.tar.bz2");
  await execFileAsync("tar", ["-cjf", archive, "-C", root, "fixture-model"]);

  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/x-bzip2");
    response.end(readFileSync(archive));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const spec: ModelArchiveSpec = {
      modelId: "fixture-model",
      directory: "fixture-model",
      archiveUrl: `http://127.0.0.1:${address.port}/fixture.tar.bz2`,
      maxArchiveBytes: 1024 * 1024,
      sha256: "0".repeat(64),
      requiredFiles: ["model.onnx"],
    };
    await assert.rejects(() => ensureModelArchive(path.join(root, "cache"), spec), /SHA-256 verification/);
    assert.equal(existsSync(path.join(root, "cache", "fixture-model")), false);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("ensureModelArchive rejects link entries before extraction", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ctx-speech-link-"));
  const staging = path.join(root, "fixture-model");
  mkdirSync(staging, { recursive: true });
  writeFileSync(path.join(staging, "model.onnx"), "fixture");
  symlinkSync(path.join(root, "outside.onnx"), path.join(staging, "linked.onnx"));
  const archive = path.join(root, "fixture.tar.bz2");
  await execFileAsync("tar", ["-cjf", archive, "-C", root, "fixture-model"]);
  const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");

  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/x-bzip2");
    response.end(readFileSync(archive));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const spec: ModelArchiveSpec = {
      modelId: "fixture-model",
      directory: "fixture-model",
      archiveUrl: `http://127.0.0.1:${address.port}/fixture.tar.bz2`,
      maxArchiveBytes: 1024 * 1024,
      sha256,
      requiredFiles: ["model.onnx"],
    };
    await assert.rejects(() => ensureModelArchive(path.join(root, "cache"), spec), /unsupported link entry/);
    assert.equal(existsSync(path.join(root, "cache", "fixture-model")), false);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("zipformer spec names the unused fp32 encoder", () => {
  assert.deepEqual(STREAMING_ZIPFORMER_MODEL.unusedFiles, ["encoder-epoch-99-avg-1.onnx"]);
});

test("Pocket TTS spec includes the reference voice and guarded compact archive", () => {
  assert.equal(POCKET_TTS_MODEL.maxArchiveBytes, 110 * 1024 * 1024);
  assert.ok(POCKET_TTS_MODEL.requiredFiles.includes("test_wavs/bria.wav"));
  assert.ok(POCKET_TTS_MODEL.requiredFiles.includes("lm_flow.int8.onnx"));
});

test("pruneUnusedModelFiles deletes listed files and keeps the rest", async () => {
  const modelRoot = mkdtempSync(path.join(os.tmpdir(), "ctx-speech-prune-"));
  writeFileSync(path.join(modelRoot, "encoder-epoch-99-avg-1.int8.onnx"), "int8");
  writeFileSync(path.join(modelRoot, "encoder-epoch-99-avg-1.onnx"), "fp32");
  await pruneUnusedModelFiles(modelRoot, ["encoder-epoch-99-avg-1.onnx"]);
  assert.equal(existsSync(path.join(modelRoot, "encoder-epoch-99-avg-1.onnx")), false);
  assert.equal(existsSync(path.join(modelRoot, "encoder-epoch-99-avg-1.int8.onnx")), true);
});

test("ensureModelArchive prunes unused files from an already-ready model", async () => {
  const cacheDir = mkdtempSync(path.join(os.tmpdir(), "ctx-speech-cache-"));
  const modelRoot = path.join(cacheDir, STREAMING_ZIPFORMER_MODEL.directory);
  mkdirSync(modelRoot, { recursive: true });
  for (const file of STREAMING_ZIPFORMER_MODEL.requiredFiles) {
    const destination = path.join(modelRoot, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, "ok");
  }
  writeFileSync(path.join(modelRoot, "encoder-epoch-99-avg-1.onnx"), "fp32");
  writeFileSync(path.join(modelRoot, "keep-me.txt"), "keep");
  const result = await ensureModelArchive(cacheDir, STREAMING_ZIPFORMER_MODEL);
  assert.equal(result, modelRoot);
  assert.equal(existsSync(path.join(modelRoot, "encoder-epoch-99-avg-1.onnx")), false);
  assert.equal(existsSync(path.join(modelRoot, "keep-me.txt")), true);
  assert.equal(existsSync(path.join(modelRoot, "encoder-epoch-99-avg-1.int8.onnx")), true);
});
