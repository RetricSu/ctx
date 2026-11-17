import { execFile } from "node:child_process";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  FileTreeNode,
  FileTreeStatus,
  GitCommitRecord,
  ProjectCommitHistory,
  ProjectFilePreview,
  ProjectFileTree,
  ProjectWorktree,
  ProjectWorktreeKind,
  ProjectWorktreeSnapshot,
  TaskDiffLedgerFile,
  TaskRecord,
  TaskStatus,
  WorktreeDiffSummary,
} from "../shared/ipc.js";

const execFileAsync = promisify(execFile);
const MAX_WORKTREES = 50;
const MAX_TREE_FILES = 4_000;
const MAX_LEDGER_FILES = 500;
const MAX_TEXT_PREVIEW_BYTES = 512_000;
const MAX_IMAGE_PREVIEW_BYTES = 8 * 1024 * 1024;
const SKIP_SEGMENTS = new Set([".git", "node_modules"]);
const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
};

interface RawGitWorktree {
  path: string;
  head: string | null;
  branch: string | null;
  locked: boolean;
  prunable: boolean;
}

export async function inspectProjectWorktrees(options: {
  repoId: string;
  repoRoot: string;
  tasks: TaskRecord[];
  loadedAt: string;
}): Promise<ProjectWorktreeSnapshot> {
  const repoRoot = await normalizePath(options.repoRoot);
  const [worktreeOutput, primaryHeadOutput] = await Promise.all([
    git(repoRoot, ["worktree", "list", "--porcelain"]),
    git(repoRoot, ["rev-parse", "--verify", "HEAD"]).catch(() => ""),
  ]);
  const raw = parseWorktreePorcelain(worktreeOutput);
  const primaryHead = primaryHeadOutput.trim() || null;
  const tasksByPath = new Map<string, TaskRecord[]>();
  await Promise.all(options.tasks.map(async (task) => {
    const normalized = await normalizePath(task.worktreePath);
    const tasks = tasksByPath.get(normalized) ?? [];
    tasks.push(task);
    tasksByPath.set(normalized, tasks);
  }));
  const seen = new Set<string>();
  const worktrees: ProjectWorktree[] = [];

  await Promise.all(raw.slice(0, MAX_WORKTREES).map(async (entry) => {
    const normalized = await normalizePath(entry.path);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    worktrees.push(await describeWorktree({
      repoRoot,
      primaryHead,
      entry: { ...entry, path: normalized },
      tasksByPath,
    }));
  }));

  for (const task of options.tasks) {
    const normalized = await normalizePath(task.worktreePath);
    if (seen.has(normalized)) continue;
    const exists = await pathExists(normalized);
    if (!exists) continue;
    seen.add(normalized);
    worktrees.push(await describeWorktree({
      repoRoot,
      primaryHead,
      entry: {
        path: normalized,
        head: null,
        branch: task.branchName,
        locked: false,
        prunable: false,
      },
      tasksByPath,
      orphaned: true,
    }));
  }

  worktrees.sort(compareWorktrees);
  const removable = worktrees.filter((worktree) => worktree.canRemove && worktree.aheadCount === 0);
  return {
    repoId: options.repoId,
    repoRoot,
    worktrees,
    removableCount: removable.length,
    removableSizeBytes: removable.reduce((total, worktree) => total + (worktree.sizeBytes ?? 0), 0),
    loadedAt: options.loadedAt,
  };
}

export async function removeInspectedWorktree(options: {
  repoRoot: string;
  snapshot: ProjectWorktreeSnapshot;
  worktreePath: string;
  force: boolean;
  withWorkspaceTeardown?: (cwd: string, remove: () => Promise<void>) => Promise<void>;
}): Promise<void> {
  const requested = await normalizePath(options.worktreePath);
  const target = options.snapshot.worktrees.find((worktree) => worktree.path === requested)
    ?? options.snapshot.worktrees.find((worktree) => path.resolve(worktree.path) === path.resolve(options.worktreePath));
  if (!target) throw new Error("That worktree is not part of this project.");
  if (target.kind === "primary" || target.path === options.snapshot.repoRoot) {
    throw new Error("The primary checkout cannot be removed.");
  }
  if (!target.canRemove) {
    throw new Error(target.reason || "This worktree is still in use.");
  }

  const remove = async () => {
    const exists = await pathExists(target.path);
    if (!exists || target.kind === "prunable") {
      await git(options.repoRoot, ["worktree", "prune"]).catch(() => "");
      return;
    }

    const args = ["worktree", "remove"];
    if (options.force || target.dirty) args.push("--force");
    args.push(target.path);
    await git(options.repoRoot, args);
    await git(options.repoRoot, ["worktree", "prune"]).catch(() => "");
    if (target.branch && target.aheadCount === 0 && (target.kind === "merged" || target.kind === "stale")) {
      await git(options.repoRoot, ["branch", "-d", target.branch]).catch(() => "");
    }
  };
  if (options.withWorkspaceTeardown) await options.withWorkspaceTeardown(target.path, remove);
  else await remove();
}

export function bulkRemovableWorktrees(snapshot: ProjectWorktreeSnapshot): ProjectWorktree[] {
  return snapshot.worktrees.filter((worktree) => worktree.canRemove && worktree.aheadCount === 0);
}

export type GitRunner = (cwd: string, args: string[]) => Promise<string>;

export async function inspectProjectFileTree(options: {
  repoId: string;
  cwd: string;
  rootName: string;
  baseHead?: string | null;
  view?: "changes" | "all";
  runGit?: GitRunner;
}): Promise<ProjectFileTree> {
  const cwd = await normalizePath(options.cwd);
  const runGit = options.runGit ?? git;
  const baseHead = options.baseHead?.trim();

  if (baseHead) {
    const baseline = baseHead;
    const view: "changes" | "all" = options.view === "all" ? "all" : "changes";
    const [nameStatusRaw, numstatRaw, statusRaw, listedRaw] = await Promise.all([
      runGit(cwd, ["diff", "--name-status", "-z", baseline, "--"]).catch(() => ""),
      runGit(cwd, ["diff", "--numstat", baseline, "--"]).catch(() => ""),
      runGit(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).catch(() => ""),
      view === "all" ? runGit(cwd, ["ls-files", "-co", "--exclude-standard", "-z"]).catch(() => "") : Promise.resolve(""),
    ]);
    const nameStatus = parseNameStatusZ(nameStatusRaw);
    const numstat = parseNumstat(numstatRaw);
    const statusMap = parseStatusZ(statusRaw);

    let dirty = false;
    for (const [filePath] of statusMap) {
      if (!hasSkippedSegment(filePath)) {
        dirty = true;
        break;
      }
    }

    const changedFiles = new Map<string, { status: FileTreeStatus; additions: number | null; deletions: number | null }>();
    for (const [filePath, meta] of nameStatus) {
      if (hasSkippedSegment(filePath)) continue;
      changedFiles.set(filePath, {
        status: meta.status,
        additions: numstat.get(filePath)?.additions ?? null,
        deletions: numstat.get(filePath)?.deletions ?? null,
      });
    }

    for (const [filePath, status] of statusMap) {
      if (hasSkippedSegment(filePath)) continue;
      const xyStatus = statusFromXY(status.xy);
      if (xyStatus === "untracked") {
        changedFiles.set(filePath, {
          status: "untracked",
          additions: null,
          deletions: null,
        });
      } else if (xyStatus === "conflict") {
        const prev = changedFiles.get(filePath);
        changedFiles.set(filePath, {
          status: "conflict",
          additions: prev?.additions ?? null,
          deletions: prev?.deletions ?? null,
        });
      }
    }

    if (view === "changes") {
      const truncated = changedFiles.size > MAX_TREE_FILES;
      const limited = truncated ? new Map([...changedFiles.entries()].slice(0, MAX_TREE_FILES)) : changedFiles;
      const entries = buildTree(limited);
      const stats = summarizeTree(entries);
      return {
        repoId: options.repoId,
        cwd,
        rootName: options.rootName,
        truncated,
        entries,
        stats,
        view: "changes",
        dirty,
        frozen: false,
        note: truncated ? `Showing the first ${MAX_TREE_FILES} changed files.` : null,
      };
    }

    const listed = listedRaw
      .split("\0")
      .filter(Boolean);
    const files = new Map<string, { status: FileTreeStatus; additions: number | null; deletions: number | null }>();

    for (const filePath of listed) {
      if (hasSkippedSegment(filePath)) continue;
      const changed = changedFiles.get(filePath);
      if (changed) {
        files.set(filePath, changed);
      } else {
        files.set(filePath, { status: "clean", additions: null, deletions: null });
      }
    }

    for (const [filePath, changed] of changedFiles) {
      if (files.has(filePath) || hasSkippedSegment(filePath)) continue;
      files.set(filePath, changed);
    }

    const truncated = files.size > MAX_TREE_FILES;
    const limited = truncated ? new Map([...files.entries()].slice(0, MAX_TREE_FILES)) : files;
    const entries = buildTree(limited);
    const stats = summarizeTree(entries);
    return {
      repoId: options.repoId,
      cwd,
      rootName: options.rootName,
      truncated,
      entries,
      stats,
      view: "all",
      dirty,
      frozen: false,
      note: truncated ? `Showing the first ${MAX_TREE_FILES} files.` : null,
    };
  }

  const [listedRaw, statusRaw, numstatRaw] = await Promise.all([
    runGit(cwd, ["ls-files", "-co", "--exclude-standard", "-z"]).catch(() => ""),
    runGit(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).catch(() => ""),
    runGit(cwd, ["diff", "--numstat", "HEAD"]).catch(() => ""),
  ]);
  const listed = listedRaw
    .split("\0")
    .filter(Boolean);
  const statusMap = parseStatusZ(statusRaw);
  const numstat = parseNumstat(numstatRaw);
  const files = new Map<string, { status: FileTreeStatus; additions: number | null; deletions: number | null }>();

  for (const filePath of listed) {
    if (hasSkippedSegment(filePath)) continue;
    const status = statusMap.get(filePath);
    files.set(filePath, {
      status: status ? statusFromXY(status.xy) : "clean",
      additions: numstat.get(filePath)?.additions ?? null,
      deletions: numstat.get(filePath)?.deletions ?? null,
    });
  }

  for (const [filePath, status] of statusMap) {
    if (files.has(filePath) || hasSkippedSegment(filePath)) continue;
    files.set(filePath, {
      status: statusFromXY(status.xy),
      additions: numstat.get(filePath)?.additions ?? null,
      deletions: numstat.get(filePath)?.deletions ?? null,
    });
  }

  const truncated = files.size > MAX_TREE_FILES;
  const limited = truncated ? new Map([...files.entries()].slice(0, MAX_TREE_FILES)) : files;
  const entries = buildTree(limited);
  const stats = summarizeTree(entries);
  return {
    repoId: options.repoId,
    cwd,
    rootName: options.rootName,
    truncated,
    entries,
    stats,
  };
}

export async function inspectWorktreeDiffSummary(options: {
  repoId: string;
  cwd: string;
  baseHead?: string | null;
  runGit?: GitRunner;
  /** Cleanup snapshots must fail rather than persist an empty diff on a Git error. */
  strict?: boolean;
}): Promise<WorktreeDiffSummary> {
  const cwd = await normalizePath(options.cwd);
  const runGit = options.runGit ?? git;
  const againstBase = Boolean(options.baseHead?.trim());
  const baseline = options.baseHead?.trim() || "HEAD";
  const inspectGit = (args: string[]) => runGit(cwd, args).catch((error) => {
    if (options.strict) throw error;
    return "";
  });
  const [statusRaw, numstatRaw, nameStatusRaw] = await Promise.all([
    inspectGit(["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
    inspectGit(["diff", "--numstat", baseline, "--"]),
    againstBase ? inspectGit(["diff", "--name-status", "-z", baseline, "--"]) : Promise.resolve(""),
  ]);
  const statusMap = parseStatusZ(statusRaw);
  const numstat = parseNumstat(numstatRaw);
  let changed = 0;
  let untracked = 0;
  let dirty = false;
  for (const [filePath, status] of statusMap) {
    if (hasSkippedSegment(filePath)) continue;
    dirty = true;
    if (statusFromXY(status.xy) === "untracked") untracked += 1;
    else if (!againstBase) changed += 1;
  }
  let additions = 0;
  let deletions = 0;
  let baselineFiles = 0;
  for (const [filePath, stat] of numstat) {
    if (hasSkippedSegment(filePath)) continue;
    baselineFiles += 1;
    additions += stat.additions ?? 0;
    deletions += stat.deletions ?? 0;
  }
  if (againstBase) changed = baselineFiles;

  let files: TaskDiffLedgerFile[] | undefined;
  if (againstBase) {
    const nameStatus = parseNameStatusZ(nameStatusRaw);
    const ledgerFiles: TaskDiffLedgerFile[] = [];
    for (const [filePath, meta] of nameStatus) {
      if (hasSkippedSegment(filePath)) continue;
      const stat = numstat.get(filePath);
      ledgerFiles.push({
        path: filePath,
        ...(meta.originalPath ? { originalPath: meta.originalPath } : {}),
        status: meta.status,
        additions: stat?.additions ?? 0,
        deletions: stat?.deletions ?? 0,
      });
    }
    for (const [filePath, status] of statusMap) {
      if (hasSkippedSegment(filePath)) continue;
      const xyStatus = statusFromXY(status.xy);
      if (xyStatus === "untracked") {
        ledgerFiles.push({
          path: filePath,
          status: "untracked",
          additions: 0,
          deletions: 0,
        });
      } else if (xyStatus === "conflict") {
        const existing = ledgerFiles.find((f) => f.path === filePath);
        if (existing) existing.status = "conflict";
      }
    }
    files = ledgerFiles.slice(0, MAX_LEDGER_FILES);
  }

  return {
    repoId: options.repoId,
    cwd,
    changed,
    untracked,
    additions,
    deletions,
    dirty,
    ...(files ? { files } : {}),
  };
}

export async function inspectCommitHistory(options: {
  repoId: string;
  cwd: string;
  taskId?: string | null | undefined;
  limit?: number | undefined;
  runGit?: GitRunner | undefined;
}): Promise<ProjectCommitHistory> {
  const cwd = await normalizePath(options.cwd);
  const runGit = options.runGit ?? git;
  const limit = options.limit && options.limit > 0 ? options.limit : 50;

  const head = await runGit(cwd, ["rev-parse", "--verify", "HEAD"]).then((v) => v.trim()).catch(() => null);
  if (!head) {
    return {
      repoId: options.repoId,
      taskId: options.taskId ?? null,
      branch: null,
      head: null,
      commits: [],
      truncated: false,
    };
  }

  const branch = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).then((v) => v.trim()).catch(() => null);

  const raw = await runGit(cwd, [
    "log",
    "-n",
    String(limit + 1),
    "--format=%x1e%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%b%x1f",
    "--shortstat",
  ]).catch(() => "");

  const chunks = raw.split("\x1e").map((r) => r.trim()).filter(Boolean);
  const truncated = chunks.length > limit;
  const items = truncated ? chunks.slice(0, limit) : chunks;

  const commits: GitCommitRecord[] = items.map((chunk) => {
    const [hash, shortHash, authorName, authorEmail, committedAt, subject, body, statPart] = chunk.split("\x1f");
    const stat = statPart ? statPart.trim() : undefined;
    let filesChanged: number | undefined;
    let insertions: number | undefined;
    let deletions: number | undefined;
    if (stat) {
      const match = stat.match(/(\d+)\s+files? changed(?:,\s+(\d+)\s+insertions?\(\+\))?(?:,\s+(\d+)\s+deletions?\(-\))?/);
      if (match) {
        filesChanged = parseInt(match[1] ?? "0", 10) || 0;
        insertions = parseInt(match[2] || "0", 10);
        deletions = parseInt(match[3] || "0", 10);
      }
    }
    return {
      hash: hash?.trim() ?? "",
      shortHash: shortHash?.trim() ?? "",
      authorName: authorName?.trim() ?? "",
      authorEmail: authorEmail?.trim() ?? "",
      committedAt: committedAt?.trim() ?? "",
      subject: subject?.trim() ?? "",
      body: body?.trim() ?? "",
      ...(stat ? { stat } : {}),
      ...(filesChanged !== undefined ? { filesChanged } : {}),
      ...(insertions !== undefined ? { insertions } : {}),
      ...(deletions !== undefined ? { deletions } : {}),
    };
  });

  return {
    repoId: options.repoId,
    taskId: options.taskId ?? null,
    branch: branch === "HEAD" ? null : branch,
    head,
    commits,
    truncated,
  };
}

export function parseWorkspaceRelativePath(value: string): string {
  const posix = value.replaceAll("\\", "/").trim().replace(/\/+$/, "");
  if (!posix) throw new Error("path must be a non-empty string.");
  if (posix.length > 1_024) throw new Error("path is too long.");
  if (posix.includes("\0")) throw new Error("path is invalid.");
  if (posix.startsWith("/") || /^[A-Za-z]:/.test(posix)) {
    throw new Error("path must be relative to the workspace.");
  }
  const parts = posix.split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".." || SKIP_SEGMENTS.has(part))) {
    throw new Error("path is outside the workspace.");
  }
  return parts.join("/");
}

export async function inspectProjectFilePreview(options: {
  repoId: string;
  cwd: string;
  path: string;
  baseHead?: string | null;
  /** Read immutable Git content, never the primary checkout's current files. */
  revision?: string;
  /** Capture already inspected files without repeating status/diff commands per file. */
  diffFile?: TaskDiffLedgerFile;
}): Promise<ProjectFilePreview> {
  const relative = parseWorkspaceRelativePath(options.path);
  const cwd = await normalizePath(options.cwd);
  const absolute = path.resolve(cwd, ...relative.split("/"));
  if (!isInsideDir(cwd, absolute)) throw new Error("path is outside the workspace.");
  const realTarget = options.revision ? null : await realpath(absolute).catch(() => null);
  if (realTarget && !isInsideDir(cwd, realTarget)) {
    if (options.diffFile) return unavailableDiffPreview(options.repoId, relative, options.diffFile);
    throw new Error("path is outside the workspace.");
  }
  const diskPath = realTarget ?? absolute;
  const entry = options.revision ? null : await stat(diskPath).catch(() => null);
  if (entry?.isDirectory()) {
    if (options.diffFile) return unavailableDiffPreview(options.repoId, relative, options.diffFile);
    throw new Error("That path is a directory.");
  }

  const name = relative.split("/").at(-1) ?? relative;
  const baseline = options.baseHead?.trim() || "HEAD";
  if (options.revision) {
    const available = await Promise.all([baseline, options.revision].map((ref) =>
      gitSucceeds(cwd, ["cat-file", "-e", `${ref}^{commit}`])));
    if (available.some((exists) => !exists)) throw new Error("Recorded task revision is no longer available.");
  }
  const inRevision = options.revision
    ? (await git(cwd, ["cat-file", "-t", `${options.revision}:${relative}`]).catch(() => "")).trim() === "blob"
    : false;

  const statusRequest = options.diffFile || options.revision ? Promise.resolve("")
    : git(cwd, ["status", "--porcelain=v1", "-z", "--", relative]).catch(() => "");
  const nameStatusRequest = (options.diffFile
    ? options.diffFile.status !== "renamed"
    : !options.baseHead?.trim())
    ? Promise.resolve("")
    : git(cwd, ["diff", "--name-status", "-z", baseline, ...(options.revision ? [options.revision] : []), "--", relative]).catch(() => "");
  const [statusRaw, nameStatusRaw] = await Promise.all([statusRequest, nameStatusRequest]);
  const statusMap = parseStatusZ(statusRaw);
  const statusEntry = statusMap.get(relative);

  let status: FileTreeStatus = "clean";
  let originalPath = options.diffFile?.originalPath ?? relative;
  if (options.diffFile) {
    status = options.diffFile.status;
    if (status === "renamed" && !options.diffFile.originalPath) {
      const changes = parseNameStatusZ(nameStatusRaw);
      originalPath = changes.get(relative)?.originalPath ?? relative;
    }
  } else if (options.baseHead?.trim()) {
    const nameStatus = parseNameStatusZ(nameStatusRaw);
    const baseEntry = nameStatus.get(relative);
    originalPath = baseEntry?.originalPath ?? relative;
    if (statusEntry && statusFromXY(statusEntry.xy) === "conflict") {
      status = "conflict";
    } else if (statusEntry && statusFromXY(statusEntry.xy) === "untracked") {
      status = "untracked";
    } else if (baseEntry) {
      status = baseEntry.status;
    } else if (statusEntry) {
      status = statusFromXY(statusEntry.xy);
    } else if (!entry?.isFile() && !inRevision) {
      status = "deleted";
    } else {
      status = "clean";
    }
  } else {
    status = statusEntry
      ? statusFromXY(statusEntry.xy)
      : entry?.isFile() ? "clean" : "deleted";
  }

  originalPath = parseWorkspaceRelativePath(originalPath);
  const imageMime = IMAGE_MIME[fileExtension(name)] ?? null;
  const maxBytes = imageMime ? MAX_IMAGE_PREVIEW_BYTES : MAX_TEXT_PREVIEW_BYTES;
  const currentRequest = options.revision
    ? inRevision ? gitShowBytes(cwd, relative, maxBytes, options.revision) : Promise.resolve(null)
    : entry?.isFile() ? readFilePrefix(diskPath, maxBytes) : Promise.resolve(null);
  const diffCountsRequest = options.diffFile
    ? Promise.resolve(status === "untracked" ? undefined : options.diffFile)
    : git(cwd, ["diff", "--numstat", baseline, ...(options.revision ? [options.revision] : []), "--", relative])
      .then((output) => parseNumstat(output).get(relative)).catch(() => undefined);
  const [inBaseline, current, diffCounts] = await Promise.all([
    git(cwd, ["cat-file", "-t", `${baseline}:${originalPath}`]).then((output) => output.trim() === "blob").catch(() => false),
    currentRequest,
    diffCountsRequest,
  ]);
  if (!entry?.isFile() && !inBaseline && !inRevision) throw new Error("File not found.");
  if (options.revision && !inRevision && status !== "deleted") throw new Error("File not found in the recorded task revision.");
  const originalRead = status !== "clean" && inBaseline ? await gitShowBytes(cwd, originalPath, maxBytes, baseline) : null;
  if ((inBaseline && status !== "clean" && !originalRead) || (inRevision && !current)) {
    throw new Error("Could not read the recorded file content.");
  }
  const bytes = entry?.isFile() ? entry.size : await gitBlobSize(cwd, inRevision ? relative : originalPath, inRevision ? options.revision : baseline);

  const base = {
    repoId: options.repoId,
    path: relative,
    name,
    status,
    bytes,
    mimeType: imageMime,
    image: null as Uint8Array | null,
  };

  if (imageMime) {
    const truncated = Boolean(current?.truncated || originalRead?.truncated);
    const imageBuffer = current && !current.truncated
      ? current.buffer
      : !current && originalRead && !originalRead.truncated
        ? originalRead.buffer
        : null;
    return {
      ...base,
      kind: "image",
      truncated,
      content: null,
      original: null,
      additions: options.diffFile ? null : diffCounts?.additions ?? null,
      deletions: options.diffFile ? null : diffCounts?.deletions ?? null,
      image: imageBuffer ? new Uint8Array(imageBuffer) : null,
    };
  }

  const currentBinary = current ? isBinaryBuffer(current.buffer) : false;
  const originalBinary = originalRead ? isBinaryBuffer(originalRead.buffer) : false;
  if (currentBinary || (!current && originalBinary)) {
    return {
      ...base,
      kind: "binary",
      truncated: Boolean(current?.truncated || originalRead?.truncated),
      content: null,
      original: null,
      additions: options.diffFile ? null : diffCounts?.additions ?? null,
      deletions: options.diffFile ? null : diffCounts?.deletions ?? null,
      mimeType: null,
    };
  }

  const content = current ? decodeText(current.buffer) : null;
  const original = originalRead ? decodeText(originalRead.buffer) : null;
  const additions = diffCounts?.additions ?? inferredLineDelta(status, original, content, "add");
  const deletions = diffCounts?.deletions ?? inferredLineDelta(status, original, content, "del");
  return {
    ...base,
    kind: "text",
    truncated: Boolean(current?.truncated || originalRead?.truncated),
    content,
    original,
    additions,
    deletions,
    mimeType: null,
  };
}

/** Keep non-previewable changes (e.g. submodules or external symlinks) as metadata only. */
function unavailableDiffPreview(repoId: string, relative: string, file: TaskDiffLedgerFile): ProjectFilePreview {
  return {
    repoId, path: relative, name: relative.split("/").at(-1)!, status: file.status,
    kind: "binary", bytes: null, truncated: false, content: null, original: null,
    additions: null, deletions: null, mimeType: null, image: null,
  };
}

async function describeWorktree(options: {
  repoRoot: string;
  primaryHead: string | null;
  entry: RawGitWorktree;
  tasksByPath: Map<string, TaskRecord[]>;
  orphaned?: boolean;
}): Promise<ProjectWorktree> {
  const isPrimary = options.entry.path === options.repoRoot;
  const task = matchingTask(options.tasksByPath, options.entry.path);
  const live = task ? isLiveTask(task.status) : false;
  const existsRequest = pathExists(options.entry.path);
  const countsRequest = options.primaryHead && options.entry.head
    ? countLeftRight(options.repoRoot, options.primaryHead, options.entry.head)
    : Promise.resolve({ behind: 0, ahead: 0 });
  const containedRequest = options.primaryHead && options.entry.head
    ? gitSucceeds(options.repoRoot, ["merge-base", "--is-ancestor", options.entry.head, options.primaryHead])
    : countsRequest.then((counts) => counts.ahead === 0);
  const [exists, counts, contained] = await Promise.all([existsRequest, countsRequest, containedRequest]);
  const [dirty, sizeBytes] = await Promise.all([
    exists ? worktreeDirty(options.entry.path) : Promise.resolve(false),
    exists ? directorySizeBytes(options.entry.path) : Promise.resolve(0),
  ]);
  const kind = classifyWorktree({
    isPrimary,
    live,
    locked: options.entry.locked,
    prunable: options.entry.prunable || !exists,
    ahead: counts.ahead,
    contained,
    orphaned: options.orphaned === true,
  });
  const canRemove = !isPrimary && !options.entry.locked && !live;
  return {
    path: options.entry.path,
    head: options.entry.head,
    branch: options.entry.branch,
    kind,
    reason: worktreeReason({ kind, live, locked: options.entry.locked, dirty, counts, orphaned: options.orphaned === true, task: task ?? null }),
    locked: options.entry.locked,
    dirty,
    taskId: task?.id ?? null,
    taskTitle: task?.title ?? null,
    taskStatus: task?.status ?? null,
    behindCount: counts.behind,
    aheadCount: counts.ahead,
    sizeBytes,
    canRemove,
  };
}

function classifyWorktree(input: {
  isPrimary: boolean;
  live: boolean;
  locked: boolean;
  prunable: boolean;
  ahead: number;
  contained: boolean;
  orphaned: boolean;
}): ProjectWorktreeKind {
  if (input.isPrimary) return "primary";
  if (input.prunable) return "prunable";
  if (input.live) return "active";
  if (input.ahead === 0 && input.contained) return "merged";
  return "stale";
}

function worktreeReason(input: {
  kind: ProjectWorktreeKind;
  live: boolean;
  locked: boolean;
  dirty: boolean;
  counts: { behind: number; ahead: number };
  orphaned: boolean;
  task: TaskRecord | null;
}): string {
  if (input.kind === "primary") {
    if (input.live && input.task) return `In use by “${input.task.title}”.`;
    return "Primary project checkout.";
  }
  if (input.locked) return "Git has locked this worktree.";
  if (input.kind === "active") return input.task ? `In use by “${input.task.title}”.` : "In use by an active task.";
  if (input.kind === "prunable") return "Git can prune this missing worktree.";
  if (input.orphaned) return "Left behind after its task ended.";
  if (input.kind === "merged") {
    if (input.task?.status === "accepted") return "Task was accepted and the branch is in the primary checkout.";
    if (input.counts.behind > 0) return `Merged, ${input.counts.behind} commit${input.counts.behind === 1 ? "" : "s"} behind primary.`;
    return "No unique commits left; safe to delete.";
  }
  if (input.counts.ahead > 0) return `${input.counts.ahead} unmerged commit${input.counts.ahead === 1 ? "" : "s"} still live only here.`;
  if (input.counts.behind > 0) return `${input.counts.behind} commit${input.counts.behind === 1 ? "" : "s"} behind primary.`;
  if (input.dirty) return "Has uncommitted local changes.";
  if (input.task?.status === "abandoned") return "Task was abandoned.";
  if (input.task?.status === "accepted") return "Task was accepted.";
  return "No longer needed by an active task.";
}

function compareWorktrees(left: ProjectWorktree, right: ProjectWorktree): number {
  const rank: Record<ProjectWorktreeKind, number> = {
    primary: 0,
    active: 1,
    stale: 2,
    merged: 3,
    prunable: 4,
  };
  return rank[left.kind] - rank[right.kind] || left.path.localeCompare(right.path);
}

function isLiveTask(status: TaskStatus): boolean {
  return status !== "accepted" && status !== "abandoned";
}

function matchingTask(tasksByPath: Map<string, TaskRecord[]>, worktreePath: string): TaskRecord | undefined {
  const tasks = tasksByPath.get(worktreePath) ?? [];
  return tasks.find((task) => isLiveTask(task.status)) ?? tasks[0];
}

export function parseWorktreePorcelain(output: string): RawGitWorktree[] {
  const records: RawGitWorktree[] = [];
  let current: Partial<RawGitWorktree> & { bare?: boolean } | null = null;
  const flush = () => {
    if (current?.path && !current.bare) {
      records.push({
        path: current.path,
        head: current.head ?? null,
        branch: current.branch ?? null,
        locked: current.locked === true,
        prunable: current.prunable === true,
      });
    }
    current = null;
  };
  for (const line of output.split(/\r?\n/)) {
    if (line === "") {
      flush();
      continue;
    }
    if (line.startsWith("worktree ")) {
      flush();
      current = { path: line.slice("worktree ".length) };
      continue;
    }
    if (!current) continue;
    if (line.startsWith("HEAD ")) current.head = line.slice(5).trim();
    else if (line.startsWith("branch ")) {
      const ref = line.slice("branch ".length).trim();
      current.branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
    } else if (line === "detached") current.branch = current.branch ?? null;
    else if (line === "bare") current.bare = true;
    else if (line === "locked" || line.startsWith("locked ")) current.locked = true;
    else if (line === "prunable" || line.startsWith("prunable ")) current.prunable = true;
  }
  flush();
  return records;
}

export function parseStatusZ(output: string): Map<string, { xy: string }> {
  const map = new Map<string, { xy: string }>();
  const parts = output.split("\0").filter(Boolean);
  let index = 0;
  while (index < parts.length) {
    const entry = parts[index]!;
    const xy = entry.slice(0, 2);
    const filePath = entry.length > 3 && (entry[2] === " " || entry[2] === "\t")
      ? entry.slice(3)
      : entry.slice(2).trim();
    const renamed = xy.includes("R") || xy.includes("C");
    if (renamed) {
      if (filePath) map.set(filePath, { xy });
      index += 2;
      continue;
    }
    if (filePath) map.set(filePath, { xy });
    index += 1;
  }
  return map;
}

export function parseNumstat(output: string): Map<string, { additions: number | null; deletions: number | null }> {
  const map = new Map<string, { additions: number | null; deletions: number | null }>();
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [addedRaw, deletedRaw, ...pathParts] = line.split("\t");
    const rawPath = pathParts.join("\t").trim();
    if (!rawPath || addedRaw === undefined || deletedRaw === undefined) continue;
    const additions = addedRaw === "-" ? null : Number(addedRaw) || 0;
    const deletions = deletedRaw === "-" ? null : Number(deletedRaw) || 0;
    let filePath = rawPath;
    if (rawPath.includes(" => ")) {
      filePath = rawPath.replace(/\{.*?=> (.*?)\}/, "$1").replace(/.*? => (.*)/, "$1").trim();
    }
    map.set(filePath, { additions, deletions });
    if (filePath !== rawPath) {
      map.set(rawPath, { additions, deletions });
    }
  }
  return map;
}

export function parseNameStatusZ(output: string): Map<string, { status: FileTreeStatus; originalPath?: string }> {
  const map = new Map<string, { status: FileTreeStatus; originalPath?: string }>();
  const parts = output.split("\0");
  let i = 0;
  while (i < parts.length) {
    const rawStatus = parts[i]?.trim();
    if (!rawStatus) {
      i += 1;
      continue;
    }
    const code = rawStatus[0];
    if (code === "R" || code === "C") {
      const newPath = parts[i + 2];
      const originalPath = parts[i + 1];
      if (newPath) {
        map.set(newPath, { status: code === "R" ? "renamed" : "added", ...(originalPath ? { originalPath } : {}) });
      }
      i += 3;
    } else {
      const filePath = parts[i + 1];
      if (filePath) {
        let status: FileTreeStatus = "modified";
        if (code === "A") status = "added";
        else if (code === "D") status = "deleted";
        else if (code === "U") status = "conflict";
        map.set(filePath, { status });
      }
      i += 2;
    }
  }
  return map;
}

function statusFromXY(xy: string): FileTreeStatus {
  if (xy.includes("U") || xy === "AA" || xy === "DD") return "conflict";
  if (xy === "??") return "untracked";
  if (xy.includes("R")) return "renamed";
  if (xy.includes("D") && !xy.includes("A") && !xy.includes("M")) return "deleted";
  if (xy.includes("A")) return "added";
  if (xy.includes("M") || xy.includes("T")) return "modified";
  return "modified";
}

function hasSkippedSegment(posixPath: string): boolean {
  return posixPath.split("/").some((segment) => SKIP_SEGMENTS.has(segment));
}

export function buildTree(files: Map<string, { status: FileTreeStatus; additions: number | null; deletions: number | null }>): FileTreeNode[] {
  interface MutableNode {
    name: string;
    path: string;
    kind: "file" | "directory";
    status: FileTreeStatus;
    additions: number | null;
    deletions: number | null;
    children: Map<string, MutableNode>;
  }

  const root: MutableNode = {
    name: "",
    path: "",
    kind: "directory",
    status: "clean",
    additions: null,
    deletions: null,
    children: new Map(),
  };

  for (const [posixPath, meta] of files) {
    const isExplicitDirectory = posixPath.endsWith("/");
    const parts = posixPath.split("/").filter(Boolean);
    let node = root;
    let acc = "";
    for (let index = 0; index < parts.length; index += 1) {
      const name = parts[index]!;
      acc = acc ? `${acc}/${name}` : name;
      const isLeaf = index === parts.length - 1;
      const isDirectory = isExplicitDirectory && isLeaf ? true : !isLeaf;
      let child = node.children.get(name);
      if (!child) {
        child = {
          name,
          path: acc,
          kind: isDirectory ? "directory" : "file",
          status: isLeaf ? meta.status : "clean",
          additions: isLeaf ? meta.additions : null,
          deletions: isLeaf ? meta.deletions : null,
          children: new Map(),
        };
        node.children.set(name, child);
      } else if (isLeaf) {
        if (!isDirectory && child.children.size === 0) {
          child.kind = "file";
        }
        child.status = meta.status;
        child.additions = meta.additions;
        child.deletions = meta.deletions;
      }
      node = child;
    }
  }

  const freeze = (node: MutableNode): FileTreeNode => {
    if (node.kind === "directory" || node.children.size > 0) {
      const children = [...node.children.values()]
        .map(freeze)
        .sort((left, right) => {
          if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
          return left.name.localeCompare(right.name);
        });
      let additions = 0;
      let deletions = 0;
      let sawNumber = false;
      let status: FileTreeStatus = "clean";
      for (const child of children) {
        if (child.status === "conflict") status = "conflict";
        else if (status !== "conflict" && child.status !== "clean") status = "modified";
        if (child.additions != null) {
          additions += child.additions;
          sawNumber = true;
        }
        if (child.deletions != null) {
          deletions += child.deletions;
          sawNumber = true;
        }
      }
      return {
        name: node.name,
        path: node.path,
        kind: "directory",
        status: node.status !== "clean" && children.length === 0 ? node.status : status,
        additions: sawNumber ? additions : null,
        deletions: sawNumber ? deletions : null,
        children,
      };
    }
    return {
      name: node.name,
      path: node.path,
      kind: "file",
      status: node.status,
      additions: node.additions,
      deletions: node.deletions,
    };
  };

  return freeze(root).children ?? [];
}

function summarizeTree(entries: FileTreeNode[]): ProjectFileTree["stats"] {
  let files = 0;
  let changed = 0;
  let additions = 0;
  let deletions = 0;
  const walk = (nodes: FileTreeNode[]) => {
    for (const node of nodes) {
      if (node.kind === "directory") {
        walk(node.children ?? []);
        continue;
      }
      files += 1;
      if (node.status !== "clean") changed += 1;
      additions += node.additions ?? 0;
      deletions += node.deletions ?? 0;
    }
  };
  walk(entries);
  return { files, changed, additions, deletions };
}

async function countLeftRight(repoRoot: string, left: string, right: string): Promise<{ behind: number; ahead: number }> {
  try {
    const output = (await git(repoRoot, ["rev-list", "--left-right", "--count", `${left}...${right}`])).trim();
    const [behindRaw, aheadRaw] = output.split(/\s+/);
    return { behind: Number(behindRaw) || 0, ahead: Number(aheadRaw) || 0 };
  } catch {
    return { behind: 0, ahead: 0 };
  }
}

async function worktreeDirty(worktreePath: string): Promise<boolean> {
  try {
    return (await git(worktreePath, ["status", "--porcelain=v1"])).trim().length > 0;
  } catch {
    return false;
  }
}

async function directorySizeBytes(directory: string): Promise<number | null> {
  try {
    const output = await execFileAsync("du", ["-sk", directory], {
      encoding: "utf8",
      timeout: 2_000,
    });
    const kb = Number((output.stdout.trim().split(/\s+/)[0] ?? "").trim());
    return Number.isFinite(kb) ? kb * 1024 : null;
  } catch {
    return null;
  }
}

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const result = await execFileAsync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
    return result.stdout;
  } catch (error) {
    const err = error as { stderr?: string; message?: string };
    throw new Error((err.stderr ?? err.message ?? "git command failed").trim());
  }
}

function isInsideDir(root: string, target: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(prefix);
}

function fileExtension(name: string): string {
  const base = name.startsWith(".") ? name.slice(1) : name;
  const dot = base.lastIndexOf(".");
  return dot === -1 ? "" : base.slice(dot + 1).toLowerCase();
}

function isBinaryBuffer(buffer: Buffer): boolean {
  return buffer.subarray(0, Math.min(buffer.length, 8_000)).includes(0);
}

function decodeText(buffer: Buffer): string {
  let text = buffer.toString("utf8");
  if (text.startsWith("\uFEFF")) text = text.slice(1);
  return text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

function lineCount(text: string): number {
  if (!text) return 0;
  return text.endsWith("\n") ? text.slice(0, -1).split("\n").length : text.split("\n").length;
}

function inferredLineDelta(
  status: FileTreeStatus,
  original: string | null,
  content: string | null,
  side: "add" | "del",
): number | null {
  if (status === "untracked" || status === "added") {
    return side === "add" ? lineCount(content ?? "") : 0;
  }
  if (status === "deleted") {
    return side === "del" ? lineCount(original ?? "") : 0;
  }
  return null;
}

async function readFilePrefix(absolute: string, maxBytes: number): Promise<{ buffer: Buffer; truncated: boolean } | null> {
  const entry = await stat(absolute).catch(() => null);
  if (!entry?.isFile()) return null;
  const handle = await open(absolute, "r");
  try {
    const length = Math.min(entry.size, maxBytes);
    const buffer = Buffer.alloc(length);
    if (length > 0) await handle.read(buffer, 0, length, 0);
    return { buffer, truncated: entry.size > maxBytes };
  } finally {
    await handle.close();
  }
}

export function treeFromDiffFiles(options: {
  repoId: string;
  cwd: string;
  rootName: string;
  files: TaskDiffLedgerFile[];
  totalChanged: number;
  totalAdditions: number;
  totalDeletions: number;
  dirty?: boolean;
}): ProjectFileTree {
  const fileMap = new Map<string, { status: FileTreeStatus; additions: number | null; deletions: number | null }>();
  for (const file of options.files) {
    fileMap.set(file.path, {
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
    });
  }
  const truncated = options.files.length >= MAX_LEDGER_FILES && options.totalChanged > MAX_LEDGER_FILES;
  const entries = buildTree(fileMap);
  return {
    repoId: options.repoId,
    cwd: options.cwd,
    rootName: options.rootName,
    truncated,
    entries,
    stats: {
      files: options.files.length,
      changed: options.totalChanged,
      additions: options.totalAdditions,
      deletions: options.totalDeletions,
    },
    view: "changes",
    dirty: options.dirty ?? false,
    frozen: true,
    note: truncated ? `Showing the first ${MAX_LEDGER_FILES} changed files.` : null,
  };
}

async function gitShowBytes(
  cwd: string,
  relative: string,
  maxBytes: number,
  ref = "HEAD",
): Promise<{ buffer: Buffer; truncated: boolean } | null> {
  try {
    const buffer = await gitBytes(cwd, ["show", `${ref}:${relative}`], maxBytes + 65_536);
    return buffer.length > maxBytes
      ? { buffer: buffer.subarray(0, maxBytes), truncated: true }
      : { buffer, truncated: false };
  } catch {
    return null;
  }
}

async function gitBlobSize(cwd: string, relative: string, ref = "HEAD"): Promise<number | null> {
  const output = await git(cwd, ["cat-file", "-s", `${ref}:${relative}`]).catch(() => "");
  const size = Number(output.trim());
  return Number.isFinite(size) ? size : null;
}

function gitBytes(cwd: string, args: string[], maxBuffer: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, encoding: "buffer", maxBuffer, timeout: 8_000 }, (error, stdout) => {
      // execFile retains a bounded prefix when it stops an oversized blob.
      if (error && error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") reject(error);
      else resolve(stdout);
    });
  });
}

async function gitSucceeds(cwd: string, args: string[]): Promise<boolean> {
  try {
    await execFileAsync("git", args, { cwd, encoding: "utf8" });
    return true;
  } catch {
    return false;
  }
}

async function pathExists(target: string): Promise<boolean> {
  const entry = await stat(target).catch(() => null);
  return Boolean(entry);
}

async function normalizePath(target: string): Promise<string> {
  try {
    return await realpath(target);
  } catch {
    return path.resolve(target);
  }
}
