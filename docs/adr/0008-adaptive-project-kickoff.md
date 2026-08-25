# ADR 0008: Adaptive project kickoff

- Status: Accepted
- Date: 2026-08-25

## Context

The first project-memory interview generated every question before the owner
answered any of them. The renderer displayed those questions one by one, but the
agent could not follow an important answer, drop an irrelevant agenda item, or
end the meeting early. It behaved like a form instead of a project kickoff.

Ctx still needs a bounded and reviewable cold start. A kickoff must not become an
unlimited repository scan or treat model output as project truth.

## Decision

The kickoff is a project-level operation. It runs against a clean primary
checkout before any task exists, has its own model selection, and never receives
the current composer prompt or task title. Creating a task always starts the task
normally; it no longer creates a hidden dependency on project initialization.

The agent first receives a shallow project outline and explicitly previewed
high-signal excerpts. Discovery balances project instructions and product or
architecture documents with one manifest and up to three conventional key code
entrypoints. It does not recursively read implementation files. Code establishes
the existing shape of the system; it does not substitute for asking the owner
about intent. The agent returns:

- a short opening;
- at most four uncertainty topics, shown as the meeting outline;
- exactly one current question, or a decision to finish.

The outline is a product kickoff agenda, not a code-review checklist. It
prioritizes the primary user and problem, intended outcome and success signal,
scope and non-goals, the critical workflow or invariant, and only material
architecture tradeoffs. Libraries, data formats, endpoint shapes, naming, and
test mechanics are excluded unless they change one of those decisions.

The renderer passes its preferred locale so the opening, outline, questions,
and candidate prose use the user's language instead of the prompt author's
language.

One read-only OpenCode server and session live for the duration of the meeting.
The first turn receives the approved sources; later turns send only the newest
answer plus compact instructions and rely on session history. Synthesis reuses
that session and adds the deterministic meeting evidence instead of replaying
the repository excerpts. Local code owns question ids, rejects duplicate
questions, validates topic ids, serializes answer processing, and enforces a
six-turn ceiling. Closing, failure, model change, or source-preview change tears
the session down.

Candidate operations use an activity-aware timeout. The default idle window is
three minutes and resets when the current OpenCode session emits text, status, or
tool activity. A separate ten-minute total limit prevents a continuously noisy
provider from keeping a meeting turn alive forever.

The owner can skip a question or wrap up at any time. The renderer never reveals
a hidden batch of future questions.

## Human evidence

When at least one non-empty answer exists, synthesis includes a deterministic
Markdown kickoff record at `.ctx/meetings/project-kickoff-<timestamp>.md`. The record
contains the displayed agenda, exact questions, and exact owner answers. It is
written atomically to the primary checkout after synthesis succeeds. Successful
completion also initializes the repo-local `.ctx` structure, even when no claim
candidate is produced.

Candidate claims may cite either an originally previewed project source or the
kickoff record. Exact path, digest, line range, and quote validation still apply.
The meeting record is evidence, not an accepted claim. Only an explicit Remember
action creates a ctx claim and establishes its baseline. Project kickoff
candidates therefore offer Remember or Ignore; the task-only decision is not
available. The user reviews and commits the resulting `.ctx` changes before
creating a task, so subsequent worktrees inherit the initialized context.

## Voice interaction

The local STT microphone remains the answer channel. Kickoff questions can also
be read aloud through the local bilingual Kokoro model described in ADR 0007.
Voice mode is opt-in, automatically reads subsequent questions once enabled,
and stops playback before microphone recording. The playback hook is isolated
from the meeting state machine so another local TTS provider can replace Kokoro
without changing interview semantics.

## Consequences

- The meeting can pursue an unexpected but durable answer instead of following a
  fixed questionnaire.
- OpenCode startup and source ingestion happen once per meeting rather than once
  per answer, reducing both latency and repeated prompt tokens.
- The user sees progress as topics, not as pressure to complete a fixed question
  count.
- Human statements gain inspectable Git provenance without bypassing candidate
  review, and the initialized context is inherited by future task worktrees.
- A restart still invalidates the in-memory interview. The user must scan again;
  persisted resumable meetings remain future work.
