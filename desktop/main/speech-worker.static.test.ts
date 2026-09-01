import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const workerSource = readFileSync(path.join(process.cwd(), "desktop", "main", "speech-worker.ts"), "utf8");

test("local STT uses whisper-small, detects language, and chunks long recordings", () => {
  assert.match(workerSource, /onnx-community\/whisper-small/);
  assert.match(workerSource, /detectSpeechLanguage/);
  assert.match(workerSource, /decoder_input_ids: \[startToken\]/);
  assert.match(workerSource, /chunk_length_s: 30/);
  assert.match(workerSource, /audioHasSpeech/);
});

test("local TTS uses the worker-safe synchronous sherpa path and the complete bilingual text rules", () => {
  assert.match(workerSource, /synthesizer\.generate\(\{/);
  assert.doesNotMatch(workerSource, /synthesizer\.generateAsync\(/);
  assert.match(workerSource, /enableExternalBuffer: false/);
  assert.match(workerSource, /replace\(\/❓\/gu, "\?"\)/);
  assert.match(workerSource, /dictDir: path\.join\(modelRoot, "dict"\)/);
  assert.match(workerSource, /"phone-zh\.fst", "date-zh\.fst", "number-zh\.fst"/);
  assert.match(workerSource, /original\.replace\(\/\^呣 ❓/);
  assert.match(workerSource, /"呣 ㄇ 4"/);
  assert.match(workerSource, /ɚ \$\{schwaId\}/);
  assert.match(workerSource, /TTS settlement failed/);
});
