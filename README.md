# ctx

Deterministic context graph CLI for codebases.

`ctx` keeps a repo-local registry of important project context: decisions,
constraints, and architecture facts. It does not call an LLM. Humans and agents
can propose or edit context, but the CLI only performs deterministic validation,
graph checks, anchor checks, relevance lookup, and Git-diff impact analysis.

## Quick Start

```bash
pnpm install
pnpm run build
node dist/cli.js check
node dist/cli.js relevant src/core.ts
node dist/cli.js diff HEAD
```

In another repository:

```bash
ctx init
ctx add path/to/claim.json
ctx check
ctx relevant src/auth/session.ts
ctx diff main..HEAD
```

## Claim Format

Accepted claims live in `.ctx/claims/*.json`.

```json
{
  "schema_version": 1,
  "id": "product.deterministic-core",
  "type": "decision",
  "status": "current",
  "claim": "The ctx core must not call an LLM.",
  "why": "Context validity must be reproducible in CI and trusted by both humans and agents.",
  "anchors": [
    {
      "kind": "file",
      "path": "docs/adr/0001-deterministic-core.md"
    }
  ],
  "edges": []
}
```

## First Commands

- `ctx init` creates `.ctx/`.
- `ctx add <claim.json>` copies a claim into `.ctx/claims/`.
- `ctx check` validates claims, anchors, edges, and hard-edge DAG rules.
- `ctx status` summarizes accepted claim statuses.
- `ctx graph --json` prints the claim graph.
- `ctx relevant <path-or-query>` finds claims likely relevant before a code change.
- `ctx diff [range]` reports claims impacted by changed anchored files.

