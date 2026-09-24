#!/usr/bin/env node
// Smoke-check the system screenshot path used by the `screenshot` Agent tool.
// Run with the Electron binary (NOT plain node):
//   node_modules/.bin/electron scripts/screenshot-smoke.mjs [output.png]
// Prints display/window inventory and captures the primary display to a PNG.
import { app, desktopCapturer, screen, systemPreferences } from "electron";
import { writeFileSync } from "node:fs";

const output = process.argv[2] ?? "/tmp/ctx-screenshot-smoke.png";

function fail(message) {
  console.error(`smoke: ${message}`);
  process.exitCode = 1;
  app.quit();
}

app.whenReady().then(async () => {
  try {
    const access = process.platform === "darwin" ? systemPreferences.getMediaAccessStatus("screen") : "n/a";
    console.log(`platform=${process.platform} screenAccess=${access}`);

    const displays = screen.getAllDisplays();
    console.log(`displays=${displays.length}`);
    displays.forEach((display, index) => {
      console.log(`  ${index}: ${display.size.width}x${display.size.height} @${display.scaleFactor}x id=${display.id}`);
    });

    const windowSources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 64, height: 64 } });
    console.log(`windows=${windowSources.length}`);
    for (const source of windowSources.slice(0, 10)) console.log(`  - ${source.name}`);
    if (windowSources.length > 10) console.log(`  - … ${windowSources.length - 10} more`);

    const display = displays[0];
    if (!display) return fail("no display");
    const pixelWidth = Math.max(1, Math.round(display.size.width * display.scaleFactor));
    const pixelHeight = Math.max(1, Math.round(display.size.height * display.scaleFactor));
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: pixelWidth, height: pixelHeight } });
    const source = sources.find((candidate) => candidate.display_id === String(display.id)) ?? sources[0];
    if (!source || source.thumbnail.isEmpty()) {
      return fail(`capture empty (screenAccess=${access}; grant Screen Recording to the Electron/ctx app and retry)`);
    }
    const size = source.thumbnail.getSize();
    writeFileSync(output, source.thumbnail.toPNG());
    console.log(`captured "${source.name}" display_id=${source.display_id} -> ${output} (${size.width}x${size.height})`);
  } catch (error) {
    console.error("smoke failed:", error);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
