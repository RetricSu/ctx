import assert from "node:assert/strict";
import test from "node:test";
import { PHONE_PWA_HTML, PHONE_PWA_SERVICE_WORKER } from "./phone-pwa.js";

test("phone PWA keeps full-rate playback and uses explicit tap-to-send recording", () => {
  const script = PHONE_PWA_HTML.match(/<script>([\s\S]*)<\/script>/u)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
  assert.match(PHONE_PWA_SERVICE_WORKER, /ctx-manager-phone-v9/);
  assert.match(PHONE_PWA_SERVICE_WORKER, /caches\.keys\(\)/);
  assert.match(PHONE_PWA_SERVICE_WORKER, /self\.skipWaiting\(\)/);
  assert.match(PHONE_PWA_SERVICE_WORKER, /caches\.open\(CACHE\).*cache\.match/);
  assert.doesNotMatch(PHONE_PWA_HTML, /new AudioContext\(\{sampleRate:16000\}\)/);
  assert.match(PHONE_PWA_HTML, /id="talk"/);
  assert.match(PHONE_PWA_HTML, /role="log" aria-live="polite"/);
  assert.match(PHONE_PWA_HTML, /id="replay"/);
  assert.match(PHONE_PWA_HTML, /id="statusDetail"/);
  assert.match(PHONE_PWA_HTML, /id="stateError"/);
  assert.match(PHONE_PWA_HTML, /id="retry"/);
  assert.match(PHONE_PWA_HTML, /replayLastReply/);
  assert.match(PHONE_PWA_HTML, /Manager 正在说话/);
  assert.match(PHONE_PWA_HTML, /Manager 正在查资料/);
  assert.match(PHONE_PWA_HTML, /通话遇到问题/);
  assert.match(PHONE_PWA_HTML, /talk\.disabled=!canRecord/);
  assert.doesNotMatch(PHONE_PWA_HTML, /-webkit-line-clamp/);
  assert.match(PHONE_PWA_HTML, /MIN_TURN_MS=350,MAX_TURN_MS=120000/);
  assert.match(PHONE_PWA_HTML, /type:"audio:turn_start"/);
  assert.match(PHONE_PWA_HTML, /type:"audio:turn_end"/);
  assert.match(PHONE_PWA_HTML, /recordedMs\+=frameMs; socket\.send\(pcm\.buffer\)/);
  assert.doesNotMatch(PHONE_PWA_HTML, /audio:vad_end/);
  assert.doesNotMatch(PHONE_PWA_HTML, /noiseFloor/);
  assert.match(PHONE_PWA_HTML, /mixed\/\(to-from\)/);
  assert.match(PHONE_PWA_HTML, /event\.data instanceof ArrayBuffer/);
  assert.match(PHONE_PWA_HTML, /getInt16\(i\*2,true\)/);
  assert.match(PHONE_PWA_HTML, /createBuffer\(1,samples\.length,item\.sampleRate\)/);
  assert.doesNotMatch(PHONE_PWA_HTML, /decodeAudioData/);
  assert.doesNotMatch(PHONE_PWA_HTML, /atob\(/);
});

test("phone PWA offers a new-chat control that resets the Manager conversation", () => {
  const script = PHONE_PWA_HTML.match(/<script>([\s\S]*)<\/script>/u)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
  assert.match(PHONE_PWA_HTML, /id="newChat"/);
  assert.match(PHONE_PWA_HTML, /aria-label="开始新对话"/);
  assert.match(PHONE_PWA_HTML, /type:"call:new_chat"/);
  assert.match(PHONE_PWA_HTML, /newChat\.disabled=!\(socket&&socket\.readyState===1\)/);
  assert.match(PHONE_PWA_HTML, /msg\.type==="call:new_chat"&&msg\.ok/);
  assert.match(PHONE_PWA_HTML, /已开启新对话，Manager 将忘记本次通话内容/);
});

test("phone PWA surfaces tool and connection failures with recovery copy", () => {
  assert.match(PHONE_PWA_HTML, /msg\.state==="tool"/);
  assert.match(PHONE_PWA_HTML, /showCallError\(msg\.message\)/);
  assert.match(PHONE_PWA_HTML, /retry\.onclick=retryCall/);
  assert.match(PHONE_PWA_HTML, /activeToolTitle\+"，完成后会继续回答/);
  assert.match(PHONE_PWA_HTML, /连接已断开，正在重新连接/);
});
