import assert from "node:assert/strict";
import test from "node:test";
import type { SpeechSynthesis } from "../../shared/ipc.js";
import { playVoiceReply } from "./voice-reply-playback.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function audio(text: string): SpeechSynthesis {
  return { audio: new Uint8Array(), mimeType: "audio/wav", provider: text, model: "test" };
}

test("synthesizes a multi-sentence reply once to preserve utterance-level prosody", async () => {
  const calls: string[] = [];
  const text = "All done. Check the report.";
  await playVoiceReply(text, async (content) => {
    calls.push(`synthesize ${content}`);
    return audio(content);
  }, async (wav) => { calls.push(`play ${wav.provider}`); }, new AbortController().signal);
  assert.deepEqual(calls, [`synthesize ${text}`, `play ${text}`]);
});

test("never plays a reply whose synthesis resolves after interruption", async () => {
  const controller = new AbortController();
  const played: string[] = [];
  const pending = deferred<SpeechSynthesis>();
  const playing = playVoiceReply("Ready. Review the report.", () => pending.promise, async (wav) => {
    played.push(wav.provider);
  }, controller.signal);
  controller.abort();
  pending.resolve(audio("Ready. Review the report."));
  await playing;
  assert.deepEqual(played, []);
});
