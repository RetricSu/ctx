import assert from "node:assert/strict";
import test from "node:test";
import type { SpeechSynthesis } from "../../shared/ipc.js";
import { playVoiceReply, prepareVoiceLead } from "./voice-reply-playback.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function audio(text: string): SpeechSynthesis {
  return { audio: new Uint8Array(), mimeType: "audio/wav", provider: text, model: "test" };
}

test("starts the confirmed lead without waiting for the rest to be synthesized", async () => {
  const calls: string[] = [];
  const tail = deferred<SpeechSynthesis>();
  const first = deferred<void>();
  const signal = new AbortController().signal;
  const synthesize = (text: string) => {
    calls.push(`synthesize ${text}`);
    return text === "All done." ? Promise.resolve(audio(text)) : tail.promise;
  };
  const prepared = prepareVoiceLead("All done.", synthesize);
  await prepared.audio;
  const played = playVoiceReply("All done. Check the report.", prepared, synthesize, (wav) => {
    calls.push(`play ${wav.provider}`);
    return wav.provider === "All done." ? first.promise : Promise.resolve();
  }, signal);
  await Promise.resolve();
  assert.deepEqual(calls, ["synthesize All done.", "play All done.", "synthesize Check the report."]);
  tail.resolve(audio("Check the report."));
  await Promise.resolve();
  assert.equal(calls.at(-1), "synthesize Check the report.");
  first.resolve();
  await played;
  assert.equal(calls.at(-1), "play Check the report.");
});

test("never plays a discarded lead or a tail that resolves after interruption", async () => {
  const controller = new AbortController();
  const played: string[] = [];
  const prepared = prepareVoiceLead("Let me look.", async (text) => audio(text));
  const tail = deferred<SpeechSynthesis>();
  const tailRequested = deferred<void>();
  const playing = playVoiceReply("Ready. Review the report.", prepared, async (text) => {
    if (text === "Ready.") return audio(text);
    tailRequested.resolve();
    return tail.promise;
  }, async (wav) => { played.push(wav.provider); }, controller.signal);
  await tailRequested.promise;
  controller.abort();
  tail.resolve(audio("Review the report."));
  await playing;
  assert.deepEqual(played, ["Ready."]);
});
