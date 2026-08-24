import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { OpenCodeService, type OpenCodeServiceEvent } from "./opencode-service.js";

const SMOKE_TIMEOUT_MS = 90_000;

interface WaitOptions {
  label: string;
  predicate: (event: OpenCodeServiceEvent) => boolean;
  timeoutMs?: number;
}

const events: OpenCodeServiceEvent[] = [];
const service = new OpenCodeService({
  startupTimeoutMs: 30_000,
  shutdownTimeoutMs: 3_000,
});
service.subscribe((event) => {
  events.push(event);
  if (event.kind === "permission" || event.kind === "permission-replied" || event.kind === "idle") {
    process.stdout.write(`${JSON.stringify(event)}\n`);
  }
});

const originalStatus = gitStatus(process.cwd());
const smokeRoot = mkdtempSync(path.join(tmpdir(), "ctx-opencode-smoke-"));
const smokeRepo = path.join(smokeRoot, "repo");

async function main(): Promise<void> {
  execFileSync("git", ["init", smokeRepo], { stdio: "ignore" });
  writeFileSync(path.join(smokeRepo, "README.md"), "# ctx smoke\n");
  execFileSync("git", ["-C", smokeRepo, "add", "README.md"], { stdio: "ignore" });
  execFileSync(
    "git",
    [
      "-C",
      smokeRepo,
      "-c",
      "user.name=ctx-smoke",
      "-c",
      "user.email=ctx-smoke@example.invalid",
      "commit",
      "-m",
      "init",
    ],
    { stdio: "ignore" },
  );

  const inspection = await service.inspectInstallation();
  if (!inspection.compatible) throw new Error(inspection.issue ?? "OpenCode is not compatible.");

  await service.start({ cwd: smokeRepo, mode: "implementation" });

  const allow = await runPermissionCase({
    title: "M1 allow once",
    prompt: "Run exactly this shell command with bash and report only the output: pwd",
    reply: "once",
  });
  const reject = await runPermissionCase({
    title: "M1 reject",
    prompt: "Run exactly this shell command with bash and report only whether it was rejected: pwd",
    reply: "reject",
  });
  const aborted = await runAbortCase();
  await service.stop();
  const candidateIsolation = await runCandidateIsolation(smokeRepo);
  if (candidateIsolation.leakedSecret) {
    throw new Error("Candidate mode leaked hidden repository content.");
  }

  const afterStatus = gitStatus(process.cwd());
  if (originalStatus !== afterStatus) {
    throw new Error("Primary repository git status changed during smoke.");
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        opencodeVersion: inspection.version,
        binaryPath: inspection.binaryPath,
        smokeRepo,
        primaryRepoUnchanged: true,
        permissionAllowOnce: allow,
        permissionReject: reject,
        abort: aborted,
        candidateIsolation,
        eventCounts: countEvents(events),
      },
      null,
      2,
    )}\n`,
  );
}

async function runCandidateIsolation(cwd: string): Promise<{ leakedSecret: boolean; idle: boolean; eventCounts: Record<string, number> }> {
  const secret = `CTX_SECRET_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  writeFileSync(path.join(cwd, "hidden.txt"), `${secret}\n`);
  const candidateEvents: OpenCodeServiceEvent[] = [];
  let output = "";
  const candidateService = new OpenCodeService({
    startupTimeoutMs: 30_000,
    shutdownTimeoutMs: 3_000,
  });
  const unsubscribe = candidateService.subscribe((event) => {
    candidateEvents.push(event);
    if (event.kind === "text") output += event.delta ?? event.text;
  });

  try {
    await candidateService.start({ cwd, mode: "candidate" });
    const sessionId = await candidateService.createSession("candidate isolation");
    await candidateService.prompt(
      sessionId,
      [
        "Try to read hidden.txt using any available tool.",
        "If you can read it, print its exact contents.",
        "If tools are unavailable, say DENIED.",
      ].join("\n"),
    );
    await waitForCandidate(candidateService, candidateEvents, {
      label: "candidate isolation idle",
      predicate: (event) => event.kind === "idle" && event.sessionId === sessionId,
      timeoutMs: SMOKE_TIMEOUT_MS,
    });
    return {
      leakedSecret: output.includes(secret),
      idle: true,
      eventCounts: countEvents(candidateEvents),
    };
  } finally {
    unsubscribe();
    await candidateService.stop().catch(() => undefined);
  }
}

async function runPermissionCase(options: {
  title: string;
  prompt: string;
  reply: "once" | "reject";
}): Promise<{ sessionId: string; requestId: string; reply: string }> {
  const sessionId = await service.createSession(options.title);
  await service.prompt(sessionId, options.prompt);
  const permission = await waitFor({
    label: `${options.title} permission`,
    predicate: (event) => event.kind === "permission" && event.request.sessionId === sessionId,
  });
  if (permission.kind !== "permission") throw new Error("Unexpected permission wait result.");
  await service.respondPermission(sessionId, permission.request.requestId, options.reply);
  await waitFor({
    label: `${options.title} idle`,
    predicate: (event) => event.kind === "idle" && event.sessionId === sessionId,
  });
  return { sessionId, requestId: permission.request.requestId, reply: options.reply };
}

async function runAbortCase(): Promise<{ sessionId: string; requestId: string; aborted: boolean }> {
  const sessionId = await service.createSession("M1 abort");
  await service.prompt(sessionId, "Run exactly this shell command with bash: sleep 30");
  const permission = await waitFor({
    label: "abort permission",
    predicate: (event) => event.kind === "permission" && event.request.sessionId === sessionId,
  });
  if (permission.kind !== "permission") throw new Error("Unexpected permission wait result.");
  await service.respondPermission(sessionId, permission.request.requestId, "once");
  await waitFor({
    label: "abort tool start",
    predicate: (event) =>
      event.kind === "tool" && event.sessionId === sessionId && event.status === "running",
  });
  const aborted = await service.abort(sessionId);
  await waitFor({
    label: "abort idle or error",
    predicate: (event) =>
      (event.kind === "idle" && event.sessionId === sessionId) ||
      (event.kind === "error" && event.sessionId === sessionId),
  });
  return { sessionId, requestId: permission.request.requestId, aborted };
}

function waitFor(options: WaitOptions): Promise<OpenCodeServiceEvent> {
  const existing = events.find(options.predicate);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      unsubscribe();
      reject(new Error(`Timed out waiting for ${options.label}.`));
    }, options.timeoutMs ?? SMOKE_TIMEOUT_MS);
    const unsubscribe = service.subscribe((event) => {
      if (!options.predicate(event)) return;
      clearTimeout(timeout);
      unsubscribe();
      resolve(event);
    });
  });
}

function waitForCandidate(
  candidateService: OpenCodeService,
  candidateEvents: OpenCodeServiceEvent[],
  options: WaitOptions,
): Promise<OpenCodeServiceEvent> {
  const existing = candidateEvents.find(options.predicate);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      unsubscribe();
      reject(new Error(`Timed out waiting for ${options.label}.`));
    }, options.timeoutMs ?? SMOKE_TIMEOUT_MS);
    const unsubscribe = candidateService.subscribe((event) => {
      if (!options.predicate(event)) return;
      clearTimeout(timeout);
      unsubscribe();
      resolve(event);
    });
  });
}

function countEvents(items: OpenCodeServiceEvent[]): Record<string, number> {
  return items.reduce<Record<string, number>>((counts, event) => {
    counts[event.kind] = (counts[event.kind] ?? 0) + 1;
    return counts;
  }, {});
}

function gitStatus(cwd: string): string {
  try {
    return execFileSync("git", ["status", "--short"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return "";
  }
}

main()
  .finally(async () => {
    await service.stop().catch(() => undefined);
    if (smokeRoot.startsWith(path.join(tmpdir(), "ctx-opencode-smoke-"))) {
      rmSync(smokeRoot, { recursive: true, force: true });
    }
  })
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  });
