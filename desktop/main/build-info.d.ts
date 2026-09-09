/**
 * Injected at build time by electron.vite.config.ts from `git rev-parse --short HEAD`.
 * Empty string means the SHA could not be resolved (e.g. an unpacked copy without a .git).
 */
declare const __APP_COMMIT__: string;
