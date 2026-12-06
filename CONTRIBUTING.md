# Contributing

Thanks for helping improve ctx.

## Development setup

```bash
pnpm install
pnpm run check
pnpm run typecheck:desktop
pnpm run test:desktop
```

Use `pnpm run test:desktop:full` before release-level changes. UI appearance work should be reviewed with the fixtures documented in [`docs/desktop-ui-fixtures.md`](docs/desktop-ui-fixtures.md), not by launching Electron from an agent session.

## Pull requests

- Keep changes scoped and explain the user-visible behavior they change.
- Add or update behavior tests when changing state transitions, permissions, validation, persistence, or protocol contracts.
- Do not add tests that only restate CSS values, layout class names, or static copy.
- Do not commit credentials, local machine paths, private endpoints, logs, screenshots containing personal data, or generated build output.
- Run `pnpm audit --prod --audit-level=moderate` when changing dependencies.
- Update `THIRD_PARTY_NOTICES.md` with `node scripts/generate-third-party-notices.mjs` when production dependencies change.

## Project context

This repository uses `.ctx/` for deterministic project claims. Agents should run the ctx checks described in `AGENTS.md` when their changes affect files watched by accepted claims. Claim verification and delivery acceptance remain human decisions.

## License

By contributing, you agree that your contributions are licensed under the repository's license.
