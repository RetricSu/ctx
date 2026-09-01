import assert from "node:assert/strict";
import test from "node:test";
import { audioHasSpeech, finalizeTranscript, traditionalToSimplified } from "./speech-text.js";

test("traditional Chinese transcripts convert to simplified", () => {
  assert.equal(traditionalToSimplified("把這段中文轉成文字放到輸入礦裡。"), "把这段中文转成文字放到输入矿里。");
  assert.equal(traditionalToSimplified("幫我打開這個項目。"), "帮我打开这个项目。");
  assert.equal(finalizeTranscript("把 Voice input 的中文識別修好。"), "把 Voice input 的中文识别修好。");
});

test("English transcripts stay unchanged", () => {
  assert.equal(finalizeTranscript("Fix the composer voice input and then run the tests."), "Fix the composer voice input and then run the tests.");
});

test("Whisper silence hallucinations are dropped", () => {
  assert.equal(finalizeTranscript(" you "), "");
  assert.equal(finalizeTranscript("Thank you."), "");
  assert.equal(finalizeTranscript("."), "");
  assert.equal(finalizeTranscript("hello hello hello hello hello"), "");
});

test("audioHasSpeech rejects silence and tiny clips", () => {
  assert.equal(audioHasSpeech(new Float32Array(16_000)), false);
  assert.equal(audioHasSpeech(new Float32Array(800)), false);
  const speech = new Float32Array(16_000);
  for (let index = 0; index < speech.length; index += 1) speech[index] = index % 2 === 0 ? 0.2 : -0.2;
  assert.equal(audioHasSpeech(speech), true);
});
