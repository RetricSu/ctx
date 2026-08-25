import {
  RuntimeStructuredOutputError,
  defaultRuntimeTarget,
  runtimeTargetKey,
  type AgentRuntimeEvent,
  type AgentRuntimeService,
} from "./agent-runtime.js";
import {
  CANDIDATE_DRAFTS_SCHEMA,
  MEMORY_INTERVIEW_PLAN_SCHEMA,
  MEMORY_INTERVIEW_STEP_SCHEMA,
  parseCandidateDrafts,
  parseMemoryInterviewPlan,
  parseMemoryInterviewStep,
  renderCandidatePrompt,
  renderMemoryInterviewContinuationPrompt,
  renderMemoryInterviewPlanPrompt,
  renderMemoryInterviewStepPrompt,
  renderMemorySynthesisContinuationPrompt,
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
  RuntimeModelRef,
  RuntimeTarget,
  ProjectOverview,
} from "../shared/ipc.js";

interface CandidatePromptSession {
  key: string;
  service: AgentRuntimeService;
  sessionId: string;
  selectedModel: RuntimeModelRef | undefined;
  selectedTarget: RuntimeTarget;
  crashed: Promise<never>;
  unsubscribe: () => void;
  resetIdleTimeout: (() => void) | null;
}

export class RuntimeCandidateGenerator implements CandidateGeneratorPort {
  private interviewSession: CandidatePromptSession | null = null;

  constructor(
    private readonly createService: (target: RuntimeTarget) => AgentRuntimeService,
    private readonly idleTimeoutMs = 180_000,
    private readonly operationTimeoutMs = Math.max(600_000, idleTimeoutMs * 3),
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
    await this.closeInterviewSession();
    const session = await this.openCandidateSession(input, `ctx kickoff: ${input.task.title}`);
    this.interviewSession = session;
    try {
      return parseMemoryInterviewPlan(await this.runPromptInSession(
        session,
        renderMemoryInterviewPlanPrompt(input),
        `ctx kickoff plan: ${input.task.title}`,
        MEMORY_INTERVIEW_PLAN_SCHEMA,
      ));
    } catch (error) {
      await this.closeInterviewSession();
      throw error;
    }
  }

  async continueInterview(input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  }): Promise<MemoryInterviewStep> {
    if (input.turns.length === 0) return { decision: "finish", question: null };
    const { session, reused } = await this.interviewSessionFor(input, `ctx kickoff: ${input.task.title}`);
    try {
      const raw = await this.runPromptInSession(
        session,
        reused ? renderMemoryInterviewContinuationPrompt(input) : renderMemoryInterviewStepPrompt(input),
        `ctx kickoff turn: ${input.task.title}`,
        MEMORY_INTERVIEW_STEP_SCHEMA,
      );
      return parseMemoryInterviewStep(
        raw,
        input.outline,
        new Set(input.turns.map((turn) => turn.question.toLocaleLowerCase().replace(/\s+/g, " "))),
        new Set(input.turns.map((turn) => turn.topicId)),
      );
    } catch (error) {
      await this.closeInterviewSession();
      throw error;
    }
  }

  async synthesize(input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  }): Promise<CandidateDraft[]> {
    if (input.sources.length === 0) return [];
    const active = this.matchesInterviewSession(input) ? this.interviewSession : null;
    try {
      if (active) {
        return parseCandidateDrafts(await this.runPromptInSession(
          active,
          renderMemorySynthesisContinuationPrompt(input),
          `ctx memory synthesis: ${input.task.title}`,
          CANDIDATE_DRAFTS_SCHEMA,
        ));
      }
      return parseCandidateDrafts(await this.runStructuredPrompt(
        input,
        renderMemorySynthesisPrompt(input),
        `ctx memory synthesis: ${input.task.title}`,
        CANDIDATE_DRAFTS_SCHEMA,
      ));
    } finally {
      await this.closeInterviewSession();
    }
  }

  private async runStructuredPrompt(
    input: CandidateGeneratorInput,
    prompt: string,
    title: string,
    schema: Record<string, unknown>,
  ): Promise<unknown> {
    const session = await this.openCandidateSession(input, title);
    try {
      return await this.runPromptInSession(session, prompt, title, schema);
    } finally {
      await this.closeCandidateSession(session);
    }
  }

  private async openCandidateSession(
    input: CandidateGeneratorInput,
    title: string,
  ): Promise<CandidatePromptSession> {
    const selectedTarget = input.runtimeTarget ?? input.task.runtimeTarget ?? defaultRuntimeTarget();
    const selectedModel = selectedTarget.model ?? undefined;
    const service = this.createService(selectedTarget);
    let rejectCrash: ((error: Error) => void) | null = null;
    const crashed = new Promise<never>((_, reject) => {
      rejectCrash = reject;
    });
    void crashed.catch(() => undefined);
    let unsubscribe: () => void = () => undefined;
    try {
      await service.start({ cwd: input.task.worktreePath, mode: "candidate", target: selectedTarget });
      const sessionId = await service.createSession(title);
      const session: CandidatePromptSession = {
        key: interviewKey(input),
        service,
        sessionId,
        selectedModel,
        selectedTarget,
        crashed,
        unsubscribe,
        resetIdleTimeout: null,
      };
      unsubscribe = service.subscribe((event) => {
        rejectOnCandidateFailure(event, rejectCrash);
        if (isCandidateActivity(event, sessionId)) session.resetIdleTimeout?.();
      });
      session.unsubscribe = unsubscribe;
      return session;
    } catch (error) {
      unsubscribe();
      await service.stop().catch(() => undefined);
      throw error;
    }
  }

  private async runPromptInSession(
    session: CandidatePromptSession,
    prompt: string,
    title: string,
    schema: Record<string, unknown>,
  ): Promise<unknown> {
    if (requiresTextFallback(session.selectedModel)) {
      return this.raceSessionOperation(
        session,
        session.service.promptText(
          session.sessionId,
          `${prompt}\n\nReturn only the requested JSON object. Do not use markdown or commentary.`,
          "You are a read-only ctx project-memory assistant. Return only the requested JSON object.",
          session.selectedModel,
        ),
        title,
      );
    }
    try {
      return await this.raceSessionOperation(
        session,
        session.service.promptStructured(
          session.sessionId,
          prompt,
          schema,
          "You are a read-only ctx project-memory assistant. Follow the requested output schema.",
          session.selectedModel,
        ),
        title,
      );
    } catch (error) {
      if (!(error instanceof RuntimeStructuredOutputError)) throw error;
      return this.raceSessionOperation(
        session,
        session.service.promptText(
          session.sessionId,
          `${prompt}\n\nReturn only the requested JSON object. Do not use markdown or commentary.`,
          "You are a read-only ctx project-memory assistant. Return only the requested JSON object.",
          session.selectedModel,
        ),
        title,
      );
    }
  }

  private raceSessionOperation<T>(session: CandidatePromptSession, operation: Promise<T>, title: string): Promise<T> {
    return raceCandidateOperation(
      operation,
      session.crashed,
      this.idleTimeoutMs,
      this.operationTimeoutMs,
      title,
      (reset) => { session.resetIdleTimeout = reset; },
    );
  }

  private async interviewSessionFor(
    input: CandidateGeneratorInput,
    title: string,
  ): Promise<{ session: CandidatePromptSession; reused: boolean }> {
    if (this.matchesInterviewSession(input) && this.interviewSession) {
      return { session: this.interviewSession, reused: true };
    }
    await this.closeInterviewSession();
    const session = await this.openCandidateSession(input, title);
    this.interviewSession = session;
    return { session, reused: false };
  }

  private matchesInterviewSession(input: CandidateGeneratorInput): boolean {
    return this.interviewSession?.key === interviewKey(input);
  }

  private async closeInterviewSession(): Promise<void> {
    const session = this.interviewSession;
    this.interviewSession = null;
    if (session) await this.closeCandidateSession(session);
  }

  private async closeCandidateSession(session: CandidatePromptSession): Promise<void> {
    session.resetIdleTimeout = null;
    session.unsubscribe();
    await session.service.stop().catch(() => undefined);
  }
}

function interviewKey(input: CandidateGeneratorInput): string {
  const target = input.runtimeTarget ?? input.task.runtimeTarget ?? defaultRuntimeTarget();
  // The evidence inventory hash changes when the deterministic kickoff record is
  // appended before synthesis. The preview token identifies the approved source
  // boundary for the whole meeting and stays stable across that final append.
  return `${input.task.id}:${input.inventory.previewToken}:${runtimeTargetKey(target)}`;
}

function requiresTextFallback(model: RuntimeModelRef | undefined): boolean {
  // OpenCode's configured default may also be K2.7, but the SDK does not expose
  // that resolved model here. Text mode works across providers and avoids the
  // json_schema/tool_choice conflict in thinking models.
  return model == null || (model.providerId === "kimi-for-coding" && model.modelId === "k2p7");
}

async function raceCandidateOperation<T>(
  operation: Promise<T>,
  crashed: Promise<never>,
  idleTimeoutMs: number,
  operationTimeoutMs: number,
  operationName: string,
  setResetIdleTimeout: (reset: (() => void) | null) => void,
): Promise<T> {
  let idleTimeout: NodeJS.Timeout | null = null;
  let operationTimeout: NodeJS.Timeout | null = null;
  let rejectIdle: ((error: Error) => void) | null = null;
  const idle = new Promise<never>((_, reject) => {
    rejectIdle = reject;
  });
  const resetIdle = () => {
    if (idleTimeout) clearTimeout(idleTimeout);
    idleTimeout = setTimeout(() => {
      rejectIdle?.(new Error(`${operationName} received no provider activity for ${formatDuration(idleTimeoutMs)}.`));
    }, idleTimeoutMs);
    idleTimeout.unref();
  };
  try {
    resetIdle();
    setResetIdleTimeout(resetIdle);
    return await Promise.race([
      operation,
      crashed,
      idle,
      new Promise<never>((_, reject) => {
        operationTimeout = setTimeout(
          () => reject(new Error(`${operationName} exceeded the ${formatDuration(operationTimeoutMs)} total limit.`)),
          operationTimeoutMs,
        );
        operationTimeout.unref();
      }),
    ]);
  } finally {
    setResetIdleTimeout(null);
    if (idleTimeout) clearTimeout(idleTimeout);
    if (operationTimeout) clearTimeout(operationTimeout);
  }
}

function isCandidateActivity(event: AgentRuntimeEvent, sessionId: string): boolean {
  if (!("sessionId" in event) || event.sessionId !== sessionId) return false;
  return event.kind === "text"
    || event.kind === "tool"
    || event.kind === "session-status"
    || event.kind === "idle"
    || event.kind === "raw";
}

function formatDuration(milliseconds: number): string {
  return milliseconds % 1_000 === 0 ? `${milliseconds / 1_000} seconds` : `${milliseconds} ms`;
}

function rejectOnCandidateFailure(
  event: AgentRuntimeEvent,
  reject: ((error: Error) => void) | null,
): void {
  if (event.kind === "server" && event.status === "crashed") {
    reject?.(new Error(event.detail ?? "Candidate runtime crashed."));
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

/** @deprecated Use RuntimeCandidateGenerator. */
export { RuntimeCandidateGenerator as OpenCodeCandidateGenerator };
