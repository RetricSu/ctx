# ADR 0003: Repo-Tracked Context

Accepted context is stored in `.ctx/claims/*.json`.

The canonical graph should live beside the code so developers can review it with
Git, test it in CI, and move it with the repository. Derived indexes may exist
later, but they must be rebuildable from the tracked claim files.

