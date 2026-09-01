# ADR 0005: CI Requires Resolved Blocking Context

Claims declare either a `blocking` or `advisory` policy. `ctx check --ci` exits
with code 1 for deterministic graph or schema errors and code 2 when the graph
is valid but one or more active blocking claims have unresolved impacts.

CI requires resolution, not textual churn. An affected claim may be reverified
unchanged, edited and verified, superseded, revoked, or deleted. Advisory
impacts remain visible but do not block a merge.

Local commands surface context before and after a change; CI is the enforcement
boundary that prevents important accepted context from silently becoming stale.
