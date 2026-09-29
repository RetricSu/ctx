import assert from "node:assert/strict";
import test from "node:test";
import { PHONE_PWA_HTML, PHONE_PWA_SERVICE_WORKER } from "./phone-pwa.js";

test("phone PWA keeps full-rate playback and uses adaptive VAD with speech pre-roll", () => {
  const script = PHONE_PWA_HTML.match(/<script>([\s\S]*)<\/script>/u)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
  assert.match(PHONE_PWA_SERVICE_WORKER, /ctx-manager-phone-v5/);
  assert.match(PHONE_PWA_SERVICE_WORKER, /caches\.keys\(\)/);
  assert.match(PHONE_PWA_SERVICE_WORKER, /self\.skipWaiting\(\)/);
  assert.match(PHONE_PWA_SERVICE_WORKER, /caches\.open\(CACHE\).*cache\.match/);
  assert.doesNotMatch(PHONE_PWA_HTML, /new AudioContext\(\{sampleRate:16000\}\)/);
  assert.match(PHONE_PWA_HTML, /noiseFloor\*4\.5/);
  assert.match(PHONE_PWA_HTML, /startMs=wasSpeaking\?240:120/);
  assert.match(PHONE_PWA_HTML, /preRollMs>260/);
  assert.match(PHONE_PWA_HTML, /silenceMs>=360/);
  assert.match(PHONE_PWA_HTML, /mixed\/\(to-from\)/);
  assert.match(PHONE_PWA_HTML, /event\.data instanceof ArrayBuffer/);
  assert.match(PHONE_PWA_HTML, /getInt16\(i\*2,true\)/);
  assert.match(PHONE_PWA_HTML, /createBuffer\(1,samples\.length,playbackSampleRate\)/);
  assert.doesNotMatch(PHONE_PWA_HTML, /decodeAudioData/);
  assert.doesNotMatch(PHONE_PWA_HTML, /atob\(/);
});
