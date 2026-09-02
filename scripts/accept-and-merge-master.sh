#!/usr/bin/env zsh

# Optional Ctx acceptance command. Configure the project acceptance field as:
#   pnpm install && pnpm run check && pnpm run typecheck:desktop && pnpm run test:desktop && ./scripts/accept-and-merge-master.sh
#
# The Agent owns committing the task changes. This script only validates the
# two checkouts and merges the already-committed task branch.

set -euo pipefail

worktree="${CTX_WORKTREE:-$PWD}"
branch="${CTX_BRANCH:-$(git -C "$worktree" branch --show-current)}"
feedback_file="${CTX_FEEDBACK_FILE:-}"

feedback() {
  local message="$1"
  print -u2 "Merge acceptance failed: $message"
  if [[ -n "$feedback_file" ]]; then
    {
      print "# Task merge feedback"
      print ""
      print "- Task worktree: $worktree"
      print "- Task branch: $branch"
      print "- Failure: $message"
      print ""
      print "Next action: inspect the task worktree and continue in the main Agent conversation."
    } >| "$feedback_file"
    print -u2 "Feedback written to $feedback_file"
  fi
  exit 1
}

if [[ -z "$branch" || "$branch" == "HEAD" ]]; then
  feedback "Cannot merge a detached or unnamed task branch."
fi

if [[ "$worktree" != /* ]]; then
  worktree="$(cd "$worktree" && pwd -P)"
fi

if [[ "$(git -C "$worktree" branch --show-current)" != "$branch" ]]; then
  feedback "Task branch changed before merge."
fi

if [[ -n "$(git -C "$worktree" status --porcelain)" ]]; then
  feedback "Task worktree is not clean. Ask the Agent to review and commit the remaining changes."
fi

primary="$(git -C "$worktree" worktree list --porcelain | awk '
  $1 == "worktree" { print substr($0, 10); exit }
')"
if [[ -z "$primary" || ! -d "$primary" ]]; then
  feedback "Could not locate the primary checkout."
fi

primary_branch="$(git -C "$primary" branch --show-current)"
if [[ "$primary_branch" != "master" ]]; then
  feedback "Primary checkout must be on master; found ${primary_branch:-detached HEAD}."
fi

if [[ -n "$(git -C "$primary" status --porcelain)" ]]; then
  feedback "Primary checkout is dirty; commit or stash it before accepting delivery."
fi

print "Merging $branch into master"
if ! git -C "$primary" merge --no-ff "$branch"; then
  feedback "Git merge failed, possibly because of conflicts. Resolve the merge in the primary checkout, then rerun acceptance."
fi
print "Accepted and merged into master. Push remains a manual step."
