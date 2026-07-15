# ADR 0003: Repo-Tracked Context

Accepted context is stored in `.ctx/claims/*.json`, and deterministic
verification state is stored in `.ctx/lock.json`.

The canonical graph should live beside the code so developers can review it with
Git, test it in CI, and move it with the repository. The lock file is derived
from the claims and their current watched sources. Other derived indexes may
exist later, but they must be rebuildable from tracked repository state.
