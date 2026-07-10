# PR #14 Report — Frontend foundation + questionnaire

## What was built

The client went from the untouched Vite scaffold to the product's front door: app shell,
routing, typed API layer, React Query + Zustand, the **"quiet cartography"** design system,
a 3-step trip questionnaire that creates a trip and kicks off the async plan, and a
status-driven trip page with live planning progress — all per `PR-14-PROMPT.md`.

### A. Tooling & theme

- Deps installed **from the repo root** (single lockfile; no nested `client/package-lock.json`):
  react-router 7, @tanstack/react-query 5, zustand 5, react-hook-form 7 + @hookform/resolvers 5,
  tailwindcss 4 + @tailwindcss/vite, lucide-react, Fontsource Inter + Fraunces variable, zod 4;
  dev: vitest 3, jsdom, testing-library (react 16 / user-event 14 / jest-dom 6), msw 2;
  root: eslint-plugin-react-hooks (rules-of-hooks = **error** for `client/**`).
- `client/package.json` gained `"test": "vitest run"` — client tests now run in CI via the
  root `npm run test --workspaces`.
- `client/vite.config.ts`: Tailwind plugin, `/api → localhost:3001` dev proxy (no hardcoded
  origin anywhere), typed Vitest block (jsdom, setup file, css off).
- `client/index.html`: real title, `color-scheme` meta, per-scheme `theme-color`.
- `styles/theme.css`: the exact Tailwind-v4 pattern from the prompt — semantic custom
  properties on `:root`, flipped by `prefers-color-scheme`, mapped through **`@theme inline`**
  so every utility (`bg-surface`, `text-ink-muted`, `stroke-accent`, `shadow-soft`,
  `animate-arc`, `font-display`, …) resolves at usage time. Components contain **zero raw
  color literals** (grep-verified; the `index.html` theme-color metas are the allowed exception).

### B–D. Data plumbing

- `api/http.ts` — one fetch boundary: URLs resolved against `location.origin`, every OK
  response **parsed with the shared Zod schema**, every failure parsed into a typed
  `ApiRequestError` from the shared envelope (generic fallback), 204 handled.
- `api/trips.ts` / `api/plan.ts` — the six endpoint fns typed by `@meridian/shared`.
- `lib/queryClient.ts` — staleTime 30 s; retry never on 4xx, once otherwise.
- `features/planning/usePlanStatus.ts` — the poll: `refetchInterval` returns `pollMs` only
  while `planning`; terminal-transition invalidation lives in a `useEffect` guarded by a
  previous-status ref (no redundant refetch on an already-terminal first load) with
  `exact: true` everywhere (a prefix invalidation of `["trips", id]` would match the poll
  query itself). Poll cadence comes through `PollMsContext` — tests inject ~20 ms and run on
  real timers; no fake-timer/MSW flakiness.
- `features/planning/useStartPlanning.ts` — create → plan → navigate, with the resilience
  rule: **if createTrip succeeds and startPlan fails, still navigate** (the draft trip page
  offers "Start planning"; no stranded trips).
- `store/tripDraft.ts` — the ONLY Zustand store: questionnaire draft + step, persisted to
  sessionStorage under the versioned key `meridian.trip-draft.v1`, `reset()` clears storage
  on successful submit. Server state never enters the store.

### E–G. UI

- **Primitives** (`components/ui/`): Button (variants/sizes, `loading` overlays a spinner
  without layout shift, `aria-busy`), TextField/DateField (label/hint/error wired via
  `aria-describedby` + `aria-invalid`, native date inputs), ChoiceChip + SegmentedControl
  (visually-hidden **real inputs**, `peer-focus-visible` rings, fieldset/legend), Card,
  Skeleton (opacity pulse — allowed under reduced motion), Spinner, StatusBadge, ErrorBanner,
  and **MeridianArc** — the signature motif, used exactly twice (headline flourish; planning
  indicator with a travelling dot, `motion-reduce` fallback = static arc + pulsing endpoint).
- **Wizard**: ONE `useForm` resolved by the shared `createTripRequest`
  (`standardSchemaResolver` — Zod 4 implements Standard Schema; issue *messages*, not codes,
  survive the resolver, so friendly copy maps by message). Per-step `trigger()` gating with
  focus-first-invalid; Back never validates; step headings receive focus on step change
  (previous-step ref — see Review notes); debounced draft mirror (cancelled on submit so a
  pending write can't resurrect a reset draft); step-0 guard enforces the endDate refine
  where the dates live (the shared refine only runs once the whole object parses); submit
  errors jump to the owning step. Step 3 shows the **live summary chip**
  ("Lisbon · Sep 20 – 24 · 5 days · food, art"). Recent trips section under the wizard,
  absent entirely when the list is empty/loading/errored.
- **Trip page**: renders by lifecycle status — planning (arc + rotating cosmetic hints +
  real elapsed timer + local-model expectation line; **no fake progress**), ready (teaser:
  summary + "n days · m stops", disabled "View full itinerary — arrives in PR #15"; warnings
  deliberately not rendered), error ("Planning hit a snag." + `errorDetail` verbatim +
  Try again), draft (Start planning). One persistent polite `role="status"` region announces
  transitions. Loading = skeleton layout; 404/422 = designed not-found card; malformed
  response = designed error state.

## Tests — 18 passing (client), MSW-only, no Docker

`test/`: MSW server (`onUnhandledRequest: "error"` — any real network fails the test),
schema-validated fixtures (`fixtures.test.ts` is the contract firewall), jsdom stubs,
`renderWithProviders` (fresh QueryClient, real route objects in a memory router, pollMs knob).
All 9 required cases are covered across `Wizard.test.tsx` (step-1 validation + focus,
cross-field date error wiring, interests gate with role-verified checkbox, happy path
asserting the exact POST body parses as `createTripRequest` + aria-live announcement +
draft cleared, plan-fails resilience, sessionStorage persistence round-trip),
`TripPage.test.tsx` (poll transition with **request-count-frozen** stop assertion, error +
retry re-POST, malformed-response boundary case, 404 card, keeps-polling case), and
`RecentTrips.test.tsx` (badges; absent when empty).

## Merge gate

- `npm run lint` ✅ · `npm run typecheck` ✅ (shared → server → client)
- `npm run test` — shared 33 ✅, client **18/18** ✅. Server DB-backed suites still require a
  container runtime absent on this machine (unchanged since PR #10; they run in CI). No
  server/shared file was touched.
- `npm run build -w @meridian/client` ✅ — fonts bundle as local woff2 assets (network panel
  promise verified: only `/api/*` + Vite assets).
- **Visual verification (screenshots via headless Chrome against `npm run dev`):** landing
  light + dark + 360 px mobile, wizard steps 2/3 — Fraunces/Inter pairing, accent discipline,
  chip selection, segmented thumb, summary chip all render as designed; zero console errors.

## Review — what was found and fixed

An adversarial multi-agent review workflow was launched but **hit the session usage limit
before producing findings** — so it proved nothing either way. It was compensated with an
inline self-review across the same five dimensions (prompt conformance, a11y, React/state
correctness, design tokens incl. contrast math, test quality) **plus the screenshot pass**,
which caught real bugs the test suite didn't:

1. **StrictMode double-effect focus bug** (screenshot-caught): the "focus heading on step
   change" effect used a mounted flag, so StrictMode's double-run stole focus from the
   autofocused destination field on load — whose blur fired `onTouched` validation and showed
   an error on a pristine form. Fixed with a previous-step ref (no focus unless step actually
   changed). Verified by re-screenshot.
2. **Touch targets**: segmented-control segments were ~36 px tall — raised to `min-h-11`
   (44 px), matching every other control.
3. **Contrast (the promised lightness-only palette adjustment)**: light-mode `--accent`
   darkened `oklch(0.78 → 0.70)` so focus rings and selected-chip borders clear 3:1 against
   white surfaces; hue untouched, dark-mode value unchanged.

## Implementation notes (pitfalls hit — useful for later PRs)

- `RouterProvider` must come from `"react-router"` core, **not** `"react-router/dom"` —
  mixing entries loaded two module copies under Vitest and every `<Link>` crashed on a null
  context.
- vitest's jsdom installs jsdom's `AbortController` while `fetch`/`Request` are undici —
  undici brand-checks signals, and react-router creates a `Request` per navigation. Fixed in
  test setup by swapping in Node's own `AbortController` (`node:util`
  `transferableAbortController`).
- `standardSchemaResolver` carries zod issue **messages** but not issue **codes** — friendly
  error copy must map by message.
- zustand `setState` writes through the `persist` middleware — the persistence test snapshots
  and restores storage around the in-memory reset.

## Out of scope (respected)

No result panels/map/place/chat (PRs #15–#18); no server or shared changes (contracts
frozen); no SSE; no dark-mode toggle (system preference only); no component libraries,
CSS-in-JS, axios, date libraries, or datepickers; no delete/edit UI (`deleteTrip` exists
unused in the API layer per the prompt).

## Status

Staged (uncommitted), exactly the implementation/config/test files: root
`package.json`/`package-lock.json`/`eslint.config.js`, `client/package.json`,
`client/vite.config.ts`, `client/index.html`, and all of `client/src/` (57 files staged).
No `git add -A`; all `PR-*` planning docs (including this report) left untracked.
