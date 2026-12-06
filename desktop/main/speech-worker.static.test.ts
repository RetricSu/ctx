import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const workerSource = readFileSync(path.join(process.cwd(), "desktop", "main", "speech-worker.ts"), "utf8");

test("local STT uses whisper-small, detects language, and chunks long recordings", () => {
  assert.match(workerSource, /onnx-community\/whisper-small/);
  assert.match(workerSource, /36050c46d777d46dc4b5f43f6d90574fc38f8732/);
  assert.match(workerSource, /detectSpeechLanguage/);
  assert.match(workerSource, /decoder_input_ids: \[startToken\]/);
  assert.match(workerSource, /chunk_length_s: 30/);
  assert.match(workerSource, /audioHasSpeech/);
});

test("local TTS keeps batch synthesis and adds cancellable streaming PCM generation", () => {
  assert.match(workerSource, /synthesizer\.generate\(\{/);
  assert.match(workerSource, /synthesizer\.generateAsync\(\{/);
  assert.match(workerSource, /onProgress: \(\{ samples, progress \}\) =>/);
  assert.match(workerSource, /audioChunk/);
  assert.match(workerSource, /cancelledSynthesis\.has\(request\.id\)/);
  assert.match(workerSource, /enableExternalBuffer: false/);
  assert.match(workerSource, /replace\(\/❓\/gu, "\?"\)/);
  assert.match(workerSource, /dictDir: path\.join\(modelRoot, "dict"\)/);
  assert.match(workerSource, /"phone-zh\.fst", "date-zh\.fst", "number-zh\.fst"/);
  assert.match(workerSource, /original\.replace\(\/\^呣 ❓/);
  assert.match(workerSource, /"呣 ㄇ 4"/);
  assert.match(workerSource, /ɚ \$\{schwaId\}/);
  assert.match(workerSource, /TTS settlement failed/);
  assert.match(workerSource, /sid: chinese \? request\.speakerId \?\? 3 : 0/);
  assert.match(workerSource, /request\.speakerId === undefined \? 0\.98 : 1/);
  assert.match(workerSource, /request\.speakerId === undefined \? 0\.18 : 0\.2/);
  assert.match(workerSource, /POCKET_TTS_MODEL/);
  assert.match(workerSource, /pocket: \{/);
  assert.match(workerSource, /referenceAudio: reference\.samples/);
  assert.match(workerSource, /sherpa\.readWave\([^;]+, false\)/);
});

test("streaming STT runs sherpa zipformer partials with a SenseVoice final pass", () => {
  assert.match(workerSource, /"stream-start"/);
  assert.match(workerSource, /"stream-chunk"/);
  assert.match(workerSource, /"stream-end"/);
  assert.match(workerSource, /"stream-cancel"/);
  assert.match(workerSource, /new sherpa\.OnlineRecognizer\(/);
  assert.match(workerSource, /sherpa\.OfflineRecognizer\.createAsync\(/);
  assert.match(workerSource, /senseVoice: \{/);
  assert.match(workerSource, /useInverseTextNormalization: 1/);
  assert.match(workerSource, /STREAMING_ZIPFORMER_MODEL/);
  assert.match(workerSource, /SENSE_VOICE_MODEL/);
  assert.match(workerSource, /recognizer\.isEndpoint\(session\.stream\)/);
  assert.match(workerSource, /recognizer\.reset\(session\.stream\)/);
  assert.match(workerSource, /inputFinished\(\)/);
  assert.match(workerSource, /audioHasSpeech\(samples\)/);
  // Offline final-pass failure must keep the streaming transcript.
  assert.match(workerSource, /catch \{\n\s+\/\/ The streaming transcript below remains the final result\./);
  // SenseVoice stays out of prepare/start so zipformer partials do not pay the 200 MB+ load.
  const startStream = workerSource.match(/async function startStream[\s\S]*?\n\}\n\nfunction pushStreamChunk/)?.[0];
  assert.ok(startStream);
  assert.match(startStream, /requireOnlineRecognizer/);
  assert.doesNotMatch(startStream, /requireOfflineRecognizer/);
  const prepareHandler = workerSource.match(/request\.type === "stream-prepare"[\s\S]*?request\.type === "stream-start"/)?.[0];
  assert.ok(prepareHandler);
  assert.match(prepareHandler, /requireOnlineRecognizer/);
  assert.doesNotMatch(prepareHandler, /requireOfflineRecognizer/);
  const endStream = workerSource.match(/async function endStream[\s\S]*?\n\}\n\nfunction cancelStream/)?.[0];
  assert.ok(endStream);
  assert.match(endStream, /requireOfflineRecognizer/);
  assert.match(endStream, /if \(!refine\) return \{ text: partialText, partialText \}/);
});

test("sherpa model archives download over the guarded tar.bz2 path", () => {
  const modelsSource = readFileSync(path.join(process.cwd(), "desktop", "main", "speech-models.ts"), "utf8");
  assert.match(modelsSource, /sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20-mobile\.tar\.bz2/);
  assert.match(modelsSource, /sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17\.tar\.bz2/);
  assert.match(modelsSource, /encoder-epoch-99-avg-1\.int8\.onnx/);
  assert.match(modelsSource, /unusedFiles: \["encoder-epoch-99-avg-1\.onnx"\]/);
  assert.match(modelsSource, /model\.int8\.onnx", "tokens\.txt/);
  assert.match(modelsSource, /sherpa-onnx-pocket-tts-int8-2026-01-26\.tar\.bz2/);
  assert.match(modelsSource, /lm_flow\.int8\.onnx/);
  assert.match(modelsSource, /test_wavs\/bria\.wav/);
  assert.match(modelsSource, /maxArchiveBytes/);
  assert.match(modelsSource, /execFileAsync\("tar", \["-xjf"/);
});
