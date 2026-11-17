# Task terminal lifetime

Switching tasks or projects, and collapsing the terminal panel, detaches the view
without stopping the shell. Opening the terminal reattaches the session identified
by its window, repository, task, and resolved workspace path. Tasks sharing a path
still have separate shells. Sessions are in memory; application restarts do not
restore them.

`TerminalService` owns the PTYs. The renderer keeps one xterm view, rather than a
hidden React/xterm tree for every visited task. Only the attached session emits
output IPC. Each session retains at most 256 Ki UTF-16 characters in bounded
chunks; older output is discarded. Sequence numbers prevent replaying data twice
across the start-response/event handoff. The attachment controller detects gaps
and pending-event overflow, then fetches a fresh snapshot before parsing further
output. Both data and exit events carry mandatory sequence numbers. Starts in
the renderer are serialized,
and stale responses cannot replace the newly selected task's session.

There are at most 16 sessions per window. At capacity, finished shells are
reclaimed one at a time, oldest exit first. If all sessions are still running, opening another terminal
fails with a message asking the user to run `exit` in an unused terminal. Running
commands are never evicted to make room. Background commands continue consuming
their normal CPU and memory; these limits bound Desktop's retained sessions and
output, not the resources used by user commands.

Restart explicitly stops and replaces the current shell. Deleting a task,
removing a project, destroying the owning window, and quitting the application
clean up the corresponding sessions. Closing the main window to the tray only
hides it, so its sessions continue running.

All physical worktree deletion paths (queued task deletion, accept/abandon
cleanup, manual deletion, and bulk stale cleanup) use the workspace teardown
boundary after business validation. It blocks new terminals for that path,
waits for matching PTYs to exit, and only then deletes the directory. Failed
termination cancels physical removal. Concurrent teardown requests are serialized
so one request cannot remove a directory while another is still stopping a PTY.

Output restoration replays a recent raw PTY stream, not a serialized terminal
screen. Long scrollback is truncated, and a full-screen application's display
may need a redraw after reattachment. Replay suppresses xterm-generated input so
old terminal queries do not send responses into the running shell.

Regression coverage in `desktop/main/terminal-service.test.ts` exercises real
PTYs, session reuse and isolation, background execution/output/exit restoration,
retention limits, ownership, and scoped cleanup. This is task-switch continuity,
not a disk-backed terminal multiplexer. `terminal-attachment.test.ts` exercises
rapid switching, overflow, gaps, and failure recovery without React/xterm mocks.
`terminal-workspace.integration.test.ts` and the accept/abandon tests in
`run-service.test.ts` verify real PTY termination before directory removal.
