# Desktop UI fixtures

The ctx Desktop renderer can be viewed and iterated on in a plain browser,
without launching Electron and without driving the real app into a specific
state. Use this whenever you change `desktop/renderer/**` visuals and need to
see or show the result.

This is a local, zero-dependency catalog — not Storybook. Open **one component
or one state** at a time. Do not screenshot the whole catalog.

## Run

```bash
pnpm ui:shot delivery/check-failed   # write a PNG, print PNG_PATH, exit
pnpm ui:fixtures:list                # print section/id catalog (no browser)
pnpm ui:fixtures:bg                  # start in the background, print the URL, exit
pnpm ui:fixtures:sync                # stay in the foreground (logs, Ctrl+C stops it)
# index:        http://localhost:5173/fixtures.html
# one component: http://localhost:5173/fixtures.html#delivery
# one state:     http://localhost:5173/fixtures.html#delivery/check-failed
# chrome-less:   http://localhost:5173/fixtures.html?shot=delivery/check-failed
```

Agents: run `pnpm ui:shot <section/id>` (exact id only), then `read` the printed
`PNG_PATH`. Show a human with `show_image` on that path — pasting a path in chat
is not a screenshot. Unknown state: `pnpm ui:fixtures:list` then shot. Do not
launch Electron, `pnpm dev:desktop`, or write a capture script. Do not load
`?shot=` without an exact `section/id`, and do not screenshot the full catalog.

`ui:shot` starts or reuses the fixtures server, waits for
`[data-fixture="section/id"]`, writes a PNG under `.ctx-ui-shots/` (gitignored),
prints `PNG_PATH`, and exits. Failures are bounded and non-zero (missing
`node_modules`, unknown id, port in use by a non-fixtures process, Chrome/CDP
blocked, timeout). It does not retry-spin.

Humans can browse the catalog after `pnpm ui:fixtures:bg`. `ui:fixtures:bg` is
idempotent: if the server is already healthy it prints the existing URL and pid
and exits.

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

Design-language specimens live at `#design-language/tokens` and `#design-language/parts`.
Agents should shot the state they touched, not the index.
Each fixture node has `data-fixture="section/id"` (for example
`data-fixture="delivery/check-failed"`). The catalog is also on
`window.__FIXTURES__`.

## Add or change a fixture

Fixtures live in `desktop/renderer/src/fixtures/sections/<section>.tsx`.
Keep each component or related UI area in its own section file, including its
local mock data and helper components. Add a **fixture** per state. Deep links
are `#section/id`.

Each file exports `export const section: FixtureSection = { ... }`, with the
type imported from `../types.js`. Keep section and fixture IDs as literal strings
so the CLI can list states without launching a browser. Put only data and helpers
used by multiple sections in `fixtures/shared.tsx`.

`fixtures.tsx` contains the gallery, search, routing, and rendering harness. It
discovers section files automatically with Vite's `import.meta.glob`; adding a
section needs no entry-point edit. Existing sections retain the order in
`fixtures/types.ts` (`SECTION_ORDER`); new sections follow in alphabetical ID
order unless explicitly added to that list. The CLI uses the same order.

Rules:

- Fixture data must satisfy the real types; `pnpm run typecheck:desktop`
  covers the gallery and all section modules.
- Prefer fixtures for states that are expensive to reach in the real app
  (delivery review variants, failed runs, narrow widths, long output).
- Fixtures complement tests; they do not replace
  `pnpm run test:desktop`.

## Capture screenshots for review

```bash
pnpm ui:shot delivery/check-failed
# PNG_PATH=/abs/path/to/.ctx-ui-shots/delivery__check-failed.png
```

Do not commit screenshots. Do not use Electron `BrowserWindow` /
`webContents.capturePage` for this.
