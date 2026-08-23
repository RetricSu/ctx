import { OpenCodeService, type OpenCodeServiceEvent } from "./opencode-service.js";
import {
  parseCandidateDrafts,
  renderCandidatePrompt,
  type CandidateGeneratorInput,
  type CandidateGeneratorPort,
} from "./candidates.js";
import type { CandidateDraft } from "../shared/ipc.js";

export class OpenCodeCandidateGenerator implements CandidateGeneratorPort {
  constructor(
    private readonly createService: () => OpenCodeService = () => new OpenCodeService(),
    private readonly idleTimeoutMs = 60_000,
  ) {}

  async generate(input: CandidateGeneratorInput): Promise<CandidateDraft[]> {
    if (input.sources.length === 0) return [];

    const service = this.createService();
    let sessionId: string | null = null;
    let output = "";
    let resolveIdle: (() => void) | null = null;
    let rejectIdle: ((error: Error) => void) | null = null;
    const idle = new Promise<void>((resolve, reject) => {
      resolveIdle = resolve;
      rejectIdle = reject;
    });
    const unsubscribe = service.subscribe((event) => {
      if (!sessionId) return;
      collectCandidateEvent(event, sessionId, (text) => {
        output += text;
      }, resolveIdle, rejectIdle);
    });

    try {
      await service.start({ cwd: input.task.worktreePath, mode: "candidate" });
      sessionId = await service.createSession(`ctx candidates: ${input.task.title}`);
      await service.prompt(
        sessionId,
        renderCandidatePrompt(input),
        "You are a read-only ctx candidate generator. Return strict JSON only.",
      );
      await Promise.race([
        idle,
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error("OpenCode candidate generation timed out.")), this.idleTimeoutMs).unref();
        }),
      ]);
      return parseCandidateDrafts(output);
    } finally {
      unsubscribe();
      await service.stop().catch(() => undefined);
    }
  }
}

function collectCandidateEvent(
  event: OpenCodeServiceEvent,
  sessionId: string,
  append: (text: string) => void,
  resolveIdle: (() => void) | null,
  rejectIdle: ((error: Error) => void) | null,
): void {
  if (event.kind === "text" && event.sessionId === sessionId) {
    append(event.delta ?? event.text);
    return;
  }
  if (event.kind === "idle" && event.sessionId === sessionId) {
    resolveIdle?.();
    return;
  }
  if (event.kind === "error" && (!event.sessionId || event.sessionId === sessionId)) {
    rejectIdle?.(new Error(event.message));
  }
}
