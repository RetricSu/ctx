import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const workerSource = readFileSync(path.join(process.cwd(), "desktop", "main", "speech-worker.ts"), "utf8");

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
