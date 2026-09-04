# ADR 0009: Per-task OpenCode access modes

- Status: Accepted
- Date: 2026-08-25

## Context

The desktop composer exposed individual OpenCode permission prompts but did not
let the user choose an approval posture before a conversation started. The main
process also hard-coded one implementation permission object, so a permission
label in the renderer alone would have been misleading.

## Decision

Every task persists one `accessMode`: `ask`, `auto`, or `full`. The human can
change it while the main session is idle between rounds (`ready_to_run`,
`needs_attention`, `context_review`, and `delivery_review`). Mid-turn statuses
(`running`, `needs_permission`, `needs_input`, `checking`) and terminal
`accepted`/`abandoned` stay locked. Agents have no tool that writes the current
task's `accessMode`.

`TaskRunService` starts each process with `effectiveAccessMode`, the
intersection of `task.accessMode` and the frozen Agent snapshot `accessCeiling`
(`ask` < `auto` < `full`). A user Full selection cannot raise a read-only Agent
past its workspace policy or access ceiling.

- `ask` allows project reading and requires approval for all other actions;
- `auto` allows project-local actions and internet access, while external
  directories and repeated-action recovery still ask;
- `full` sets OpenCode permission to `allow` without overrides.

Candidate generation remains a separate private read-only pipeline and ignores
the task access selection. The renderer menu mirrors these access levels, while
IPC validates the enum and the main process remains the authority.

When the next follow-up finds a live same-runtime process started with a
different `effectiveAccessMode`, the service stops that process and resumes the
same `sessionId` with the new mode — the same shape as conversation resume, not
a runtime-switch handoff brief.

## Consequences

- The composer accurately describes the permissions the next turn will receive.
- Idle-round access changes take effect on the next follow-up without stopping
  the task or requesting a handoff summary.
- Mid-turn security policy cannot silently change, and runtime switches still
  use the handoff path.
