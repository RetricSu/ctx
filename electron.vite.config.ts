import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ include: ["node-pty"] })],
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
