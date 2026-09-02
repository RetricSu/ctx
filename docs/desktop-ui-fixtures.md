# Desktop UI fixtures

The ctx Desktop renderer can be viewed and iterated on in a plain browser,
without launching Electron and without driving the real app into a specific
state. Use this whenever you change `desktop/renderer/**` visuals and need to
see or show the result.

## Run

```bash
pnpm ui:fixtures
# open http://localhost:5173/fixtures.html
```

The page renders **real components with the real `app.css`** against
hand-built fixture data. Vite HMR applies: edit a component or stylesheet and
the page updates instantly. Browser devtools work (hover states, measuring,
live style edits). Interactions backed by component-local state (abandon
confirm, `<details>` disclosure, run tab switching) are live; interactions
that need the Electron bridge are inert because `window.ctxDesktop` is
absent (components degrade to an idle catalog or no-op callbacks).

`fixtures.html` uses a dedicated Vite config
(`desktop/renderer/vite.fixtures.config.ts`). electron-vite builds never read
it, and the fixtures entry is not part of the packaged app.

## Add or change a fixture

Fixtures live in `desktop/renderer/src/fixtures.tsx`. Each panel is one
`<PanelFixture ... />` with hand-built `TaskRecord` / `DeliveryReview` /
`AgentRun` data. To cover a new state, add a line; to cover a new component,
write a small fixture wrapper like `PanelFixture`.

Rules:

- Fixture data must satisfy the real types; `pnpm run typecheck:desktop`
  covers `fixtures.tsx`.
- Prefer fixtures for states that are expensive to reach in the real app
  (delivery review variants, failed runs, narrow widths, long output).
- Fixtures complement tests; they do not replace
  `pnpm run test:desktop`.

## Capture screenshots for review

When a change needs visual sign-off in a chat or PR, screenshot the fixtures
page with the repo's own Electron binary in offscreen mode:

1. Start `pnpm ui:fixtures`.
2. Load `http://localhost:5173/fixtures.html` in a hidden `BrowserWindow`
   (`webPreferences: { offscreen: true }`).
3. Use `webContents.capturePage(rect)` per `.fixture` element to get one
   image per state.

No extra dependencies are required; Electron is already in `node_modules`.
Do not commit screenshots.
