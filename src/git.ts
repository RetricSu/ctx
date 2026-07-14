import { execFileSync } from "node:child_process";
import { normalizeRepoPath } from "./path-utils.js";

export function findRepoRoot(cwd = process.cwd()): string {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return cwd;
  }
}

export function gitChangedFiles(repoRoot: string, range?: string): string[] {
  const args = range
    ? ["diff", "--name-only", range]
    : ["diff", "--name-only", "HEAD"];

  const output = execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(normalizeRepoPath);
}

