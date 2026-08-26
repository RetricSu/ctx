# Personal Agent Team and ctx

## Status

This is a directional product-positioning document. It records the current
product thesis and boundaries for combining a personal team of long-lived
agents with ctx.

It is not an accepted ctx claim graph, an implementation specification, or a UI
design. Statements in this document do not become accepted project context
until they are separately proposed, reviewed, anchored, and verified through
ctx.

## Core thesis

A solo developer should be able to work with a personal team of long-lived
agents that have stable identities, responsibilities, capabilities, and working
relationships with the developer.

Those agents do not own or define the intent of a project. The repository owns
its accepted context. ctx makes a small set of important project decisions,
constraints, and architecture facts explicit, source-backed, portable across
agents, and subject to deterministic impact checks.

The combined product promise is:

> Personal agents provide continuity and delegation. ctx ensures that important
> accepted project intent is not silently lost as work moves across tasks,
> agents, providers, and delivery stages.

## Product model

### Agent

An agent is a long-lived personal teammate, not a temporary prompt preset.

An agent may have:

- a stable identity and responsibility;
- a characteristic collaboration style;
- tools, skills, and permission boundaries;
- preferred providers, models, and runtimes;
- continuity across tasks;
- experience about how to work effectively with the developer.

Agent continuity does not make the agent an authority on project intent. An
agent's recollection, inference, or prior experience cannot silently create,
change, accept, or verify project context.

### Project and ctx

A project is the repository and the real sources that define its current state.
It is not represented as an opaque project memory.

ctx maintains a thin, repository-owned graph of accepted project claims. Those
claims express important intent that is costly to lose and is not already
adequately enforced by code, types, or tests. Claims retain provenance through
source anchors and may depend on other claims.

ctx is not an exhaustive project description, a generic knowledge base, or a
replacement for reading current source code and evidence.

### Task

A task is one concrete unit of delegated work. It binds together:

- an explicit goal and success criteria;
- an exact repository and code version;
- the responsible agent or sequence of agents;
- the relevant ctx briefing;
- the resulting diff and artifacts;
- checks, reviews, and impacted claims;
- unresolved questions and the final delivery decision.

The task is the primary unit of work in the Desktop product. Agent activity and
workflow stages belong to the task rather than becoming an unstructured set of
unrelated conversations.

### Workflow or playbook

A workflow is a reusable handoff and control policy around tasks. It may assign
implementation, review, and testing to different agents, run stages in
parallel, and pause at explicit approval boundaries.

Orchestration supports the product promise; it is not the differentiated
product by itself. A workflow that launches several agents but bypasses ctx
relevance, impact review, or the human delivery decision is incomplete.

### Provider, model, and runtime

An agent answers **who is working**. A provider or model answers **which
reasoning engine is used**. A runtime answers **where and through which harness
the work executes**.

Providers and runtimes are subordinate execution choices. They may be selected
by agent defaults, task overrides, or compatibility requirements, but changing
one does not create a different agent. The durable cross-provider objects are
tasks, diffs, evidence, claims, checks, and handoffs—not normalized copies of
provider conversations.

## The protected task lifecycle

A meaningful repository change should be able to follow this lifecycle:

1. **Brief before implementation.** Validate the ctx graph and retrieve the
   small set of accepted claims relevant to the intended change.
2. **Implement against an exact baseline.** The implementation agent works in
   an isolated, identifiable repository state.
3. **Check current evidence.** Run the relevant build, lint, test, and project
   checks without treating tests as a substitute for accepted intent.
4. **Compute deterministic impact.** Compare claims, watched anchors, and hard
   dependencies with the committed verification snapshot.
5. **Review independently.** Give a review agent the exact diff, impacted
   claims, source evidence, and check results rather than relying on the
   implementation agent's summary.
6. **Resolve explicitly.** Repair the implementation, update a claim, verify an
   unchanged claim after review, supersede or revoke a claim, or consciously
   accept an advisory impact.
7. **Make a human delivery decision.** A clean graph can inform the decision but
   cannot make it or prove the change correct.

This lifecycle may be automated in its execution, but not in the meaning of
accepted context or the authority of the final decision.

## Context authority

The product must preserve the following boundaries:

- accepted context belongs to the repository, not to an agent or provider;
- models may propose candidate claims, but candidates remain untrusted until
  explicitly accepted;
- no agent may silently promote a task observation into accepted context;
- no model is trusted to declare accepted context valid;
- verification is a human-authorized statement that a claim was reviewed
  against current evidence, not proof of implementation correctness;
- source and dependency changes create review pressure rather than automatic
  semantic conclusions;
- Git remains the history and review mechanism for accepted claims and
  verification snapshots;
- CI may enforce unresolved blocking context using the same deterministic core
  as local and Desktop workflows.

When an agent's continuity conflicts with current repository evidence or an
accepted claim, the conflict must be surfaced. The agent's prior recollection
must not silently win.

## Agent handoffs

Changing providers is an execution reconfiguration. Changing agents is a
meaningful handoff of responsibility.

Agent handoffs should exchange durable, inspectable artifacts:

- task goal and success criteria;
- exact repository and commit state;
- relevant accepted claims and their evidence;
- implementation diff;
- checks and their outputs;
- impacted claims;
- unresolved findings and requested decisions.

Full provider conversation history is not the contract between agents. A
structured handoff should be sufficient for another agent to inspect the work
independently.

## Product boundaries

This direction is:

- a personal delivery control surface for meaningful repository changes;
- a way to give a solo developer a persistent team of specialized agents;
- a task-centric system for delegation, independent review, and explicit
  delivery decisions;
- an agent-agnostic way to carry accepted project intent across providers;
- an execution surface for the same deterministic ctx semantics used by the CLI
  and CI.

This direction is not:

- a generic multi-agent chat room;
- a graphical terminal multiplexer whose primary value is concurrent sessions;
- a provider-neutral imitation of every provider's native conversation model;
- an opaque project-memory or automatic knowledge-base product;
- an exhaustive semantic model of a repository;
- a system that automatically accepts or verifies model-generated claims;
- a claim that orchestration, more agents, or a clean graph proves code correct.

## Product principles

1. **Tasks remain primary.** Agents, runs, and workflow stages are organized
   around a concrete delivery task.
2. **Agents provide continuity, not project authority.** A long-lived agent can
   learn how to collaborate without becoming the source of truth for a repo.
3. **Context belongs to the repository.** Accepted claims, evidence, and
   verification state travel with Git rather than with a provider account.
4. **Claims stay scarce.** A claim must protect against a costly mistake; graph
   size is not a success metric.
5. **Evidence precedes inference.** Agents inspect current sources before making
   or resolving context claims.
6. **Candidates remain untrusted.** Generation and acceptance are separate
   actions with different authority.
7. **Artifacts cross boundaries.** Tasks, diffs, evidence, checks, claims, and
   handoffs travel across agents and providers.
8. **Independent review matters.** The implementation agent's confidence is not
   delivery evidence.
9. **Humans retain the delivery decision.** Automation may prepare and execute
   work, but accepted intent and delivery authority remain explicit.
10. **Attention is the budget.** Every briefing, impact, handoff, and approval
    must justify the developer attention it consumes.
11. **No clean-state theater.** A clean ctx graph means the recorded review
    state is current; it does not mean the implementation is correct.
12. **Orchestration serves ctx.** Multi-agent workflows should strengthen
    context use and delivery judgment rather than bury them under activity.

## Success and failure signals

The direction is working when:

- a ctx briefing changes how an agent implements a task;
- an impacted claim changes a review or delivery decision;
- an independent agent catches a violation the implementation agent missed;
- important project intent remains usable after switching providers or agents;
- the developer gains delegation without mechanically approving context work;
- recurring ctx maintenance remains small relative to the mistakes it prevents.

The direction is failing when:

- users treat ctx as documentation they must maintain for its own sake;
- claims mostly duplicate executable tests, types, or obvious source facts;
- agents or users verify impacts without reviewing the current evidence;
- orchestration activity becomes the product while ctx becomes optional chrome;
- provider abstraction consumes more product attention than delivery control;
- agent recollection becomes an unreviewed alternative source of project truth;
- the system creates more supervision work than it removes.

## Questions intentionally left open

- What agent continuity should be retained globally, per agent, or per
  agent-project relationship?
- How should the product show what an agent carried into a task without calling
  project context "memory"?
- Which workflow stages may run automatically, and which always require an
  explicit human gate?
- Can a review agent recommend verification while keeping the authorization
  clearly human?
- What is the smallest useful handoff artifact across providers?
- Which recurring agent observations deserve to become candidate claims?
- How much orchestration is needed before it improves the ctx product rather
  than distracting from its core hypothesis?

## Dogfood path

This document should first be used as discussion material, not accepted context.
Once the direction is stable:

1. identify only the few statements whose violation would create an expensive
   product mistake;
2. propose those statements as candidate claims;
3. attach them to authoritative product and implementation evidence;
4. review and explicitly accept the useful candidates;
5. establish a verification baseline;
6. run real Agent-team product work through `ctx relevant`, `ctx impact`, review,
   and human resolution;
7. revise or discard the claims when real work shows that they are noisy,
   redundant, or wrong.

The purpose of dogfooding is not to make the graph describe this entire
document. It is to test whether ctx protects the few product principles that
would otherwise be easy for agents or future implementation work to violate.
