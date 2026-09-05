import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const mainSource = readFileSync(path.join(process.cwd(), "desktop", "main", "index.ts"), "utf8");

test("Electron permits trusted clipboard writes and audio capture, and keeps other media denied", () => {
  assert.match(mainSource, /setPermissionCheckHandler/);
  assert.match(mainSource, /clipboard-sanitized-write/);
  assert.doesNotMatch(mainSource, /clipboard-read/);
  assert.match(mainSource, /permission === "media"/);
  assert.match(mainSource, /details\.mediaType === "audio"/);
  assert.match(mainSource, /details\.mediaTypes\.every\(\(mediaType\) => mediaType === "audio"\)/);
  assert.match(mainSource, /isTrustedRenderer\(webContents\.getURL\(\)\)/);
  assert.doesNotMatch(mainSource, /callback\(true\)/);
});

test("local speech inference is isolated in a worker and stops with the app", () => {
  assert.match(mainSource, /workerPath: path\.join\(import\.meta\.dirname, "speech-worker\.js"\)/);
  assert.doesNotMatch(mainSource, /__dirname/);
  assert.match(mainSource, /cacheDir: path\.join\(app\.getPath\("userData"\), "speech-models"\)/);
  assert.match(mainSource, /new KokoroSpeechProvider\(workerSpeechProvider\)/);
  assert.match(mainSource, /speechService\?\.stop\(\)/);
});

test("startup does not prepare or inspect STT/TTS workers", () => {
  assert.doesNotMatch(mainSource, /sherpaSpeechProvider\.(inspect|prepare|startStream|transcribe)\(/);
  assert.doesNotMatch(mainSource, /workerSpeechProvider\.(inspect|prepare|inspectSynthesis|transcribe|synthesize)\(/);
  assert.doesNotMatch(mainSource, /speechService\.(inspect|prepare|transcribe|synthesize|startStream)\(/);
});

test("the ctx brand mark is used for native window and macOS Dock icons", () => {
  assert.match(mainSource, /ctx-logo\.png/);
  assert.match(mainSource, /icon: appIconPath/);
  assert.match(mainSource, /app\.dock\?\.setIcon\(appIconPath\)/);
});

test("startup provisions the default inbox project before the window opens", () => {
  assert.match(mainSource, /await projectService\.ensureInboxProject\(\)/);
});
