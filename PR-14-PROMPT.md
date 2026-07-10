# Coding-agent task — PR #14: Frontend foundation + questionnaire

## Role & mission

You are implementing **PR #14** of **Meridian** — a self-hosted PERN
(PostgreSQL+PostGIS · Express · React · Node) personal travel guide driven by a **local
Ollama LLM** (no paid APIs, no external SaaS). Monorepo: `@meridian/shared` (Zod contracts),
`@meridian/server` (Express API), `@meridian/client` (React 19 + Vite 7 + TS).

PRs #1–#13 are merged; the backend is feature-complete for this PR. The client is still the
untouched Vite scaffold (`App.tsx` renders a heading).

**Your job:** build the frontend foundation — app shell, routing, typed API layer, React
Query + Zustand — and the product's front door: a **multi-step trip questionnaire** that
creates a trip, kicks off the async plan, and shows **live planning progress** until the trip
is `ready` or `error`.

**This PR is the flagship UI moment of the project.** It sets the design language every later
screen inherits (result panels #15, map #16, place cards #17, chat #18). Treat it as a design
deliverable as much as an engineering one: you are a senior product engineer with strong
design judgment, and the bar is "someone screenshots this and asks what app it is" — not
"developer default". The full design brief is below; the merge gate enforces it.

## Backend contract (frozen — consume, never modify)

| Endpoint | Response | Notes |
| --- | --- | --- |
| `POST /api/trips` | **201 `Trip`** | body validated against shared `createTripRequest` |
| `GET /api/trips?limit&cursor` | **200 `TripList`** | `{ items, nextCursor? }` |
| `GET /api/trips/:id` | **200 `Trip`** \| 404 | `trip.itinerary` is `FinalItinerary \| null` |
| `DELETE /api/trips/:id` | **204** \| 404 | (no UI this PR) |
| `POST /api/trips/:id/plan` | **202 `PlanStatus`** \| 404 | enqueues the async job, returns immediately |
| `GET /api/trips/:id/plan/status` | **200 `PlanStatus`** \| 404 | the poll; source of truth after the 202 |

- Trip lifecycle: `draft → planning → ready | error`. `PlanStatus = { id, status, errorDetail }`.
- A failed plan is **not** an HTTP error: the POST still 202s; failure appears as
  `status:"error"` + `errorDetail` on the poll. Only unknown trip / invalid id are HTTP errors.
- Every error body is the envelope `{ error: { code, message, requestId? } }` (shared `apiError`).
- Server dates are strict `YYYY-MM-DD` (`z.iso.date()`); native `<input type="date">` emits
  exactly that.
- Day counts are **inclusive** (Sep 20 → Sep 24 = 5 days) — match the server's arithmetic
  when you display "n days".

## Study these first (match their conventions exactly)

- `packages/shared/src/trip.schema.ts` — `createTripRequest` (destination 2–120 chars, ISO
  dates, `endDate >= startDate` refine on path `["endDate"]`), `preferences` (travelStyle /
  interests / pace / budget / group / mobility enums), `trip`, `tripStatus`, `planStatus`,
  `tripList`. **These are your form resolver and response validators — import them; never
  re-declare their shapes.**
- `packages/shared/src/itinerary.schema.ts` — `finalItinerary`: `{ summary, days: [{ dayNumber,
  theme, stops: FinalStop[], route }], warnings }`. This PR needs only `summary` + counts.
- `packages/shared/src/common.schema.ts` — `apiError`, `paginationQuery`.
- `server/src/routes/trips.routes.ts` + `server/src/routes/planning.routes.ts` — the exact
  status codes above.
- `client/src/main.tsx`, `client/vite.config.ts`, `client/tsconfig.json`, `client/index.html`
  — the scaffold you extend (note: relative imports keep their `.tsx` extension —
  `allowImportingTsExtensions` is on).
- `eslint.config.js` (repo root) — flat config; you extend it, never replace it.
- `server/src/routes/trips.routes.test.ts` — the repo's test voice: explicit vitest imports
  (no globals), fixtures validated against shared schemas.

## Conventions (non-negotiable)

- **Strict TypeScript everywhere.** No `any`, no `as` escape hatches (narrow properly), no
  `@ts-expect-error`. `npm run lint` and `npm run typecheck` clean from the repo root.
- **Validate at the boundary:** every API response is parsed with the shared Zod schema
  before it enters the app. A malformed response is an error state, never a silently-wrong
  render.
- **Server state lives in React Query; client state lives in Zustand.** Never copy query data
  into a store. The store holds exactly one thing: the questionnaire draft (answers + step).
- **Semantic HTML first.** Real `<button>`, `<label>`, `<fieldset>`/`<legend>`,
  `<input type="radio|checkbox|date">`. Chips and segmented controls are *styled inputs*,
  never `div onClick`.
- **No external network at runtime or in tests.** Fonts are self-hosted npm packages
  (Fontsource); tests run entirely against MSW. The product promise is "runs on your
  hardware" — the client must not phone home.
- ESM, small focused modules, comments that explain *why* — match the server's code voice.

---

## Stack additions (pin majors; do not substitute)

Runtime deps (client workspace):

| Package | Why |
| --- | --- |
| `react-router` ^7 | Routing — note v7 package name is `react-router` (not `-dom`); data router: `createBrowserRouter` + `RouterProvider`. |
| `@tanstack/react-query` ^5 | Server state, mutations, the status poll (`refetchInterval`). |
| `zustand` ^5 | Questionnaire draft store (with `persist` → `sessionStorage`). |
| `react-hook-form` ^7 + `@hookform/resolvers` ^5 | The wizard form, resolved by the **shared** `createTripRequest` schema. |
| `tailwindcss` ^4 + `@tailwindcss/vite` ^4 | Styling via design tokens (CSS-first config; **no** `tailwind.config.js`). |
| `lucide-react` (latest) | Icons — consistent stroke icons; never emoji, never ad-hoc SVG soup. |
| `@fontsource-variable/inter` ^5, `@fontsource-variable/fraunces` ^5 | Self-hosted type: Inter for UI, Fraunces for display. |

Dev deps (client workspace): `vitest` ^3, `jsdom`, `@testing-library/react` ^16,
`@testing-library/user-event` ^14, `@testing-library/jest-dom` ^6, `msw` ^2.

Root dev dep: `eslint-plugin-react-hooks` ^5, registered in the root flat config **scoped to
the client**:

```js
// eslint.config.js — add after the existing blocks, before `prettier`
import reactHooks from "eslint-plugin-react-hooks";
// ...
{
  files: ["client/**/*.{ts,tsx}"],
  plugins: { "react-hooks": reactHooks },
  rules: reactHooks.configs.recommended.rules,
},
```

### Wiring chores (easy to forget — all required)

1. **Install from the repo root** (`npm install <pkg> -w @meridian/client`) so the single
   **root `package-lock.json`** updates. Never run npm inside `client/` in a way that creates
   `client/package-lock.json` — CI runs `npm ci` against the root lockfile and a nested one
   breaks the build.
2. `client/package.json`: add `"test": "vitest run"`. The root `npm run test` uses
   `--workspaces --if-present` — without this script, client tests silently never run in CI.
3. `client/vite.config.ts`: switch to `import { defineConfig } from "vitest/config"` (typed
   `test` block), add the Tailwind plugin, a dev proxy `"/api" → "http://localhost:3001"`
   (client code always fetches relative `/api/...`; no hardcoded origin), and the Vitest
   block: `environment: "jsdom"`, `setupFiles: ["./src/test/setup.ts"]`, `css: false`.
4. `client/index.html`: real `<title>` ("Meridian — plan your next trip"),
   `<meta name="color-scheme" content="light dark">`, `theme-color` metas for both schemes.
5. `@meridian/shared` resolves to its **built `dist/`** (see its `exports`). Run
   `npm run build -w @meridian/shared` once before `npm run dev` or client tests if `dist/`
   is missing (root `typecheck` already builds it first). Do not import shared source paths.

---

## Design brief (the heart of this PR)

### Identity — "quiet cartography"

Meridian's look: **editorial, calm, precise, with one warm note**. Think a beautifully set
travel journal crossed with an instrument panel — *not* a SaaS dashboard, *not* a neon
gradient landing page. Ingredients: warm paper / midnight surfaces, ink-blue primaries, a
single horizon-amber accent, Fraunces display headings over Inter body, generous whitespace,
hairline borders.

**Signature motif — the meridian arc.** A thin SVG arc (a stylized meridian line) is the
product's visual fingerprint. It appears exactly twice: as a subtle underline flourish beneath
the landing headline, and as the **planning animation** (a dot travelling the arc). Draw it
once as a small reusable component (`components/MeridianArc.tsx`, pure SVG + CSS
`stroke-dashoffset`). Do not scatter it anywhere else — a motif works by restraint.

### Principles (the merge gate references these by number)

1. **Hierarchy from space and type, not boxes.** Generous whitespace, a real type scale, at
   most one card border level deep. No box-in-box-in-box.
2. **One accent, spent carefully.** Horizon amber marks *selection and progress* only.
   Primary actions are deep ink-blue. If everything glows, nothing does.
3. **Motion is feedback, not decoration.** 150–250 ms ease-out on hover/press/step
   transitions; exactly one ambient animation (the planning arc). Everything honors
   `prefers-reduced-motion` (collapse to opacity/static variants).
4. **Every async surface ships designed loading, empty, and error states.** A blank flash or
   a raw error string is a defect.
5. **Honest progress.** The backend exposes a coarse `planning` status — so **no fake
   percentage bars**. Indeterminate arc + rotating hint copy + real elapsed time. Never
   invent precision the system doesn't have.
6. **Keyboard-first.** The entire questionnaire is completable with keyboard only, with a
   visible focus ring (`:focus-visible`, 2 px accent outline + offset) on every control.
7. **Copy is design.** Warm, concise, specific microcopy (Voice below). No lorem ipsum, no
   "Submit", no "An error occurred".
8. **Mobile is not an afterthought.** Fluid from 360 px; wizard column `max-width: 40rem`
   centered; touch targets ≥ 44 px; no horizontal scroll ever.

### Design tokens — `client/src/styles/theme.css` (exact Tailwind v4 pattern)

Tailwind v4 is CSS-first. **Get the mechanics right** — this is the most common place to go
wrong:

- A bare `@theme { --surface: … }` does **not** create `bg-surface`. Utilities come from
  *namespaced* theme variables: `--color-surface` → `bg-surface`/`text-surface`,
  `--font-display` → `font-display`, `--radius-card` → `rounded-card`.
- To flip themes via media query, define **plain CSS custom properties** on `:root` (light)
  and override them in `@media (prefers-color-scheme: dark)`, then map them into Tailwind
  with **`@theme inline`** so utilities emit `var(--…)` and resolve at usage time:

```css
@import "tailwindcss";

:root {
  --bg: oklch(0.98 0.005 90);          /* warm paper */
  --surface: oklch(1 0 0);
  --surface-sunken: oklch(0.955 0.007 90);
  --edge: oklch(0.9 0.01 90);
  --ink: oklch(0.25 0.03 262);
  --ink-muted: oklch(0.51 0.02 262);
  --brand: oklch(0.36 0.07 262);       /* deep meridian blue */
  --accent: oklch(0.78 0.13 75);       /* horizon amber */
  --accent-soft: oklch(0.95 0.04 85);
  --danger: oklch(0.55 0.19 25);
  --success: oklch(0.55 0.12 155);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: oklch(0.17 0.02 262);        /* midnight */
    --surface: oklch(0.21 0.02 262);
    --surface-sunken: oklch(0.145 0.02 262);
    --edge: oklch(0.32 0.02 262);
    --ink: oklch(0.93 0.01 90);
    --ink-muted: oklch(0.7 0.015 262);
    --brand: oklch(0.72 0.1 262);
    --accent: oklch(0.8 0.12 75);
    --accent-soft: oklch(0.28 0.04 80);
    --danger: oklch(0.7 0.17 25);
    --success: oklch(0.7 0.12 155);
  }
}

@theme inline {
  --color-bg: var(--bg);
  --color-surface: var(--surface);
  --color-surface-sunken: var(--surface-sunken);
  --color-edge: var(--edge);
  --color-ink: var(--ink);
  --color-ink-muted: var(--ink-muted);
  --color-brand: var(--brand);
  --color-accent: var(--accent);
  --color-accent-soft: var(--accent-soft);
  --color-danger: var(--danger);
  --color-success: var(--success);
  --font-sans: "Inter Variable", ui-sans-serif, system-ui, sans-serif;
  --font-display: "Fraunces Variable", Georgia, serif;
  --ease-out-custom: cubic-bezier(0.2, 0, 0, 1);
}
```

Components use **only semantic utilities** (`bg-surface`, `text-ink-muted`, `border-edge`,
`bg-brand`, …) — never a raw hex/oklch literal in a component file. System color-scheme
preference only this PR (no toggle — later polish).

Non-color decisions: radii 8/12/16 px + full; 4 px spacing grid; one soft two-layer shadow
(`0 1px 2px oklch(0 0 0 / .05), 0 4px 12px oklch(0 0 0 / .06)`) — dark mode separates by
surface contrast, not shadows; durations 150/250/400 ms.

**Contrast is a hard gate:** body text ≥ 4.5:1, large display text and meaningful borders
≥ 3:1, in *both* schemes. The palette above is a starting point — verify, adjust **lightness
only** (keep hues), and note any adjustment in your report.

### Type

- **Display** (`font-display`): Fraunces Variable — the wordmark, page titles, step headings.
  Its warmth is the "travel" note in an otherwise cool, precise UI.
- **UI/body** (`font-sans`): Inter Variable, `font-feature-settings: "cv11"`; scale
  `12/14/16(base)/18/22/28/36 px` as rem; line-height 1.5 body, 1.2 headings.
- Import both in `main.tsx` via Fontsource (`import "@fontsource-variable/inter";
  import "@fontsource-variable/fraunces";`) — zero external font requests.

### Component primitives — `client/src/components/ui/`

Small, typed, reused by every later PR. Each accepts `className` pass-through; variants via a
tiny local `cx` helper (no CVA dependency at this size):

- `Button` — variants `primary | secondary | ghost | danger`; sizes `md | lg`; a `loading`
  prop renders an inline spinner, sets `aria-busy`, disables — and **never shifts layout**
  (reserve the spinner's space). Subtle press micro-interaction (scale 0.98, 150 ms).
- `TextField`, `DateField` — label above, optional hint below, error line wired via
  `aria-describedby` + `aria-invalid`; native `<input type="date">` (no datepicker dep).
- `ChoiceChip` — a visually-hidden real `<input type="checkbox"|"radio">` + styled label
  (lucide icon + text); selected = `accent-soft` fill + `accent` border + ink text; focus
  ring driven by `:focus-visible` on the hidden input; check-in transition 150 ms.
- `SegmentedControl` — a `<fieldset>` radiogroup rendered as one connected bar; the active
  thumb slides (transform 150 ms; reduced-motion: instant).
- `Card`, `Skeleton` (shimmer honoring reduced-motion), `Spinner`,
  `StatusBadge` (`draft|planning|ready|error` → neutral / accent-pulse / success / danger),
  `ErrorBanner` (icon + human message + optional `requestId` small print + optional retry).
- `MeridianArc` — the motif (above).

### Voice (use these; extend in kind)

- Landing hero: display-size **"Where to next?"** over the arc flourish — subline: "Answer a
  few questions. Meridian plans the rest — entirely on your own hardware."
- Steps: "Where & when" → "What do you love?" → "How do you travel?"
- Option flavor lines (one per option, this register): Relaxed — "Mornings are for coffee."
  Packed — "See everything, sleep later." Shoestring — "Great days, small bills."
- Submit: **"Plan my trip"**.
- Planning page (the product's emotional peak — a local LLM takes a minute or more; this wait
  must feel *alive*, not broken): the arc animation; rotating hints ~4 s — "Finding places
  worth your time…", "Checking the weather outlook…", "Asking your local model to shape the
  days…", "Drawing the routes…" (cosmetic rotation — do **not** tie to real stages, per
  Principle 5); a real elapsed timer (`0:42`); and the expectation line: "This runs a local
  language model — first plans can take a minute or two."
- Error: "Planning hit a snag." + `errorDetail` verbatim in a sunken monospace block +
  **"Try again"**. Developer-honest detail, kind framing.
- 404: "This path isn't on the map." + link home. Root error boundary: "Something broke on
  our side." + Reload.

---

## Target file tree (client/src after this PR)

```
client/src/
  main.tsx                      # fonts → theme.css → StrictMode(App)
  App.tsx                       # QueryClientProvider + ErrorBoundary + RouterProvider
  routes.tsx                    # createBrowserRouter: / , /trips/:id , *
  styles/theme.css
  api/http.ts                   # request<T>(path, schema, init?) + ApiRequestError
  api/trips.ts                  # createTrip / getTrip / listTrips / deleteTrip
  api/plan.ts                   # startPlan / getPlanStatus
  lib/queryClient.ts
  lib/cx.ts
  lib/dates.ts                  # Intl.DateTimeFormat range + inclusive dayCount
  store/tripDraft.ts            # zustand + persist(sessionStorage)
  components/AppShell.tsx
  components/MeridianArc.tsx
  components/ui/{Button,TextField,DateField,ChoiceChip,SegmentedControl,
                 Card,Skeleton,Spinner,StatusBadge,ErrorBanner}.tsx
  pages/NewTripPage.tsx
  pages/TripPage.tsx
  pages/NotFoundPage.tsx
  features/questionnaire/{Wizard,StepWhereWhen,StepInterests,StepTravelStyle,Stepper}.tsx
  features/questionnaire/steps.ts        # per-step field lists for trigger()
  features/planning/{PlanningProgress,ReadyTeaser,PlanError}.tsx
  features/planning/usePlanStatus.ts
  features/planning/useStartPlanning.ts
  features/trips/useTrip.ts / useTrips.ts / RecentTrips.tsx
  test/setup.ts  test/msw/handlers.ts  test/fixtures.ts  test/renderWithProviders.tsx
  *.test.tsx colocated next to what they test
```

(Naming may vary slightly; the *separation* — api / lib / store / components / features /
pages / test — may not.)

## Build order

### A. Tooling & theme
Deps + all five wiring chores; `styles/theme.css` exactly per the token pattern; global base
styles (bg/ink/font, `:focus-visible` ring, `::selection` in accent-soft).

### B. Typed API layer — `client/src/api/`
- `http.ts` — one fetch wrapper: `request<T>(path, schema: ZodType<T>, init?): Promise<T>`.
  JSON in/out; on `!res.ok` try to parse the envelope with shared `apiError` and throw a typed
  `ApiRequestError { status, code, message, requestId? }` (generic fallback if the body isn't
  the envelope); on ok **return `schema.parse(json)`**; handle 204 (no body) explicitly.
- `trips.ts` / `plan.ts` — the six endpoint functions, all typed by `@meridian/shared`
  imports. **No component ever calls `fetch`.**

### C. Query client & hooks
- `lib/queryClient.ts` — one `QueryClient`: `staleTime` 30 s; `retry: (count, err) =>`
  never on 4xx (`ApiRequestError.status < 500`), once otherwise.
- Query keys: `["trips"]`, `["trips", id]`, `["trips", id, "planStatus"]`.
- `usePlanStatus(id, pollMs = PLAN_POLL_MS)` — export `const PLAN_POLL_MS = 1500` and accept
  an override **(tests pass ~20 ms instead of using fake timers — see Pitfalls #4)**:
  ```ts
  refetchInterval: (q) => (q.state.data?.status === "planning" ? pollMs : false)
  ```
  **Invalidation lives in an effect, not the interval callback** (side effects don't belong
  in `refetchInterval`):
  ```ts
  const status = query.data?.status;
  useEffect(() => {
    if (status === "ready" || status === "error")
      void queryClient.invalidateQueries({ queryKey: ["trips", id] });
  }, [status, id, queryClient]);
  ```
- `useStartPlanning()` — mutation composing `createTrip → startPlan → navigate`.
  **Resilience:** if `createTrip` succeeds but `startPlan` throws, still navigate to
  `/trips/:id` — the trip exists as `draft` and that page offers "Start planning". Never
  strand a created trip behind an error toast.

### D. Draft store — `client/src/store/tripDraft.ts`
Zustand + `persist` (`sessionStorage`, key `meridian.trip-draft.v1` — versioned so a future
shape change discards stale drafts): `{ step, draft: Partial<CreateTripRequest>, setStep,
patch, reset }`. The wizard hydrates RHF `defaultValues` from it, mirrors changes back via a
debounced `watch` subscription, and `reset()`s on successful submit.

### E. Shell & routing
- `App.tsx`: `QueryClientProvider` + root **error boundary** (designed fallback) +
  `RouterProvider`. Routes: `/` → `NewTripPage`; `/trips/:id` → `TripPage`; `*` → designed 404.
- `AppShell`: slim header — "Meridian" wordmark (Fraunces) linking home, tagline "your
  self-hosted travel guide"; `<main>` (`max-w-3xl` centered, responsive padding); quiet
  footer: "Runs entirely on your hardware — no clouds were harmed."

### F. The questionnaire — `NewTripPage` + `features/questionnaire/`
**One** `useForm<CreateTripRequest>({ resolver, mode: "onTouched", defaultValues:
fromDraftStore })` wrapping a 3-step wizard — steps show/hide field groups; one form, not
three. Keep per-step field name lists in `steps.ts` for `trigger()`.

1. **Where & when** — destination `TextField` (autofocused); start/end `DateField`s side by
   side (stacked on mobile), `min` = today; the shared refine's error surfaces under the end
   date (path `["endDate"]`).
2. **What do you love?** — the 8 `interests` as a responsive `ChoiceChip` checkbox grid
   (2-col mobile / 4-col desktop) with lucide icons: food `UtensilsCrossed`, history
   `Landmark`, nature `Trees`, art `Palette`, nightlife `MoonStar`, shopping `ShoppingBag`,
   adventure `Mountain`, architecture `Building2`. Min-1 error as a friendly line under the
   grid ("Pick at least one — we won't judge.").
3. **How do you travel?** — `travelStyle`, `pace`, `budget` as labeled `SegmentedControl`s
   with flavor lines; `group` and `mobility` as radio `ChoiceChip` rows. Defaults preselected
   (`balanced` / `moderate` / `mid`) so the step starts alive. Above the submit button, a
   one-line **live summary chip**: "Paris · Sep 20 – 24 · 5 days · food, art" — built from
   `watch()`, using `lib/dates.ts` (Intl range format + inclusive day count). It makes the
   form feel attended-to and catches typos before submit.

Wizard mechanics:
- Stepper header: "Step n of 3" + names; completed steps clickable to go back;
  `aria-current="step"`; a thin progress hairline fills in accent.
- **Next** gates via `await trigger(fieldsForStep)`; on failure focus the first invalid
  field. **Back** never validates. On step change, move focus to the new step's heading
  (`tabIndex={-1}`) — keyboard and screen-reader users always know where they are.
- Steps slide/fade 250 ms (reduced-motion: instant swap).
- Final primary `Button` ("Plan my trip", `loading` during the mutation) submits the whole
  form → `useStartPlanning` → `/trips/:id`.
- Below the wizard: a compact **"Recent trips"** list from `listTrips` — name, dates,
  `StatusBadge`, linking to `/trips/:id`; the section is absent entirely when the list is
  empty (first-run landing stays clean). *Deliberate small scope addition: it is the only way
  back to an in-flight plan after closing the tab, and it exercises the list fetcher.*

### G. Trip page (progress-first) — `TripPage` + `features/planning/`
Loads `useTrip(id)` + `usePlanStatus(id)` and renders **by status**:
- **`planning`** — `PlanningProgress`: destination + dates header; the **meridian arc**
  animation (dot travels the arc via `stroke-dashoffset` loop; reduced-motion: static arc +
  gently pulsing dot opacity); rotating hints; elapsed time; the local-model expectation
  line. Status transitions announced via a polite `aria-live` region.
- **`ready`** — `ReadyTeaser`: "Your trip is ready." + `itinerary.summary` + "n days ·
  m stops" computed from the snapshot + a visibly-disabled "View full itinerary" button
  captioned "arrives in PR #15". **Do not build result panels; do not render `warnings`**
  (they belong to the PR #15 itinerary panel).
- **`error`** — the Voice error treatment; "Try again" re-runs `startPlan` and flips back to
  the progress view.
- **`draft`** — "This trip hasn't been planned yet." + primary "Start planning".
- Loading → `Skeleton` layout (never a spinner-only screen); unknown id → designed
  not-found card.

---

## Known pitfalls (read before writing code)

1. **Tailwind v4 tokens:** utilities only come from namespaced `@theme` variables
   (`--color-*`, `--font-*`); theme-flipping requires the `:root` vars + `@theme inline`
   pattern shown above. A bare `@theme { --surface: … }` silently produces nothing.
2. **Monorepo lockfile:** install every dependency from the **repo root** with
   `-w @meridian/client`; a nested `client/package-lock.json` breaks `npm ci` in CI.
3. **Shared package is consumed built:** import `@meridian/shared` (resolves to `dist/`);
   build it first if `dist/` is missing. Never deep-import `packages/shared/src/*`.
4. **Poll tests without fake timers:** `vi.useFakeTimers` + MSW + React Query is a flake
   factory. Instead, pass a tiny `pollMs` (~20 ms) through `usePlanStatus`'s parameter in
   tests and let real timers run — deterministic and fast.
5. **jsdom stubs** (in `test/setup.ts`): `window.matchMedia` (used by reduced-motion checks)
   and `Element.prototype.scrollIntoView` (focus management) don't exist in jsdom — provide
   minimal stubs, or the suite crashes on the first render.
6. **Zod 4 + RHF resolver:** `@hookform/resolvers` ^5 `zodResolver` supports Zod 4; if type
   inference fights (the shared schema has a `.refine`), switch to
   `standardSchemaResolver` from `@hookform/resolvers/standard-schema` — Zod 4 implements
   Standard Schema natively. Either way the shared schema stays the single source of truth.
7. **React Query v5 API:** object syntax only (`useQuery({ queryKey, queryFn, … })`);
   `refetchInterval` receives the **query** (`q.state.data`), not data directly.
8. **react-router v7:** import everything from `"react-router"`; `react-router-dom` is the
   old package name and must not appear.
9. **MSW v2 syntax:** `http.get("/api/trips", ({ request }) => HttpResponse.json(...))` —
   relative paths match under jsdom. Reset handlers between tests
   (`afterEach(server.resetHandlers)`).

## Out of scope (do NOT do)

- Result panels: weather, itinerary day list, map, place details, chat (PRs #15–#18). The
  `ready` state is deliberately a teaser.
- Any change under `server/` or `packages/shared/` — contracts are frozen for this PR.
- SSE/websockets (poll only), auth, i18n, PWA/offline, SSR, Storybook, e2e (PR #20).
- A manual dark-mode toggle (system preference only); component libraries (MUI/Chakra/
  shadcn/radix); CSS-in-JS runtimes; moment/dayjs (use `Intl.DateTimeFormat`); axios;
  datepicker libraries.
- Trip delete/edit UI (`deleteTrip` may exist unused in `api/trips.ts`).

---

## Tests — MSW-backed, no real network

Setup: `test/setup.ts` (jest-dom via `@testing-library/jest-dom/vitest`, MSW `setupServer`
lifecycle, `sessionStorage.clear()` between tests, the jsdom stubs from Pitfall #5);
`test/msw/handlers.ts` (happy-path defaults); `test/fixtures.ts` — **fixtures must pass the
shared schemas**, asserted in a sanity test (`trip.parse(fixtureTrip)` etc.), so client tests
can't drift from the contract (a `ready` fixture needs a full valid `finalItinerary`).
`test/renderWithProviders.tsx`: fresh `QueryClient` per test (`retry: false`), a
`createMemoryRouter` over the real route objects, and a `pollMs` knob passed through.

Required cases:

1. **Step-1 validation:** empty destination → Next blocked, inline error, focus lands on the
   field; `endDate < startDate` → the refine's message renders under the end date.
2. **Interests gate:** step 2 with nothing selected → min-1 error; selecting clears it; the
   chip is a real focusable checkbox (assert via `getByRole("checkbox")`).
3. **Happy path:** complete all 3 steps (keyboard for at least one) → MSW receives a
   `POST /api/trips` body that `createTripRequest.parse`s and matches the answers → 201 →
   `POST …/plan` 202 → lands on `/trips/:id` showing the planning state; the `aria-live`
   region announces it.
4. **Poll transition:** status handler yields `planning`, `planning`, `ready` (tiny `pollMs`)
   → progress view swaps to the ready teaser with the fixture summary; polling stops
   (no further status requests after `ready` — assert via MSW call count).
5. **Error + retry:** status → `error` with `errorDetail` → detail visible verbatim; "Try
   again" issues a fresh `POST …/plan` (MSW spy) and returns to the progress view.
6. **Create-succeeds/plan-fails:** `POST …/plan` 500s → app still navigates to the trip page
   and offers "Start planning" (no stranded state).
7. **Draft persistence:** fill step 1, unmount, remount → values + step restored from
   `sessionStorage`; successful submit clears the draft.
8. **Recent trips:** list fixture renders names + correct `StatusBadge`s; empty list → the
   section is absent from the DOM.
9. **Boundary validation:** an MSW handler returning a malformed `Trip` → the UI shows the
   designed error state, not a crash or a wrong render.

Client tests must run **without Docker** (jsdom + MSW only) — they are part of the same
`npm run test` CI step as the server suites.

---

## Definition of done / merge gate

- **The plan's gate:** against MSW (tests) *and* the real backend via `npm run dev` (manual
  check), a user completes the questionnaire, sees live planning progress, and reaches the
  ready/error state.
- **The design gate (§Principles):** both schemes AA-contrast (P-tokens verified);
  keyboard-only completion with visible focus (P6); reduced-motion variants everywhere (P3);
  no unstyled loading/empty/error state (P4); no fake progress (P5); no layout shift when
  buttons enter `loading`; fluid at 360 px (P8); accent discipline holds (P2).
- All server state in React Query; only the questionnaire draft in Zustand; every API
  response Zod-validated at the boundary.
- **Zero external requests:** with dev tools open, the network panel shows only `/api/*` and
  Vite assets — no font CDNs, no telemetry.
- From the repo root, all three green (client tests now included):
  ```bash
  npm run lint
  npm run typecheck
  npm run test
  ```

## PR checklist (paste into the PR description)

- [ ] Types strict, lint + typecheck pass; `react-hooks` rules enforced for `client/**`
- [ ] Tokens via `:root` vars + `@theme inline`; both schemes; AA contrast; no raw color literals in components
- [ ] UI primitives (Button/fields/ChoiceChip/SegmentedControl/Card/StatusBadge/Skeleton/ErrorBanner/MeridianArc) reusable + accessible
- [ ] Typed `api/` layer; every response parsed with shared schemas; envelope → typed `ApiRequestError`
- [ ] React Query = server state; Zustand = draft only (sessionStorage persist, versioned key, reset on submit)
- [ ] 3-step wizard on the shared `createTripRequest` resolver; per-step `trigger` gating; focus management; live summary chip
- [ ] Create → plan → navigate flow incl. plan-fails-after-create fallback
- [ ] Trip page renders all four statuses + skeleton + designed 404; poll stops on terminal status
- [ ] Honest progress (no fake %); `aria-live` announcements; reduced-motion variants
- [ ] All 9 MSW cases pass; fixtures schema-validated; no Docker, no real network
- [ ] Deps installed from root (single lockfile); client `test` script added; no `server/`/`shared/` changes

## Git — stage but do NOT commit (read carefully)

When everything passes, **stage only this PR's implementation + test files** and leave them
uncommitted. Stage each path explicitly — do **NOT** run `git add -A`/`git add .`, and do
**NOT** stage or commit any `PR-*-PROMPT.md` / `PR-*-REPORT.md`:

```bash
git add \
  package.json package-lock.json eslint.config.js \
  client/package.json client/vite.config.ts client/tsconfig.json client/index.html \
  client/src/
git status   # confirm ONLY implementation/test files are staged (no PR-*.md)
```

(Adjust to exactly the files you changed — but never include planning docs.) Do **not**
create a branch, commit, or push — the reviewer inspects the staged diff and commits
manually.

Write a short `PR-14-REPORT.md` at the repo root summarizing what you built, any
palette/contrast lightness adjustments, and the merge-gate results — but **leave it
untracked** (do not stage it).
