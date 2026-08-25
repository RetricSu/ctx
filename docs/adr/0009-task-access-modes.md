# ADR 0009: Per-task OpenCode access modes

- Status: Accepted
- Date: 2026-08-25

## Context

The desktop composer exposed individual OpenCode permission prompts but did not
let the user choose an approval posture before a conversation started. The main
process also hard-coded one implementation permission object, so a permission
label in the renderer alone would have been misleading.

## Decision

Every task persists one `accessMode`: `ask`, `auto`, or `full`. It can be changed
while the task is ready or needs attention, but not after its OpenCode server is
running. `TaskRunService` passes the saved value into the server configuration:

- `ask` allows project reading and requires approval for all other actions;
- `auto` allows project-local actions and internet access, while external
  directories and repeated-action recovery still ask;
- `full` sets OpenCode permission to `allow` without overrides.

Candidate generation remains a separate read-only mode and ignores the task
access selection. The renderer menu mirrors these three modes but IPC validates
the enum and the main process remains the authority.

## Consequences

- The composer accurately describes the permissions OpenCode will receive.
- Resuming a task preserves its original approval posture.
- Changing access after a session starts requires stopping the task first so the
  server cannot silently change security policy mid-run.
