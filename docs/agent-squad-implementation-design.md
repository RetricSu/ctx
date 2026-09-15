# Personal Agent Squad Implementation Design

- Status: S0–S1 implemented; S2 parallel read-only members in one chat (accordion cards, serial writers) implemented; `create_squad` agent tool (same fields as human Create Squad) implemented; ad-hoc teaming on Agent-owned tasks implemented (`assign_squad_member` invites any roster Agent on the fly); `resume_squad_member` continues an ended member conversation on the same run/session; not accepted ctx context
- Date: 2026-09-03
- Depends on: [`agent-team-product-principles.md`](agent-team-product-principles.md),
  [`agent-team-implementation-design.md`](agent-team-implementation-design.md)
- Current storage/code: schema v4 in `desktop/main/desktop-state-store.ts`,
  `desktop/main/agent-service.ts`, `desktop/main/run-service.ts`

This document is discussion material. It must not be converted wholesale into
claims. After a product review, only the few invariants whose violation would
create an expensive mistake should be proposed as candidates.

## 1. Purpose

Desktop already has a personal **Agent roster**: long-lived individuals
(Generalist, Builder, Reviewer, QA, plus user-created agents). The user-facing
copy calls this an "Agent team", but it is not a squad. A task still has exactly
one `ownerAgentId`. Collaboration today is either a read-only **side chat** on
the same task, or a **handoff** that creates a **new** task.

The product request is different:

> A **squad** is a first-class citizen like a single Agent. It is composed of
> existing Agents. One of them is the **leader**. Selecting a squad for a task
> is like selecting an Agent. The squad then collaborates **on that one task**.

This design answers three questions:

1. How Agent data is stored today (authoritative, from code).
2. What to take from MultiCA, Raft, and Linear — and what not to take.
3. The smallest storage, IPC, and runtime shape that makes squads first-class
   without resurrecting withdrawn linear playbooks or jumping to parallel writes.

## 2. How Agent data is stored today

Agents are **app-local**, not repo-local. They are not in Git and not under
`.ctx/`. Restarting the app on another machine does not carry the roster.

### 2.1 On disk

Electron `userData` + `ctx-desktop-v0` (see `desktop/main/index.ts`):

```text
{userData}/ctx-desktop-v0/
  desktop-state.json              # schema v5 metadata, atomic temp+rename
  run-event-sequence              # monotonic sequence for run events
  runs/<runId>/events.jsonl       # bounded per-run transcript
  image-attachments/<sha256>      # run image attachments
  worktrees/<taskId>/<repoName>   # isolated git worktrees
  inbox/                          # inbox project
```

`DesktopStateStore` serializes all metadata mutations. Concurrent services
cannot clobber each other. A failed write leaves the previous valid JSON.

Transcripts stay out of `desktop-state.json` on purpose (design §12.2). Cap:
1000 events or 2 MB per run, then compact.

### 2.2 Schema v5 records

```text
DesktopStateV5
  agents            Record<id, AgentDefinition>      // roster
  agentSquads       Record<id, AgentSquad>           // first-class squads
  agentContinuity   Record<id, AgentContinuityEntry> // per-agent lessons
  agentRuns         Record<id, AgentRun>             // per-task run history
  handoffs          Record<id, HandoffArtifact>      // cross-task ownership
  squadAssignments  Record<id, SquadAssignment>      // same-task member dispatch
  preferences.defaultOwner                           // agent or squad for new tasks
  tasks[].ownerAgentId                               // conversational owner (leader if squad)
  tasks[].owner / squadSnapshot                      // first-class squad owner
  tasks[].agentSnapshot                              // frozen at first run
```

`WorkflowService` still exists as a run/handoff/assignment helper; schema
v3→v4 **deleted** `workflows`, `workflowRuns`, `defaultWorkflowId`, and per-run
`stepId` after linear playbooks were withdrawn. Schema v5 added squads.

### 2.3 AgentDefinition (the individual)

Persisted fields (`desktop/shared/ipc.ts`):

| Field | Meaning |
| --- | --- |
| `id` | `agent_<hex>` or seeded `agent_generalist` / `agent_builder` / `agent_reviewer` / `agent_qa` |
| `name`, `description`, `icon`, `color` | identity |
| `role` | `generalist` \| `builder` \| `reviewer` \| `qa` \| `custom` |
| `instructions`, `outputContract` | role contract, not project facts |
| `workspaceMode` | `read_only` \| `read_write` — enforced by runtime adapter |
| `accessCeiling` | `ask` \| `auto` \| `full` — intersects with task access |
| `runtimeDefaults` | preferred runtime/model; task override still wins |
| `status` | `active` \| `archived` — never hard-deleted if referenced |
| `createdAt`, `updatedAt` | |

First launch seeds four editable agents. At least one active Agent must exist.
The default Agent must be active. Archiving the default atomically points
`preferences.defaultAgentId` at another active Agent.

### 2.4 Continuity, snapshot, run

- **Continuity** is a separate table keyed by `agentId`. Only `retained` entries
  enter future prompts, with a count/size cap. Project-specific text is
  rejected. Continuity is **not** accepted ctx.
- **AgentSnapshot** is copied onto the task and onto every `AgentRun` before a
  session starts. Later roster edits do not rewrite history.
- **AgentRun** binds `taskId + agent snapshot + runtimeTarget + fingerprint +
  lane`. Lane is `main` \| `side`.

### 2.5 Write path today

```text
Renderer (Agent Manager / Sidebar dock / Composer)
  → preload IPC (IDs and editable fields only)
  → desktop/main/ipc.ts validators
  → AgentService.create/update/archive/setDefault
  → DesktopStateStore.update → desktop-state.json

Running Agent (main lane)
  → create_agent tool (same fields as the form)
  → AgentService.createAgent
  → adds to roster; does not start a run; does not change the default

  → create_squad tool (same fields as CreateSquadInput / New Squad form)
  → AgentService.createSquad
  → adds to roster; does not start a run; does not change the default owner
```

IPC: `listAgents`, `createAgent`, `updateAgent`, `archiveAgent`,
`setDefaultAgent`, plus continuity retain/dismiss/update.

New tasks: `CreateTaskInput.ownerAgentId ?? preferences.defaultAgentId`.
Changing the sidebar default never mutates an existing task.

### 2.6 What "collaboration" means today

```text
User ──talks──► owner Agent (main lane, one live session per task)
                  │
                  ├─ Side chat ──► another Agent, same task, always read-only
                  │                 main must be idle; human must Send to main
                  │                 does not change ownerAgentId
                  │
                  └─ Hand off ──► NEW task, new ownerAgentId, HandoffArtifact
                                    source task is linked, not a squad
```

Hard constraints in `TaskRunService`:

- `activeRuns: Map<taskId, ActiveRun>` — **one live session per task**.
- Starting a side chat releases the idle main session first.
- Side chat is forced `workspaceMode: "read_only"` and `accessCeiling: "ask"`
  regardless of the consulted Agent's role.
- Handoff copies the worktree into a new task; it is an ownership transfer,
  not in-task delegation.

A4 linear playbooks (reusable Builder → Reviewer → QA DAG) were implemented
then removed as unused. A5 parallel runs remain deferred.

**Gap:** there is no durable named subset of the roster, no leader, and no way
for several Agents to work the **same** task as one assignee.

## 3. What to take from MultiCA, Raft, and Linear

The repo has no implementation named MultiCA. The mapping below is the
manager–worker / subagent pattern used by multi-coding-agent systems (Claude
Code Task/subagent, CrewAI manager, AutoGen manager–worker). If "MultiCA"
refers to a specific product, the same invariants still apply; only naming
changes.

### 3.1 Linear — two different things

**Take from Linear.app's team/issue model:**

- A team is first-class, like a person: it can be the default, it can own work.
- The **issue stays one**. You do not fork a new issue per teammate.
- One **assignee is accountable**. That is the leader.
- Other members are participants, not a Slack channel.
- The activity log is the collaboration record.
- Status lives on the issue (here: the task), not on a hidden workflow object.

**Do not take from ctx's withdrawn linear playbooks (A4):**

- Reusable DAG / playbook manager / workflow rail.
- Automatic Builder → Reviewer → QA as a saved recipe.
- A second orchestration state machine beside `TaskStatus` + `AgentRun`.

Squads are a **roster composition**, not a playbook.

### 3.2 Raft — leadership and a single log

**Take:**

- **One leader at a time.** Only the leader talks to the user and serializes
  what is committed to the task log.
- **No split-brain writes.** Members do not independently mutate the same
  worktree. The leader (or the human) is the only one who "commits" a turn
  into the user-visible timeline.
- **Term = assignment cycle.** Leader dispatches → member runs → result
  returns → leader continues. That is one term.
- **Replicated log = inspectable artifacts.** Assignment + result records,
  not "the other agent saw the same chat buffer."

**Do not take:**

- Majority vote among Agents for delivery or ctx acceptance.
- Automatic leader election on failure.
- Distributed consensus across machines.
- The human remains the real consensus for candidates, verification, and
  delivery (product principles 9 and ctx ADR 0001).

If the leader is archived or the squad is invalid, the task goes to
`needs_attention` and the **human** picks a new leader. No election.

### 3.3 MultiCA — manager–worker, not a group chat

**Take:**

- Orchestrator (leader) + specialists (members).
- Worker context is **isolated**: a member does not receive the full leader
  chat history.
- Workers return **artifacts / contracts**, not unbounded conversation.
- The parent synthesizes. The user still sees one conversation.
- Avoid unconstrained group chat (context explosion, unclear authority).
  The product principles already reject "a generic multi-agent chat room."

**Do not take:**

- Automatic self-spawning of new Agents or nested squads.
- An unbounded task DAG.
- Shared infinite group chat as the contract between members.
- Treating the leader's summary as the only evidence (handoff rules already
  forbid this for files, checks, fingerprints, ctx impact).

### 3.4 One picture

```text
Linear:  Task stays one. Squad is the assignee. Leader is accountable.
Raft:    Leader serializes the log. One writer to the worktree at a time.
MultiCA: Leader dispatches specialists. They return artifacts, not a chat dump.

                    ┌──────── user ────────┐
                    │  talks to the squad  │
                    └──────────┬───────────┘
                               │ main lane
                               ▼
                         ┌──────────┐
                         │  Leader  │  ← only conversational owner
                         └────┬─────┘
              assign term 1   │   result artifact
                     ┌────────┼────────┐
                     ▼        ▼        ▼
                  Builder  Reviewer    QA     ← member lane, same task
                  (one live session at a time in S1)
```

## 4. Product outcome

The developer can create, edit, archive, and select a **squad** the same way
they select an Agent.

- A squad is a named subset of existing active Agents plus exactly one leader.
- The Agent Dock default picker and the Composer owner picker list Agents
  **and** squads as peers.
- A new task owned by a squad still has one conversational session: the
  **leader**. The UI shows the squad name, with the leader as subtitle.
- Involving a member is an explicit **assignment on the same task**, not a
  new task and not a human-mediated side chat.
- ctx briefing, impact, verification, and delivery acceptance stay
  system/human responsibilities. A squad cannot grant itself those powers.

Non-goals for the first two milestones: parallel member writes, nested squads,
playbook DAGs, marketplaces, cross-device sync, automatic leader election.
Agent-authored squads are allowed via `create_squad` (same fields as human
Create Squad; composition of existing Agents only; no nested squads, no
default-owner change).

## 5. Domain model

### 5.1 Squad definition

```ts
type AgentSquadStatus = "active" | "archived";
type SquadProtocol = "leader_dispatch"; // only protocol in S0–S1

interface AgentSquad {
  id: string;                 // squad_<hex>
  name: string;
  description: string;
  icon: string;
  color: string;
  status: AgentSquadStatus;
  leaderAgentId: string;      // must be in memberAgentIds and active
  memberAgentIds: string[];   // includes leader, length >= 2, existing agents
  protocol: SquadProtocol;
  createdAt: string;
  updatedAt: string;
}
```

Invariants:

- Members are Agent ids, never squad ids. No nesting.
- Leader ∈ `memberAgentIds`.
- At least two members. A one-member squad is just an Agent.
- Archived Agents cannot be added. If a member is later archived, the squad
  cannot be selected for **new** tasks until repaired; historical tasks keep
  their snapshot.
- Archiving a squad preserves historical references. Never hard-delete a
  squad referenced by a task or assignment.
- A squad has **no** `instructions`, `outputContract`, `workspaceMode`,
  `accessCeiling`, or `runtimeDefaults`. Those stay on the individual Agents.
  The leader's runtime defaults apply to the main lane unless the task
  overrides them. A dispatched member uses **that member's** runtime defaults.
- Continuity stays **per Agent**, not per squad. The squad does not learn.

### 5.2 First-class owner without breaking runs

Keep `TaskRecord.ownerAgentId` as the **conversational owner** (always a
concrete Agent — the leader when the owner is a squad). Add a discriminated
owner so the UI and default picker can treat squads as peers:

```ts
type RosterOwner =
  | { type: "agent"; id: string }
  | { type: "squad"; id: string };

interface AgentPreferences {
  defaultOwner: RosterOwner; // replaces defaultAgentId
}

interface TaskRecord {
  // existing fields...
  owner: RosterOwner;
  ownerAgentId: string; // denormalized: agent id, or squad leader id
  squadSnapshot: SquadSnapshot | null;
}

interface SquadSnapshot {
  squadId: string;
  name: string;
  leaderAgentId: string;
  members: Array<{
    agentId: string;
    name: string;
    role: AgentRole;
  }>;
  protocol: SquadProtocol;
  capturedAt: string;
}
```

Migration: every existing task becomes `{ type: "agent", id: ownerAgentId }`
with `squadSnapshot: null`. `preferences.defaultAgentId` becomes
`defaultOwner: { type: "agent", id }`.

This is first-class in the picker and on the task, while every current run,
prompt, permission, and runtime path still keys off `ownerAgentId`.

### 5.3 Assignment artifact (same task, not a handoff)

Handoff today **creates a new task**. Squad dispatch must not.

```ts
type AssignmentStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "stopped"
  | "stale";

interface SquadAssignment {
  id: string;                    // assign_<hex>
  taskId: string;
  squadId: string;
  fromRunId: string;             // leader run that dispatched
  toAgentId: string;             // member, must be in the squad snapshot
  memberRunId: string | null;
  goal: string;
  successCriteria: string[];
  inputFingerprint: string;      // worktree at dispatch
  outputFingerprint: string | null;
  resultSummary: string | null;  // member output contract, bounded
  status: AssignmentStatus;
  createdAt: string;
  completedAt: string | null;
}
```

Rules copied from handoff, applied in-task:

- Built from trusted snapshot evidence (fingerprint, changed files, ctx
  briefing hash), then optionally supplemented by the leader's goal text.
- The member does **not** receive the leader's full transcript.
- The member cannot accept candidates, verify claims, or accept delivery.
- Worktree change after dispatch marks the assignment `stale` if it was a
  read-only review; a write assignment that actually changed files becomes
  the new fingerprint the leader must inspect.
- Result injection into the leader is automatic **and inspectable** (unlike
  side chat, which requires a human Send). The human can still open the
  member run in Run History.

### 5.4 Run lane

Do **not** overload `lane: "side"`. Side chat is a human consult: read-only,
human-mediated, does not change ownership.

Add:

```ts
type AgentRunLane = "main" | "side" | "member";
```

`member` runs belong to a `SquadAssignment`. They may be read-write if the
member Agent's `workspaceMode` and the task access allow it — but S1 still
allows only **one live session per task**, so the leader is idle while the
member runs. That is Raft's single writer.

## 6. Collaboration protocol (S1): `leader_dispatch`

Keep the current single-active-run limit. Parallel member runs are S2 / A5.

1. User creates a task with squad S. `owner = { type: "squad", id: S }`,
   `ownerAgentId = S.leaderAgentId`. Capture `squadSnapshot`.
2. User talks only to the squad. The session is the leader Agent, with an
   extra prompt layer:
   - you are the leader of squad S;
   - members and their roles;
   - you may assign via `assign_squad_member`;
   - you do not silently become them;
   - you remain accountable for the task output contract.
3. Leader calls `assign_squad_member`:
   - validate `toAgentId` ∈ squad snapshot and active;
   - persist `SquadAssignment`;
   - **read-only** members start immediately on `lane: "member"` in parallel;
   - **writable** members queue until this leader turn is idle, and only one
     writable member runs at a time;
   - the leader session is **parked idle** (same session), not completed;
   - while a writable member runs, the leader cannot take a write turn
     (follow-ups stay queued; mutating permissions are rejected).
4. Member completes. Result is stored on the assignment and injected into the
   parked leader session as a `squad-assignment` follow-up.
5. The main timeline shows member work as accordion cards, not a second
   Composer. The human still talks only to the leader.
6. Human still accepts delivery. Reviewer/QA members still cannot write if
   their `workspaceMode` is `read_only`.

Difference from side chat: leader-initiated, same-task, result returns to
the leader without a human Send, member may write if their Agent allows it.

Difference from handoff: no new task, no ownership transfer, squad remains
the assignee, leader remains accountable.

Difference from A4 playbooks: the leader decides **whether and when** to
involve a member. Nothing auto-runs Builder → Reviewer → QA.

## 7. Persistence and migration

Schema v5 adds:

```ts
interface DesktopStateV5 {
  schemaVersion: 5;
  // v4 keys unchanged...
  agentSquads: Record<string, AgentSquad>;
  squadAssignments: Record<string, SquadAssignment>;
  preferences: {
    defaultOwner: RosterOwner;
  };
}
```

Migration v4 → v5:

- preserve every existing record;
- `agentSquads = {}`, `squadAssignments = {}` (do **not** seed a squad);
- `defaultOwner = { type: "agent", id: previous.defaultAgentId }`;
- each task: `owner = { type: "agent", id: ownerAgentId }`,
  `squadSnapshot = null`;
- existing `lane: "side" | "main"` runs unchanged;
- write v5 only after the migrated object validates;
- idempotent, fixture-covered.

Keep atomic JSON metadata. Assignment records live in `desktop-state.json`;
member run transcripts stay in `runs/<runId>/events.jsonl`.

Do not add a database.

## 8. IPC and product surface

Narrow IPC, same shape as Agent CRUD:

```ts
listSquads(): Promise<AgentSquad[]>;
createSquad(input: CreateSquadInput): Promise<AgentSquad>;
updateSquad(input: UpdateSquadInput): Promise<AgentSquad>;
archiveSquad(squadId: string): Promise<AgentSquad>;
setDefaultOwner(owner: RosterOwner): Promise<AgentPreferences>;

// S1
assignSquadMember(input: AssignSquadMemberInput): Promise<SquadAssignment>;
listTaskAssignments(taskId: string): Promise<SquadAssignment[]>;
```

`setDefaultAgent` becomes a compatibility wrapper around
`setDefaultOwner({ type: "agent", id })` until all call sites move.

UI:

- Agent Manager: roster lists Agents and squads; **New Agent** / **New Squad**.
  Squad editor is composition only (name, members, leader) — no second
  instructions field.
- Agent Dock default picker: union of active Agents and active squads.
- Composer owner picker: same union for **new** tasks and queued `ready_to_run`
  tasks. Once a task has started, changing Agent remains a handoff, not a
  silent squad rewrite.
- Task header: squad name + leader subtitle when `owner.type === "squad"`.
- Run History: Agent runs / Side chats / **Assignments** (member runs).
  Do not revive the workflow rail.

`create_squad` is an Agent tool on the main lane, with the same fields as
`CreateSquadInput` / the Agent Manager New Squad form: `name`, `description`,
`icon`, `color`, `leaderAgentId`, and `memberAgentIds`. It adds a squad to the
roster; it does not start a run, change the default owner, or nest squads.
Members remain Agent ids. `create_agent` still adds individuals to the pool.

## 9. Prompt construction

`AgentPromptBuilder` gains an optional squad layer, inserted after the Agent
snapshot and before the task goal:

1. product safety and ctx authority (unchanged);
2. immutable Agent snapshot (leader or member);
3. retained continuity of **that** Agent;
4. **squad snapshot** (leader prompt only): roster, protocol, "you are
   accountable"; **assignment artifact** (member prompt only);
5. task goal and success criteria;
6. accepted ctx + approved task-only context;
7. structured handoff / assignment evidence and exact repository snapshot;
8. output contract of the running Agent.

Pending ctx candidates never enter implementation prompts. Member prompts
explicitly forbid ctx verification and delivery acceptance. Squad snapshot
text is bounded.

## 10. Safety

- Renderer still sends IDs and editable values, never paths or commands.
- A squad cannot raise permissions above the running Agent's ceiling.
- Read-only members stay read-only via adapter configuration, not prompt text.
- Assignments cannot target Agents outside the captured squad snapshot.
- Leader cannot assign while a live session already occupies the task.
- Interrupted member runs recover conservatively (`needs_attention` /
  `stopped`), same as other runs.
- No automatic commit, push, merge, claim verification, or delivery accept.
- Exact fingerprints still stale review/QA evidence after worktree changes.

## 11. Milestones

Each milestone must pass tests and stop for product review.

### S0: Squad as first-class roster entry

- Schema v5, migration fixtures, `AgentSquad` CRUD/archive/default owner.
- Agent Manager + Dock + Composer pickers list squads beside Agents.
- New task owned by a squad runs **only the leader**. No dispatch yet.
- Existing Agent/side-chat/handoff behavior unchanged.
- No seed squad. User composes from existing Agents.

Acceptance:

- selecting a squad as default affects **new** tasks only;
- task header shows squad name, session is the leader;
- archiving the leader blocks new squad tasks until a new leader is chosen;
- archived member remains visible on historical `squadSnapshot`;
- provider/model changes still do not change identity;
- all existing Desktop tests remain green.

**Stop after S0.** Creating squads already answers "第一公民". Collaboration
is still manual side chat / handoff until S1 is reviewed.

### S1: Leader dispatch on the same task

- `SquadAssignment`, `lane: "member"`, `assign_squad_member` tool (main lane,
  squad-owned tasks only).
- One live session per task remains.
- Result returns to the leader as an inspectable artifact.
- Run History lists assignments.

Acceptance:

- member run does not create a new task or change `owner`;
- member does not see the leader transcript;
- Reviewer member cannot write even if task access is `full`;
- stale assignments cannot satisfy delivery review;
- side chat remains available for **non-member** consults and stays
  human-mediated.

**Stop after S1 for a dogfood run.** Do not start S2 from this design.

### S2: Parallel members — not in this design

Parallel Reviewer/QA or file-scoped member writes need isolated worktrees or
locks, plus a new live-session map. That is the deferred A5 problem. Do not
prebuild it in S0–S1.

### S3: Ad-hoc teaming on Agent-owned tasks — implemented

A task owned by a single Agent no longer needs a preconfigured squad. The lead
Agent (main lane) can pull **any active roster Agent** into the task by calling
`assign_squad_member` with their id (discoverable via `list_agents`):

- The first invite synthesizes an ad-hoc `SquadSnapshot` on the task
  (`squadId = adhoc_<taskId>`, name "Ad-hoc team", leader = `ownerAgentId`,
  members = leader + invitee). Later invites append to it. The ad-hoc team
  never joins the squad roster and is not reusable across tasks.
- Squad-owned tasks keep the fixed snapshot captured at creation; assigning an
  Agent outside the snapshot fails with a pointer to ad-hoc teaming.
- Invited members inherit their **own** Agent runtime defaults (the leader of
  an ad-hoc team keeps the task's runtime selection, unlike fixed squads where
  everyone falls back to Agent defaults).
- All other S1/S2 rules apply unchanged: read-only members run in parallel,
  writable members serialize after the leader's turn, results return as
  inspectable artifacts, `steer_squad_member` interrupts live members,
  `resume_squad_member` continues an ended member session instead of assigning
  a fresh one, and the user keeps talking only to the leader.
- Solo main-lane prompts advertise the capability; once a snapshot exists, the
  leader contract notes further invites are allowed.

## 12. Decisions that need a human

Stop and ask before:

- allowing a squad to be the delivery authority (it must not);
- auto-electing a new leader;
- letting Agents edit or archive squads via a tool;
- putting project facts into squad-level continuity;
- reintroducing playbook DAGs under the name "squad protocol";
- allowing two writers on the same worktree;
- nesting squads or treating a squad as an AgentDefinition with concatenated
  instructions (that would break snapshot, continuity, and permissions);
- continuing past S0 or S1 without product review.

## 13. Suggested first implementation handoff

When S0 is scheduled, the implementing agent should receive:

```text
Read docs/agent-squad-implementation-design.md, docs/agent-team-product-principles.md,
and docs/agent-team-implementation-design.md completely before editing.

Implement only milestone S0. Preserve ctx core semantics and current
candidate, briefing, impact, verification, permission, side chat, and
handoff boundaries.

Add schema v5 with agentSquads, migrate defaultAgentId → defaultOwner,
keep TaskRecord.ownerAgentId as the conversational owner (squad leader),
and surface squads beside Agents in the Dock, Composer, and Agent Manager.

Do not implement assign_squad_member, member lane, parallel runs,
playbooks, or a create_squad Agent tool.

Stop after S0 for product review.
```
