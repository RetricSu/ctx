import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
let loginShellEnvironmentPromise: Promise<NodeJS.ProcessEnv> | null = null;

export interface RuntimePathOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  loginEnv?: NodeJS.ProcessEnv;
}

export interface ResolvedRuntimeBinary {
  binaryPath: string;
  env: NodeJS.ProcessEnv;
}

/** Set on Agent runtime processes so long-running scripts can refuse to block a turn. */
export const CTX_DESKTOP_AGENT = "CTX_DESKTOP_AGENT";

export function withAgentRuntimeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, [CTX_DESKTOP_AGENT]: "1" };
}

export async function resolveRuntimeBinary(
  binaryPath: string,
  options: RuntimePathOptions = {},
): Promise<ResolvedRuntimeBinary> {
  const env = await runtimeProcessEnvironment(undefined, options);
  const homeDir = runtimeHomeDirectory(env, options.homeDir);
  const directPath = path.isAbsolute(binaryPath) || binaryPath.includes(path.sep)
    ? path.resolve(expandHome(binaryPath, homeDir))
    : null;

  if (directPath) {
    await assertExecutable(directPath);
    return {
      binaryPath: directPath,
      env: withPathDirectory(env, path.dirname(directPath)),
    };
  }

  for (const directory of splitPath(env.PATH)) {
    const candidate = path.join(directory, binaryPath);
    if (await isExecutable(candidate)) {
      return { binaryPath: candidate, env };
    }
  }

  throw new Error(`${binaryPath} was not found in the app runtime search path.`);
}

export async function runtimeProcessEnvironment(
  binaryPath?: string,
  options: RuntimePathOptions = {},
): Promise<NodeJS.ProcessEnv> {
  const inherited = options.env ?? process.env;
  const loginEnv = options.loginEnv ?? (options.env ? {} : await loadLoginShellEnvironment());
  const env = { ...loginEnv, ...inherited };
  const homeDir = runtimeHomeDirectory(env, options.homeDir);
  const inheritedDirectories = splitPath(inherited.PATH ?? inherited.Path).map((entry) => expandHome(entry, homeDir));
  const loginDirectories = splitPath(loginEnv.PATH ?? loginEnv.Path).map((entry) => expandHome(entry, homeDir));
  const nvmDirectories = await discoverNvmBinDirectories(homeDir, env);
  const preferredDirectory = binaryPath ? path.dirname(path.resolve(binaryPath)) : null;
  const directories = uniqueDirectories([
    preferredDirectory,
    ...inheritedDirectories,
    ...loginDirectories,
    env.NVM_BIN,
    env.PNPM_HOME,
    env.VOLTA_HOME ? path.join(env.VOLTA_HOME, "bin") : null,
    env.BUN_INSTALL ? path.join(env.BUN_INSTALL, "bin") : null,
    path.join(homeDir, ".opencode", "bin"),
    path.join(homeDir, ".codex", "bin"),
    path.join(homeDir, ".pi", "bin"),
    path.join(homeDir, ".local", "bin"),
    path.join(homeDir, "Library", "pnpm"),
    path.join(homeDir, ".cargo", "bin"),
    path.join(homeDir, ".bun", "bin"),
    path.join(homeDir, ".volta", "bin"),
    path.join(homeDir, ".asdf", "shims"),
    path.join(homeDir, ".local", "share", "mise", "shims"),
    path.join(homeDir, ".local", "share", "fnm", "aliases", "default", "bin"),
    path.join(homeDir, ".fnm", "aliases", "default", "bin"),
    path.join(homeDir, "bin"),
    ...nvmDirectories,
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ]);

  env.PATH = directories.join(path.delimiter);
  return env;
}

async function loadLoginShellEnvironment(): Promise<NodeJS.ProcessEnv> {
  loginShellEnvironmentPromise ??= readLoginShellEnvironment().catch(() => ({}));
  return loginShellEnvironmentPromise;
}

async function readLoginShellEnvironment(): Promise<NodeJS.ProcessEnv> {
  const shell = process.env.SHELL?.trim() || (process.platform === "darwin" ? "/bin/zsh" : "/bin/sh");
  // macOS printenv has no -0; env -0 works on BSD/GNU, with newline env as fallback.
  const { stdout } = await execFileAsync(shell, ["-ilc", "command env -0 || command env"], {
    timeout: 8_000,
    encoding: "buffer",
    maxBuffer: 2 * 1024 * 1024,
  });
  return parseEnvironmentDump(stdout.toString("utf8"));
}

export function parseEnvironmentDump(dump: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  const delimiter = dump.includes("\0") ? "\0" : "\n";
  for (const entry of dump.split(delimiter)) {
    if (!entry) continue;
    const separator = entry.indexOf("=");
    if (separator <= 0) continue;
    env[entry.slice(0, separator)] = entry.slice(separator + 1);
  }
  return env;
}

async function discoverNvmBinDirectories(homeDir: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  const roots = uniqueDirectories([
    env.NVM_DIR,
    path.join(homeDir, ".nvm"),
  ]);
  const directories: string[] = [];

  for (const root of roots) {
    const versionsRoot = path.join(root, "versions", "node");
    const entries = await readdir(versionsRoot, { withFileTypes: true }).catch(() => []);
    entries
      .filter((entry) => entry.isDirectory())
      .sort((left, right) => right.name.localeCompare(left.name, undefined, { numeric: true }))
      .forEach((entry) => directories.push(path.join(versionsRoot, entry.name, "bin")));
  }

  return uniqueDirectories(directories);
}

function runtimeHomeDirectory(env: NodeJS.ProcessEnv, homeDir?: string): string {
  return homeDir ?? env.HOME?.trim() ?? os.homedir();
}

function splitPath(value: string | undefined): string[] {
  return value?.split(path.delimiter).filter(Boolean) ?? [];
}

function expandHome(value: string, homeDir: string): string {
  if (value === "~") return homeDir;
  if (value.startsWith(`~${path.sep}`)) return path.join(homeDir, value.slice(2));
  return value;
}

function uniqueDirectories(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const directory = value?.trim();
    if (!directory || seen.has(directory)) continue;
    seen.add(directory);
    result.push(directory);
  }
  return result;
}

function withPathDirectory(env: NodeJS.ProcessEnv, directory: string): NodeJS.ProcessEnv {
  return {
    ...env,
    PATH: uniqueDirectories([directory, ...splitPath(env.PATH)]).join(path.delimiter),
  };
}

async function assertExecutable(candidate: string): Promise<void> {
  await access(candidate, constants.X_OK);
}

async function isExecutable(candidate: string): Promise<boolean> {
  return access(candidate, constants.X_OK).then(() => true, () => false);
}
