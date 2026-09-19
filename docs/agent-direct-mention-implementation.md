# @Agent direct conversation — implementation spec

Status: approved for implementation (CEO 2026-09-18). Not accepted ctx context.

Depends on current code: `AgentRunLane`, `sendFollowup`, `startSideChat`, `executeAssignSquadMember`, `SquadMemberCard`, `attachToolSession`.

## Product lock (do not reopen)

- `@` = public direct talk on this task. `assign_*` = dispatch work. Side chat = private consult. Do not merge them.
- v1 `@` is always read-only. Writing stays `assign_agent_work`.
- Rename dispatch tools this round. No aliases (models would still pick the old names).
- Main composer has no sticky recipient. After send, it talks to the owner again.
- Owner does not auto-reply to a message that `@`s someone.
- One card per mentioned Agent per task; re-`@` resumes that card.
- Max 3 distinct mentions per message.

## 1. Lane and live sessions

Add `"direct"` to `AgentRunLane`.

`liveKeyFor` today is singleton per `(taskId, lane)` except `member` which keys by runId. **`direct` must key like `member`**: `${taskId}:direct:${runId}` so several read-only directs can run in parallel.

Do not put directs in `activeRun()` (user-facing session stays main → side → member). Directs do not take the main/side session slot. Directs do not block delivery review or side chat. Directs never hold the write lock.

Force every direct run like side chat:

```ts
snapshot: { ...base.snapshot, workspaceMode: "read_only", accessCeiling: "ask" }
effectiveAccessMode: "ask"
```

regardless of the mentioned Agent’s roster workspace mode.

## 2. Mentions on messages

Structured field, not naked text as source of truth.

```ts
interface AgentMention {
  agentId: string;
  name: string;
  runtimeTarget?: RuntimeTarget;
}
```

Omitting `runtimeTarget` uses the mentioned Agent's default. Supplying it is a
conversation target override for that Agent's direct card.

- `TaskFollowupInput.mentions?: AgentMention[]` (user composer / card).
- Followup events: `source` may be `"direct-mention"`; optional `mentions`.
- `TaskFollowupInput.runId?: string` targets a live/ended **direct** run (card follow-up). Omit `runId` for the main composer.

IPC: extend `assertTaskFollowupInput`. Cap 3 unique `agentId`s. Reject owner, archived, missing ids.

Parser for **owner assistant text only** (user composer always sends structured mentions):

- Module: `desktop/shared/mentions.ts` (renderer and main).
- Match `@Name` or `@agent_…` outside fenced/inline code.
- Roster: active Agents, exclude task owner. Exact id, or unique case-insensitive name.
- Ambiguous name: do not spawn; record a status on the owner run.
- Parse once when the owner turn becomes idle (not mid-stream). Dedup against mentions already spawned for that turn.

## 3. Routing

### User message with mentions (main composer)

1. Persist a **sent** followup on the latest main run (`source: "direct-mention"`, `mentions` set). Visible in the parent timeline.
2. **Do not** push it onto the owner’s `pendingFollowups`. Do not start/wake the owner.
3. For each mention, start or resume that Agent’s direct run with the message body.
4. If there is no main run yet, reject: task must have started.

### Direct conversation continuity

Use the same target compatibility and handoff policy as the main conversation
and Manager desk:

- A provider session is reusable when runtime and profile are unchanged. Model
  and reasoning changes apply to the next prompt in that session, as established
  by ADR 0007. A runtime factory may declare a stricter model boundary; do not
  infer one from model names.
- A live or parked compatible direct conversation keeps the same Agent Run and
  card. Rejoin the persisted provider session when the adapter supports it.
- A runtime or profile change waits for the current turn to become idle, asks
  the old session for a handoff brief, then starts a fresh provider session on
  the selected target while retaining the same direct card.
- If the old session cannot produce a brief, use the bounded deterministic event
  transcript. It includes only messages whose latest status is `sent`, dedupes
  append-only follow-up records, and excludes queued or cancelled messages.
- If a compatible provider session can no longer be rejoined, skip a redundant
  summary attempt and seed the fresh session from that deterministic transcript.

### User message without mentions

Existing owner followup path. If any direct runs produced messages since the owner’s last turn, prepend one compact notice to the owner prompt, not a transcript:

```
Since your last turn, the user talked directly with Designer (3 messages). This is not accepted Context; the cards in the timeline are the record.
```

### Card follow-up (`runId` of a direct run)

Send into that direct session (queue if busy; resume if ended, same run id like side-chat resume). Do not notify the owner.

### Owner assistant `@`

After owner idle, parse text, spawn/resume directs. The parent message is the owner’s text; cards hang under it.

## 4. Direct run prompt and tools

`AgentPromptBuilder` for `lane === "direct"`:

- Reply to the human, not the leader.
- Read-only; no ownership, no delivery, no ctx mutation, no assigning others.
- Default context: the `@` message plus the last **8** parent-lane messages, hard-capped at **8000** characters.
- Parent-lane = main user followups + owner assistant text. Exclude side, member, other directs, assignment-result blobs.

`attachToolSession` today skips `side` entirely. For `direct`, attach **only**:

- `read_parent_transcript`

Do not give rename/context-mutation/assign/task/create_agent tools.

### `read_parent_transcript`

- Lanes: `["direct"]`.
- Input: `before?: string` (ISO timestamp; page older), `limit?: number` (default 20, max 40).
- Output: compact `role` + `name` + text lines from **this task’s main lane only**.
- Refuse other tasks, side transcripts, member/direct transcripts.
- Truncate each message reasonably; total cap ~12k like existing `recordedTranscript`.

## 5. Tool rename (no aliases)

| Old | New |
|---|---|
| `assign_squad_member` | `assign_agent_work` |
| `steer_squad_member` | `steer_assignment` |
| `resume_squad_member` | `resume_assignment` |

Update names, descriptions, `pi.promptGuidelines`, prompt-builder contracts, error strings that tell the model which tool to use, and every test `invoke("assign_squad_member")`. Factory function names may follow (`assignAgentWorkTool`, …). Behavior unchanged.

Direct-lane prompts must not mention these tools.

## 6. UI

Reuse, do not invent.

**Composer (`Composer.tsx`)**

- Typing `@` as a token prefix opens `.menu-panel` (same shell as owner picker in `ComposerControls`).
- List active Agents except owner; label read-only. Filter as the query continues.
- Selecting adds a `.chip` in a To-row **inside the existing composer card** (not contenteditable, not a second raised card). Remove the `@query` from the textarea.
- Chip X removes the mention. Submit sends `{ message, mentions }`. After send, chips clear. Main composer recipient is always the owner.

**Timeline (`App.tsx` `renderTimeline`)**

- Top-level bubbles remain owner ↔ user.
- Direct runs render with `SquadMemberCard`, **anchored after the parent `@` followup/text**, not time-sorted into a second waterfall.
- One card per mentioned Agent; extend the card with a follow-up row styled like `.side-chat-composer` (flat, not a raised composer).
- Tones stay `is-working / is-danger / is-success / is-muted`. Header meta: Invited / Working / Needs permission / Returned. If invited by owner, meta `Invited by {owner}`.

**Do not:** drawer, inline bubble stack, group-chat avatar wall, sticky To-state on the main composer, new color tokens.

Add fixtures for: composer `@` menu, To-chips, direct card live, card follow-up row. Use `pnpm ui:shot` if you touch visible UI; do not boot Electron.

## 7. Tests (minimum)

- `mentions.ts`: code-block ignore, unique name, ambiguous name, id match, exclude owner, cap 3.
- `sendFollowup` with mentions: owner not queued; direct run created read-only; re-`@` resumes same run.
- Owner idle parse spawns direct; code-block `@foo` does not.
- `read_parent_transcript` cannot see side/member/other tasks; paging works.
- `selectTools` on `direct` is only `read_parent_transcript`.
- Prompt builder: direct contract present; `assign_agent_work` in leader/solo; absent from side/direct/member.
- Tool rename: old names gone from tool registry and prompts.
- Renderer: mention chips submit structured ids; timeline hangs card under parent.

Run `pnpm run test:desktop` (not full) before handing back.

## Non-goals

Work-via-`@`, parallel writes, replacing side chat, `mention_agent` tool, schema version bump (additive lane/event fields only), nested `@` from a direct run.
