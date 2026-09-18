import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { DEFAULT_APP_SETTINGS, type AppSettings } from "../shared/ipc.js";

export interface AppSettingsStoreOptions {
  stateRoot: string;
  writeFile?: typeof writeFile;
  rename?: typeof rename;
}

/**
 * App-global preferences that apply to every project (unlike the acceptance
 * check, which is per-repo). Stored in a small dedicated file so it stays out of
 * the versioned desktop-state schema.
 */
export class AppSettingsStore {
  readonly filePath: string;
  private readonly writeFileImpl: typeof writeFile;
  private readonly renameImpl: typeof rename;

  constructor(options: AppSettingsStoreOptions) {
    this.filePath = path.join(options.stateRoot, "app-settings.json");
    this.writeFileImpl = options.writeFile ?? writeFile;
    this.renameImpl = options.rename ?? rename;
  }

  async read(): Promise<AppSettings> {
    try {
      const raw = JSON.parse(await readFile(this.filePath, "utf8")) as unknown;
      return normalizeAppSettings(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return { ...DEFAULT_APP_SETTINGS };
    }
  }

  async update(settings: AppSettings): Promise<AppSettings> {
    const normalized = normalizeAppSettings(settings);
    if (isDeepStrictEqual(normalized, DEFAULT_APP_SETTINGS)) {
      // Keep the file absent when the settings are all-default; read() falls back.
      await rm(this.filePath, { force: true }).catch(() => undefined);
      return normalized;
    }
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      await this.writeFileImpl(temporary, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
      await this.renameImpl(temporary, this.filePath);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
    return normalized;
  }
}

export function normalizeAppSettings(value: unknown): AppSettings {
  const source = typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
  return {
    theme: source.theme === "dark" ? source.theme : "light",
    deleteWorktreeOnAccept: source.deleteWorktreeOnAccept === true,
  };
}
