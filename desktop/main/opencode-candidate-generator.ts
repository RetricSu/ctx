import {
  OpenCodeService,
  OpenCodeStructuredOutputError,
  type OpenCodeServiceEvent,
} from "./opencode-service.js";
import {
  CANDIDATE_DRAFTS_SCHEMA,
  MEMORY_INTERVIEW_PLAN_SCHEMA,
  MEMORY_INTERVIEW_STEP_SCHEMA,
  parseCandidateDrafts,
  parseMemoryInterviewPlan,
  parseMemoryInterviewStep,
  renderCandidatePrompt,
  renderMemoryInterviewPlanPrompt,
  renderMemoryInterviewStepPrompt,
  renderMemorySynthesisPrompt,
  type CandidateGeneratorInput,
  type CandidateGeneratorPort,
  type MemoryInterviewPlan,
  type MemoryInterviewStep,
} from "./candidates.js";
import type {
  CandidateDraft,
  MemoryInterviewOutlineItem,
  MemoryInterviewTurn,
  ProjectOverview,
} from "../shared/ipc.js";

export class OpenCodeCandidateGenerator implements CandidateGeneratorPort {
  constructor(
    private readonly createService: () => OpenCodeService = () => new OpenCodeService(),
    private readonly idleTimeoutMs = 60_000,
  ) {}

  async generate(input: CandidateGeneratorInput): Promise<CandidateDraft[]> {
    if (input.sources.length === 0) return [];
    return parseCandidateDrafts(await this.runStructuredPrompt(
      input,
      renderCandidatePrompt(input),
      `ctx candidates: ${input.task.title}`,
      CANDIDATE_DRAFTS_SCHEMA,
    ));
  }

  async planInterview(
    input: CandidateGeneratorInput & { overview: ProjectOverview },
  ): Promise<MemoryInterviewPlan> {
    if (input.sources.length === 0) return { opening: "There are no project sources to clarify.", outline: [], firstQuestion: null };
    return parseMemoryInterviewPlan(await this.runStructuredPrompt(
      input,
      renderMemoryInterviewPlanPrompt(input),
      `ctx kickoff plan: ${input.task.title}`,
      MEMORY_INTERVIEW_PLAN_SCHEMA,
    ));
  }

  async continueInterview(input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  }): Promise<MemoryInterviewStep> {
    if (input.turns.length === 0) return { decision: "finish", question: null };
    const raw = await this.runStructuredPrompt(
      input,
      renderMemoryInterviewStepPrompt(input),
      `ctx kickoff turn: ${input.task.title}`,
      MEMORY_INTERVIEW_STEP_SCHEMA,
    );
    return parseMemoryInterviewStep(
      raw,
      input.outline,
      new Set(input.turns.map((turn) => turn.question.toLocaleLowerCase().replace(/\s+/g, " "))),
      new Set(input.turns.map((turn) => turn.topicId)),
    );
  }

  async synthesize(input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  }): Promise<CandidateDraft[]> {
    if (input.sources.length === 0) return [];
    return parseCandidateDrafts(await this.runStructuredPrompt(
      input,
      renderMemorySynthesisPrompt(input),
      `ctx memory synthesis: ${input.task.title}`,
      CANDIDATE_DRAFTS_SCHEMA,
    ));
  }

  private async runStructuredPrompt(
    input: CandidateGeneratorInput,
    prompt: string,
    title: string,
    schema: Record<string, unknown>,
  ): Promise<unknown> {
    const selectedModel = Object.prototype.hasOwnProperty.call(input, "model")
      ? input.model ?? undefined
      : input.task.model ?? undefined;
    const service = this.createService();
    let sessionId: string | null = null;
    let rejectCrash: ((error: Error) => void) | null = null;
    const crashed = new Promise<never>((_, reject) => {
      rejectCrash = reject;
    });
    void crashed.catch(() => undefined);
    const unsubscribe = service.subscribe((event) => {
      rejectOnCandidateFailure(event, rejectCrash);
    });

    try {
      await service.start({ cwd: input.task.worktreePath, mode: "candidate" });
      sessionId = await service.createSession(title);
      if (requiresTextFallback(selectedModel)) {
        return await raceCandidateOperation(
          service.promptText(
            sessionId,
            `${prompt}\n\nReturn only the requested JSON object. Do not use markdown or commentary.`,
            "You are a read-only ctx project-memory assistant. Return only the requested JSON object.",
            selectedModel,
          ),
          crashed,
          this.idleTimeoutMs,
        );
      }
      const structured = service.promptStructured(
          sessionId,
          prompt,
          schema,
          "You are a read-only ctx project-memory assistant. Follow the requested output schema.",
          selectedModel,
        );
      try {
        return await raceCandidateOperation(structured, crashed, this.idleTimeoutMs);
      } catch (error) {
        if (!(error instanceof OpenCodeStructuredOutputError)) throw error;
        return await raceCandidateOperation(
          service.promptText(
            sessionId,
            `${prompt}\n\nReturn only the requested JSON object. Do not use markdown or commentary.`,
            "You are a read-only ctx project-memory assistant. Return only the requested JSON object.",
            selectedModel,
          ),
          crashed,
          this.idleTimeoutMs,
        );
      }
    } finally {
      unsubscribe();
      await service.stop().catch(() => undefined);
    }
  }
}

function requiresTextFallback(model: CandidateGeneratorInput["model"]): boolean {
  // OpenCode's configured default may also be K2.7, but the SDK does not expose
  // that resolved model here. Text mode works across providers and avoids the
  // json_schema/tool_choice conflict in thinking models.
  return model == null || (model.providerId === "kimi-for-coding" && model.modelId === "k2p7");
}

async function raceCandidateOperation<T>(
  operation: Promise<T>,
  crashed: Promise<never>,
  timeoutMs: number,
): Promise<T> {
  let timeout: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      operation,
      crashed,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("OpenCode candidate generation timed out.")),
          timeoutMs,
        );
        timeout.unref();
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function rejectOnCandidateFailure(
  event: OpenCodeServiceEvent,
  reject: ((error: Error) => void) | null,
): void {
  if (event.kind === "server" && event.status === "crashed") {
    reject?.(new Error(event.detail ?? "OpenCode candidate server crashed."));
    return;
  }
  // Synchronous promptText/promptStructured owns session-scoped provider errors.
  // The same failure is also broadcast over SSE, often first; rejecting this
  // shared promise would permanently poison the structured-output fallback.
  if (event.kind === "error" && !event.sessionId) {
    reject?.(new Error(event.message));
    return;
  }
}
