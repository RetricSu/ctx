import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProjectService } from "./project-service.js";

const root = mkdtempSync(path.join(os.tmpdir(), "ctx-project-smoke-"));
const repo = path.join(root, "repo with spaces");
const stateRoot = path.join(root, "app-state");

try {
  git(root, "init", repo);
  writeFileSync(path.join(repo, "README.md"), "# smoke\n");
  git(repo, "add", "README.md");
  git(repo, "-c", "user.name=ctx-smoke", "-c", "user.email=ctx-smoke@example.invalid", "commit", "-m", "init");

  const service = new ProjectService({ stateRoot });
  const preflight = await service.selectRepository(repo);
  const primaryStatusBefore = gitStatus(repo);
  const task = await service.createTask({
    repoId: preflight.repoId,
    title: "Smoke M2 worktree",
    checkCommand: "pnpm test",
  });
  const preview = await service.previewCtxInit(task.id);
  const updated = await service.confirmCtxInit(task.id);
  const restarted = new ProjectService({ stateRoot });
  const tasks = await restarted.listTasks();

  const primaryStatusAfter = gitStatus(repo);
  if (primaryStatusBefore !== primaryStatusAfter) {
    throw new Error("Primary checkout changed during project smoke.");
  }
  if (tasks.length !== 1 || tasks[0]?.id !== task.id) {
    throw new Error("Task did not survive restart-style reload.");
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        repo,
        repoPathContainsSpaces: repo.includes(" "),
        head: preflight.head,
        branchName: task.branchName,
        worktreePath: task.worktreePath,
        worktreeReadme: readFileSync(path.join(task.worktreePath, "README.md"), "utf8").trim(),
        ctxInitPreviewFiles: preview.files.map((file) => file.path),
        ctxInitializedInWorktree: fs.existsSync(path.join(updated.worktreePath, ".ctx", "config.json")),
        ctxInitializedInPrimary: fs.existsSync(path.join(repo, ".ctx")),
        primaryCheckoutUnchanged: true,
        restartTaskCount: tasks.length,
      },
      null,
      2,
    )}\n`,
  );
} finally {
  if (root.startsWith(path.join(os.tmpdir(), "ctx-project-smoke-"))) {
    rmSync(root, { recursive: true, force: true });
  }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function gitStatus(cwd: string): string {
  return git(cwd, "status", "--porcelain=v1");
}
