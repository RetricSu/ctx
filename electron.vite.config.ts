import { execSync } from "node:child_process";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

/**
 * The source SHA the desktop app was built from, baked in so the Settings panel can show
 * "version + commit" even in a packaged build where no .git is reachable. Falls back to an
 * empty string when the SHA cannot be resolved.
 */
function appCommit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: resolve("."), stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ include: ["node-pty"] })],
    define: {
      __APP_COMMIT__: JSON.stringify(appCommit()),
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve("desktop/main/index.ts"),
          "speech-worker": resolve("desktop/main/speech-worker.ts"),
        },
        external: ["node-pty"],
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: resolve("desktop/preload/index.ts"),
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: resolve("desktop/renderer"),
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve("desktop/renderer/index.html"),
          tray: resolve("desktop/renderer/tray.html"),
        },
      },
    },
  },
});
