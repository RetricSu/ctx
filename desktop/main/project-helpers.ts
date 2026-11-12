import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, readlink, rename, rm, stat, writeFile } from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { inspectProject } from "../../src/core.js";
import type { ContextClaim, ProjectState } from "../../src/types.js";
import { defaultRuntimeTarget } from "./agent-runtime.js";
import { MAX_MEMORY_QUESTIONS, sourceInventoryHash } from "./candidates.js";
import type { DesktopStateV4 } from "./desktop-state-store.js";
import { CHECK_RESULT_STREAM_CHARS, splitLogLines, truncateTailWithNotice } from "../shared/check-log.js";
import {
  type CandidateDraft,
  type CandidateRecord,
  type ChangedFileSummary,
  type CheckResult,
  type ContextClaimDraft,
  type ContextGraphNode,
  type CtxDiagnosticCard,
  type CtxInitPreviewFile,
  type CtxStatus,
  type DeliveryImpactCard,
  type MemoryInterview,
  type MemoryInterviewOutlineItem,
  type MemoryInterviewTurn,
  type ProjectContextSnapshot,
  type ProjectOverview,
  type RuntimeTarget,
  type SourceInventory,
  type SourceInventoryItem,
  type TaskDiffLedger,
  type TaskRecord,
  type WorktreeDiffSummary,
  isRosterOwner,
  type RosterOwner,
} from "../shared/ipc.js";

const execFileAsync = promisify(execFile);
const MIN_ACCEPT_CHECK_TIMEOUT_MS = 1_000;
const MAX_ACCEPT_CHECK_TIMEOUT_MS = 24 * 60 * 60 * 1_000;

export interface MemoryInterviewSession {
  repoId: string;
  taskId: string | null;
  inventoryHash: string;
  opening: string;
  outline: MemoryInterviewOutlineItem[];
  turns: MemoryInterviewTurn[];
  overview: ProjectOverview;
  runtimeTarget: RuntimeTarget;
  locale: string;
  startedAt: string;
  pending: boolean;
}

export function memoryInterviewView(session: MemoryInterviewSession, previewToken: string): MemoryInterview {
  const current = session.turns.at(-1);
  return {
    repoId: session.repoId,
    taskId: session.taskId,
    inventoryHash: session.inventoryHash,
    previewToken,
    overview: session.overview,
    opening: session.opening,
    outline: session.outline.map((item) => ({ ...item })),
    turns: session.turns.map((turn) => ({ ...turn })),
    status: current && current.answer === null ? "asking" : "ready_to_synthesize",
    maxTurns: MAX_MEMORY_QUESTIONS,
  };
}

export function kickoffMeetingSource(
  task: TaskRecord,
  session: MemoryInterviewSession,
  turns: MemoryInterviewTurn[],
): { item: SourceInventoryItem; content: string } {
  const meetingId = session.taskId
    ? session.taskId.replace(/[^a-zA-Z0-9._-]+/g, "-")
    : session.startedAt.replace(/[^0-9]+/g, "-").replace(/^-|-$/g, "");
  const meetingPath = session.taskId
    ? `.ctx/meetings/${meetingId}-kickoff.md`
    : `.ctx/meetings/project-kickoff-${meetingId}.md`;
  const agenda = session.outline.map((item) => "- **" + singleLine(item.title) + "**: " + singleLine(item.uncertainty));
  const transcript = turns.flatMap((turn, index) => [
    "## " + (index + 1) + ". " + singleLine(turn.question),
    "",
    "Topic: " + singleLine(session.outline.find((item) => item.id === turn.topicId)?.title ?? turn.topicId),
    "",
    ...(turn.answer?.trim()
      ? turn.answer.replace(/\r\n?/g, "\n").split("\n").map((line) => "> " + line)
      : ["> (skipped)"]),
    "",
  ]);
  const content = [
    "# Project kickoff",
    "",
    ...(session.taskId ? ["Task: " + singleLine(task.title)] : []),
    "Started: " + session.startedAt,
    "",
    "## Agenda",
    "",
    ...(agenda.length > 0 ? agenda : ["- No unresolved durable topics were identified."]),
    "",
    "## Transcript",
    "",
    ...transcript,
  ].join("\n").trimEnd() + "\n";
  return {
    content,
    item: {
      path: meetingPath,
      kind: "kickoff_meeting",
      reason: "Owner-confirmed answers from the guided ctx project kickoff.",
      bytes: Buffer.byteLength(content),
      lineCount: content.split("\n").length,
      sha256: `sha256:${createHash("sha256").update(content).digest("hex")}`,
      excerpt: content,
      excerptTruncated: false,
    },
  };
}

export async function writeKickoffMeeting(worktreePath: string, meetingPath: string, content: string): Promise<void> {
  const absolute = path.join(worktreePath, ...meetingPath.split("/"));
  await mkdir(path.dirname(absolute), { recursive: true });
  const temporary = absolute + "." + process.pid + "." + randomBytes(4).toString("hex") + ".tmp";
  await writeFile(temporary, content, "utf8");
  await rename(temporary, absolute);
}

export function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function candidateSignature(candidate: Pick<CandidateRecord | CandidateDraft, "claim" | "evidence">): string {
  return [
    candidate.claim.trim(),
    candidate.evidence.path,
    candidate.evidence.lineStart,
    candidate.evidence.lineEnd,
    candidate.evidence.quote,
  ].join("\0");
}

export function projectOverviewHash(overview: ProjectOverview): string {
  return createHash("sha256").update(JSON.stringify(overview.entries)).digest("hex");
}

export function inventoryFromCandidate(task: TaskRecord, candidate: CandidateRecord): SourceInventory {
  const sources: SourceInventoryItem[] = candidate.inventorySources.map((source) => ({
    path: source.path,
    sha256: source.sha256,
    kind: "user_selected",
    reason: "Candidate source inventory snapshot.",
    bytes: 0,
    lineCount: 0,
    excerpt: "",
    excerptTruncated: false,
  }));
  const inventoryHash = sourceInventoryHash(sources);
  if (candidate.inventoryHash !== inventoryHash) {
    throw new Error(`Candidate inventory snapshot is invalid for ${candidate.id}.`);
  }
  return {
    repoId: task.repoId,
    taskId: candidate.taskId,
    worktreePath: task.worktreePath,
    inventoryHash,
    previewToken: "",
    sources,
  };
}

export function canGenerateCandidates(task: TaskRecord): boolean {
  return ["ready_to_run", "needs_attention"].includes(task.status);
}

export function taskRuntimeTarget(task: TaskRecord): RuntimeTarget {
  if (task.runtimeTarget) return task.runtimeTarget;
  return {
    ...defaultRuntimeTarget(),
    model: task.model ? { providerId: task.model.providerId, modelId: task.model.modelId } : null,
  };
}

export function assertTaskContextMutable(task: TaskRecord, action: string): void {
  if (task.status === "accepted" || task.status === "abandoned") {
    throw new Error(`Task is ${task.status} and cannot ${action}.`);
  }
}

export function taskDiffLedgerPayloadEqual(left: TaskDiffLedger | null | undefined, right: TaskDiffLedger): boolean {
  if (!left) return false;
  const baseEqual = left.baseHead === right.baseHead
    && left.tipHead === right.tipHead
    && left.source === right.source
    && left.changed === right.changed
    && left.untracked === right.untracked
    && left.additions === right.additions
    && left.deletions === right.deletions
    && (left.dirty ?? false) === (right.dirty ?? false);
  if (!baseEqual) return false;
  if (left.files === right.files) return true;
  if (!left.files || !right.files) return false;
  if (left.files.length !== right.files.length) return false;
  for (let i = 0; i < left.files.length; i++) {
    const l = left.files[i]!;
    const r = right.files[i]!;
    if (l.path !== r.path || l.originalPath !== r.originalPath || l.status !== r.status || l.additions !== r.additions || l.deletions !== r.deletions) {
      return false;
    }
  }
  return true;
}

export function worktreeDiffSummaryFromLedger(task: TaskRecord, ledger: TaskDiffLedger): WorktreeDiffSummary {
  return {
    repoId: task.repoId,
    cwd: task.worktreePath,
    changed: ledger.changed,
    untracked: ledger.untracked,
    additions: ledger.additions,
    deletions: ledger.deletions,
    dirty: ledger.dirty ?? false,
    frozen: true,
    capturedAt: ledger.capturedAt,
    baseHead: ledger.baseHead,
    tipHead: ledger.tipHead,
    ...(ledger.files ? { files: ledger.files } : {}),
  };
}

export async function runCheckCommand(
  worktreePath: string,
  command: string,
  options: {
    timeoutMs: number;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    logPath?: string;
    onOutput?: (stream: "stdout" | "stderr", text: string) => void;
  },
) {
  const started = new Date();
  const startMs = Date.now();
  const trimmed = command.trim();
  if (!trimmed) {
    const completed = new Date();
    if (options.logPath) await rm(options.logPath, { force: true }).catch(() => undefined);
    return {
      command: "",
      exitCode: 0,
      stdout: "No check command configured.\n",
      stderr: "",
      durationMs: Date.now() - startMs,
      startedAt: started.toISOString(),
      completedAt: completed.toISOString(),
      timedOut: false,
      ran: true,
    };
  }

  return new Promise<CheckResult>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let stopped = false;
    let stdout = "";
    let stderr = "";
    let log = "";
    const child = spawn("/bin/zsh", ["-c", trimmed], {
      cwd: worktreePath,
      detached: true,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timeout = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child.pid);
    }, options.timeoutMs);
    timeout.unref();

    const finish = (exitCode: number, extraStderr = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
      const completed = new Date();
      const logText = extraStderr ? boundedAppend(log, extraStderr) : log;
      const result: CheckResult = {
        command: trimmed,
        exitCode,
        stdout: truncateTailWithNotice(stdout, CHECK_RESULT_STREAM_CHARS),
        stderr: truncateTailWithNotice(`${stderr}${extraStderr}`, CHECK_RESULT_STREAM_CHARS),
        durationMs: Date.now() - startMs,
        startedAt: started.toISOString(),
        completedAt: completed.toISOString(),
        timedOut,
        stopped,
        ran: true,
      };
      void persistCheckLog(options.logPath, logText).then(
        (stats) => resolve(stats ? { ...result, logBytes: stats.logBytes, logLines: stats.logLines } : result),
        () => resolve(result),
      );
    };

    const abort = () => {
      if (settled) return;
      stopped = true;
      killProcessGroup(child.pid);
      finish(1, "Check command was stopped by the user.\n");
    };

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      const text = String(chunk);
      stdout = boundedAppend(stdout, text);
      log = boundedAppend(log, text);
      options.onOutput?.("stdout", text);
    });
    child.stderr?.on("data", (chunk) => {
      const text = String(chunk);
      stderr = boundedAppend(stderr, text);
      log = boundedAppend(log, text);
      options.onOutput?.("stderr", text);
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
      reject(error);
    });
    child.on("exit", (code, signal) => {
      killProcessGroup(child.pid);
      const timeoutMessage = timedOut ? `Check command timed out after ${options.timeoutMs}ms.\n` : "";
      const signalMessage = signal ? `Process exited via ${signal}.\n` : "";
      finish(typeof code === "number" ? code : timedOut ? 124 : 1, `${timeoutMessage}${signalMessage}`);
    });
    if (options.signal?.aborted) {
      abort();
    } else {
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
    }
  });
}

export function validateAcceptCheckTimeoutMs(value: number): number {
  if (!Number.isInteger(value) || value < MIN_ACCEPT_CHECK_TIMEOUT_MS || value > MAX_ACCEPT_CHECK_TIMEOUT_MS) {
    throw new Error("Acceptance check timeout must be an integer from 1 second to 24 hours.");
  }
  return value;
}

function boundedAppend(current: string, chunk: string): string {
  const limit = 10 * 1024 * 1024;
  const next = current + chunk;
  return next.length > limit ? next.slice(-limit) : next;
}

async function persistCheckLog(logPath: string | undefined, text: string): Promise<{ logBytes: number; logLines: number } | null> {
  if (!logPath) return null;
  await mkdir(path.dirname(logPath), { recursive: true });
  await writeFile(logPath, text);
  return { logBytes: Buffer.byteLength(text, "utf8"), logLines: splitLogLines(text).length };
}

function killProcessGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      return;
    }
  }
  setTimeout(() => {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already exited
      }
    }
  }, 1_000).unref();
}

async function listChangedFiles(worktreePath: string, baseHead: string): Promise<ChangedFileSummary[]> {
  const [tracked, untracked, numstat] = await Promise.all([
    git(worktreePath, ["diff", "--name-status", baseHead, "--"]).catch(() => ""),
    git(worktreePath, ["ls-files", "--others", "--exclude-standard"]).catch(() => ""),
    git(worktreePath, ["diff", "--numstat", baseHead, "--"]).catch(() => ""),
  ]);
  const binaryTracked = new Set(
    numstat
      .split(/\r?\n/)
      .filter(Boolean)
      .filter((line) => line.startsWith("-\t-"))
      .map((line) => line.split("\t").at(-1))
      .filter((value): value is string => Boolean(value)),
  );
  const output = await Promise.all([
    ...tracked.split(/\r?\n/).filter(Boolean).map(async (line): Promise<ChangedFileSummary | null> => {
      const [statusCode, ...rest] = line.split("\t");
      const filePath = rest.at(-1);
      if (!statusCode || !filePath) return null;
      const bytes = await fileBytes(worktreePath, filePath);
      return {
        path: filePath,
        status: statusCode,
        tracked: true,
        binary: binaryTracked.has(filePath),
        bytes,
        large: (bytes ?? 0) > 512_000,
      };
    }),
    ...untracked.split(/\r?\n/).filter(Boolean).map(async (filePath): Promise<ChangedFileSummary> => {
      const bytes = await fileBytes(worktreePath, filePath);
      return {
        path: filePath,
        status: "??",
        tracked: false,
        binary: await isLikelyBinary(path.join(worktreePath, filePath)),
        bytes,
        large: (bytes ?? 0) > 512_000,
      };
    }),
  ]);

  return output.filter((file): file is ChangedFileSummary => file !== null)
    .sort((left, right) => left.path.localeCompare(right.path));
}

export async function collectDeliverySnapshot(
  worktreePath: string,
  baseHead: string,
  allowMissingCtx: boolean,
): Promise<{
  changedFiles: ChangedFileSummary[];
  diffStat: string;
  diffText: string;
  ctx: { impacts: DeliveryImpactCard[]; diagnostics: CtxDiagnosticCard[] };
  fingerprint: string;
  contentFingerprint: string;
  stable: boolean;
}> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const before = await computeWorktreeFingerprint(worktreePath, baseHead);
    const changedFilesRequest = listChangedFiles(worktreePath, baseHead);
    const [changedFiles, diffStat, diffText, ctx, contentFingerprint] = await Promise.all([
      changedFilesRequest,
      git(worktreePath, ["diff", "--stat", baseHead, "--"]).catch((error) => String(error)),
      changedFilesRequest.then((files) => collectExactDiffText(worktreePath, baseHead, files)),
      deliveryCtxState(worktreePath, allowMissingCtx),
      computeDeliveryContentFingerprint(worktreePath, baseHead),
    ]);
    const after = await computeWorktreeFingerprint(worktreePath, baseHead);
    if (before === after) {
      return { changedFiles, diffStat, diffText, ctx, fingerprint: after, contentFingerprint, stable: true };
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 75));
  }

  const fingerprint = await computeWorktreeFingerprint(worktreePath, baseHead);
  return {
    changedFiles: await listChangedFiles(worktreePath, baseHead),
    diffStat: await git(worktreePath, ["diff", "--stat", baseHead, "--"]).catch((error) => String(error)),
    diffText: await collectExactDiffText(
      worktreePath,
      baseHead,
      await listChangedFiles(worktreePath, baseHead),
    ),
    ctx: await deliveryCtxState(worktreePath, allowMissingCtx),
    fingerprint,
    contentFingerprint: await computeDeliveryContentFingerprint(worktreePath, baseHead),
    stable: false,
  };
}

async function collectExactDiffText(
  worktreePath: string,
  baseHead: string,
  changedFiles: ChangedFileSummary[],
): Promise<string> {
  const trackedDiff = await git(
    worktreePath,
    ["diff", "--no-ext-diff", "--no-color", "--find-renames", baseHead, "--"],
  ).catch((error) => String(error));
  const untrackedSnapshots: string[] = [];

  for (const file of changedFiles.filter((candidate) => !candidate.tracked)) {
    const header = `diff --ctx-untracked a/${file.path} b/${file.path}\n--- /dev/null\n+++ b/${file.path}`;
    if (file.binary) {
      untrackedSnapshots.push(`${header}\n[untracked binary file: ${file.bytes ?? "unknown"} bytes]`);
      continue;
    }
    const contents = await readFile(path.join(worktreePath, file.path), "utf8")
      .catch((error) => `[unable to read untracked file: ${String(error)}]`);
    untrackedSnapshots.push(`${header}\n${contents}`);
  }

  return truncateText([trackedDiff, ...untrackedSnapshots].filter(Boolean).join("\n"));
}

async function deliveryCtxState(
  worktreePath: string,
  allowMissingCtx: boolean,
): Promise<{ impacts: DeliveryImpactCard[]; diagnostics: CtxDiagnosticCard[] }> {
  if (allowMissingCtx && !fs.existsSync(path.join(worktreePath, ".ctx"))) {
    return { impacts: [], diagnostics: [] };
  }
  const state = inspectProject(worktreePath);
  const claimsById = new Map(state.claims.map((loaded) => [loaded.claim.id, loaded.claim]));
  return {
    diagnostics: state.diagnostics.map((diagnostic): CtxDiagnosticCard => ({
      level: diagnostic.level,
      code: diagnostic.code,
      message: diagnostic.message,
      claimId: diagnostic.claim_id ?? null,
      filePath: diagnostic.file_path ?? null,
    })),
    impacts: state.impacts.map((impact): DeliveryImpactCard => {
      const claim = claimsById.get(impact.claim_id);
      return {
        claimId: impact.claim_id,
        policy: impact.policy,
        claim: claim?.claim ?? null,
        why: claim?.why ?? null,
        causes: impact.causes.map((cause) => ({
          reason: cause.reason,
          anchor: cause.anchor ?? null,
          via: cause.via ?? null,
        })),
      };
    }),
  };
}

export function skippedCheckResult(command: string): CheckResult {
  const now = new Date().toISOString();
  return {
    command: command.trim(),
    exitCode: 0,
    stdout: "Acceptance check skipped by the user.\n",
    stderr: "",
    durationMs: 0,
    startedAt: now,
    completedAt: now,
    timedOut: false,
    ran: true,
    skipped: true,
  };
}

export function pendingCheckResult(command: string): CheckResult {
  const now = new Date().toISOString();
  const trimmed = command.trim();
  if (!trimmed) {
    return {
      command: "",
      exitCode: 0,
      stdout: "No check command configured.\n",
      stderr: "",
      durationMs: 0,
      startedAt: now,
      completedAt: now,
      timedOut: false,
      ran: true,
    };
  }
  return {
    command: trimmed,
    exitCode: 0,
    stdout: "",
    stderr: "",
    durationMs: 0,
    startedAt: now,
    completedAt: now,
    timedOut: false,
    ran: false,
  };
}

export function checkCommandBlockers(check: CheckResult): string[] {
  if (check.ran === false) return [];
  if (check.stopped) return ["Check command was stopped."];
  const blockers: string[] = [];
  if (check.exitCode !== 0) blockers.push(`Check command exited ${check.exitCode}.`);
  if (check.timedOut) blockers.push("Check command timed out.");
  return blockers;
}

export function deliveryAcceptBlockers(
  impacts: DeliveryImpactCard[],
  diagnostics: CtxDiagnosticCard[],
  snapshotStable: boolean,
): string[] {
  const blockers: string[] = [];
  if (!snapshotStable) blockers.push("Worktree changed during delivery evidence collection. Run delivery review again.");
  const diagnosticErrors = diagnostics.filter((diagnostic) => diagnostic.level === "error");
  if (diagnosticErrors.length > 0) blockers.push(`${diagnosticErrors.length} ctx error(s) must be fixed before accepting.`);
  const blockingImpacts = impacts.filter((impact) => impact.policy === "blocking");
  if (blockingImpacts.length > 0) blockers.push(`${blockingImpacts.length} blocking ctx impact(s) unresolved.`);
  return blockers;
}

// Compare delivered bytes and file modes independently of staging/commit state.
// In particular, adding a previously untracked file must not change this hash.
export async function computeDeliveryContentFingerprint(worktreePath: string, baseHead: string): Promise<string> {
  const [changed, untracked] = await Promise.all([
    git(worktreePath, ["diff", "--name-only", "--no-renames", "-z", baseHead, "--"]),
    git(worktreePath, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);
  const paths = [...new Set(`${changed}\0${untracked}`.split("\0").filter(Boolean))].sort();
  const entries = await Promise.all(paths.map(async (repoPath) => {
    const absolute = path.join(worktreePath, repoPath);
    const entry = await lstat(absolute).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    const kind = !entry ? "deleted" : entry.isSymbolicLink() ? "symlink" : entry.isFile() ? "file" : "other";
    const contents = entry?.isSymbolicLink() ? await readlink(absolute)
      : entry?.isFile() ? await readFile(absolute)
      : entry?.isDirectory() ? await computeWorktreeFingerprint(absolute, (await git(absolute, ["rev-parse", "HEAD"])).trim()) : "";
    const digest = createHash("sha256").update(contents).digest("hex");
    return JSON.stringify([repoPath, kind, entry ? entry.mode & 0o111 : 0, digest]);
  }));
  const hash = createHash("sha256");
  hash.update(`base\0${baseHead}\0`);
  for (const entry of entries) hash.update(entry);
  return `sha256:${hash.digest("hex")}`;
}

export async function computeWorktreeFingerprint(
  worktreePath: string,
  baseHead: string,
  prefetched: { status?: Promise<string>; diff?: Promise<string>; untracked?: Promise<string> } = {},
): Promise<string> {
  const [status, diff, untracked] = await Promise.all([
    (prefetched.status ?? git(worktreePath, ["status", "--porcelain=v1", "-z", "--untracked-files=all"])).catch((error) => String(error)),
    (prefetched.diff ?? git(worktreePath, ["diff", "--binary", "--full-index", "--no-ext-diff", baseHead, "--"])).catch((error) => String(error)),
    (prefetched.untracked ?? git(worktreePath, ["ls-files", "--others", "--exclude-standard", "-z"])).catch(() => ""),
  ]);
  const paths = untracked.split("\0").filter(Boolean).sort();
  const contents = await Promise.all(paths.map(async (repoPath) => {
    const absolute = path.join(worktreePath, repoPath);
    const entry = await stat(absolute).catch(() => null);
    return entry?.isFile() ? fs.promises.readFile(absolute) : "missing";
  }));
  const hash = createHash("sha256");
  hash.update(`base\0${baseHead}\0`);
  hash.update("status\0");
  hash.update(status);
  hash.update("\0diff\0");
  hash.update(diff);
  for (let index = 0; index < paths.length; index += 1) {
    hash.update(`\0untracked\0${paths[index]}\0`);
    hash.update(contents[index]!);
  }
  return `sha256:${hash.digest("hex")}`;
}

async function fileBytes(worktreePath: string, repoPath: string): Promise<number | null> {
  const entry = await stat(path.join(worktreePath, repoPath)).catch(() => null);
  return entry?.isFile() ? entry.size : null;
}

async function isLikelyBinary(absolutePath: string): Promise<boolean> {
  const entry = await stat(absolutePath).catch(() => null);
  if (!entry?.isFile()) return false;
  const handle = await fs.promises.open(absolutePath, "r").catch(() => null);
  if (!handle) return false;
  try {
    const buffer = Buffer.alloc(8_000);
    const result = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, result.bytesRead).includes(0);
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

function truncateText(value: string): string {
  const limit = 40_000;
  return value.length > limit ? `${value.slice(0, limit)}\n[truncated]\n` : value;
}

export async function resolveGitRoot(inputPath: string): Promise<string> {
  const resolved = path.resolve(inputPath);
  await assertDirectory(resolved);
  const root = await git(resolved, ["rev-parse", "--show-toplevel"]);
  return path.resolve(root.trim());
}

export async function isGitRepository(inputPath: string): Promise<boolean> {
  const resolved = path.resolve(inputPath);
  const entry = await stat(resolved).catch(() => null);
  if (!entry?.isDirectory()) return false;
  return git(resolved, ["rev-parse", "--show-toplevel"])
    .then(() => true)
    .catch(() => false);
}

export async function assertDirectory(directory: string): Promise<void> {
  const entry = await stat(directory).catch(() => null);
  if (!entry?.isDirectory()) throw new Error(`Directory does not exist: ${directory}`);
}

export async function git(cwd: string, args: string[]): Promise<string> {
  const result = await execFileAsync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return result.stdout;
}

export async function gitStatusPorcelain(repoRoot: string): Promise<string[]> {
  const output = await git(repoRoot, ["status", "--porcelain=v1", "-z"]);
  return output
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.trim());
}

function isCtxScopedDirtyEntry(entry: string): boolean {
  const match = /^(?:[ MADRCU?!]{2}|[MADRCU?!]) (.*)$/.exec(entry);
  const filePath = (match?.[1] ?? entry).replaceAll("\\", "/");
  return filePath === ".ctx" || filePath.startsWith(".ctx/");
}

export function isCtxRemovalDirty(status: CtxStatus, dirtySummary: string[]): boolean {
  return status === "uninitialized" && dirtySummary.length > 0 && dirtySummary.every(isCtxScopedDirtyEntry);
}

export function inspectCtx(repoRoot: string, inspected?: ProjectState): { status: CtxStatus; summary: string } {
  if (!fs.existsSync(path.join(repoRoot, ".ctx"))) {
    return { status: "uninitialized", summary: "ctx is not initialized." };
  }

  const state = inspected ?? inspectProject(repoRoot);
  const errors = state.diagnostics.filter((diagnostic) => diagnostic.level === "error");
  if (errors.length > 0) {
    return { status: "needs_attention", summary: errors[0]?.message ?? "ctx has validation errors." };
  }
  if (state.impacts.length > 0) {
    return {
      status: "needs_attention",
      summary: `${state.impacts.length} ctx impact(s) need attention.`,
    };
  }
  if (state.claims.length === 0) {
    return { status: "empty", summary: "ctx is initialized with zero claims." };
  }
  return { status: "clean", summary: "ctx graph is clean." };
}

export function projectContextSnapshot(repoId: string, repoRoot: string, loadedAt: string): ProjectContextSnapshot {
  const state = inspectProject(repoRoot);
  const contextStatus = inspectCtx(repoRoot, state);
  const impactsById = new Map(state.impacts.map((impact) => [impact.claim_id, impact]));
  const invalidIds = new Set(
    state.diagnostics
      .filter((diagnostic) => diagnostic.level === "error" && diagnostic.claim_id)
      .map((diagnostic) => diagnostic.claim_id as string),
  );
  const nodes = state.claims.flatMap((loaded): ContextGraphNode[] => {
    const raw = loaded.claim as unknown;
    if (!isRecordValue(raw) || typeof raw.id !== "string" || typeof raw.claim !== "string") return [];
    const type: ContextGraphNode["type"] = raw.type === "decision" || raw.type === "constraint" || raw.type === "architecture_fact"
      ? raw.type
      : "architecture_fact";
    const lifecycle: ContextGraphNode["lifecycle"] = raw.lifecycle === "active" || raw.lifecycle === "superseded" || raw.lifecycle === "revoked"
      ? raw.lifecycle
      : "active";
    const policy: ContextGraphNode["policy"] = raw.policy === "blocking" || raw.policy === "advisory" ? raw.policy : "advisory";
    const impact = impactsById.get(raw.id);
    const health: ContextGraphNode["health"] = lifecycle !== "active"
      ? "inactive"
      : invalidIds.has(raw.id)
        ? "invalid"
        : impact
          ? "impacted"
          : "clean";
    const anchors = Array.isArray(raw.anchors) ? raw.anchors.flatMap((anchor) => {
      if (!isRecordValue(anchor) || typeof anchor.path !== "string") return [];
      const watch: ContextGraphNode["anchors"][number]["watch"] = anchor.watch === "none" || anchor.watch === "file" || anchor.watch === "lines" ? anchor.watch : "none";
      return [{
        path: anchor.path,
        watch,
        lineStart: typeof anchor.line_start === "number" ? anchor.line_start : null,
        lineEnd: typeof anchor.line_end === "number" ? anchor.line_end : null,
        note: typeof anchor.note === "string" ? anchor.note : null,
      }];
    }) : [];
    const edgeTypes = new Set(["depends_on", "derived_from", "supersedes", "implements", "constrains", "relates_to", "contradicts"]);
    const edges = Array.isArray(raw.edges) ? raw.edges.flatMap((edge) => {
      if (!isRecordValue(edge) || typeof edge.type !== "string" || !edgeTypes.has(edge.type) || typeof edge.target !== "string") return [];
      return [{
        type: edge.type as ContextGraphNode["edges"][number]["type"],
        target: edge.target,
        note: typeof edge.note === "string" ? edge.note : null,
      }];
    }) : [];
    return [{
      id: raw.id,
      type,
      lifecycle,
      policy,
      claim: raw.claim,
      why: typeof raw.why === "string" ? raw.why : null,
      owner: typeof raw.owner === "string" ? raw.owner : null,
      anchors,
      edges,
      tags: Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === "string") : [],
      health,
      causes: (impact?.causes ?? []).map((cause) => ({
        reason: cause.reason,
        anchor: cause.anchor ?? null,
        via: cause.via ?? null,
      })),
      filePath: path.relative(repoRoot, loaded.file_path),
      fileHash: hashFile(loaded.file_path),
    }];
  });
  const impacted = nodes.filter((node) => node.health === "impacted");
  return {
    repoId,
    repoRoot,
    status: contextStatus.status,
    summary: contextStatus.summary,
    nodes,
    edges: nodes.flatMap((node) => node.edges.map((edge) => ({ ...edge, source: node.id }))),
    diagnostics: state.diagnostics.map((diagnostic) => ({
      level: diagnostic.level,
      code: diagnostic.code,
      message: diagnostic.message,
      claimId: diagnostic.claim_id ?? null,
      filePath: diagnostic.file_path ? path.relative(repoRoot, diagnostic.file_path) : null,
    })),
    counts: {
      total: nodes.length,
      active: nodes.filter((node) => node.lifecycle === "active").length,
      impacted: impacted.length,
      blockingImpacted: impacted.filter((node) => node.policy === "blocking").length,
    },
    loadedAt,
  };
}

export function contextClaimFromDraft(draft: ContextClaimDraft): ContextClaim {
  return {
    schema_version: 1,
    id: draft.id.trim(),
    type: draft.type,
    lifecycle: draft.lifecycle,
    policy: draft.policy,
    claim: draft.claim.trim(),
    ...(draft.why?.trim() ? { why: draft.why.trim() } : {}),
    ...(draft.owner?.trim() ? { owner: draft.owner.trim() } : {}),
    anchors: draft.anchors.map((anchor) => ({
      kind: "file" as const,
      path: anchor.path.trim(),
      watch: anchor.watch,
      ...(anchor.lineStart !== null ? { line_start: anchor.lineStart } : {}),
      ...(anchor.lineEnd !== null ? { line_end: anchor.lineEnd } : {}),
      ...(anchor.note?.trim() ? { note: anchor.note.trim() } : {}),
    })),
    ...(draft.edges.length > 0 ? {
      edges: draft.edges.map((edge) => ({
        type: edge.type,
        target: edge.target.trim(),
        ...(edge.note?.trim() ? { note: edge.note.trim() } : {}),
      })),
    } : {}),
    ...(draft.tags.length > 0 ? { tags: draft.tags.map((tag) => tag.trim()).filter(Boolean) } : {}),
  };
}

export function resolveCreateTaskOwner(
  owner: RosterOwner | undefined,
  ownerAgentId: string | undefined,
  defaultOwner: RosterOwner | undefined,
  defaultAgentId: string,
): RosterOwner {
  if (owner) {
    if (!isRosterOwner(owner)) throw new Error("Task owner is invalid.");
    return owner;
  }
  if (ownerAgentId) return { type: "agent", id: ownerAgentId };
  if (defaultOwner && isRosterOwner(defaultOwner)) return defaultOwner;
  return { type: "agent", id: defaultAgentId };
}

export function hashFile(filePath: string): string {
  return `sha256:${createHash("sha256").update(fs.readFileSync(filePath)).digest("hex")}`;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assertProjectContextIdle(state: DesktopStateV4, repoId: string): void {
  const active = Object.values(state.tasks).find((task) => task.repoId === repoId
    && ["running", "needs_permission", "needs_input", "checking", "delivery_review"].includes(task.status));
  if (active) {
    throw new Error(`Context is read-only while “${active.title}” is ${active.status.replaceAll("_", " ")}.`);
  }
}

export function repoIdForRoot(repoRoot: string): string {
  return `repo_${Buffer.from(repoRoot, "utf8").toString("base64url")}`;
}

export async function listPreviewFiles(ctxRoot: string): Promise<CtxInitPreviewFile[]> {
  const output: CtxInitPreviewFile[] = [];
  await walk(ctxRoot, ".ctx", output);
  return output.sort((left, right) => left.path.localeCompare(right.path));
}

async function walk(absolute: string, repoPath: string, output: CtxInitPreviewFile[]): Promise<void> {
  const entries = await fs.promises.readdir(absolute, { withFileTypes: true });
  output.push({ path: repoPath, kind: "directory", bytes: 0, preview: null });
  for (const entry of entries) {
    const childAbsolute = path.join(absolute, entry.name);
    const childPath = path.posix.join(repoPath, entry.name);
    if (entry.isDirectory()) {
      await walk(childAbsolute, childPath, output);
      continue;
    }
    if (!entry.isFile()) continue;
    const content = await readFile(childAbsolute, "utf8");
    output.push({
      path: childPath,
      kind: "file",
      bytes: Buffer.byteLength(content),
      preview: content.length > 400 ? `${content.slice(0, 400)}\n...` : content,
    });
  }
}
