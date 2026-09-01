# ADR 0004: Verification Snapshots Derive Impact

Ctx stores deterministic verification snapshots in `.ctx/lock.json`. Each
active claim snapshot contains a hash of the claim, hashes of watched source
anchors, semantic hashes of hard dependencies, and the last verified CI policy.

`ctx impact` compares the current repository with that committed snapshot. A
claim becomes unresolved when it has never been verified, its own content or a
watched anchor changes, or a hard dependency is unresolved or changes meaning.

Dependency taint is temporary when only an upstream source changes. If the
upstream claim is reverified without changing meaning, downstream claims become
clean automatically. If the upstream claim meaning changes, each dependent must
be explicitly reverified.

The lock file is derived state, while `.ctx/claims/*.json` remains the semantic
context registry. Neither the snapshot nor a successful check proves that a
claim is true; they prove that the checked-in evidence and review state have not
silently drifted.

A downgrade from `blocking` to `advisory`, or a change out of the active
lifecycle, remains subject to the last verified policy until that change is
explicitly verified. Deleting a claim while its lock entry remains produces a
`claim_missing` impact under that same policy. An explicit delete removes the
claim file and its lock entry together, so the graph forgets the claim instead
of reporting `claim_missing`.
