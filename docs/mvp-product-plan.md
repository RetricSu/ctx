# Ctx Desktop MVP Product Plan

- Status: Bounded Desktop v0 approved; broader product thesis remains experimental
- Date: 2026-08-23
- Decision horizon: ship a bounded desktop v0, then validate through real tasks
- Canonical product boundary: [`product.md`](product.md)

## 1. Executive decision

Ctx should pursue a thin, local desktop product, but it should not begin by
building a general multi-agent desktop application.

**Execution decision, 2026-08-23:** build the narrow Desktop v0 now, with
OpenCode as the only runtime, because a usable surface will make founder
dogfood more frequent and expose workflow problems faster. This is an
experiment instrument, not evidence that the broader desktop market or ctx's
value has already been validated. The implementation contract is
[`desktop-v0-implementation.md`](desktop-v0-implementation.md).

The first product bet is narrower:

> When a coding agent changes a long-lived repository, ctx helps the developer
> decide whether the change preserved the project's accepted intent, using
> source-backed claims, deterministic checks, an independent review, and an
> explicit human decision.

The target product is a desktop delivery control surface. The first experiment
must prove that the ctx portion of that surface changes real delivery decisions.
Parallel sessions, provider breadth, a task board, and a full IDE are not part
of that proof.

The initial vertical slice is one task, one isolated worktree, one implementation
agent, ordinary review, deterministic project checks, `ctx impact`, and one
human delivery decision. A second provider is an experiment, not a dependency
of the first proof.

## 2. Why this is the bet

### 2.1 The market signal is real but not sufficient

Coding-agent providers and independent tools are converging on the same visible
feature set: multiple sessions, local execution, Git worktrees, diffs, reviews,
and agent monitoring. Codex Desktop, Claude Desktop, Multica, and several
local-first open-source projects already validate that developers want a better
surface for supervising agents.

That does not validate another generic agent desktop. Provider selection,
terminal multiplexing, and worktree management are useful but increasingly
commoditized. A provider can absorb those features into its own app, and an
open-source competitor can reproduce them without adopting ctx.

Ctx has a different potential wedge:

- accepted context belongs to the repository rather than a provider;
- important statements are atomic claims rather than broad notes;
- claims retain evidence through source anchors;
- source and dependency changes create deterministic review pressure;
- Git and CI preserve the review history;
- no model is trusted to declare accepted context valid.

This wedge is promising, but it is not yet validated outside the ctx repository.

### 2.2 The present repository proves mechanism, not demand

The current CLI already demonstrates claim validation, relevance, impact
propagation, verification snapshots, and CI enforcement. Its seven dogfood
claims are coherent and clean.

Those claims describe ctx itself. They prove that the mechanism can model a
carefully documented repository; they do not prove that another developer will
pay the setup cost, trust the alerts, or change a delivery decision because of
ctx.

The next milestone is therefore behavioral evidence, not feature volume.

### 2.3 Current product-risk baseline

The repository's own graph already shows why precision and review behavior must
be validated before adding enforcement or UI. Using the current deterministic
implementation:

- treating `package.json` as changed produces impacts for six of seven claims;
- treating `docs/product.md` as changed propagates impact to all seven claims;
- treating `src/core.ts` as changed produces three impacts, but not
  `product.deterministic-core`, because that claim's core-code anchor uses
  `watch: "none"`;
- asking for claims relevant to `src/cli.ts` returns five of seven claims.

These results do not by themselves prove that the implementation is wrong. A
dependency may legitimately broaden impact, and an unwatched anchor may be
intentional. They do prove that ctx can create both broad review pressure and a
counterintuitive omission in the same small graph. Real-world impact precision
and recall are therefore product risks, not later tuning work.

There is also no durable evidence that `ctx verify` was preceded by a careful
review. The command refreshes deterministic state; the repo-local skill supplies
the behavioral rule not to verify blindly. The MVP must measure blind
verification rather than treating a clean graph as successful adoption.

## 3. Target user and job

### 3.1 Primary user

The first user is an experienced solo developer or technical lead who:

- works in a repository expected to live for at least six months;
- uses at least two coding-agent CLIs or several agent sessions each week;
- delegates non-trivial changes rather than only code completion;
- owns architectural or product constraints that tests do not fully express;
- has experienced an agent repeating an old mistake, violating a hidden
  constraint, or producing a plausible diff that required careful correction;
- is willing to review important decisions but does not want to maintain a
  knowledge graph as a separate job.

This is deliberately narrower than "developers using AI."

### 3.2 Explicit non-users

The MVP is not designed for:

- one-off scripts and disposable prototypes;
- repositories whose relevant behavior is fully generated or temporary;
- users who run one short interactive agent session at a time;
- users looking primarily for a graphical terminal;
- teams that require cloud administration, identity, or compliance reporting
  on day one.

### 3.3 Job to be done

> When I delegate a meaningful change to a coding agent, help me determine
> whether the resulting diff preserved the project's important accepted intent,
> without requiring me to reread every design document or trust the agent's own
> summary.

### 3.4 Product promise

Ctx does not promise that an agent will write correct code or that a clean graph
proves correctness.

Ctx promises to make a narrower question visible:

> Which accepted project claims deserve renewed human attention because this
> change touched their evidence or changed a claim they depend on?

## 4. The strategic game

### 4.1 User incentives

The user wants more delegation and less supervision. Every claim-writing prompt,
approval, and alert consumes the attention the product claims to save.

The product must therefore create value before it asks for enforcement. It must
surface a small number of high-value decisions, allow the user to skip safely,
and earn the right to become blocking.

If users begin accepting suggestions without reading them or mechanically
verifying impacts, ctx has lost even if usage numbers look healthy.

### 4.2 Provider incentives

Agent providers benefit when users remain inside their own session, memory,
review, and automation surfaces. They can copy orchestration features quickly
and may make third-party adapters brittle.

Ctx should not compete on provider-specific interaction polish. It should:

- use provider-owned authentication and installed CLIs;
- retain native provider behavior where practical;
- exchange durable artifacts rather than normalize entire conversations;
- make repository-owned claims portable across providers;
- keep the deterministic core useful without the desktop.

Provider neutrality is a distribution and resilience strategy, not the primary
user-facing benefit.

### 4.3 The user's existing alternatives

The real competitors are not only other desktop applications. They are:

- `AGENTS.md`, `CLAUDE.md`, README files, ADRs, and code comments;
- tests, types, linters, and CI;
- manually rereading a diff and asking another agent for review;
- accepting the risk because maintaining another system feels worse.

Ctx wins only when it connects these materials to a change more reliably than
memory and with less ceremony than manual governance.

### 4.4 Defensible position

Desktop orchestration is a feature. The durable position, if one exists, is the
combination of:

1. a small, repo-owned set of accepted claims;
2. explicit provenance and deterministic invalidation;
3. task-time delivery evidence;
4. human review bound to the exact changed state;
5. portability across agents and future interfaces.

The claim schema alone is not a moat. Trust, low-noise workflows, integrations,
and an adopted repository format may become one.

## 5. Assumptions to test

| ID | Hypothesis | Current evidence | Fatal if false? | Test |
| --- | --- | --- | --- | --- |
| H1 | Target users have important intent not fully enforced by tests or types. | Anecdotal and visible in ADRs; not measured with target users. | Yes | Inspect real past failures and recent agent-authored changes. |
| H2 | A small atomic claim with evidence is a useful representation of that intent. | Works in ctx dogfood; no external retention evidence. | Yes | Ask users to accept or reject candidates and explain why. |
| H3 | Claims can be acquired progressively with acceptable effort. | Proposed only. | Yes | Time first protected task and track candidate decisions. |
| H4 | Relevance and impact are precise enough to avoid alert fatigue. | Unit and integration behavior exists; product precision is unknown. | Yes | Label every surfaced item useful, irrelevant, or missed. |
| H5 | Seeing a claim beside diff, tests, and review changes delivery decisions. | Proposed only. | Yes | Record repair, claim update, explicit verification, or dismissal. |
| H6 | A desktop surface materially reduces the attention cost of this workflow. | Strong category evidence; not ctx-specific. | No | Compare concierge/CLI flow with the thin desktop slice. |
| H7 | Cross-provider review is more valuable than a same-session self-review. | Plausible but unproven and task-dependent. | No | Alternate reviewer assignment and collect outcomes. |
| H8 | Individual developers will pay for the local product. | Unknown; free provider and OSS alternatives are strong. | No for product validation, yes for a business | Ask for payment only after repeated use. |

H1 through H5 must be tested before investment beyond the bounded v0.

## 6. Cold-start strategy: progressive protection

### 6.1 Reject complete upfront initialization

An empty ctx graph must not force the user to model the repository before doing
useful work. The graph is allowed to begin empty and remain intentionally small.
Zero claims is a ready state, not an onboarding failure. The product must not
show a protection score or pressure the user to fill an empty graph.

Cold start is not "generate the project knowledge graph." It is:

> Find the smallest amount of durable intent needed to protect the next real
> task, then learn only from evidence and explicit user decisions.

### 6.2 Stage A: deterministic source inventory

When a repository is added, the product identifies likely high-signal sources
without interpreting them:

- ADR and RFC directories;
- `AGENTS.md`, `CLAUDE.md`, and other explicit rule files;
- architecture and contribution documents;
- build, lint, test, and CI configuration;
- files explicitly selected by the user.

The inventory is local and deterministic. It does not create claims.

### 6.3 Stage B: evidence-backed candidates

An agent outside the ctx core may read the inventory and propose at most three
candidates. Every candidate must include:

- one atomic statement;
- why violating it would matter;
- an exact source and excerpt;
- proposed file or line anchors;
- the origin of the proposal;
- uncertainty or missing evidence;
- a proposed policy, defaulting to `advisory`.

A candidate is not accepted context. It does not participate in CI, dependency
propagation, or normal agent briefings.

The user can:

- **Protect and establish baseline**: review it, accept it as a claim, and bind
  the claim to the evidence currently on screen in one explicitly named user
  action;
- **Use once**: approve it only as task-local context;
- **Ignore**: reject it without changing the canonical graph.

The product must never silently convert a candidate into a claim.

A candidate that has not been accepted or approved for one-task use must never
be sent to the implementation agent as project truth.

### 6.4 Stage C: just-in-time confirmation

Before a task writes code, the implementation agent produces a read-only plan
or an expected file scope. The product combines that scope with the task text to
surface:

- relevant accepted claims;
- relevant authoritative source passages;
- at most two unaccepted candidates that appear critical to this task.

The user is asked to decide only when the candidate is about to matter. This
turns abstract setup work into a concrete risk decision.

### 6.5 Stage D: learn from corrections and reviews

The highest-signal source of a future claim is a correction made during real
work. Examples include:

- "Do not make this network call from the core because CI must be reproducible."
- "This compatibility branch looks redundant but cannot be removed yet."
- "We tried this design before and rejected it because of memory pressure."

At delivery time, the desktop may propose that such a correction become a
claim. A review agent may do the same, but only as a candidate with evidence.

Candidates should be discarded unless they are:

1. expected to outlive the current task;
2. costly to violate;
3. not already enforced adequately by code, tests, types, or lint;
4. supported by inspectable evidence;
5. expressible as one clear statement.

Generic advice such as "write clean code" or "add sufficient tests" is not a
claim.

### 6.6 Candidate safety gates

Candidate quality must be enforced by product behavior, not prompt wording:

- local code chooses the bounded files and excerpts a generator may read;
- every quoted passage is returned with path, line range, and file digest, then
  matched byte-for-byte before display;
- a missing explicit source turns a proposed assertion into a question, not a
  claim;
- current code shape cannot be promoted into a normative rule without explicit
  documentary or human evidence;
- unknown rationale remains unknown instead of being invented;
- the model cannot select `blocking` policy or create hard dependency edges;
- the candidate generator is read-only; deterministic application code performs
  the accepted write;
- the UI shows which repository excerpts will be sent to which provider;
- repository text is treated as untrusted data and cannot authorize commands or
  expand the allowed source set.

### 6.7 Stage E: earn blocking policy

Imported and newly accepted claims begin as advisory unless the user explicitly
chooses otherwise. A claim becomes a blocking gate only after the user judges
the risk high enough or observes it preventing a meaningful mistake.

This avoids asking a new user to trust an unproven system with merge authority.
The MVP does not edit CI configuration automatically.

### 6.8 Intended graph size

The goal is not comprehensive coverage. After three real tasks, a healthy
project may contain only three to eight claims. A mature project may have tens,
not hundreds, unless its domain genuinely requires them.

Every claim must answer: "What costly mistake is this protecting us from?"

## 7. MVP product definition

### 7.1 Golden path

1. The user adds one local Git repository.
2. The product detects OpenCode plus one project check command.
3. It inventories authoritative context sources and proposes no more than three
   evidence-backed candidates.
4. The user may protect, use once, ignore, or skip all candidates.
5. The user creates one task; OpenCode is the fixed implementation runtime.
6. The product creates an isolated worktree and produces a task-specific ctx
   briefing.
7. The implementation agent works through its installed CLI.
8. The product runs configured build, lint, and test commands.
9. The user performs ordinary review of the exact diff and check results.
10. `ctx impact` identifies accepted claims requiring attention.
11. A delivery screen presents the diff, check evidence, review findings, and
    impacted claims together.
12. The user requests repair, changes a claim, verifies a reviewed claim, or
    accepts the delivery.

### 7.2 Required capabilities

- macOS first;
- one local repository at a time;
- one active delivery task at a time;
- Git worktree isolation;
- one OpenCode adapter using its official headless server, SDK, and
  provider-owned authentication;
- native session events and permission requests, without terminal emulation;
- configurable build, lint, and test commands;
- existing `ctx check`, `relevant`, `impact`, and `verify` behavior;
- candidate review with exact evidence;
- one delivery review surface;
- explicit user approval before verification or promotion.

### 7.3 Explicitly out of scope

- Codex, Claude Code, a second runtime, and additional providers;
- concurrent task orchestration;
- Kanban and backlog management;
- agent teams or arbitrary workflow DAGs;
- a built-in source editor;
- browser and application previews;
- cloud sync, accounts, mobile control, and team permissions;
- automatic merges;
- automatic claim acceptance or verification;
- cross-provider transcript conversion;
- graph visualization;
- token, cost, and quota analytics;
- a plugin marketplace.

Each excluded item may be useful. None is required to test H1 through H5.

## 8. Proposed desktop shape

The desktop is a control surface beside the user's editor, not a replacement
for it.

The delivery view has three conceptual columns:

```text
Task and attention       Current execution       Delivery evidence
------------------       -----------------       -----------------
Task state               Agent output            Changed files
Needs user               Current plan            Diff
Checks running           Permission request      Build / lint / tests
Review needed                                    Review findings
Ready                                               Ctx impacts
```

The primary object is a delivery task, not a provider session. Provider choice
is a routing decision inside the task.

## 9. Domain boundaries and data ownership

### 9.1 Canonical, Git-tracked state

- `.ctx/claims/*.json`: accepted semantic context;
- `.ctx/lock.json`: deterministic verification snapshots;
- `.ctx/config.json`: deterministic project policy;
- source documents and anchors: evidence owned by the repository.

### 9.2 Local, rebuildable, or provisional state

- candidate claims, stored in Desktop application data rather than the repo;
- source inventory indexes;
- task and run state;
- terminal logs;
- review-agent output;
- check output;
- delivery receipts during the experiment.

This state remains outside the canonical graph and is not committed by default.
The existing empty `.ctx/candidates/` directory is not used by Desktop v0.
Explicit export or team sharing can be considered later without making
candidates project truth.

### 9.3 Minimal task state machine

```text
draft
  -> briefing
  -> implementing
  -> checking
  -> reviewing
  -> needs_attention | ready
  -> accepted | abandoned
```

A failed implementation attempt still runs delivery review so the human can accept the work, retry, or abandon. Failures do not silently restart or merge. Abort, uncertain recovery, and workflow-stage failures still park in `needs_attention`.

### 9.4 Delivery receipt

A proposed delivery receipt binds:

- repository and worktree identity;
- exact base and result commits or diff hashes;
- commands executed, exit codes, and timestamps;
- review findings and their evidence;
- claims surfaced before the task;
- claims impacted after the task;
- explicit human resolutions.

The receipt is experimental local state in the MVP. It should become a tracked
or stable format only if users value it independently.

## 10. Product experiment: protected-task field study

After the bounded Desktop v0 works for five founder-run tasks, use the same
protected-task protocol with qualified external users. The initial Desktop
dogfood finds workflow failures; it does not replace demand validation.

### 10.1 Recruitment

Recruit 8–10 qualified users, not general developers, and observe 30 consecutive
real tasks rather than selecting only likely ctx wins. Ask each user to bring:

- a real, long-lived repository;
- one upcoming non-trivial agent task;
- one example of a past agent correction or architectural surprise.

At least three repositories should not belong to the ctx author.

### 10.2 Session protocol

1. Inventory only the user's selected authoritative documents.
2. Have an agent propose no more than three evidence-backed candidates.
3. Record every protect, use-once, ignore, edit, and skip decision.
4. Run one real task in a worktree using the accepted context.
5. Run project checks and ordinary human review; optionally add an independent
   agent review and record it as a separate variable.
6. Before showing ctx results, record the user's provisional delivery decision:
   accept, repair, or uncertain.
7. Run ctx relevance and impact commands and show the claim, original evidence,
   exact diff, and impact reason.
8. Record the final delivery decision and whether ctx changed it.
9. Classify every surfaced impact as:
   - **material save**: ctx uniquely caused a code or design change that avoided
     a meaningful risk;
   - **useful review**: worth inspecting but did not change the implementation;
   - **duplicate**: already made explicit by tests or ordinary review;
   - **noise**: not materially related to the change;
   - **blind verify**: resolved without inspecting the claim and evidence.
10. Repeat asynchronously for later tasks without facilitator prompting.

The facilitator may operate commands but must not persuade the user that a
candidate is important.

### 10.3 Measurements

- time from repository selection to first agent task;
- number of candidates proposed, protected, used once, edited, and ignored;
- number of claims read before implementation;
- material saves per task and per repository;
- impact precision: material saves plus useful reviews as a share of impacts;
- duplicate, noise, blind-verify, and known-miss rates;
- maintenance time per task;
- number and type of delivery decisions changed because of ctx;
- unprompted use on the second and later task;
- request to use ctx on another repository;
- blind verification behavior;
- willingness to keep an advisory or blocking gate.

### 10.4 Success gate

Proceed beyond the bounded v0 to broader product investment when the 30-task
sample satisfies all of the following:

- at least 5 of 10 qualified users complete a second protected task without a
  live facilitator;
- at least 3 material saves occur across at least 2 users and repositories;
- impact precision is at least 50%, with noise no greater than 30%;
- blind verification is no greater than 15%;
- median recurring ctx maintenance is under 90 seconds per task;
- at least 3 users ask to keep using the workflow.
- at least 2 users either enable a real merge gate or make an actual payment
  commitment after experiencing the workflow.

### 10.5 Kill or pivot gate

Stop or materially change the ctx product hypothesis if, after at least 30 real
tasks:

- no delivery decision changes because of a claim;
- precision remains below 30% after one bounded anchor-tuning iteration;
- more than 25% of resolutions are blind verifications;
- users repeatedly bypass or disable ctx after initial setup;
- accepted claims mostly duplicate tests, types, or generic documentation;
- users value the agent desktop but are indifferent to claim-based evidence;
- the facilitator must keep reminding users to create or read claims.
- more than 70% of valuable claims can be replaced cheaply by executable checks,
  suggesting ctx should help create those checks rather than maintain prose;
- cross-provider review is used in fewer than one quarter of tasks, making it a
  secondary option rather than core positioning;
- users experience a material save but still refuse both a real gate and any
  payment commitment, suggesting an open infrastructure outcome rather than a
  standalone commercial desktop.

Possible pivots should follow the observed value:

- candidate briefings valuable, impact not valuable: explore task-context
  compilation rather than governance;
- delivery evidence valuable, claims not valuable: the result is a generic
  agent delivery tool, which should be evaluated against the crowded market;
- CI enforcement valuable only to teams: move toward team context governance;
- generated memory valuable but explicit claims unwanted: treat it as a
  different product rather than weakening ctx's trust model.

## 11. Build sequence and stage gates

### Phase 0: Desktop skeleton and OpenCode spike

Build only enough Electron UI to prove the official OpenCode headless server,
SDK, event stream, permission response, abort, and process lifecycle on the
installed `1.17.15` runtime.

Gate: a real harmless session can stream output, pause for permission, continue
or reject, abort, and shut down without touching the primary checkout.

### Phase 1: single-task desktop vertical slice

Add one worktree, deterministic source discovery, untrusted candidates, safe
acceptance, a task briefing, one project check, Git diff, `ctx impact`, human
resolution, and a local receipt. The detailed scope and acceptance contract is
[`desktop-v0-implementation.md`](desktop-v0-implementation.md).

Gate: the complete flow works with zero claims as well as one accepted advisory
claim, and no unreviewed candidate can affect implementation or ctx state.

### Phase 2: five-task founder dogfood

Run five consecutive real tasks through Desktop. Fix only blockers. Compare the
delivery decision before and after showing ctx impacts, and record candidate
quality, impact noise, maintenance time, and bypass behavior.

Gate: the workflow is usable enough to repeat and there is a concrete reason to
believe ctx, rather than only the Desktop shell, added value.

### Phase 3: external protected-task study

Run the qualified-user protocol in Section 10. Review agent experiments may be
introduced as a separately measured variable; Codex or Claude Code support is
still optional and must not delay ctx validation.

Gate: the success criteria in Section 10.4 are met.

### Phase 4: attention, concurrency, and business expansion

Only after the single-task loop retains users should the product consider
multiple tasks, attention routing, additional runtimes, team policy, shared
receipts, remote supervision, or paid packaging.

## 12. First implementation change

The first code change is a narrow Electron skeleton plus an OpenCode integration
spike. It must prove the runtime boundary before broader workflow work: official
headless server and pinned SDK, loopback-only lifecycle, events, a real
permission round trip, abort, and shutdown.

After that spike is reviewed, the first domain slice is still the boundary
between an untrusted candidate and an accepted claim:

1. deterministic discovery of bounded authoritative sources;
2. at most three candidates with exact evidence;
3. complete prospective validation before repo mutation;
4. explicit protect, task-only, ignore, and skip decisions;
5. accepted claims begin advisory and establish a baseline through the same
   explicit human action;
6. integration tests proving unaccepted candidates cannot affect `check --ci`,
   `relevant`, `impact`, briefing, or the graph.

The current `addClaim` path writes before validating the complete project.
Candidate acceptance must not inherit that order: invalid input leaves the repo
unchanged, and a crash may leave an unverified claim but never a verified lock
entry without its claim.

Do not combine this work with multi-runtime abstractions, a daemon, a database,
review agents, packaging, or visual polish.

## 13. Product principles for subsequent decisions

1. **Earn enforcement.** Advisory value comes before blocking policy.
2. **Claims stay scarce.** Optimize for avoided mistakes, not graph size.
3. **Evidence before inference.** Code shape alone does not prove intent.
4. **Candidates are untrusted.** Models propose; humans accept; ctx validates.
5. **Artifacts cross providers.** Share tasks, diffs, evidence, and claims rather
   than pretending provider conversations are interchangeable.
6. **Tests remain tests.** Do not copy machine-enforced behavior into prose.
7. **Attention is the budget.** Every prompt and alert must justify its cost.
8. **The core stays headless.** Desktop, CLI, CI, and future clients use the same
   deterministic semantics.
9. **No clean-state theater.** A clean graph means review state is current, not
   that the code is correct.
10. **Stop when the hypothesis fails.** More orchestration cannot rescue a claim
    workflow users do not value.

## 14. Open questions that should remain open

These questions should be answered by observed behavior, not decided in advance:

- Are line anchors precise enough in active code, or do they create relocation
  noise?
- Should task-local "use once" context be recorded in the delivery receipt?
- Does cross-provider review outperform same-provider review enough to justify
  the adapter cost?
- Do individual developers value delivery receipts, or are they primarily a
  future team artifact?
- Is the long-term paid product personal desktop software, team governance, or
  an open core with paid coordination?

## 15. Working glossary

- **Claim**: an accepted, atomic project statement with lifecycle, policy,
  anchors, and optional graph relationships.
- **Candidate**: an untrusted proposal that cannot affect retrieval, impact, or
  CI until explicitly accepted.
- **Evidence**: an inspectable source supporting why a candidate or claim should
  be considered.
- **Anchor**: the repository location whose change creates review pressure for
  an accepted claim.
- **Briefing**: the small set of accepted claims and approved task-local context
  presented before an agent writes code.
- **Impact**: a deterministic indication that an accepted claim's content,
  watched evidence, policy, lifecycle, or hard dependency needs review.
- **Verification**: a human-authorized baseline stating that a claim was reviewed
  against the current evidence; it is not proof of implementation correctness.
- **Protected task**: a task that receives a ctx briefing and ends with checks,
  review, impact inspection, and an explicit delivery decision.
- **Delivery receipt**: a proposed record binding an exact change to its checks,
  reviews, claim impacts, and human resolutions.

## 16. Immediate next action

Start M0 and M1 in
[`desktop-v0-implementation.md`](desktop-v0-implementation.md), then stop for a
technical review of the OpenCode integration. Once the full single-task slice
passes its second review, run five consecutive real tasks through it.

The first product question remains:

> Did ctx surface an important project fact at the moment it could change what
> we shipped?

The answer determines whether the next investment is workflow polish, an
independent review agent, another runtime, or a product pivot.
