import fs from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  addClaimObject,
  hasErrors,
  inspectProject,
  relevantClaims,
  sha256Text,
  validateProspectiveClaim,
  verifyClaims,
} from "../../src/core.js";
import { isSafeRepoRelativePath, normalizeRepoPath, resolveRepoPath } from "../../src/path-utils.js";
import type { ContextClaim } from "../../src/types.js";
import type {
  BriefingAcceptedClaim,
  CandidateDraft,
  CandidateEvidence,
  CandidateRecord,
  MemoryInterviewOutlineItem,
  MemoryInterviewQuestion,
  MemoryInterviewTurn,
  RuntimeTarget,
  ProjectOverview,
  SourceInventory,
  SourceInventoryItem,
  SourceKind,
  TaskBriefing,
  TaskRecord,
} from "../shared/ipc.js";

export const MAX_SOURCES = 10;
const MAX_SOURCE_BYTES = 120_000;
export const SOURCE_EXCERPT_CHARS = 2_400;
export const MAX_MEMORY_TOPICS = 4;
export const MAX_MEMORY_QUESTIONS = 6;
const MAX_INTERVIEW_CANDIDATES = 12;
const MAX_OVERVIEW_ENTRIES = 80;
const MAX_DISCOVERY_ENTRIES = 2_000;
const MAX_DISCOVERY_DEPTH = 4;
const SKIP_DIRS = new Set([
  ".git",
  ".ctx",
  "node_modules",
  "dist",
  "out",
  "coverage",
  ".next",
  ".turbo",
]);

export interface CandidateGeneratorInput {
  task: TaskRecord;
  inventory: SourceInventory;
  sources: Array<SourceInventoryItem & { content: string }>;
  runtimeTarget?: RuntimeTarget;
  locale?: string;
}

export interface CandidateGeneratorPort {
  generate(input: CandidateGeneratorInput): Promise<CandidateDraft[]>;
  planInterview?(input: CandidateGeneratorInput & { overview: ProjectOverview }): Promise<MemoryInterviewPlan>;
  continueInterview?(input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  }): Promise<MemoryInterviewStep>;
  synthesize?(input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  }): Promise<CandidateDraft[]>;
}

export interface MemoryInterviewPlan {
  opening: string;
  outline: MemoryInterviewOutlineItem[];
  firstQuestion: MemoryInterviewQuestion | null;
}

export interface MemoryInterviewStep {
  decision: "ask" | "finish";
  question: Omit<MemoryInterviewQuestion, "id"> | null;
}

const INTERVIEW_NEXT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["decision", "topic_id", "question", "why"],
  properties: {
    decision: { type: "string", enum: ["ask", "finish"] },
    topic_id: { type: "string" },
    question: { type: "string" },
    why: { type: "string" },
  },
} as const;

export const MEMORY_INTERVIEW_PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["opening", "outline", "next"],
  properties: {
    opening: { type: "string" },
    outline: {
      type: "array",
      maxItems: MAX_MEMORY_TOPICS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "title", "uncertainty", "why"],
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          uncertainty: { type: "string" },
          why: { type: "string" },
        },
      },
    },
    next: INTERVIEW_NEXT_SCHEMA,
  },
} as const;

export const MEMORY_INTERVIEW_STEP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["next"],
  properties: { next: INTERVIEW_NEXT_SCHEMA },
} as const;

export const CANDIDATE_DRAFTS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["candidates"],
  properties: {
    candidates: {
      type: "array",
      maxItems: MAX_INTERVIEW_CANDIDATES,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["claim", "why", "risk", "type", "evidence"],
        properties: {
          claim: { type: "string" },
          why: { type: "string" },
          risk: { type: "string" },
          type: { type: "string", enum: ["decision", "architecture_fact", "constraint"] },
          evidence: {
            type: "object",
            additionalProperties: false,
            required: ["path", "line_start", "line_end", "quote", "file_sha256"],
            properties: {
              path: { type: "string" },
              line_start: { type: "integer", minimum: 1 },
              line_end: { type: "integer", minimum: 1 },
              quote: { type: "string" },
              file_sha256: { type: "string" },
            },
          },
        },
      },
    },
  },
} as const;

export async function buildProjectOverview(
  worktreePath: string,
  inventory: SourceInventory,
): Promise<ProjectOverview> {
  const entries: string[] = [];
  const topLevel = await readdir(worktreePath, { withFileTypes: true }).catch(() => []);
  for (const entry of topLevel.sort((left, right) => left.name.localeCompare(right.name))) {
    if (SKIP_DIRS.has(entry.name)) continue;
    entries.push(entry.isDirectory() ? `${entry.name}/` : entry.name);
    if (!entry.isDirectory() || entries.length >= MAX_OVERVIEW_ENTRIES) continue;
    const children = await readdir(path.join(worktreePath, entry.name), { withFileTypes: true }).catch(() => []);
    for (const child of children.sort((left, right) => left.name.localeCompare(right.name))) {
      if (SKIP_DIRS.has(child.name)) continue;
      entries.push(`${entry.name}/${child.name}${child.isDirectory() ? "/" : ""}`);
      if (entries.length >= MAX_OVERVIEW_ENTRIES) break;
    }
    if (entries.length >= MAX_OVERVIEW_ENTRIES) break;
  }
  return {
    entries,
    sourceCount: inventory.sources.length,
    excerptChars: inventory.sources.reduce((total, source) => total + source.excerpt.length, 0),
    limits: {
      maxSources: MAX_SOURCES,
      maxExcerptCharsPerSource: SOURCE_EXCERPT_CHARS,
      maxQuestions: MAX_MEMORY_QUESTIONS,
    },
  };
}

export async function discoverHighSignalSources(task: TaskRecord): Promise<SourceInventory> {
  const discovered: Array<{ absolute: string; relative: string; kind: SourceKind; reason: string }> = [];
  await walkSources(task.worktreePath, "", discovered, { visited: 0 }, 0);

  const deduped = new Map<string, { absolute: string; relative: string; kind: SourceKind; reason: string }>();
  for (const item of discovered.sort(compareSourceCandidates)) {
    if (!deduped.has(item.relative)) deduped.set(item.relative, item);
  }
  const selected = selectSourceCandidates([...deduped.values()]);

  const sources: SourceInventoryItem[] = [];
  for (const item of selected) {
    const entry = await stat(item.absolute).catch(() => null);
    if (!entry?.isFile() || entry.size > MAX_SOURCE_BYTES) continue;
    const content = await readFile(item.absolute, "utf8").catch(() => null);
    if (content === null) continue;
    sources.push({
      path: item.relative,
      kind: item.kind,
      reason: item.reason,
      bytes: Buffer.byteLength(content),
      lineCount: content.split(/\r?\n/).length,
      sha256: sha256Text(content),
      excerpt: content.length > SOURCE_EXCERPT_CHARS ? content.slice(0, SOURCE_EXCERPT_CHARS) : content,
      excerptTruncated: content.length > SOURCE_EXCERPT_CHARS,
    });
  }

  const sortedSources = sources.sort((left, right) => left.path.localeCompare(right.path));
  return {
    repoId: task.repoId,
    taskId: task.id,
    worktreePath: task.worktreePath,
    inventoryHash: sourceInventoryHash(sortedSources),
    previewToken: "",
    sources: sortedSources,
  };
}

function selectSourceCandidates<T extends { relative: string; kind: SourceKind }>(candidates: T[]): T[] {
  const selected = new Map<string, T>();
  const add = (kinds: SourceKind[], limit: number) => {
    for (const candidate of candidates) {
      if (selected.size >= MAX_SOURCES || limit <= 0) break;
      if (!kinds.includes(candidate.kind) || selected.has(candidate.relative)) continue;
      selected.set(candidate.relative, candidate);
      limit -= 1;
    }
  };

  add(["agent_rules", "assistant_rules"], 2);
  add(["readme"], 1);
  add(["project_manifest"], 1);
  add(["architecture_code"], 3);
  add(["adr", "rfc", "architecture", "design_doc"], 3);
  add(["contributing", "user_selected"], 1);
  add(candidates.map((candidate) => candidate.kind), MAX_SOURCES - selected.size);
  return [...selected.values()];
}

export function sourceInventoryHash(sources: SourceInventoryItem[]): string {
  return sha256Text(JSON.stringify(
    sources
      .map((source) => ({ path: source.path, sha256: source.sha256 }))
      .sort((left, right) => left.path.localeCompare(right.path)),
  ));
}

export async function readInventorySourceContents(
  worktreePath: string,
  inventory: SourceInventory,
): Promise<Array<SourceInventoryItem & { content: string }>> {
  const output: Array<SourceInventoryItem & { content: string }> = [];
  for (const source of inventory.sources) {
    const absolute = resolveRepoPath(worktreePath, source.path);
    const entry = await stat(absolute).catch(() => null);
    if (!entry?.isFile()) {
      throw new Error(`Context source is no longer a regular file: ${source.path}. Discover sources again.`);
    }
    const content = await readFile(absolute, "utf8");
    if (sha256Text(content) !== source.sha256) {
      throw new Error(`Context source changed since preview: ${source.path}. Discover sources again.`);
    }
    output.push({ ...source, content: source.excerpt });
  }
  return output;
}

export function validateCandidateDraft(
  repoRoot: string,
  draft: CandidateDraft,
  inventory?: SourceInventory,
): { ok: true; draft: CandidateDraft } | { ok: false; issue: string } {
  const claim = draft.claim.trim();
  if (!claim) return { ok: false, issue: "Candidate claim is empty." };
  if (!draft.risk?.trim()) return { ok: false, issue: "Candidate risk is empty." };
  const evidence = normalizeEvidence(draft.evidence);
  if (!evidence) return { ok: false, issue: "Candidate evidence is incomplete." };
  if (!evidence.quote.trim()) return { ok: false, issue: "Candidate evidence quote is empty." };
  if (!isSafeRepoRelativePath(evidence.path)) {
    return { ok: false, issue: `Candidate evidence path is not repo-relative and safe: ${evidence.path}` };
  }

  if (inventory) {
    const source = inventory.sources.find((item) => item.path === evidence.path);
    if (!source) return { ok: false, issue: `Candidate evidence path was not in the approved source inventory: ${evidence.path}` };
    if (source.sha256 !== evidence.fileSha256) {
      return { ok: false, issue: `Candidate evidence hash does not match the approved source inventory for ${evidence.path}.` };
    }
  }

  const absolute = resolveRepoPath(repoRoot, evidence.path);
  if (!fs.existsSync(absolute)) {
    return { ok: false, issue: `Candidate evidence file does not exist: ${evidence.path}` };
  }
  if (!fs.statSync(absolute).isFile()) {
    return { ok: false, issue: `Candidate evidence path is not a regular file: ${evidence.path}` };
  }

  const content = fs.readFileSync(absolute, "utf8");
  const actualHash = sha256Text(content);
  if (actualHash !== evidence.fileSha256) {
    return { ok: false, issue: `Candidate evidence hash mismatch for ${evidence.path}.` };
  }

  const lineCount = normalizeNewlines(content).split("\n").length;
  if (evidence.lineEnd > lineCount) {
    return { ok: false, issue: `Candidate evidence line range exceeds ${evidence.path} length.` };
  }
  const actualQuote = readLineRange(content, evidence.lineStart, evidence.lineEnd);
  if (!actualQuote.trim()) {
    return { ok: false, issue: `Candidate evidence line range is empty in ${evidence.path}.` };
  }
  if (actualQuote !== normalizeNewlines(evidence.quote)) {
    return { ok: false, issue: `Candidate evidence quote does not match ${evidence.path}:${evidence.lineStart}-${evidence.lineEnd}.` };
  }

  return {
    ok: true,
    draft: {
      ...draft,
      claim,
      ...(draft.why?.trim() ? { why: draft.why.trim() } : {}),
      risk: draft.risk.trim(),
      type: draft.type ?? "constraint",
      policy: "advisory",
      evidence,
    },
  };
}

export function acceptCandidateAsClaim(repoRoot: string, candidate: CandidateRecord): string {
  const claimId = acceptedClaimId(candidate);
  const claim = candidateToClaim(candidate, claimId);
  const prospective = validateProspectiveClaim(repoRoot, claim);
  if (hasErrors(prospective.diagnostics)) {
    const first = prospective.diagnostics.find((diagnostic) => diagnostic.level === "error");
    throw new Error(first?.message ?? "Prospective claim graph is invalid.");
  }
  addClaimObject(repoRoot, claim);
  verifyClaims(repoRoot, [claim.id]);
  return claim.id;
}

export function buildBriefing(task: TaskRecord, candidates: CandidateRecord[]): TaskBriefing {
  const project = inspectProject(task.worktreePath);
  const taskOnlyCandidates = candidates
    .filter((candidate) => candidate.taskId === task.id && candidate.decision === "task_only")
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));

  const acceptedIds = new Set(
    candidates
      .filter((candidate) => candidate.taskId === task.id && candidate.decision === "protected" && candidate.acceptedClaimId)
      .map((candidate) => candidate.acceptedClaimId as string),
  );
  const relevant = relevantClaims(project.claims, task.title, 10).map((match) => match.claim.id);
  for (const id of relevant) acceptedIds.add(id);

  const claims = project.claims
    .filter((loaded) => acceptedIds.has(loaded.claim.id))
    .sort((left, right) => left.claim.id.localeCompare(right.claim.id))
    .map((loaded): BriefingAcceptedClaim => ({
      id: loaded.claim.id,
      claim: loaded.claim.claim,
      why: loaded.claim.why ?? null,
      policy: loaded.claim.policy,
      anchors: loaded.claim.anchors.map((anchor) => ({
        path: anchor.path,
        lineStart: anchor.line_start ?? null,
        lineEnd: anchor.line_end ?? null,
        quote: anchor.line_start
          ? safeAnchorQuote(task.worktreePath, anchor.path, anchor.line_start, anchor.line_end ?? anchor.line_start)
          : null,
      })),
    }));

  const prompt = renderBriefingPrompt(task, claims, taskOnlyCandidates);
  return {
    taskId: task.id,
    title: task.title,
    worktreePath: task.worktreePath,
    acceptedClaims: claims,
    taskOnlyCandidates,
    prompt,
    createdAt: new Date().toISOString(),
  };
}

export function parseCandidateDrafts(raw: string | unknown): CandidateDraft[] {
  const parsed = typeof raw === "string" ? JSON.parse(extractJson(raw)) as unknown : raw;
  const values = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.candidates)
      ? parsed.candidates
      : [];
  return values
    .map(normalizeCandidateObject)
    .filter((value): value is CandidateDraft => value !== null)
    .slice(0, MAX_INTERVIEW_CANDIDATES);
}

export function parseMemoryInterviewPlan(raw: string | unknown): MemoryInterviewPlan {
  const parsed = parseMemoryObject(raw);
  const outline = normalizeInterviewOutline(parsed.outline);
  const step = normalizeInterviewStep(parsed.next, outline, new Set());
  return {
    opening: typeof parsed.opening === "string" && parsed.opening.trim()
      ? parsed.opening.trim()
      : "I reviewed the project outline and the documents shown above. I want to clarify only the decisions that are still unclear.",
    outline,
    firstQuestion: step.decision === "ask" && step.question
      ? { id: "q1", ...step.question }
      : null,
  };
}

export function parseMemoryInterviewStep(
  raw: string | unknown,
  outline: MemoryInterviewOutlineItem[],
  askedQuestions: Set<string>,
  askedTopicIds: Set<string>,
): MemoryInterviewStep {
  const parsed = parseMemoryObject(raw);
  return normalizeInterviewStep(parsed.next, outline, askedQuestions, askedTopicIds);
}

export function renderMemoryInterviewPlanPrompt(
  input: CandidateGeneratorInput & { overview: ProjectOverview },
): string {
  return [
    "You are preparing the first product kickoff meeting for a software project so ctx can learn durable intent.",
    "Use the shallow structure plus the bounded project documents, manifest, and key code excerpts below. Never assume you saw the whole repository.",
    `Write the opening, agenda, question, and rationale in ${input.locale?.trim() || "the language used by the project sources"}.`,
    `First create an outline of at most ${MAX_MEMORY_TOPICS} uncertainties. This is a meeting agenda, not a list of questions.`,
    "Then choose only the single most valuable opening question.",
    "Rank uncertainties like a strong product lead: primary user and problem, desired outcome and success boundary, scope and non-goals, critical workflow or invariant, then major architectural tradeoffs.",
    "The answer must be capable of changing product direction, a durable project decision, a non-negotiable constraint, or a major architectural boundary.",
    "Do not ask about libraries, file formats, APIs, tag operations, naming, tests, or low-level implementation unless the answer would materially change product behavior or the system boundary.",
    "Code excerpts are orientation, not an invitation to conduct a code review. Ask for the intent that code cannot establish.",
    "Do not ask about facts already answered by the excerpts. Do not ask broad prompts such as 'tell me about the project'.",
    "If no high-value uncertainty remains, return decision 'finish' with empty topic_id, question, and why.",
    "Return strict JSON only:",
    '{"opening":"one short meeting opening","outline":[{"id":"goal","title":"Success boundary","uncertainty":"what is not clear","why":"why future agents need it"}],"next":{"decision":"ask|finish","topic_id":"goal","question":"one concrete question","why":"why this question matters now"}}',
    "",
    renderOverviewAndSources(input),
  ].join("\n");
}

export function renderMemoryInterviewStepPrompt(
  input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  },
): string {
  const answeredTurns = input.turns.filter((turn) => turn.answer !== null);
  return [
    "You are chairing a short product kickoff meeting for ctx.",
    "Review the agenda and transcript, then make exactly one decision: ask one next question or finish the meeting.",
    `Write the next question and rationale in ${input.locale?.trim() || "the language already used in the meeting"}.`,
    "A follow-up is preferred when the latest answer introduces an important ambiguity, tradeoff, exception, owner, or failure boundary.",
    "Otherwise move to the highest-value unresolved agenda topic. Do not mechanically cover every topic.",
    "Prefer product outcome, user value, scope, non-goals, critical behavior, and major tradeoffs over implementation detail.",
    "Do not ask about libraries, file formats, APIs, tag operations, naming, tests, or local code mechanics unless they define a durable product or architecture boundary.",
    "Never repeat or paraphrase an already answered question. Do not ask for facts already present in the supplied sources.",
    `The complete meeting may contain at most ${MAX_MEMORY_QUESTIONS} questions. This transcript already contains ${answeredTurns.length}.`,
    "If the remaining uncertainty is not durable or worth interrupting the user for, finish.",
    "Return strict JSON only:",
    '{"next":{"decision":"ask|finish","topic_id":"an agenda id or empty","question":"one concrete question or empty","why":"why it matters now or empty"}}',
    "",
    "MEETING AGENDA",
    input.outline.map((item) => `- ${item.id} | ${item.title}: ${item.uncertainty} (${item.why})`).join("\n") || "(none)",
    "",
    "MEETING TRANSCRIPT",
    answeredTurns.map((turn) => [
      `${turn.id} [${turn.topicId}, ${turn.kind}]: ${turn.question}`,
      `ANSWER: ${turn.answer?.trim() || "(skipped)"}`,
    ].join("\n")).join("\n\n") || "(none)",
    "",
    renderOverviewAndSources(input),
  ].join("\n");
}

export function renderMemoryInterviewContinuationPrompt(
  input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  },
): string {
  const latest = input.turns.filter((turn) => turn.answer !== null).at(-1);
  return [
    "Continue the same product kickoff. Use the agenda, sources, and prior answers already in this session.",
    "Decide whether the owner's newest answer deserves one important follow-up, whether to move to the highest-value unresolved product topic, or whether to finish.",
    "Only interrupt for information that could change product direction, scope, a durable constraint, critical behavior, or a major architecture boundary.",
    "Avoid low-level implementation questions, libraries, file formats, APIs, tag operations, naming, and tests.",
    `The complete meeting may contain at most ${MAX_MEMORY_QUESTIONS} questions.`,
    `Write in ${input.locale?.trim() || "the language already used in the meeting"}.`,
    "Return strict JSON only:",
    '{"next":{"decision":"ask|finish","topic_id":"an agenda id or empty","question":"one concrete question or empty","why":"why it matters now or empty"}}',
    "",
    "NEWEST TURN",
    latest
      ? `${latest.id} [${latest.topicId}, ${latest.kind}]: ${latest.question}\nANSWER: ${latest.answer?.trim() || "(skipped)"}`
      : "(none)",
  ].join("\n");
}

export function renderMemorySynthesisPrompt(
  input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  },
): string {
  const interview = input.turns.length === 0
    ? "No clarification questions were necessary."
    : input.turns.filter((turn) => turn.answer !== null).map((turn) => [
      `QUESTION ${turn.id} [${turn.topicId}, ${turn.kind}]: ${turn.question}`,
      `ANSWER: ${turn.answer?.trim() || "(skipped)"}`,
    ].join("\n")).join("\n\n");
  return [
    "You are turning a bounded project overview and owner interview into candidate ctx memories.",
    `Write candidate prose in ${input.locale?.trim() || "the language already used in the meeting"}.`,
    "There is no target count. Return every high-value durable candidate supported by the supplied project sources, and omit weak or obvious facts.",
    "The owner's answers are written into the supplied kickoff record and may be used as human evidence.",
    "Every candidate must cite exact evidence from one supplied source, including the kickoff record when appropriate.",
    "A candidate is not accepted context. The user will review every item.",
    "Return strict JSON only:",
    '{"candidates":[{"claim":"atomic statement","why":"why this matters","risk":"risk if violated","type":"decision|constraint|architecture_fact","policy":"advisory","evidence":{"path":"repo-relative path","line_start":1,"line_end":1,"quote":"exact line text or exact multi-line text","file_sha256":"sha256:..."}}]}',
    "Rules:",
    "- Return 0 candidates when the overview and answers do not support durable project Context.",
    "- Prefer intent, invariants, architectural boundaries, and counterintuitive decisions.",
    "- Omit implementation facts a coding agent can cheaply rediscover.",
    "- Do not invent paths, ranges, quotes, policies, dependencies, or edges.",
    "- Default policy to advisory.",
    "",
    "OWNER INTERVIEW",
    interview,
    "",
    renderOverviewAndSources(input),
  ].join("\n");
}

export function renderMemorySynthesisContinuationPrompt(
  input: CandidateGeneratorInput & {
    overview: ProjectOverview;
    outline: MemoryInterviewOutlineItem[];
    turns: MemoryInterviewTurn[];
  },
): string {
  const meeting = input.sources.find((source) => source.kind === "kickoff_meeting");
  return [
    "Finish the same kickoff by turning only high-value durable intent into candidate ctx memories.",
    "The original project excerpts and the complete conversation are already in this session.",
    "There is no target count. Omit weak, obvious, task-local, or cheaply rediscoverable implementation facts.",
    "Prefer product intent, non-goals, invariants, major boundaries, and counterintuitive decisions.",
    "Every candidate needs exact evidence. Owner statements should cite the kickoff record below.",
    `Write in ${input.locale?.trim() || "the language already used in the meeting"}.`,
    "Return strict JSON only:",
    '{"candidates":[{"claim":"atomic statement","why":"why this matters","risk":"risk if violated","type":"decision|constraint|architecture_fact","policy":"advisory","evidence":{"path":"repo-relative path","line_start":1,"line_end":1,"quote":"exact line text or exact multi-line text","file_sha256":"sha256:..."}}]}',
    "",
    meeting ? [
      `SOURCE ${meeting.path}`,
      `kind: ${meeting.kind}`,
      `sha256: ${meeting.sha256}`,
      "content with 1-based line numbers:",
      numberLines(meeting.content),
    ].join("\n") : "No owner answer supplied durable evidence. Return zero candidates unless the earlier project sources clearly support one.",
  ].join("\n");
}

export function renderCandidatePrompt(input: CandidateGeneratorInput): string {
  const sources = input.sources
    .map((source) => [
      `SOURCE ${source.path}`,
      `kind: ${source.kind}`,
      `sha256: ${source.sha256}`,
      "content with 1-based line numbers:",
      numberLines(source.content),
    ].join("\n"))
    .join("\n\n---\n\n");

  return [
    `Task: ${input.task.title}`,
    "",
    "Read only these high-signal project sources. Propose at most 3 candidates.",
    "A candidate is not accepted context. Use only exact evidence from the provided sources.",
    "",
    "Return strict JSON only:",
    '{"candidates":[{"claim":"atomic statement","why":"why the source gives, or empty string","risk":"risk if violated","type":"decision|constraint|architecture_fact","policy":"advisory","evidence":{"path":"repo-relative path","line_start":1,"line_end":1,"quote":"exact line text or exact multi-line text","file_sha256":"sha256:..."}}]}',
    "",
    "Rules:",
    "- Include 0 candidates if the sources do not contain task-relevant durable intent.",
    "- Do not infer long-term intent from implementation code.",
    "- Do not invent source paths, line ranges, quotes, policies, dependencies, or edges.",
    "- Default policy to advisory.",
    "",
    sources,
  ].join("\n");
}

function parseMemoryObject(raw: string | unknown): Record<string, unknown> {
  const parsed = typeof raw === "string" ? JSON.parse(extractJson(raw)) as unknown : raw;
  return isRecord(parsed) ? parsed : {};
}

function normalizeInterviewOutline(value: unknown): MemoryInterviewOutlineItem[] {
  if (!Array.isArray(value)) return [];
  const output: MemoryInterviewOutlineItem[] = [];
  const ids = new Set<string>();
  for (const [index, item] of value.entries()) {
    if (!isRecord(item)) continue;
    const title = textField(item.title, 120);
    const uncertainty = textField(item.uncertainty, 400);
    if (!title || !uncertainty) continue;
    const rawId = textField(item.id, 80) || `topic-${index + 1}`;
    const id = rawId.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || `topic-${index + 1}`;
    if (ids.has(id)) continue;
    ids.add(id);
    output.push({
      id,
      title,
      uncertainty,
      why: textField(item.why, 400),
    });
    if (output.length >= MAX_MEMORY_TOPICS) break;
  }
  return output;
}

function normalizeInterviewStep(
  value: unknown,
  outline: MemoryInterviewOutlineItem[],
  askedQuestions: Set<string>,
  askedTopicIds: Set<string> = new Set(),
): MemoryInterviewStep {
  if (!isRecord(value) || value.decision !== "ask") return { decision: "finish", question: null };
  const topicId = textField(value.topic_id ?? value.topicId, 80);
  const question = textField(value.question, 600);
  const normalizedQuestion = question.toLocaleLowerCase().replace(/\s+/g, " ");
  if (!topicId || !outline.some((item) => item.id === topicId) || !question || askedQuestions.has(normalizedQuestion)) {
    return { decision: "finish", question: null };
  }
  return {
    decision: "ask",
    question: {
      topicId,
      question,
      why: textField(value.why, 600),
      kind: askedTopicIds.has(topicId) ? "follow_up" : "topic",
    },
  };
}

function textField(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function renderOverviewAndSources(input: CandidateGeneratorInput & { overview: ProjectOverview }): string {
  const sources = input.sources
    .map((source) => [
      `SOURCE ${source.path}`,
      `kind: ${source.kind}`,
      `sha256: ${source.sha256}`,
      "bounded excerpt with 1-based line numbers:",
      numberLines(source.content),
    ].join("\n"))
    .join("\n\n---\n\n");
  return [
    "SHALLOW PROJECT STRUCTURE",
    input.overview.entries.join("\n") || "(empty)",
    "",
    `BOUNDED SOURCES (${input.overview.sourceCount} files, ${input.overview.excerptChars} excerpt characters total)`,
    sources || "(none)",
  ].join("\n");
}

async function walkSources(
  root: string,
  relativeDir: string,
  output: Array<{ absolute: string; relative: string; kind: SourceKind; reason: string }>,
  budget: { visited: number },
  depth: number,
): Promise<void> {
  if (depth > MAX_DISCOVERY_DEPTH || budget.visited >= MAX_DISCOVERY_ENTRIES) return;
  const absoluteDir = path.join(root, relativeDir);
  const entries = await readdir(absoluteDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    budget.visited += 1;
    if (budget.visited > MAX_DISCOVERY_ENTRIES) return;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        await walkSources(root, path.join(relativeDir, entry.name), output, budget, depth + 1);
      }
      continue;
    }
    if (!entry.isFile()) continue;
    const relative = normalizeRepoPath(path.join(relativeDir, entry.name));
    const match = classifySource(relative);
    if (match) output.push({ absolute: path.join(root, relative), relative, ...match });
  }
}

function classifySource(relative: string): { kind: SourceKind; reason: string } | null {
  const lower = relative.toLowerCase();
  const base = path.posix.basename(lower);
  const segments = lower.split("/");
  const ext = path.posix.extname(lower);
  const docExt = new Set([".md", ".mdx", ".txt", ".rst", ".adoc"]);
  const codeExt = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs", ".java", ".kt", ".swift"]);

  if (base === "agents.md") return { kind: "agent_rules", reason: "AGENTS.md is an explicit agent rule source." };
  if (base === "claude.md") return { kind: "assistant_rules", reason: "CLAUDE.md is an explicit assistant rule source." };
  if (base === "readme.md" || base === "readme.txt") return { kind: "readme", reason: "README is a high-signal project source." };
  if (base.startsWith("contributing.")) return { kind: "contributing", reason: "CONTRIBUTING documents project workflow rules." };
  if (docExt.has(ext) && (segments.includes("adr") || segments.includes("adrs") || base.startsWith("adr-") || base.startsWith("adr_"))) {
    return { kind: "adr", reason: "ADR documents project decisions." };
  }
  if (docExt.has(ext) && (segments.includes("rfc") || segments.includes("rfcs") || base.startsWith("rfc-") || base.startsWith("rfc_"))) {
    return { kind: "rfc", reason: "RFC documents proposed or accepted design decisions." };
  }
  if (docExt.has(ext) && /(^|[-_.])(architecture|arch)([-_.]|$)/.test(base)) {
    return { kind: "architecture", reason: "Architecture documents durable project structure." };
  }
  if (docExt.has(ext) && /(^|[-_.])(design|technical-design|system-design)([-_.]|$)/.test(base)) {
    return { kind: "design_doc", reason: "Design documents may contain durable constraints." };
  }
  if (["package.json", "pyproject.toml", "cargo.toml", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts"].includes(base)) {
    return { kind: "project_manifest", reason: "The project manifest exposes runtime boundaries, entry points, and major dependencies." };
  }
  if (codeExt.has(ext) && isArchitectureEntrypoint(relative)) {
    return { kind: "architecture_code", reason: "A bounded key entrypoint helps orient the kickoff without browsing the full source tree." };
  }
  return null;
}

function isArchitectureEntrypoint(relative: string): boolean {
  const lower = relative.toLowerCase();
  if (/\.(test|spec)\.[^.]+$|\.d\.ts$/.test(lower)) return false;
  const segments = lower.split("/");
  if (segments.length > 5) return false;
  const base = segments.at(-1) ?? "";
  return /^(app|main|index|server|cli|core)\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|swift)$/.test(base);
}

function compareSourceCandidates(
  left: { relative: string; kind: SourceKind },
  right: { relative: string; kind: SourceKind },
): number {
  const priority = (kind: SourceKind): number => ({
    agent_rules: 0,
    assistant_rules: 1,
    adr: 2,
    rfc: 3,
    architecture: 4,
    design_doc: 5,
    project_manifest: 6,
    architecture_code: 7,
    contributing: 8,
    readme: 9,
    kickoff_meeting: 10,
    user_selected: 11,
  })[kind];
  return priority(left.kind) - priority(right.kind) || left.relative.localeCompare(right.relative);
}

function normalizeEvidence(value: unknown): CandidateEvidence | null {
  if (!isRecord(value)) return null;
  const rawStart = value.lineStart ?? value.line_start;
  const rawEnd = value.lineEnd ?? value.line_end ?? rawStart;
  const pathValue = typeof value.path === "string" ? normalizeRepoPath(value.path) : null;
  if (
    !pathValue ||
    !Number.isInteger(rawStart) ||
    !Number.isInteger(rawEnd) ||
    Number(rawStart) < 1 ||
    Number(rawEnd) < Number(rawStart) ||
    typeof value.quote !== "string" ||
    typeof (value.fileSha256 ?? value.file_sha256) !== "string"
  ) {
    return null;
  }
  return {
    path: pathValue,
    lineStart: Number(rawStart),
    lineEnd: Number(rawEnd),
    quote: normalizeNewlines(value.quote),
    fileSha256: String(value.fileSha256 ?? value.file_sha256),
  };
}

function candidateToClaim(candidate: CandidateRecord, claimId: string): ContextClaim {
  const ownerTag = candidate.taskId ?? `project_${candidate.repoId}`;
  return {
    schema_version: 1,
    id: claimId,
    type: candidate.type ?? "constraint",
    lifecycle: "active",
    policy: "advisory",
    claim: candidate.claim,
    ...(candidate.why ? { why: candidate.why } : {}),
    anchors: [{
      kind: "file",
      path: candidate.evidence.path,
      watch: "lines",
      line_start: candidate.evidence.lineStart,
      line_end: candidate.evidence.lineEnd,
      note: `Accepted from Desktop candidate ${candidate.id}.`,
    }],
    edges: [],
    tags: ["desktop-candidate", ownerTag],
  };
}

function acceptedClaimId(candidate: CandidateRecord): string {
  const owner = candidate.taskId ?? `project_${candidate.repoId}`;
  const compactTask = owner.replace(/^task_/, "").replace(/[^a-z0-9._-]/g, "-");
  const compactCandidate = candidate.id.replace(/^cand_/, "").replace(/[^a-z0-9._-]/g, "-");
  return `desktop.${compactTask}.${compactCandidate}`;
}

function renderBriefingPrompt(
  task: TaskRecord,
  claims: BriefingAcceptedClaim[],
  taskOnlyCandidates: CandidateRecord[],
): string {
  const acceptedSection = claims.length === 0
    ? "No accepted ctx claims were selected for this task."
    : claims.map((claim) => [
      `- ${claim.id} [${claim.policy}]: ${claim.claim}`,
      claim.why ? `  why: ${claim.why}` : null,
      ...claim.anchors.map((anchor) => `  evidence: ${anchor.path}${anchor.lineStart ? `:${anchor.lineStart}-${anchor.lineEnd ?? anchor.lineStart}` : ""}${anchor.quote ? ` — ${JSON.stringify(anchor.quote)}` : ""}`),
    ].filter(Boolean).join("\n")).join("\n");

  const taskOnlySection = taskOnlyCandidates.length === 0
    ? "No task-only candidate context was approved."
    : taskOnlyCandidates.map((candidate) => [
      `- ${candidate.claim}`,
      candidate.why ? `  why: ${candidate.why}` : null,
      `  risk: ${candidate.risk}`,
      `  evidence: ${candidate.evidence.path}:${candidate.evidence.lineStart}-${candidate.evidence.lineEnd} — ${JSON.stringify(candidate.evidence.quote)}`,
    ].filter(Boolean).join("\n")).join("\n");

  return [
    "You are implementing one ctx Desktop task.",
    `Task: ${task.title}`,
    `Worktree: ${task.worktreePath}`,
    "",
    "Accepted ctx claims:",
    acceptedSection,
    "",
    "Task-only context explicitly approved by the user:",
    taskOnlySection,
    "",
    "Do not treat any unaccepted candidate as project truth. Work only in the task worktree.",
  ].join("\n");
}

function safeAnchorQuote(repoRoot: string, repoPath: string, lineStart: number, lineEnd: number): string | null {
  try {
    return readLineRange(fs.readFileSync(resolveRepoPath(repoRoot, repoPath), "utf8"), lineStart, lineEnd);
  } catch {
    return null;
  }
}

function readLineRange(content: string, lineStart: number, lineEnd: number): string {
  return normalizeNewlines(content).split("\n").slice(lineStart - 1, lineEnd).join("\n");
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

function numberLines(content: string): string {
  return normalizeNewlines(content)
    .split("\n")
    .map((line, index) => `${index + 1}: ${line}`)
    .join("\n");
}

function extractJson(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) return fence[1].trim();
  const startObject = trimmed.indexOf("{");
  const startArray = trimmed.indexOf("[");
  const start = startObject === -1 ? startArray : startArray === -1 ? startObject : Math.min(startObject, startArray);
  if (start === -1) return trimmed;
  const endObject = trimmed.lastIndexOf("}");
  const endArray = trimmed.lastIndexOf("]");
  const end = Math.max(endObject, endArray);
  return end >= start ? trimmed.slice(start, end + 1) : trimmed;
}

function normalizeCandidateObject(value: unknown): CandidateDraft | null {
  if (!isRecord(value) || typeof value.claim !== "string" || typeof value.risk !== "string") return null;
  const rawEvidence = value.evidence;
  if (!isRecord(rawEvidence)) return null;
  const evidence = normalizeEvidence(rawEvidence);
  if (!evidence) return null;
  const rawType = value.type;
  const type = rawType === "decision" || rawType === "architecture_fact" || rawType === "constraint"
    ? rawType
    : "constraint";
  return {
    claim: value.claim,
    ...(typeof value.why === "string" && value.why ? { why: value.why } : {}),
    risk: value.risk,
    type,
    policy: "advisory",
    evidence,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
