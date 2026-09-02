# Desktop UI fixtures

The ctx Desktop renderer can be viewed and iterated on in a plain browser,
without launching Electron and without driving the real app into a specific
state. Use this whenever you change `desktop/renderer/**` visuals and need to
see or show the result.

This is a local, zero-dependency catalog — not Storybook. Open **one component
or one state** at a time. Do not screenshot the whole catalog.

## Run

```bash
pnpm ui:fixtures
# index:        http://localhost:5173/fixtures.html
# one component: http://localhost:5173/fixtures.html#delivery
# one state:     http://localhost:5173/fixtures.html#delivery/check-failed
# chrome-less:   http://localhost:5173/fixtures.html?shot=delivery/check-failed
```

`pnpm ui:fixtures` is a long-running Vite server for **humans in a terminal**.
It never exits. Agents must not start it: ctx Desktop marks Agent shells with
`CTX_DESKTOP_AGENT=1`, and the command then exits immediately instead of
blocking the turn. If the server is already running, open the hash URL; if it
is not, ask the human to start it.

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

## Find the state you care about

The sidebar lists **components**, then their states. Filter with the search
field or press `/`.

- Click a component to stack only that component's states (`#delivery`).
- Click a state to isolate it (`#delivery/check-failed`).
- Typing in the filter shows matching states immediately — component name,
  file (`WorkflowRail.tsx`), or state (`failed`).

Agents should open the hash for the component they touched, not the index.
Each fixture node has `data-fixture="section/id"` (for example
`data-fixture="delivery/check-failed"`). The catalog is also on
`window.__FIXTURES__`.

## Add or change a fixture

Fixtures live in `desktop/renderer/src/fixtures.tsx`. Add a **section** per
component and a **fixture** per state. Deep links are `#section/id`.

Rules:

- Fixture data must satisfy the real types; `pnpm run typecheck:desktop`
  covers `fixtures.tsx`.
- Prefer fixtures for states that are expensive to reach in the real app
  (delivery review variants, failed runs, narrow widths, long output).
- Fixtures complement tests; they do not replace
  `pnpm run test:desktop`.

## Capture screenshots for review

When a change needs visual sign-off in a chat or PR, screenshot **only the
component you changed**:

1. A human starts `pnpm ui:fixtures` in a terminal. Agents do not start it.
2. Load the isolated URL (`#section`, `#section/id`, or `?shot=section/id`)
   in a hidden `BrowserWindow` (`webPreferences: { offscreen: true }`).
3. Use `webContents.capturePage(rect)` per `.fixture` element, or capture
   the window in `?shot=` mode.

No extra dependencies are required; Electron is already in `node_modules`.
Do not commit screenshots.
