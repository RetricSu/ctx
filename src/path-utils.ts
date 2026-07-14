import path from "node:path";

export function normalizeRepoPath(input: string): string {
  return input.replaceAll("\\", "/").replace(/^\.\/+/, "");
}

export function isSafeRepoRelativePath(input: string): boolean {
  if (!input || path.isAbsolute(input)) {
    return false;
  }

  const normalized = normalizeRepoPath(path.posix.normalize(normalizeRepoPath(input)));
  return normalized !== "." && !normalized.startsWith("../") && normalized !== "..";
}

export function resolveRepoPath(repoRoot: string, repoPath: string): string {
  return path.resolve(repoRoot, normalizeRepoPath(repoPath));
}

export function relativeToRepo(repoRoot: string, absoluteOrRelativePath: string): string {
  if (path.isAbsolute(absoluteOrRelativePath)) {
    return normalizeRepoPath(path.relative(repoRoot, absoluteOrRelativePath));
  }

  return normalizeRepoPath(absoluteOrRelativePath);
}

