#!/usr/bin/env zsh

# Fast checks for the per-task acceptance gate. The two integration suites that
# create real Git repositories and worktrees are reserved for pre-release.

set -euo pipefail

typeset -a fast_tests
fast_tests=()

while IFS= read -r test_file; do
  case "$test_file" in
    desktop/main/project-service.test.ts|desktop/main/run-service.test.ts)
      continue
      ;;
  esac
  fast_tests+=("$test_file")
done < <(find desktop/main desktop/renderer -type f -name '*.test.ts' | sort)

if (( ${#fast_tests[@]} == 0 )); then
  print -u2 "Fast desktop acceptance failed: no desktop test files were found."
  exit 1
fi

print "Running repository checks"
pnpm run check

print "Running desktop typecheck"
pnpm run typecheck:desktop

# Keep the existing build behavior: test:desktop also builds before running.
print "Running fast desktop tests (${#fast_tests[@]} files; project/run integration suites are release-only)"
pnpm run build
pnpm exec tsx --test "${fast_tests[@]}"

print "Fast desktop acceptance checks passed."
