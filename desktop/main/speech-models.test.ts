import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  POCKET_TTS_MODEL,
  STREAMING_ZIPFORMER_MODEL,
  ensureModelArchive,
  pruneUnusedModelFiles,
} from "./speech-models.js";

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
