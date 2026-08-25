# ADR 0008: Adaptive project kickoff

- Status: Accepted
- Date: 2026-08-25

## Context

The first project-memory interview generated every question before the owner
answered any of them. The renderer displayed those questions one by one, but the
agent could not follow an important answer, drop an irrelevant agenda item, or
end the meeting early. It behaved like a form instead of a project kickoff.

Ctx still needs a bounded and reviewable cold start. A kickoff must not become an
unlimited repository scan, silently initialize the graph, or treat model output
as project truth.

## Decision

The kickoff runs after the first task worktree exists and before implementation
starts. It remains optional and uses the task's selected model.

The agent first receives only the shallow project outline and explicitly
previewed high-signal source excerpts. It returns:

- a short opening;
- at most five uncertainty topics, shown as the meeting outline;
- exactly one current question, or a decision to finish.

The renderer passes its preferred locale so the opening, outline, questions,
and candidate prose use the user's language instead of the prompt author's
language.

After every answer, a fresh read-only candidate session receives the bounded
sources, outline, and transcript. It chooses exactly one action: ask one follow-up
or finish. Local code owns question ids, rejects duplicate questions, validates
topic ids, serializes answer processing, and enforces an eight-turn ceiling.

The owner can skip a question or wrap up at any time. The renderer never reveals
a hidden batch of future questions.

## Human evidence

When at least one non-empty answer exists, synthesis includes a deterministic
Markdown kickoff record at `.ctx/meetings/<task-id>-kickoff.md`. The record
contains the displayed agenda, exact questions, and exact owner answers. It is
written atomically to the task worktree after synthesis succeeds.

Candidate claims may cite either an originally previewed project source or the
kickoff record. Exact path, digest, line range, and quote validation still apply.
The meeting record is evidence, not an accepted claim. Only an explicit Remember
action creates a ctx claim and establishes its baseline.

## Voice interaction

The existing local STT microphone remains the answer channel. Kickoff questions
can also be read aloud through a local operating-system speech voice. Voice mode
is opt-in, automatically reads subsequent questions once enabled, and stops
playback before microphone recording. The playback hook is isolated from the
meeting state machine so a future sherpa-onnx provider can replace the system
voice without changing interview semantics.

## Consequences

- The meeting can pursue an unexpected but durable answer instead of following a
  fixed questionnaire.
- The user sees progress as topics, not as pressure to complete a fixed question
  count.
- Human statements gain inspectable Git provenance without bypassing candidate
  review.
- A restart still invalidates the in-memory interview. The user must scan again;
  persisted resumable meetings remain future work.
