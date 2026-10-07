#!/usr/bin/env zsh

# Fast checks for the per-task acceptance gate. The test:desktop package script
# reserves real Git/worktree integration suites for pre-release.

set -euo pipefail

print "Running repository checks"
pnpm run check

print "Running desktop typecheck"
pnpm run typecheck:desktop

print "Running fast desktop tests (real Git/worktree integration suites are release-only)"
pnpm run test:desktop

print "Fast desktop acceptance checks passed."
