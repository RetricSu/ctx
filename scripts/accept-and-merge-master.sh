#!/usr/bin/env zsh

# Optional Ctx acceptance command. Configure the project acceptance field as:
#   pnpm install && ./scripts/accept-check-fast.sh && ./scripts/accept-and-merge-master.sh
#
# Run the slower full suite before a release with:
#   pnpm install && ./scripts/pre-release-check.sh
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
      print -r -- "# Task merge feedback"
      print -r -- ""
      print -r -- "- Task worktree: $worktree"
      print -r -- "- Task branch: $branch"
      print -r -- "- Failure: $message"
      print -r -- ""
      print -r -- "Next action: inspect the task worktree and continue in the main Agent conversation."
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
  $1 == "worktree" && !found { found = substr($0, 10) }
  END { if (found) print found }
')"
if [[ -z "$primary" || ! -d "$primary" ]]; then
  feedback "Could not locate the primary checkout."
fi

primary_branch="$(git -C "$primary" branch --show-current)"
if [[ "$primary_branch" != "master" ]]; then
  feedback "Primary checkout must be on master; found ${primary_branch:-detached HEAD}."
fi

if git -C "$primary" rev-parse --verify -q MERGE_HEAD >/dev/null 2>&1; then
  feedback "Primary checkout has an unfinished merge; resolve or abort it before accepting delivery."
fi

if [[ -n "$(git -C "$primary" status --porcelain)" ]]; then
  feedback "Primary checkout is dirty; commit or stash it before accepting delivery."
fi

primary_head="$(git -C "$primary" rev-parse --verify HEAD^{commit})" || feedback "Could not read the primary checkout HEAD."
task_head="$(git -C "$worktree" rev-parse --verify HEAD^{commit})" || feedback "Could not read the task checkout HEAD."

print "Checking whether $branch can merge cleanly into master"
merge_preview=""
if merge_preview="$(git -C "$primary" merge-tree --write-tree --messages "$primary_head" "$task_head" 2>&1)"; then
  :
else
  merge_preview_exit=$?
  if [[ -n "$merge_preview" ]]; then
    print -u2 -- "$merge_preview"
  fi
  if [[ "$merge_preview_exit" -eq 1 ]]; then
    feedback "Merge preview found conflicts; master was not changed. Resolve the conflicts in the task worktree, commit the fix, and rerun acceptance."
  fi
  feedback "Could not preview the merge (git merge-tree exited $merge_preview_exit); master was not changed."
fi

# The preview is tied to these exact commits. Refuse to merge if either side
# moved while the preview was running, so the real merge cannot target a
# different graph than the one we checked.
if [[ "$(git -C "$primary" rev-parse --verify HEAD^{commit})" != "$primary_head" ]]; then
  feedback "Primary checkout changed after the merge preview; master was not changed. Rerun acceptance."
fi
if [[ "$(git -C "$primary" branch --show-current)" != "master" ]]; then
  feedback "Primary checkout branch changed after the merge preview; master was not changed. Rerun acceptance."
fi
if [[ "$(git -C "$worktree" rev-parse --verify HEAD^{commit})" != "$task_head" ]]; then
  feedback "Task branch changed after the merge preview; master was not changed. Rerun acceptance."
fi
if [[ "$(git -C "$worktree" branch --show-current)" != "$branch" ]]; then
  feedback "Task branch changed after the merge preview; master was not changed. Rerun acceptance."
fi
if [[ -n "$(git -C "$primary" status --porcelain)" ]]; then
  feedback "Primary checkout became dirty after the merge preview; master was not changed. Rerun acceptance."
fi
if [[ -n "$(git -C "$worktree" status --porcelain)" ]]; then
  feedback "Task worktree became dirty after the merge preview; master was not changed. Rerun acceptance."
fi

print "Merging $branch into master"
if git -C "$primary" merge --no-ff --no-edit "$task_head"; then
  :
else
  merge_exit=$?
  if git -C "$primary" rev-parse --verify -q MERGE_HEAD >/dev/null 2>&1; then
    if ! git -C "$primary" merge --abort; then
      feedback "Git merge failed and automatic cleanup could not abort it; inspect the primary checkout before retrying."
    fi
    feedback "Git merge failed after a clean preview (exit $merge_exit); the in-progress merge was aborted and master was not changed. Rerun acceptance after fixing the merge or the merge hook."
  fi
  if [[ "$(git -C "$primary" rev-parse --verify HEAD^{commit})" == "$primary_head" ]]; then
    feedback "Git merge failed after a clean preview (exit $merge_exit); master was not changed. Rerun acceptance after fixing the merge or the merge hook."
  fi
  feedback "Git merge failed after a clean preview (exit $merge_exit); master may have changed, so inspect the primary checkout before retrying."
fi
print "Accepted and merged into master. Push remains a manual step."
