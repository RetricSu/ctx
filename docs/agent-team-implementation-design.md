# Personal Agent Team Implementation Design

- Status: A0-A4 implemented; A5 intentionally deferred
- Date: 2026-08-26
- Implementation completed: 2026-08-27
- Product principles: [`agent-team-product-principles.md`](agent-team-product-principles.md)
- Current Desktop baseline: [`desktop-v0-implementation.md`](desktop-v0-implementation.md)

## 1. Purpose and status

This document translates the personal Agent-team product direction into an
implementation design that another coding agent can execute in bounded
milestones.

It defines domain semantics, ownership boundaries, state transitions,
persistence, service responsibilities, IPC changes, product behavior, safety
rules, migration, and acceptance criteria. It intentionally does not prescribe
pixel-level UI, final visual styling, or provider-specific polish.

This document is not accepted ctx context. It must not be converted wholesale
into claims. After the design survives implementation and real use, only the
few principles whose violation would create an expensive product mistake should
be proposed as candidate claims.

Implementation note: the A1 and A3 stop points below were product-review gates,
not technical omissions. Work proceeded through A4 under an explicit follow-up
instruction. A5 remains out of scope because it requires usage evidence and a
separate design for external identity, authentication, concurrency, and
background execution.

## 2. Product outcome

The Desktop should let one developer work with a private team of long-lived
agents such as Builder, Reviewer, and QA.

Each agent has a stable identity, responsibility, collaboration style,
capabilities, permission ceiling, execution preferences, and inspectable
cross-task continuity. Tasks remain the primary work object. Agents can be
consulted or handed responsibility, and reusable playbooks can move a task
through implementation, independent review, testing, and a human delivery gate.

ctx remains the repository-owned control layer for accepted project intent:

```text
Long-lived Agent
  + task goal and exact repository state
  + relevant accepted ctx briefing
  + structured handoff from the previous stage
  = one Agent Run

Agent Runs
  + deterministic ctx/check stages
  + explicit human gates
  = one Workflow Run attached to a Task
```

The differentiated outcome is not merely that several agents run. It is that
delegated work crosses agents and providers without silently losing the
repository's accepted intent or the human delivery decision.

## 3. Goals

### 3.1 Required product behavior

- The developer can create, edit, archive, and select long-lived personal
  agents.
- One agent is the workspace default for new tasks.
- Every task records its responsible agent independently of the global default.
- An agent can have preferred runtime/model settings, but task-level explicit
  overrides remain possible.
- Changing provider/model does not change agent identity.
- Involving another agent creates an explicit side chat or handoff; it does not
  silently replace the current agent inside an existing run.
- Agent-to-agent handoffs carry durable artifacts, not an assumed shared chat
  history.
- A reusable linear playbook can run implementation, review, testing, and a
  human gate.
- Each Agent Run is bound to an exact task, repository baseline, worktree
  fingerprint, agent snapshot, and runtime target.
- ctx briefing, impact, and resolution remain part of protected task delivery.
- Agent continuity is inspectable and cannot silently become accepted project
  context.
- Runtime health remains visible after the sidebar footer becomes the Agent
  team entry point.

### 3.2 Engineering goals

- Preserve the existing headless ctx core and deterministic semantics.
- Preserve renderer isolation and narrow, validated IPC.
- Reuse `AgentRuntimeService` and `RuntimeRegistry`; do not create a second
  provider abstraction.
- Introduce persistent Agent Run and Workflow Run metadata without storing
  unbounded transcripts in the main state JSON.
- Recover conservatively after restart; never pretend an interrupted run
  completed.
- Land the work in reviewable milestones that each leave the existing Desktop
  usable.

## 4. Non-goals for the first implementation

- Arbitrary DAG editing or a general visual workflow language.
- Parallel Agent Runs.
- Automatic self-spawning agents.
- GitHub/GitLab PR webhooks, remote CI triggers, or background daemons.
- Automatic commit, push, PR creation, merge, deploy, or worktree deletion.
- Automatic ctx candidate acceptance or claim verification.
- Treating a model-generated summary as project truth.
- Syncing agents or continuity across devices.
- A marketplace for agents or playbooks.
- Replacing native provider authentication, model catalogs, or session behavior.
- Renaming every existing internal `MemoryInterview*` symbol in the same change.
  New user-facing copy and new APIs must use **Context** terminology; a broad
  internal terminology migration should be isolated later.

## 5. Decisions that implementation must preserve

### 5.1 Task is primary

The left navigation continues to organize work by project and task. Agent runs,
review stages, testing stages, and deterministic checks are children of a task.
They must not appear as unrelated top-level conversations.

### 5.2 Agent is long-lived, but a run is immutable history

An `AgentDefinition` can change over time. When a run begins, the relevant
definition is copied into an `AgentSnapshot`. Editing the agent later affects
future runs only. Historical runs remain explainable.

### 5.3 ctx is not project memory

Project intent comes from repo-owned accepted claims, their evidence, graph,
and verification state. Agent continuity is a separate, non-authoritative input.
An agent observation about a project must remain a task artifact or become an
explicit ctx candidate; it must not be silently retained as an alternative
project truth store.

### 5.4 Agent, provider, and runtime are separate layers

- Agent answers **who is working and under which role contract**.
- Provider/model answers **which reasoning engine is used**.
- Runtime answers **where and through which harness work executes**.

Provider/model changes inside a compatible active session may remain in-place,
matching current behavior. Runtime/profile changes require a new run. Agent
changes always create a new run and explicit handoff or consultation record.

### 5.5 Orchestration cannot bypass protected delivery

ctx briefing, exact change capture, deterministic impact, independent review,
and the human delivery decision are system responsibilities. They are not
optional agent personalities that a playbook author can delete while still
calling the task protected.

### 5.6 Human authority remains explicit

Agents may recommend repair, candidate claims, or verification. Only explicit
human actions may accept a candidate, invoke ctx verification, accept delivery,
or authorize later external writes.

## 6. Current implementation baseline

The implementation agent must understand these existing constraints before
editing code:

- `desktop/shared/ipc.ts` contains the shared DTO and IPC contract.
- `ProjectService` owns one atomically written schema-v1
  `desktop-state.json`, including projects, tasks, candidates, briefings,
  reviews, and receipts.
- `TaskRecord` currently owns `runtimeTarget` and `accessMode`.
- `TaskRunService` currently has one global `active` session and automatically
  moves an idle implementation session into delivery review.
- `AgentRuntimeService` already abstracts OpenCode and Codex runtime operations;
  `RuntimeRegistry` creates provider-specific services.
- Renderer timeline events are held in React state and are not durable across
  restart.
- `Sidebar` currently uses its footer only for runtime liveness.
- `Composer` currently owns access mode and runtime/profile/model controls.
- Main-process IPC validates inputs and derives repository/worktree paths from
  trusted task state.
- App restart conservatively moves transient tasks into `needs_attention`.

The Agent-team work should extend these boundaries rather than reimplementing
them.

## 7. Domain model

The following interfaces describe semantics. Exact field ordering and helper
types may change, but ownership and invariants should remain.

### 7.1 Agent definition

```ts
type AgentStatus = "active" | "archived";
type AgentWorkspaceMode = "read_only" | "read_write";

interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  role: "generalist" | "builder" | "reviewer" | "qa" | "custom";
  instructions: string;
  outputContract: string;
  icon: string;
  color: string;
  status: AgentStatus;
  workspaceMode: AgentWorkspaceMode;
  accessCeiling: TaskAccessMode;
  runtimeDefaults: RuntimeTarget | null;
  createdAt: string;
  updatedAt: string;
}
```

Rules:

- `instructions` define role behavior, not project facts.
- `outputContract` states what a completed run must return, such as findings,
  checks, or a structured handoff.
- `workspaceMode` is enforced by the runtime adapter; prompt wording alone is
  insufficient for a read-only reviewer.
- `accessCeiling` can only reduce the user's task access selection.
- Archiving preserves historical references. An agent referenced by a task or
  run is never hard-deleted.
- At least one active agent must exist.

The first-run roster should seed four editable personal agents:

- Generalist: default flexible collaborator;
- Builder: implementation-focused, read-write;
- Reviewer: independent read-only review;
- QA: verification-focused, read-only initially.

These are defaults, not privileged system personas. Users may rename, edit,
archive, or create replacements. If the default agent is archived, another
active agent must be selected atomically.

### 7.2 Agent continuity

Agent continuity is inspectable, user-controlled knowledge about how that
specific teammate should collaborate across tasks.

```ts
type AgentContinuityKind =
  | "collaboration_preference"
  | "working_pattern"
  | "role_lesson";

type AgentContinuityStatus = "candidate" | "retained" | "dismissed";

interface AgentContinuityEntry {
  id: string;
  agentId: string;
  kind: AgentContinuityKind;
  text: string;
  sourceTaskId: string | null;
  sourceRunId: string | null;
  status: AgentContinuityStatus;
  createdAt: string;
  decidedAt: string | null;
}
```

MVP rules:

- Only `retained` entries enter future prompts.
- A model may propose zero to three continuity candidates after a completed run;
  it cannot retain them automatically.
- Continuity entries are global to an agent in the first version.
- Project-specific facts are rejected from Agent continuity. They remain task
  artifacts or are proposed through the existing ctx candidate path.
- Entries retain source task/run provenance and are editable or dismissible.
- Prompt construction applies a deterministic count/size cap. It must not use
  an unbounded conversation archive as continuity.

### 7.3 Agent snapshot

```ts
interface AgentSnapshot {
  agentId: string;
  name: string;
  role: AgentDefinition["role"];
  instructions: string;
  outputContract: string;
  workspaceMode: AgentWorkspaceMode;
  accessCeiling: TaskAccessMode;
  continuity: Array<{
    id: string;
    kind: AgentContinuityKind;
    text: string;
  }>;
  capturedAt: string;
}
```

Every run persists a snapshot before a runtime session starts. Continuity text
is copied into the snapshot rather than referenced only by ID, so editing or
dismissing an entry later cannot rewrite the historical run contract.

### 7.4 Task additions

`TaskRecord` gains:

```ts
interface TaskRecord {
  // existing fields...
  ownerAgentId: string;
  workflowRunId: string | null;
  runtimeSelection: {
    mode: "inherit" | "override";
    target: RuntimeTarget | null;
  };
}
```

Migration rule:

- Existing tasks receive the seeded Generalist as `ownerAgentId`.
- Existing persisted `runtimeTarget` becomes an explicit `override` so behavior
  does not change unexpectedly.
- New tasks default to `inherit` unless the user explicitly chooses a runtime,
  profile, model, or reasoning override.

The legacy `runtimeTarget` field may remain during a compatibility migration,
but new code should resolve execution through `runtimeSelection`.

### 7.5 Workflow definition

The first user-editable playbook format is deliberately linear.

```ts
type WorkflowStepPurpose = "implement" | "review" | "test" | "custom";

interface AgentStepDefinition {
  id: string;
  kind: "agent";
  label: string;
  purpose: WorkflowStepPurpose;
  agentId: string;
  runtimeOverride: RuntimeTarget | null;
  instructions: string;
  maxAttempts: number;
}

interface SystemStepDefinition {
  id: string;
  kind: "system";
  label: string;
  action: "build_ctx_briefing" | "capture_delivery_snapshot" | "run_project_checks";
}

interface HumanGateDefinition {
  id: string;
  kind: "human_gate";
  label: string;
  action: "approve_handoff" | "resolve_ctx" | "accept_delivery";
}

type WorkflowStepDefinition =
  | AgentStepDefinition
  | SystemStepDefinition
  | HumanGateDefinition;

interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  version: number;
  status: "active" | "archived";
  trigger: "manual" | "task_implementation_complete";
  steps: WorkflowStepDefinition[];
  maxTransitions: number;
  createdAt: string;
  updatedAt: string;
}
```

V1 validation must reject:

- empty workflows;
- duplicate step IDs;
- missing or archived agent references;
- automatic `verify`, `accept_delivery`, commit, push, merge, or deploy actions;
- `maxAttempts` outside a small bounded range;
- missing human delivery authority;
- a workflow that claims to be protected but omits required ctx/system stages.

Do not implement a DAG engine for V1. A later schema version can add
dependencies, conditions, and parallel branches after linear playbooks prove
useful.

### 7.6 Workflow run and Agent run

```ts
type WorkflowRunStatus =
  | "pending"
  | "running"
  | "waiting_human"
  | "needs_attention"
  | "completed"
  | "cancelled";

interface WorkflowRun {
  id: string;
  taskId: string;
  definitionId: string | null;
  definitionVersion: number | null;
  definitionSnapshot: {
    name: string;
    trigger: WorkflowDefinition["trigger"];
    steps: WorkflowStepDefinition[];
    maxTransitions: number;
  };
  status: WorkflowRunStatus;
  currentStepIndex: number;
  transitionCount: number;
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
  issue: string | null;
}

type AgentRunStatus =
  | "pending"
  | "starting"
  | "running"
  | "needs_permission"
  | "idle"
  | "checking"
  | "completed"
  | "failed"
  | "stopped"
  | "stale";

interface AgentRun {
  id: string;
  taskId: string;
  workflowRunId: string | null;
  stepId: string | null;
  attempt: number;
  purpose: WorkflowStepPurpose;
  agent: AgentSnapshot;
  runtimeTarget: RuntimeTarget;
  effectiveAccessMode: TaskAccessMode;
  status: AgentRunStatus;
  sessionId: string | null;
  baseHead: string;
  inputFingerprint: string;
  outputFingerprint: string | null;
  inputArtifactIds: string[];
  outputArtifactIds: string[];
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
  issue: string | null;
}
```

`WorkflowRun.definitionSnapshot` and `AgentRun.agent` make active and historical
runs independent of later definition edits, including later changes to retry or
transition limits.

### 7.7 Handoff artifact

```ts
interface HandoffArtifact {
  id: string;
  taskId: string;
  fromRunId: string;
  toAgentId: string | null;
  goal: string;
  successCriteria: string[];
  summaryDocument: string | null; // brief written by the outgoing Agent session, if one was live
  baseHead: string;
  repositoryHead: string | null;
  worktreeFingerprint: string;
  ctxBriefingHash: string;
  changedFiles: ChangedFileSummary[];
  checkResultIds: string[];
  impactedClaimIds: string[];
  findings: Array<{
    severity: "info" | "warning" | "blocking";
    summary: string;
    evidence: string;
  }>;
  unresolved: string[];
  createdAt: string;
}
```

A handoff is generated from stored evidence, then optionally supplemented by
the outgoing agent. On an interactive hand-off the live session is asked to
write a bounded handoff brief (`summaryDocument`) before it is released; the
outgoing model must not be the sole source for changed files, check results,
fingerprints, or ctx impacts.

## 8. Effective prompt construction

Introduce one pure `AgentPromptBuilder`. It receives trusted records and returns
the system text and task prompt sent to `AgentRuntimeService`.

Prompt layers, in order:

1. product safety and ctx authority rules;
2. immutable Agent snapshot;
3. retained Agent continuity, explicitly labeled non-authoritative;
4. task goal and success criteria;
5. relevant accepted ctx claims and exact evidence;
6. approved task-only context;
7. structured handoff and exact repository snapshot;
8. stage-specific instructions and output contract.

Invariants:

- pending or dismissed continuity never enters the prompt;
- pending ctx candidates never enter the implementation prompt;
- Agent continuity cannot be presented as accepted project intent;
- reviewer prompts include the exact diff/snapshot and impacted claims;
- reviewer and QA prompts explicitly forbid ctx verification and delivery
  acceptance;
- all dynamic content is bounded and provenance-bearing;
- prompt generation is deterministic for the same persisted inputs.

The existing `buildTaskBriefing` remains the ctx source. It should not absorb
Agent identity or workflow orchestration.

## 9. Runtime and permission resolution

### 9.1 Runtime precedence

Resolve the runtime target for each Agent Run using:

```text
explicit workflow-step override
  > explicit task override
  > agent runtime default
  > workspace default
```

The resolved target is validated against the current runtime inventory before
the run starts and then persisted on the run.

If a target is incompatible:

- do not silently change providers;
- keep the run pending or `needs_attention`;
- explain which capability or runtime is unavailable;
- allow the user to choose a compatible override.

### 9.2 Provider/model changes

- Model and reasoning changes may apply to the next prompt in the same session
  when the runtime adapter supports it.
- Runtime or profile changes never mutate an already-started Agent Run; they
  require a stop and a new run.
- Provider/model overrides do not change the agent shown as task owner.

### 9.3 Permission intersection

Effective access is the most restrictive combination of:

- task-selected access mode;
- agent `accessCeiling`;
- agent `workspaceMode`;
- stage policy;
- runtime capabilities.

Use the ordering `ask < auto < full` only for approval posture. Enforce
`read_only` independently through runtime configuration. A Reviewer remains
read-only even when the task was created with `full` access.

For the first built-in workflow, read-only means the model runtime cannot edit
files or execute arbitrary shell commands. Deterministic project checks run in
the main process and QA interprets their stored results. Do not reuse
`AgentRuntimeMode = "candidate"` as an accidental Reviewer policy: candidate
generation and read-only task review have different prompts, tools, outputs,
and trust boundaries. Add an explicit runtime capability policy or explicit
`review`/`test` modes and test each adapter's mapping.

The renderer is descriptive. Main-process validation and runtime configuration
remain authoritative.

## 10. Protected orchestration lifecycle

The built-in first playbook should be:

```text
Build ctx briefing            system
  ↓
Builder implementation        agent, read-write
  ↓
Capture exact change          system
  ↓
Reviewer independent review   agent, read-only
  ↓
Run project checks            system
  ↓
QA interpretation             agent, read-only
  ↓
Resolve ctx impacts           human gate when needed
  ↓
Accept delivery               human gate
```

System steps are deterministic main-process operations. They are not model
personas and do not use Agent continuity.

### 10.1 Stage completion

An Agent stage does not complete merely because the provider reports idle.
Completion requires:

- the session is idle;
- the run has an output fingerprint;
- required artifacts for the stage exist;
- the output contract was captured or the run is marked `needs_attention`;
- no permission request remains unresolved.

### 10.2 Staleness

Reviewer and QA results are valid only for the exact input fingerprint they
inspected. Any code/worktree change after those runs marks their results
`stale`. The workflow returns to the earliest stage whose evidence is no longer
current.

A later PR integration must bind review/test stages to an exact PR head SHA. A
new push invalidates older results. PR triggers are not part of the first local
implementation.

### 10.3 Loops and retries

- Every agent step has a small `maxAttempts`.
- Every workflow has `maxTransitions`.
- Reviewer findings may send work back to Builder only through an explicit
  transition recorded on the run.
- No model can create an unbounded loop or dynamically add steps in V1.
- Exceeding a bound enters `needs_attention` and asks the user what to do.

### 10.4 Human gates

Human gates persist through restart. Closing and reopening the app must show the
same pending decision and must not automatically continue the workflow.

## 11. Service architecture

### 11.1 Extract a shared state store first

`ProjectService` currently owns private state loading and saving. Adding Agents
and workflows directly to it would make orchestration depend on another large
domain service.

Introduce:

```text
desktop/main/desktop-state-store.ts
```

Responsibilities:

- load, validate, and migrate Desktop state;
- atomically write metadata through temp + rename;
- serialize mutations so concurrent services cannot overwrite each other;
- expose typed `read` and `update` operations;
- keep transcript/event append storage separate from metadata.

Refactor `ProjectService` to use the store without changing behavior before
adding Agent features. This is the first implementation checkpoint.

### 11.2 New services

```text
desktop/main/agent-service.ts
  Agent definitions, default Agent, continuity candidates and retention.

desktop/main/agent-prompt-builder.ts
  Pure construction of role, continuity, task, ctx, and handoff prompts.

desktop/main/workflow-service.ts
  Workflow definitions, run state machine, transitions, gates, and recovery.

desktop/main/run-event-store.ts
  Bounded per-run JSONL events or transcripts outside desktop-state.json.
```

### 11.3 Refactor TaskRunService incrementally

Do not rewrite runtime adapters. Evolve `TaskRunService` into an executor of one
persisted `AgentRun`:

- start from an `AgentRun` record rather than only a task ID;
- subscribe to runtime events with `taskId`, `runId`, and `agentId` identity;
- persist important status/tool/permission events;
- call `WorkflowService` when a run reaches a terminal stage;
- retain the current single-active-run limit through the first three milestones;
- replace `active: ActiveRun | null` with a map only when parallel execution is
  intentionally implemented later.

Keeping one active Agent Run initially reduces risk without preventing a task
from moving sequentially through Builder, Reviewer, and QA.

The current idle handler assumes every session is an implementation session and
immediately calls delivery review. Replace that assumption with purpose-aware
completion:

- implementation idle requests a trusted change snapshot and advances the
  workflow;
- review idle stores findings for the exact input fingerprint;
- test/QA idle stores interpretation of already trusted check results;
- custom idle validates its declared output contract or stops for attention.

Do not infer stage semantics from the Agent's display name.

### 11.4 Keep ProjectService authoritative for ctx and Git evidence

`ProjectService` continues to own:

- project/repository resolution;
- task/worktree creation;
- ctx source discovery and candidate decisions;
- task briefing construction;
- checks, changed files, diff, fingerprints, impacts, resolutions, and receipts;
- explicit claim save and verification methods.

Workflow code calls these operations; it must not reimplement Git or ctx logic.

The current `runDeliveryReview` combines check execution, change capture, ctx
impact, review assembly, and task-status mutation. Before playbooks, extract
these as internal typed operations while preserving the existing public method:

```text
captureDeliverySnapshot(taskId)
runConfiguredProjectCheck(taskId)
assembleDeliveryReview(taskId, snapshot, check)
```

Workflow system stages call those operations. This split must not change the
underlying Git base, fingerprint, ctx impact, or human verification semantics.

### 11.5 Aggregate task state

Do not add Builder-, Reviewer-, and QA-specific values to `TaskStatus`. Task
status remains the coarse compatibility and navigation state; `WorkflowRun` and
`AgentRun` carry detailed orchestration state.

Suggested aggregation:

```text
any active Agent Run                 → task running / needs_permission
deterministic check active           → task checking
workflow waiting on human ctx/final  → task delivery_review
workflow error or interrupted run    → task needs_attention
human accepted final delivery        → task accepted
```

The aggregation function should be pure and tested. Services must not update
Task, Workflow Run, and Agent Run statuses independently in ways that can
contradict each other.

## 12. Persistence and migration

### 12.1 Desktop state schema v2

Schema v2 adds:

```ts
interface DesktopStateV2 {
  schemaVersion: 2;
  repos: Record<string, ProjectRecord>;
  tasks: Record<string, TaskRecord>;
  candidates: Record<string, CandidateRecord>;
  briefings: Record<string, TaskBriefing>;
  deliveryReviews: Record<string, DeliveryReview>;
  deliveryReceipts: Record<string, DeliveryReceipt>;
  agents: Record<string, AgentDefinition>;
  agentContinuity: Record<string, AgentContinuityEntry>;
  workflows: Record<string, WorkflowDefinition>;
  workflowRuns: Record<string, WorkflowRun>;
  agentRuns: Record<string, AgentRun>;
  handoffs: Record<string, HandoffArtifact>;
  preferences: {
    defaultAgentId: string;
    defaultWorkflowId: string | null;
  };
}
```

Migration must:

- accept schema v1;
- preserve every existing record;
- seed the initial Agent roster exactly once;
- assign Generalist to existing tasks;
- preserve existing runtime behavior as explicit overrides;
- create no workflow runs for historical tasks;
- write schema v2 only after the migrated object validates;
- be idempotent and covered by fixtures.

Do not add a database for this feature. Continue atomic JSON metadata writes and
use bounded per-run JSONL only for event history.

### 12.2 Event persistence

Store run events under the app state root, for example:

```text
runs/<run-id>/events.jsonl
```

Persist only user-visible text, tool status transitions, permission requests and
replies, errors, and terminal status. Apply size/count limits and retain the
structured handoff and result artifacts even if older streaming text is
compacted or trimmed.

### 12.3 Restart recovery

On app start:

- `starting`, `running`, `needs_permission`, and `checking` Agent Runs become
  `needs_attention` or `stopped` with an interruption issue;
- the containing Workflow Run becomes `needs_attention`;
- pending human gates remain `waiting_human`;
- no provider session is assumed alive without explicit adapter support;
- no workflow advances automatically during recovery;
- the user may inspect evidence and retry as a new attempt.

## 13. IPC contract

Add narrow IPC methods. Names may vary, but capabilities must remain explicit:

```ts
listAgents(): Promise<AgentDefinition[]>;
createAgent(input: CreateAgentInput): Promise<AgentDefinition>;
updateAgent(input: UpdateAgentInput): Promise<AgentDefinition>;
archiveAgent(agentId: string): Promise<AgentDefinition>;
setDefaultAgent(agentId: string): Promise<AgentPreferences>;

listAgentContinuity(agentId: string): Promise<AgentContinuityEntry[]>;
retainAgentContinuity(id: string): Promise<AgentContinuityEntry>;
dismissAgentContinuity(id: string): Promise<AgentContinuityEntry>;

listWorkflows(): Promise<WorkflowDefinition[]>;
saveWorkflow(input: SaveWorkflowInput): Promise<WorkflowDefinition>;
archiveWorkflow(id: string): Promise<WorkflowDefinition>;

startWorkflow(input: StartWorkflowInput): Promise<WorkflowRun>;
startSideChat(input: StartSideChatInput): Promise<AgentRun>;
finishSideChat(runId: string): Promise<string>;
createHandoffTask(input: CreateHandoffTaskInput): Promise<TaskRecord>;
respondWorkflowGate(input: WorkflowGateResponseInput): Promise<WorkflowRun>;
retryAgentRun(runId: string): Promise<AgentRun>;
stopAgentRun(runId: string): Promise<AgentRun>;

onWorkflowEvent(listener: (event: WorkflowEvent) => void): () => void;
```

All input validators live in main-process IPC. Renderer inputs contain IDs and
editable values, never trusted repository paths, runtime server URLs, or raw
commands.

Existing task events should gain `runId`, `agentId`, and optional `stepId`, or a
new workflow event envelope should wrap them. Avoid relying on `sessionId` as a
durable product identity.

## 14. Product surface semantics

This section defines control meaning, not final UI layout.

### 14.1 Sidebar Agent Dock

Replace the runtime-only footer with an Agent team entry point that shows:

- the default Agent for **new tasks**;
- how many Agent Runs are active or waiting;
- compact runtime health.

Changing the Agent here changes only the new-task default. It never mutates an
existing task or active run.

The expanded surface provides:

- start a new task with a selected Agent;
- active and waiting Agent Runs;
- Agent roster management;
- runtime/provider status and diagnostics.

If all runtimes are healthy, health is secondary. A degraded runtime overrides
the secondary status and becomes visually prominent.

### 14.2 Task and composer controls

The current task displays its responsible Agent near the composer or task
header. Runtime/profile/model remains a separate, secondary control.

Agent actions use explicit verbs:

- **Side chat** opens an isolated, multi-turn, read-only conversation with any
  active Agent role. It does not change task ownership, and only a summary the
  human explicitly sends is relayed to the main Agent chat;
- **Hand off to Agent** creates a new run, structured handoff, and ownership
  transition;
- **Start new task with Agent** creates a separate task.

Do not use a single ambiguous `Switch Agent` action.

### 14.3 Task workflow rail

Show a compact sequence of stages inside the task:

```text
Builder complete → Reviewer changes requested → Builder retry → QA waiting
```

Selecting a stage reveals that run's events and artifacts. Child runs remain
nested under the task and do not flood the main sidebar.

### 14.4 Context terminology

All new user-visible project language uses `Context`, `claim`, `briefing`,
`impact`, and `evidence`. Do not describe project context as memory.

Agent continuity may be described as what an Agent has learned about working
with the developer, but it must remain visually and semantically separate from
project Context.

## 15. Security and authority boundaries

- Renderer remains sandboxed and receives no filesystem, shell, Git, ctx core,
  or runtime-server capability.
- Runtime services receive only main-process-derived worktree paths.
- Read-only Agent stages must be enforced by adapter configuration, not prompt
  text.
- Permission requests remain tied to `taskId + runId + sessionId` and cannot be
  answered after the run changes.
- Agent definitions cannot grant themselves permissions.
- Workflow definitions cannot contain raw shell commands in V1. Project checks
  continue to use the existing trusted task check configuration.
- Agent continuity cannot authorize tools, permissions, external writes, ctx
  acceptance, or verification.
- Models may propose candidate claims only through the existing evidence
  validation path.
- No automatic commit, push, merge, deploy, claim verification, or delivery
  acceptance.
- Exact fingerprints prevent review or QA evidence from being reused after the
  worktree changes.
- Runtime and workflow errors enter explicit recoverable states rather than
  silently advancing.

## 16. Implementation milestones

Each milestone must pass tests and stop for review before the next one begins.

### A0: State-store foundation

- Extract `DesktopStateStore` from `ProjectService` without behavior changes.
- Add serialized atomic updates and migration fixtures.
- Migrate schema v1 to v2 and seed Agent records.
- Keep current Desktop behavior and UI unchanged.

Acceptance:

- all existing tests pass unchanged;
- schema-v1 fixtures migrate without losing fields;
- repeated loads do not duplicate seeded agents;
- concurrent test mutations do not overwrite each other;
- a failed write leaves the previous valid state intact.

### A1: Agent roster and task ownership

- Add Agent CRUD/archive/default IPC and `AgentService`.
- Add the Agent Dock while retaining runtime health.
- Add Agent selection for new tasks.
- Persist `ownerAgentId` and Agent snapshot for the initial run.
- Add `AgentPromptBuilder` and include Agent role/output contract.
- Preserve one active run and the current implementation/delivery flow.
- Replace existing user-visible `project memory` wording with Context language
  without bundling a broad internal symbol rename.

Acceptance:

- changing the sidebar default affects new tasks only;
- existing tasks retain Generalist after migration;
- an archived Agent remains visible on historical tasks;
- provider/model changes do not change Agent identity;
- runtime incompatibility is explicit rather than silently falling back;
- no user-visible project surface calls ctx Context "memory";
- current OpenCode and Codex runtime tests remain green.

**Stop after A1 for product review. Do not continue automatically.**

### A2: Agent continuity

- Persist continuity candidates and retained entries.
- Add inspect/retain/dismiss controls.
- Generate bounded candidates only after completed Agent Runs.
- Inject only retained entries through `AgentPromptBuilder`.
- Reject or reroute project-specific observations to task artifacts/ctx
  candidates.

Acceptance:

- no continuity is retained without an explicit user action;
- every retained item has provenance;
- dismissed items never enter prompts;
- continuity cannot change permissions or accepted ctx;
- prompt input remains bounded after many tasks.

### A3: Manual side chat and handoff

- Persist `AgentRun`, run events, and `HandoffArtifact`.
- Add Side chat and Hand off actions.
- Run every side chat read-only against the exact implementation fingerprint,
  regardless of the selected Agent role or task access mode.
- Nest run history inside the task.
- Mark side chat summaries stale after worktree changes.

Acceptance:

- side chat does not change owner or the main task status;
- side chat and main chat exchange information only through an explicit human
  send;
- handoff changes owner and creates a new run;
- no full provider conversation history is required for handoff;
- Reviewer cannot modify the worktree even if task access is `full`;
- stale findings cannot satisfy the current delivery review;
- restart exposes interrupted runs conservatively.

**Stop after A3 for a full protected-task dogfood run.**

### A4: Linear playbooks

- Add workflow definition validation and snapshots.
- Add the built-in Builder → Reviewer → checks → QA → human gate playbook.
- Add deterministic stage transitions, retry bounds, pause, stop, and recovery.
- Add a compact workflow rail.
- Allow users to save and edit linear playbooks.

Acceptance:

- editing a playbook does not mutate an active run;
- the workflow cannot skip required ctx/human gates;
- automatic transitions stop on permission, error, ctx impact, or retry limit;
- Builder changes invalidate earlier Reviewer/QA results;
- app restart never auto-advances a workflow;
- no workflow action can verify ctx or accept delivery automatically.

### A5: External triggers and parallelism, only after evidence

Consider PR-opened, new-commit, CI-result triggers and parallel Reviewer/QA runs
only after real local playbooks prove useful. This phase requires a separate
design because it introduces remote identity, authentication, event delivery,
head-SHA staleness, concurrency, and potentially background execution.

Do not prebuild this infrastructure during A0-A4.

## 17. Test strategy

### 17.1 Pure unit tests

- state v1 → v2 migration and idempotence;
- Agent validation and archive/default invariants;
- permission intersection;
- runtime precedence and incompatibility;
- Agent snapshot immutability;
- prompt composition and exclusion of untrusted data;
- linear workflow validation;
- state-machine transitions and retry/transition limits;
- exact-fingerprint staleness;
- continuity retention/dismissal and bounded selection.

### 17.2 Main-process service tests

- ProjectService behavior remains unchanged after store extraction;
- AgentService atomic updates;
- manual handoff artifact construction from trusted evidence;
- read-only runtime policy mapping;
- run event persistence and trimming;
- conservative restart recovery;
- ctx briefing and impact remain sourced from core/ProjectService;
- explicit human verification and delivery actions remain required.

### 17.3 IPC and preload tests

- every new IPC input rejects malformed IDs, enums, and unknown fields where
  appropriate;
- no path, raw command, server URL, or permission bypass crosses preload;
- event listeners unsubscribe cleanly;
- archived/missing Agent and workflow references fail clearly.

### 17.4 Renderer tests

- sidebar default changes only new-task selection;
- task owner remains stable while switching provider/model;
- Ask and Hand off actions have distinct results;
- runtime failure remains visible in the Agent Dock;
- workflow stages render nested under the task;
- stale, waiting-human, needs-permission, failed, and interrupted states are
  distinguishable.

### 17.5 Integration smoke

At minimum demonstrate:

1. create or select Builder;
2. create a task with inherited runtime defaults;
3. receive accepted ctx briefing and implement in the worktree;
4. hand off to read-only Reviewer using an exact fingerprint;
5. return findings to Builder and change the worktree;
6. observe the old review become stale;
7. rerun review and project checks;
8. stop at unresolved ctx/human gate;
9. explicitly resolve and accept delivery;
10. restart the app during a run and observe conservative recovery.

## 18. Compatibility and rollout

- Existing users must open their schema-v1 state without intervention.
- Existing tasks should look and behave as Generalist-owned tasks until a new
  Agent action is taken.
- The current runtime footer remains available inside the Agent Dock; runtime
  diagnostics must not become harder to reach.
- Current `runTask`, follow-up, permission, delivery review, and ctx actions may
  be adapted behind compatible renderer methods during A1. Remove old IPC only
  after all call sites and migration tests are updated.
- Feature flags are optional. Prefer milestone-sized commits with a usable app
  over maintaining two complete orchestration paths.
- Do not mix the broad legacy `MemoryInterview*` rename into state migration or
  Agent orchestration. Change user-facing language now and schedule internal
  symbol cleanup separately.

## 19. Decisions requiring user review

Stop and ask before:

- allowing Agent continuity to retain project-specific facts;
- allowing any agent to accept candidates, verify claims, or accept delivery;
- adding raw commands to workflow definitions;
- changing ctx claim/anchor/impact/verification semantics;
- allowing Reviewer or QA write access by default;
- replacing the current runtime adapters or provider authentication;
- introducing a database, daemon, cloud sync, or background service;
- adding parallel runs or external PR/CI triggers;
- removing exact fingerprint/SHA staleness checks;
- continuing past A1 or A3 without the requested product review.

## 20. First implementation handoff

The first implementation agent should receive this instruction:

```text
Read these files completely before editing:

- docs/agent-team-product-principles.md
- docs/agent-team-implementation-design.md
- docs/product.md
- docs/desktop-v0-implementation.md
- .ctx/agent/SKILL.md

Implement only milestones A0 and A1 from the Agent-team implementation design.
Preserve all ctx core semantics and the current candidate, briefing, impact,
verification, permission, and delivery boundaries.

First extract a shared atomic DesktopStateStore and prove behavior parity with
tests. Then add the personal Agent roster, default Agent for new tasks, task
ownership, Agent snapshots, prompt composition, and the sidebar Agent Dock while
retaining runtime health. Keep one active run globally. Do not implement Agent
continuity, handoffs, playbooks, parallelism, PR triggers, automatic ctx actions,
or external writes.

Run the relevant CLI and Desktop checks. Report schema migration evidence,
runtime compatibility evidence, changed files, tests, remaining risks, and any
design conflict. Stop after A1 for product review instead of continuing to A2.
```

This bounded first handoff is intentional. The feature should earn the right to
add continuity and orchestration by first proving that Agent identity, task
ownership, provider separation, runtime health, and ctx boundaries remain clear
in the existing Desktop.
