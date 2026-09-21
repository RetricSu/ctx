# Pair / Sidecar — implementation spec

Status: approved for implementation (CEO 2026-09-19). Not accepted ctx context.

Depends on current code: `AgentRunLane`, `startSideChat`, `liveKeyFor`, `attachToolSession`, `SquadMemberCard`, `WorkflowRail` Actions, `TaskThread` `cardRuns`, `read_parent_transcript`.

## Product lock (do not reopen)

Four collaboration channels stay distinct:

| Channel | Speaks to | Main Agent sees |
|---|---|---|
| `@` / `direct` | Human | Compact notice next turn, not the transcript |
| `side` | Human (private) | Only what the human explicitly sends |
| `member` | Leader (assignment) | Artifact, not a conversation |
| **`pair`** | **Main Agent** | **One compact question at a safe turn boundary** |

- Pair is a **new mode**. Do not reuse `@`, side chat, or member routing.
- v1: **one Pair per task**. Read-only observer. Main Agent remains the only writer and conversational owner.
- Human delivery / ctx authority unchanged. Pair content is never accepted Context.
- D1=A: inviting Pair **authorizes auto-questions**. At a safe boundary after a **work** turn, deliver at most one compact question and **wake the main Agent once** to answer. After that answer, Pair must **not** ask again until the next real work turn (user followup or main Agent continuing its own work). No streaming interrupt. No infinite pair↔main loop.
- D2=A: **UI** — Pair Q and the main Agent’s **verbal** answer render only in the Pair card, not as owner↔user bubbles. **Context** — that Q and the main Agent’s answer **are in the main session**, so later work can be corrected. During the pair-answer turn the main Agent keeps its normal tools (including writes, subject to access mode). File/tool activity still shows on the main timeline.
- Entry: Agent controls → Actions → **Pair**. Not `@`, not composer toolbar, not a drawer.
- Pair does **not** occupy the main/side session slot, does **not** hold the write lock, does **not** block delivery review.
- v1: no card whisper composer. Human talks through the main composer (both hear). Optional one-line opening at invite only.
- Pair may coexist with side chat and with `@` of *other* Agents. `@` of the current Pair Agent: reject with “already watching”; do not spawn a direct run.
- Owner change or worktree fingerprint change: dock Pair; drop undelivered questions.
- Task not started: Pair entry disabled.

## Non-goals (v1)

Parallel writes, multiple Pair agents, streaming interrupt, per-question human approval, card follow-up / whisper, group chat, replacing side chat, `mention_agent` tool, schema version bump (additive lane/source/tool fields only), Pair reading side/member/direct transcripts, Pair ctx mutation, Pair accepting delivery.

---

## 1. Lane and live sessions

Add `"pair"` to `AgentRunLane`. Persist in `desktop-state-store` lane allow-list.

`liveKeyFor`: key pair **like member/direct**: `${taskId}:pair:${runId}`.

Do **not** put pair in `activeRun()` / user-facing session (main → side → member). Pair never holds the write lock. `workflow-service` occupancy / delivery-blocking must treat `pair` like `direct` (ignore).

Force every pair run like side/direct:

```ts
snapshot: { ...base.snapshot, workspaceMode: "read_only", accessCeiling: "ask" }
effectiveAccessMode: "ask"
workspaceMode at service.start: "read_only"
```

regardless of the roster Agent’s workspace mode.

v1 invariant: at most one live pair per task. Starting a second Pair errors. Re-inviting the same Agent resumes that pair run (same run id), like re-`@`.

## 2. IPC

Mirror `startSideChat` as little as possible.

```ts
interface StartPairWatchInput {
  taskId: string;
  agentId: string;
  message?: string;           // optional opening; may be empty
  runtimeOverride?: RuntimeTarget;
}
```

- `DESKTOP_IPC.startPairWatch`
- Renderer: Actions form calls `api.startPairWatch`
- Assert: task has started (a main run exists); agent exists, active, not owner, not archived; no other live pair on the task.
- **Do not** wait for main idle. **Do not** `completeAndReleaseActive` the main session. Pair starts in parallel.
- Optional opening is recorded on the pair run as a followup (source `"initial"` / `"followup"`). If empty, start the pair with a short system-side seed (not a user bubble on main): it is now watching; wait for the next work-turn digest.

Stop/End: existing `stopRun(runId)`. Card button label **End pairing**. Parked pair may be resumed by `startPairWatch` on the same agent (reattach same run if fingerprint still matches; else mark stale and require a new watch).

No new Pause field in v1. End + Resume covers it.

## 3. Pair tools and prompt

`attachToolSession` for `lane === "pair"`: **only**

- `read_parent_transcript` (extend `policy.lanes` to `["direct", "pair"]`; prompt guidelines: pair uses it for older **main** messages)
- `ask_main_agent` (**new**, `lanes: ["pair"]` only)

No rename / context-mutation / assign / task / create_agent / show_image tools.

### `ask_main_agent`

```ts
{ question: string }  // required, trim, cap ~800 chars
```

- Reject empty / over-cap.
- Rate limit **per task**: at most **one delivered question per main work turn**; at most **3 undelivered** in queue. Further calls return a short error (`already asked this turn` / `queue full`).
- Records the question on the **pair** run (tool result + enough payload for the card nail).
- Does **not** itself wake the main Agent. Delivery happens in the boundary hook (§4).
- Nothing about this call is accepted Context.

### Pair prompt (`AgentPromptBuilder`, `lane === "pair"`)

- You are a read-only navigator sitting with the main Agent (driver). Speak to the **main Agent**, not the human.
- Watch the main-lane digest you are given. Ask **at most one** sharp question via `ask_main_agent` when you see a bad assumption, a missed risk, or a cheaper path. If nothing is worth asking, do not call the tool.
- Never interrupt; you only run at turn boundaries. Do not loop: after the main Agent answers you, wait for new work.
- Read-only: no ownership, no delivery, no ctx mutation, no assigning others.
- Visible scope: main-lane user messages + owner text + bounded tool titles. Never side / member / other pair / other direct / other tasks.
- Default prompt carries the opening (if any) plus a short main-lane excerpt (same budget as direct: last **8** parent-lane messages, **8000** chars). Use `read_parent_transcript` for older main messages.

Main-lane owner prompt: when a pair-question followup is injected, label it clearly as **advisory from Pair ({name})**, not a user order. The owner may revise the work if they agree, or explain disagreement. They must not accept/verify ctx because Pair asked.

## 4. Turn-boundary protocol (the product)

Track on the task (in-memory on services is fine if you can recover from events; persist queue on the pair run events so restart is safe):

- `lastMainTurnKind`: `"work"` | `"pair-answer"`
- undelivered questions queued from `ask_main_agent`

**Work turn** = main run turn started by user followup / initial / squad-assignment — **not** `source: "pair-question"`.

When the **main** run becomes **idle** (not `needs_permission` / `needs_input` / `checking`):

1. If the turn just finished was **pair-answer** → **stop**. Do not wake Pair. Do not deliver another question. Set the loop latch.
2. If task is **accepted** or **abandoned** → dock Pair, drop queue. Do **not** dock on `delivery_review`: that is the normal idle-after-work resting state, and docking there would kill Pair after every turn.
3. Else this was a **work** turn:
   1. Wake Pair with a compact digest of that turn (owner text + tool titles, hard-capped). Pair is idle or parked-resumable; queue this digest as a pair followup if Pair is busy.
   2. When Pair becomes idle: if `ask_main_agent` recorded a question for this turn, **deliver** it as a main-run followup `source: "pair-question"` (not a user bubble) and wake main. Cap 1. If Pair called nothing, do nothing.
4. If main is `needs_permission` / `needs_input` → hold undelivered questions; do not wake main.

**Do not** deliver a pair-question while main is streaming.

Pair started mid-flight: it waits for the **next** main idle-after-work. No full transcript replay. Card meta: watching from this moment.

Owner change: stop pair, do not migrate the queue to the new owner.

## 5. Events and main-timeline filtering

Additive followup source:

```ts
source?: "initial" | "followup" | "squad-assignment" | "direct-mention" | "pair-question"
```

- Persist `source: "pair-question"` on the main-run followup that wakes the owner. **Renderer: do not draw this as a user bubble.**
- Assistant **text** events on the main run after that followup, until the next non-pair followup or idle, are the **pair-answer**. **Renderer: do not draw them as owner bubbles.** They **are** in the owner session (runtime conversation) so the model remembers.
- **Tool / permission / question / image** events in that window **still render** on the main timeline (the human must see work and prompts).
- Optional one-line `status` on main (“Responding to Pair ({name})”) is allowed; no extra chat bubble.

Pair card nails (derive in renderer; do not invent a new card component):

- Question = pair-run `ask_main_agent` payload (one line + expand).
- Answer = corresponding pair-answer text from the main run (muted excerpt on the nail; full text when the card is open).
- States: Asked / Answered / Held (main blocked on permission) / Dropped (docked before delivery).

## 6. UI

Reuse, do not invent. Tokens unchanged. No drawer, no banner, no second waterfall, no sticky composer recipient, no new color tokens.

**Actions (`WorkflowRail.tsx`)**

- Third `agent-action` row, `Eye` icon, **Pair**.
- Copy: title `Pair`; small `Watch the main Agent and raise bounded questions. Read-only.`
- Form: reuse `agent-action-form` + `agent-control-target-picker`. **No runtime picker in v1** (task/agent default). Opening textarea optional, placeholder `Anything they should watch for? (optional)`. Submit `Start watching`.
- Enable whenever the task has started and another active Agent exists. **Do not** disable because main is running. Disable if a live pair already exists (show the existing card instead) or task has not started.

**Timeline (`TaskThread.tsx`)**

- Include pair runs in `cardRuns` (same `insertDueMembers` / startedAt anchoring as member/direct).
- `SquadMemberCard` pair branch. **No** `DirectFollowupRow`.
- Header meta + `status-dot` tones (`is-working` / `is-danger` / `is-muted`):

  | State | tone | meta |
  |---|---|---|
  | Live, no open question | working | Watching |
  | Pair thinking / question queued | working | Watching |
  | Main answering Pair | working | Discussing with {owner} |
  | Permission/question on the pair-answer turn | danger | Needs you |
  | Stopped / stale / ended | muted | Docked |

- Closed card: if there is an unread answered/asked nail, reuse `.squad-member-card-alert` (`New question — open to read.`).
- Body: nail list; **End pairing** uses existing Stop (`button-quiet is-danger`).
- Boundary copy in the open card (once): `Read-only observer; talks to the Main Agent, not to you.`

**Do not:** pair banner, hover actions, composer chips, Send-to-main, “Returned to leader”.

Fixtures: composer-adjacent Actions Pair form; pair card watching; pair card with a nail Asked/Answered; discussing. `pnpm ui:shot` if you touch visible UI; do not boot Electron.

## 7. Tests (minimum)

- Lane `"pair"` accepted by state store; unknown lanes still rejected.
- `startPairWatch`: read_only+ask; parallel with live main (does not release main); rejects owner / archived / second live pair / unstarted task.
- `liveKeyFor` pair is per-run; pair is not `activeRun()`; pair does not block delivery.
- `selectTools` on pair is only `read_parent_transcript` + `ask_main_agent`.
- `ask_main_agent` cap 1 per work turn, queue 3, pair-only lane.
- Idle-after-**work** wakes pair; idle-after-**pair-answer** does not (no loop).
- Delivered pair-question is main followup `source: "pair-question"`; owner is woken; text of that turn is hidden from main bubbles in the renderer; tools are not.
- `@` current Pair Agent does not spawn direct.
- Prompt builder: pair contract present; assign/ctx tools absent from pair; pair-question labeled advisory on owner prompt.
- Renderer: Actions Pair row; card anchored; no follow-up row; nails render.

Run `pnpm run test:desktop` (not full) before handing back. If UI changed, `pnpm ui:shot` for the new fixtures.

## 8. Implementation order

1. Types / IPC / state-store lane + startPairWatch (no auto-ask yet) + card/entry so a Pair can sit in Watching.
2. Pair tools + prompt + boundary hook + main filtering (the product).
3. Renderer nails / discussing meta / fixtures / tests.

Do not refactor unrelated side/direct/member paths. Follow existing names (`executeAssignSquadMember` stays; do not rename). Commit in repo style when the fast desktop suite is green (`feat(desktop): add pair sidecar lane`).
