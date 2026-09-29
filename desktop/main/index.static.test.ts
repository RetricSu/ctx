import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const mainSource = readFileSync(path.join(process.cwd(), "desktop", "main", "index.ts"), "utf8");

test("tray badge refreshes collapse into one read plus one queued read", () => {
  assert.match(mainSource, /async function runTrayBadgeUpdate\(\): Promise<void>/);
  assert.match(mainSource, /const updateTrayBadge = createSingleFlight\(\(\) => runTrayBadgeUpdate\(\)\)/);
});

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
  assert.match(mainSource, /new PocketSpeechProvider\(workerSpeechProvider\)/);
  assert.match(mainSource, /speechService\?\.stop\(\)/);
});

test("Phone Bridge shares Manager and local speech services and follows the app lifecycle", () => {
  assert.match(mainSource, /new PhoneBridgeService\(\{/);
  assert.match(mainSource, /projectService,/);
  assert.match(mainSource, /runService,/);
  assert.match(mainSource, /speechService,/);
  assert.match(mainSource, /phoneSynthesis,/);
  assert.match(mainSource, /powerSaveBlocker\.start\("prevent-app-suspension"\)/);
  assert.match(mainSource, /await phoneBridge\.initialize\(\)/);
  assert.match(mainSource, /phoneBridge\?\.stop\(\)/);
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

test("closing the main window hides it instead of exiting unless a real quit is in progress", () => {
  assert.match(mainSource, /mainWindow\.on\("close", \(event\) => \{/);
  assert.match(mainSource, /if \(quitting\) return;/);
  assert.match(mainSource, /event\.preventDefault\(\);/);
  assert.match(mainSource, /mainWindow\?\.hide\(\);/);
  assert.doesNotMatch(mainSource, /mainWindow\.destroy\(\)/);
});

test("a menu-bar tray is created at ready from the tray icon, with Show Ctx and Quit Ctx", () => {
  assert.match(mainSource, /new Tray\(/);
  assert.match(mainSource, /tray\.png/);
  assert.match(mainSource, /nativeImage\.createFromPath\(trayIconPath\)/);
  assert.match(mainSource, /\.resize\(\{ width: 18, height: 18 \}\)/);
  assert.match(mainSource, /label: "Show Ctx"/);
  assert.match(mainSource, /label: "Quit Ctx"/);
});

test("the tray icon supports an alert red dot badge for unread reminders", () => {
  assert.match(mainSource, /tray-alert\.png/);
  assert.match(mainSource, /trayBadgeTracker/);
  assert.match(mainSource, /tray\.setImage\(/);
  assert.match(mainSource, /updateTrayBadge\(\)/);
});

test("tray Show, tray click, and app activate restore and focus the existing window", () => {
  assert.match(mainSource, /function showMainWindow\(\): void/);
  assert.match(mainSource, /mainWindow\.isMinimized\(\)/);
  assert.match(mainSource, /mainWindow\.restore\(\)/);
  assert.match(mainSource, /mainWindow\.show\(\)/);
  assert.match(mainSource, /mainWindow\.focus\(\)/);
  assert.match(mainSource, /tray\.on\("click", \(\) => toggleTrayPreview\(\)\)/);
  assert.match(mainSource, /app\.on\("activate", \(\) => showMainWindow\(\)\)/);
});

test("left-clicking the tray toggles a connected preview card instead of opening the main window", () => {
  assert.match(mainSource, /function toggleTrayPreview\(\): void/);
  assert.match(mainSource, /loadRenderer\(window, "tray\.html", trayAnchor\(\)\)/);
  assert.match(mainSource, /function trayAnchor\(\): "below" \| "above"/);
  assert.match(mainSource, /positionTrayWindow\(\)/);
  // The card attaches flush to the tray: no +6/-6 offset keeps a gap.
  assert.doesNotMatch(mainSource, /trayBounds\.y \+ trayBounds\.height \+ 6/);
  assert.doesNotMatch(mainSource, /trayBounds\.y - height - 6/);
  assert.match(mainSource, /tray\.on\("right-click", \(\) => tray\?\.popUpContextMenu\(trayMenu\)\)/);
  assert.doesNotMatch(mainSource, /setContextMenu/);
  assert.doesNotMatch(mainSource, /tray\.on\("click", \(\) => showMainWindow\(\)\)/);
  assert.match(mainSource, /onOpenTaskFromTray: focusTaskFromTray/);
  assert.match(mainSource, /onSetTrayHeight: updateTrayHeight/);
  assert.match(mainSource, /DESKTOP_IPC\.trayTaskOpened, taskId/);
});

test("tray preview folds away on blur, and only a tray-icon click toggles it", () => {
  assert.match(mainSource, /alwaysOnTop: true/);
  assert.match(mainSource, /window\.on\("blur"/);
  assert.match(mainSource, /trayHideTimer = setTimeout\(\(\) => hideTrayPreview\(\), 150\)/);
  assert.match(mainSource, /function cancelTrayHide\(\): void/);
});

test("tray Quit marks the real-quit flag before app.quit() so before-quit cleanup still runs", () => {
  const quitItem = mainSource.indexOf('label: "Quit Ctx"');
  assert.ok(quitItem >= 0);
  const flagIndex = mainSource.indexOf("quitting = true;", quitItem);
  const quitIndex = mainSource.indexOf("app.quit();", quitItem);
  assert.ok(flagIndex >= 0);
  assert.ok(quitIndex >= 0);
  assert.ok(flagIndex < quitIndex);
});

test("window-all-closed never quits or shuts down background services on any platform", () => {
  const start = mainSource.indexOf('app.on("window-all-closed"');
  assert.ok(start >= 0);
  const end = mainSource.indexOf('app.on("', start + 1);
  const body = mainSource.slice(start, end === -1 ? mainSource.length : end);
  assert.doesNotMatch(body, /app\.quit\(\)/);
  assert.doesNotMatch(body, /\.shutdown\(/);
  assert.doesNotMatch(body, /\.stop\(/);
  assert.doesNotMatch(body, /stopAll\(/);
});

test("a real quit still runs the before-quit service cleanup before exiting", () => {
  assert.match(mainSource, /app\.on\("before-quit", \(event\) => \{/);
  assert.match(mainSource, /quitting = true;/);
  assert.match(mainSource, /if \(quittingAfterCleanup\) return;/);
  assert.match(mainSource, /runService\?\.shutdown\(\)/);
  assert.match(mainSource, /runtimeRegistry\.shutdown\(\)/);
  assert.match(mainSource, /speechService\?\.stop\(\)/);
  assert.match(mainSource, /terminalService\?\.stopAll\(\)/);
  assert.match(mainSource, /\.finally\(\(\) => app\.quit\(\)\)/);
});

test("close-to-tray stays scoped: no Dock hiding, autostart, or notifications", () => {
  assert.doesNotMatch(mainSource, /dock\?\.hide\(\)|dock\.hide\(\)/);
  assert.doesNotMatch(mainSource, /setLoginItemSettings/);
  assert.doesNotMatch(mainSource, /new Notification/);
});
