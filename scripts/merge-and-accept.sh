#!/usr/bin/env zsh

# Built-in Ctx Desktop acceptance command. The app exposes this file through
# CTX_MERGE_AND_ACCEPT so projects can opt into merging without copying it.

set -euo pipefail

strategy="merge"
case "${1:-}" in
  ""|--merge) strategy="merge" ;;
  --squash) strategy="squash" ;;
  *) print -u2 "Usage: merge-and-accept.sh [--merge|--squash]"; exit 2 ;;
esac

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
      print -r -- "- Strategy: $strategy"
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
if [[ "$primary" == "$worktree" ]]; then
  feedback "The task already uses the primary checkout; there is no separate task branch to merge."
fi

primary_branch="$(git -C "$primary" branch --show-current)"
if [[ -z "$primary_branch" ]]; then
  feedback "Primary checkout is on a detached HEAD."
fi
if [[ "$primary_branch" == "$branch" ]]; then
  feedback "Primary checkout and task worktree are on the same branch."
fi

if git -C "$primary" rev-parse --verify -q MERGE_HEAD >/dev/null 2>&1; then
  feedback "Primary checkout has an unfinished merge; resolve or abort it before accepting delivery."
fi

if [[ -n "$(git -C "$primary" status --porcelain)" ]]; then
  feedback "Primary checkout is dirty; commit or stash it before accepting delivery."
fi

primary_head="$(git -C "$primary" rev-parse --verify HEAD^{commit})" || feedback "Could not read the primary checkout HEAD."
task_head="$(git -C "$worktree" rev-parse --verify HEAD^{commit})" || feedback "Could not read the task checkout HEAD."

print "Checking whether $branch can merge cleanly into $primary_branch"
merge_preview=""
if merge_preview="$(git -C "$primary" merge-tree --write-tree --messages "$primary_head" "$task_head" 2>&1)"; then
  :
else
  merge_preview_exit=$?
  [[ -n "$merge_preview" ]] && print -u2 -- "$merge_preview"
  if [[ "$merge_preview_exit" -eq 1 ]]; then
    feedback "Merge preview found conflicts; $primary_branch was not changed. Resolve the conflicts in the task worktree, commit the fix, and rerun acceptance."
  fi
  feedback "Could not preview the merge (git merge-tree exited $merge_preview_exit); $primary_branch was not changed."
fi

if [[ "$(git -C "$primary" rev-parse --verify HEAD^{commit})" != "$primary_head" ]]; then
  feedback "Primary checkout changed after the merge preview; $primary_branch was not changed by Ctx. Rerun acceptance."
fi
if [[ "$(git -C "$primary" branch --show-current)" != "$primary_branch" ]]; then
  feedback "Primary checkout branch changed after the merge preview; $primary_branch was not changed by Ctx. Rerun acceptance."
fi
if [[ "$(git -C "$worktree" rev-parse --verify HEAD^{commit})" != "$task_head" || "$(git -C "$worktree" branch --show-current)" != "$branch" ]]; then
  feedback "Task branch changed after the merge preview; $primary_branch was not changed. Rerun acceptance."
fi
if [[ -n "$(git -C "$primary" status --porcelain)" || -n "$(git -C "$worktree" status --porcelain)" ]]; then
  feedback "A checkout became dirty after the merge preview; $primary_branch was not changed. Rerun acceptance."
fi

cleanup_failed_merge() {
  if git -C "$primary" rev-parse --verify -q MERGE_HEAD >/dev/null 2>&1; then
    git -C "$primary" merge --abort >/dev/null 2>&1 || return 1
  elif [[ "$(git -C "$primary" rev-parse --verify HEAD^{commit})" == "$primary_head" ]]; then
    git -C "$primary" reset --hard "$primary_head" >/dev/null 2>&1 || return 1
  else
    return 1
  fi
}

if [[ "$strategy" == "squash" ]]; then
  print "Squash merging $branch into $primary_branch"
  if git -C "$primary" merge --squash --no-commit "$task_head" \
    && git -C "$primary" commit -m "Squash merge $branch"; then
    :
  else
    merge_exit=$?
    if cleanup_failed_merge; then
      feedback "Squash merge failed after a clean preview (exit $merge_exit); $primary_branch was restored."
    fi
    feedback "Squash merge failed after a clean preview (exit $merge_exit); inspect the primary checkout before retrying."
  fi
else
  print "Merging $branch into $primary_branch"
  if git -C "$primary" merge --no-ff --no-edit "$task_head"; then
    :
  else
    merge_exit=$?
    if cleanup_failed_merge; then
      feedback "Git merge failed after a clean preview (exit $merge_exit); $primary_branch was restored."
    fi
    feedback "Git merge failed after a clean preview (exit $merge_exit); inspect the primary checkout before retrying."
  fi
fi

print "Accepted and merged into $primary_branch. Push remains a manual step."
