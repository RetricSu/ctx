import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev-only fixtures gallery (`pnpm ui:fixtures`). electron-vite builds use
// electron.vite.config.ts and never read this file.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
});
