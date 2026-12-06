#!/usr/bin/env zsh

# Full checks for the release gate. This script does not merge or push.

set -euo pipefail

print "Running full pre-release checks"
pnpm run check
pnpm run typecheck:desktop
pnpm run test:desktop:full
pnpm run build:desktop
print "Full pre-release checks passed."
