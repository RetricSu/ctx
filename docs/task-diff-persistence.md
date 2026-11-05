# Task diff previews after worktree cleanup

The diff ledger retains counts and at most 500 changed paths. Previously, file
previews still read the worktree, so removing it left a usable tree with broken
previews.

Terminal task transitions now capture the existing preview representation for
each ledger file. Automatic, manual and bulk worktree cleanup also capture and
commit previews before removing a task's directory. A failed capture or ledger
write prevents that removal. The acceptance path retains the reviewed baseline
even if its merge command advances the primary checkout.

Previews live in `stateRoot/diff-previews/<task-hash>/<content-hash>.json.gz`.
Only their SHA-256 references enter the ledger; source and images stay out of
`desktop-state.json`. Each preview is independently compressed with fast gzip,
written through a temporary file and atomic rename, and read only when selected.
Identical recaptures reuse blobs within the task. Superseded blobs are pruned
after a successful ledger commit. Task captures are serialized, with at most
four concurrent file readers/compressors. Normal live diff polling does not
capture preview contents.

This preserves previews, rather than backing up the worktree: text keeps the
existing 512,000-byte limit per side, images the 8 MiB preview limit, and binary
files their non-previewable metadata. Renames preserve the original path. The
existing 500-file ledger limit still applies. Storage grows with retained task
previews, not with dependencies or unchanged repository files. Submodule
directories and external symlinks retain metadata only; capture does not read
through them. Git errors in cleanup inspection propagate rather than being
mistaken for an empty diff.

A local storage-only probe on 2026-11-05 used 55 current main-process source
files, with a one-line simulated difference between each original/current side.
The 3,122,794-byte JSON payload became 729,947 bytes of gzip (23.4%). Capture took
34.5 ms, identical recapture 29.8 ms, and 30 single-file reads had a 0.93 ms p95.
These are a local sample, excluding Git extraction, UI work and filesystem block
overhead, rather than an end-to-end cleanup latency guarantee.

Historical ledgers without snapshots can recover committed files using their
recorded base/tip objects only when `dirty` is explicitly false. This path never
reads current primary-checkout content. It requires those Git objects to remain
available; Git garbage collection can remove unreferenced objects. Lost dirty
or untracked content cannot be reconstructed. New snapshots remain independent
of the repository's branches and object retention.

Regression coverage includes all three cleanup entry points, restart, dirty and
untracked content, deletion, rename, images, binary files, large text prefixes,
snapshot failure, compression/deduplication, corruption and legacy recovery.
