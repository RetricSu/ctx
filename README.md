# ctx

Deterministic context control for codebases.

`ctx` keeps a repo-local graph of important project decisions, constraints, and
architecture facts. The ctx core does not call an LLM. Humans and agents author
claims; the CLI deterministically validates their shape, source anchors,
dependencies, verification state, relevance, and CI policy. The optional
Desktop app can orchestrate external agent runtimes, but those runtimes are not
part of the deterministic ctx core.

The graph is a thin project-knowledge layer, not a replacement for source code
or an exhaustive description of the repository. See
[`docs/product.md`](docs/product.md) for the product boundary.

The proposed path from the CLI to a validated desktop product is documented in
[`docs/mvp-product-plan.md`](docs/mvp-product-plan.md). The plan is explicitly
experimental and is not part of the canonical claim graph yet.

The directional product principles for combining a personal team of long-lived
agents with ctx are recorded in
[`docs/agent-team-product-principles.md`](docs/agent-team-product-principles.md).
They are discussion material rather than accepted project context.

The proposed technical design and bounded implementation milestones are in
[`docs/agent-team-implementation-design.md`](docs/agent-team-implementation-design.md).

How a first-class Agent **squad** (existing Agents + one leader, collaborating
on one task) would extend that roster — including current Agent storage — is in
[`docs/agent-squad-implementation-design.md`](docs/agent-squad-implementation-design.md).
It is design-only and not accepted project context.

The bounded OpenCode-first Desktop v0 is specified in
[`docs/desktop-v0-implementation.md`](docs/desktop-v0-implementation.md). It is
an implementation brief for one repo, one worktree, one task, and one human
delivery decision—not a general multi-agent desktop.

## Project status

Ctx is experimental. The CLI is the deterministic core; the Desktop app is a
macOS-focused v0 that currently expects local development tools such as Git,
pnpm, and supported agent CLIs. OpenCode is intentionally pinned to a known
good version until runtime capability negotiation lands. The package is not
published to npm; build the CLI from this repository.

Security reports and contribution guidelines are in
[`SECURITY.md`](SECURITY.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md). Ctx is
released under the [MIT License](LICENSE). Production dependency licenses are
summarized in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). The
public-release gates are tracked in
[`docs/open-source-release-checklist.md`](docs/open-source-release-checklist.md).

## Privacy and credentials

The Desktop usage panel can read existing local CLI credential files and call
provider-specific usage endpoints, including some private or reverse-engineered
endpoints. Credentials pasted into the UI are stored locally in a `0600` JSON
file; that limits other local users but is not encryption. Review
[`docs/usage-subscription-direct-config.md`](docs/usage-subscription-direct-config.md)
before enabling provider usage features, especially on shared machines.

## Quick Start

```bash
pnpm install
pnpm run build
node dist/cli.js check
node dist/cli.js relevant src/core.ts
node dist/cli.js impact
```

In another repository:

```bash
ctx init
ctx add path/to/claim.json
ctx verify claim-id
ctx check --ci
```

## Claim Format

Accepted claims live in `.ctx/claims/*.json`.

```json
{
  "schema_version": 1,
  "id": "product.deterministic-core",
  "type": "decision",
  "lifecycle": "active",
  "policy": "blocking",
  "claim": "The ctx core must not call an LLM.",
  "why": "Context validity must be reproducible in CI.",
  "anchors": [
    {
      "kind": "file",
      "path": "package.json",
      "watch": "file"
    },
    {
      "kind": "file",
      "path": "src/core.ts",
      "watch": "none"
    }
  ],
  "edges": []
}
```

`lifecycle` is authored state: `active`, `superseded`, or `revoked`.
`clean` and `impacted` are computed health states and are never stored in the
claim. `policy` is either `blocking` or `advisory`.

Anchors support three watch modes:

- `none` provides provenance and navigation without invalidation.
- `file` fingerprints the complete file.
- `lines` fingerprints `line_start` through `line_end`.

Every active blocking claim must have at least one watched anchor.

## Agent Skill

`ctx init` creates `.ctx/agent/SKILL.md`, a repo-local skill that tells coding
agents how to use ctx when they enter the repository. It is intentionally small:
check the graph, read relevant claims before changing files, run impact after
changes, and verify only claims that were reviewed against current evidence.

This file is repo-tracked context. It does not install a global Codex or Claude
Code skill, and it does not modify `AGENTS.md`, `CLAUDE.md`, Cursor rules, or
other agent-specific entry points.

## Verification

`.ctx/lock.json` is a committed, deterministic verification snapshot. It stores
claim hashes, watched-anchor hashes, semantic hashes of hard dependencies, and
the last verified CI policy. A policy downgrade remains blocking until it is
explicitly verified.

```bash
ctx impact
ctx verify product.deterministic-core
ctx check --ci
```

`ctx verify` means the current claim was explicitly reviewed against the current
watched evidence. If only an upstream source changes and its claim is reverified
without semantic changes, dependent claims automatically become clean. If the
upstream claim itself changes meaning, dependents require verification.

## Commands

- `ctx init` creates `.ctx/`, including an empty verification lock and `.ctx/agent/SKILL.md`.
- `ctx add <claim.json>` copies a claim into `.ctx/claims/`.
- `ctx delete <claim-id>` removes a claim file and its lock entry.
- `ctx check` validates the graph and reports unresolved impacts.
- `ctx check --ci` exits 2 when blocking impacts remain; structural errors exit 1.
- `ctx impact` compares the repository with `.ctx/lock.json`.
- `ctx verify <claim-id...>` refreshes deterministic verification snapshots.
- `ctx status` summarizes lifecycle, policy, and computed health.
- `ctx graph --json` prints the claim graph.
- `ctx relevant <path-or-query>` finds active claims relevant before a change.
- `ctx diff [range]` explains which watched anchors intersect a Git diff.

## CI

After installing and building `ctx`, the required check is:

```bash
pnpm run ci
```

The repository's `ci` script builds the CLI, runs the CLI test suite, and then
executes `ctx check --ci`. GitHub CI additionally runs the Desktop typecheck,
Desktop test suite, and Desktop build through `pnpm run check:desktop`. In an
external repository, invoke the installed CLI directly.

## Accept and merge from a task worktree

The Desktop acceptance field runs one shell command in the task worktree. It
supports a command chain or a multiline shell script. Choose **Merge commit**
or **Squash merge** in the project acceptance settings to append Ctx Desktop's
built-in merge action after the project's checks. Projects only need to provide
their own check command, for example:

```bash
pnpm install && ./scripts/accept-check-fast.sh
```

The fast gate runs the repository checks, the desktop typecheck, and the
default `pnpm run test:desktop` suite. It excludes `*.integration.test.ts`
and the existing `project-service.test.ts` / `run-service.test.ts` suites.
Real Git/worktree workflows (Manager, supervisor, Pair, diff ledger, and
workspace inspection) belong to the integration tier; pure workspace parsing
and path validation stay in the fast tier. Name new Git/worktree integration
suites `*.integration.test.ts` so they run in the full gate without slowing
per-task acceptance. Fast tests must use fixture credentials and runtime binaries
rather than discovering those installed on the developer's machine.
The complete desktop suite is available as `pnpm run test:desktop:full`; run
the full release gate before publishing. The existing `pnpm run check:desktop` command also keeps
the full suite and adds the Desktop build:

```bash
pnpm install && ./scripts/pre-release-check.sh
```

The release gate runs the complete `test:desktop:full` suite and does not merge
or push. The Agent must commit the task changes before the acceptance command
runs. The built-in `merge-and-accept.sh` verifies that both checkouts are clean,
uses the branch currently checked out in the primary worktree as its target,
and either merges with `--no-ff` or creates one squash commit. It does not push
or remove the worktree. Before changing the primary checkout, it uses
`git merge-tree --write-tree` to preview the exact two commits and reject
conflicts. A conflict therefore leaves `master` and its working tree
untouched; resolve it in the task worktree, commit the fix, and retry
acceptance. If the real merge fails after a clean preview, the script also
attempts to abort that merge before reporting failure. Any failed check,
dirty checkout, wrong branch, or merge conflict fails acceptance. Review the
merge before pushing. `scripts/accept-and-merge-master.sh` remains as a
compatibility wrapper for the earlier merge-only setup.

## Desktop UI fixtures

To view or iterate on Desktop renderer UI without launching Electron, run
`pnpm ui:shot <section/state>` (writes a PNG and exits) or
`pnpm ui:fixtures:bg` (starts the catalog in the background and exits).
`pnpm ui:fixtures:list` prints fixture ids. See
[docs/desktop-ui-fixtures.md](docs/desktop-ui-fixtures.md).

To create a handoff artifact for a future automatic or manual Agent
follow-up, set `CTX_FEEDBACK_FILE` in the command environment. On a merge
precondition or merge failure, the script writes a short Markdown diagnosis
there and exits non-zero. The current Desktop UI does not automatically send
that file back into the main Agent conversation; paste its contents as a
follow-up, or add that explicit UI action later.

CI enforces resolution, not claim-text churn. An affected claim can remain
unchanged and be reverified, be edited and verified, leave the active
lifecycle, or be deleted. Git remains the review and history mechanism for
claim and lock-file changes.
