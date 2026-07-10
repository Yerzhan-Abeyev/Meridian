# Coding-agent task — PR #11: Itinerary generation + grounding

## Role & context

You are implementing **PR #11** of **Meridian** — a self-hosted PERN
(PostgreSQL+PostGIS · Express · React · Node) personal travel guide driven by a **local
Ollama LLM** (no paid APIs). Monorepo: `@meridian/shared` (Zod contracts), `@meridian/server`
(Express API), `@meridian/client` (React).

PRs #1–#10 are merged and `main` is green: scaffolding, shared Zod contracts, DB
(Kysely + PostGIS), backend foundation (config/middleware/httpFetch/ssrfGuard/cache),
Trip CRUD, the Nominatim/Open-Meteo/Overpass/OSRM integrations, and — most relevant here —
the **Ollama client** (`server/src/integrations/ollama.ts`).

**Your job:** build the **anti-hallucination core** — the generation + grounding logic
that turns a list of real POI candidates into a schema-valid, *grounded* itinerary in which
**no place the model invented can survive**. This is the single most important correctness
property in the product: place facts come only from our data, never from the LLM.

This PR delivers three composable, **stateless / DB-free** functions in a new
`server/src/services/tripPlanningService.ts`. It does **not** wire the pipeline, fetch
candidates from the DB, add a route, or store a snapshot — that is PR #12.

## Study these first (match their style exactly)

- `server/src/integrations/ollama.ts` — the client you build on. Note the exports:
  - `chatJson<T>({ messages, format, schema, model?, keepAlive?, timeoutMs?, signal? }): Promise<T>`
  - `interface OllamaChatMessage { role: "system" | "user" | "assistant"; content: string }`
- `packages/shared/src/itinerary.schema.ts` — the `itinerary` / `day` / `stop` Zod
  contracts. A `stop` carries **only** `{ handle, order, arrivalHint, why }` — an opaque
  handle like `"poi_07"`, never place facts.
- `packages/shared/src/index.ts` — exports `itineraryJsonSchema` (draft-7 JSON Schema for
  `format`) alongside the `itinerary` validator. Use both together in `askOllama`.
- `packages/shared/src/trip.schema.ts` — `preferences` shape, and the important note that
  the trip snapshot stays the **flat `itinerary`** in v1: **do NOT add a richer
  "FinalItinerary" schema to `@meridian/shared`.** Your grounded structure is a
  *server-internal* type (see below), not a shared contract.
- `packages/shared/src/place.schema.ts` — the `Poi` shape you ground onto:
  `{ id: uuid, name, category, lat, lng, address: string|null, tags: Record<string,string> }`.
- `server/src/integrations/pois.ts` — how candidates are produced (proximity-ordered
  `Poi[]`, capped at 40). PR #12 calls this; you only consume the resulting `Poi[]`.
- `server/src/integrations/weather.ts` — reuse its UTC-string date helpers' style for the
  day-count computation (`Date.parse(\`${d}T00:00:00Z\`)`, `/ 86_400_000`).

## Conventions (non-negotiable)

- **ESM**: relative imports use the `.js` extension; `import type` for type-only imports.
- Import shared contracts from `@meridian/shared` (values) and use `import type` for its types.
- Strict TypeScript; keep `lint` + `typecheck` clean.
- These three functions are **pure / DB-free**: no `Kysely`/`db` param, no HTTP except the
  one `chatJson` call inside `askOllama`. Consequently the tests need **no PostGIS
  container** and **no live Ollama** (mock `chatJson`).
- Errors use `ApiError` from `server/src/lib/errors.ts` where a throw is warranted, but note
  grounding itself should **not throw on model mistakes** — it repairs them (drops/flags).

---

## Scope — what to build in `server/src/services/tripPlanningService.ts`

Export the three functions below plus their types. Design them so PR #12 can compose them:
`const { messages, handleMap } = buildPrompt(candidates, ctx); const raw = await askOllama(messages); const grounded = groundItinerary(raw, handleMap);`

### 1. `buildPrompt` — assign handles, format candidates, build messages

```ts
export interface PromptContext {
  displayName: string;      // resolved destination, e.g. "Paris, Île-de-France, France"
  startDate: string;        // YYYY-MM-DD
  endDate: string;          // YYYY-MM-DD (>= startDate)
  preferences: Preferences; // from @meridian/shared
}

export interface BuiltPrompt {
  messages: OllamaChatMessage[];   // [system, user]
  handleMap: Map<string, Poi>;     // "poi_01" -> the candidate Poi (carries real UUID+coords)
}

export function buildPrompt(candidates: Poi[], ctx: PromptContext): BuiltPrompt;
```

- **Handle assignment (deterministic):** iterate `candidates` in the given order and assign
  zero-padded handles `poi_01`, `poi_02`, … (2 digits; the candidate cap is 40). Build
  `handleMap` from handle → that `Poi`. Same input ⇒ same handles (no sorting, no randomness).
- **Candidate formatting for the model:** render one compact line per candidate exposing
  **only** `handle`, `name`, `category`, and `address` when present (optionally one or two
  human-useful tags such as `cuisine`). **Do not** expose raw coordinates or the UUID to the
  model — it needs neither. Example line: `poi_03 — Musée d'Orsay (museum), 1 Rue de la Légion d'Honneur`.
- **System message:** instruct the model that it is a travel-itinerary planner and MUST:
  - use **only** the candidate places, each referenced by its **exact** handle (e.g. `poi_03`);
  - **never invent places, handles, or facts** — if unsure, use fewer stops;
  - produce a day-by-day plan for **exactly N days** (N computed from the date range,
    inclusive); number days `1..N`;
  - respect the preferences — map `travelStyle`/`pace` to stops-per-day (a reasonable,
    **tunable** default: relaxed/slow ≈ 2–3, balanced/moderate ≈ 3–4, packed/fast ≈ 4–6),
    and let `group`/`budget`/`mobility`/`interests` shape selection and the `why` tone;
  - not reuse a handle across the trip (each place at most once);
  - keep `why` short and grounded in the candidate; `arrivalHint` like `"morning"`/`"13:00"`;
    a per-day `theme`;
  - return JSON conforming to the itinerary schema (decoding is grammar-constrained by
    `format`, but state the shape anyway).
- **User message:** the trip context — destination `displayName`, the date range and the
  derived day count `N`, and a readable summary of `preferences` — followed by the formatted
  candidate list. All *place facts* come only from that list.
- `buildPrompt` is pure: no I/O, no throw for normal input. (If `candidates` is empty, still
  return a valid prompt + empty `handleMap`; PR #12 decides how to handle "no candidates".)

### 2. `askOllama` — schema-constrained generation

```ts
export async function askOllama(
  messages: OllamaChatMessage[],
  opts?: { model?: string; signal?: AbortSignal },
): Promise<Itinerary>;
```

- Thin wrapper over `chatJson`:
  ```ts
  return chatJson<Itinerary>({
    messages,
    format: itineraryJsonSchema,   // from @meridian/shared
    schema: itinerary,             // from @meridian/shared
    model: opts?.model,
    signal: opts?.signal,
  });
  ```
- Returns a **schema-valid but not-yet-grounded** `Itinerary` (handles may still be invented).
  `chatJson` already enforces `temperature: 0`, JSON-schema `format`, and Zod validation, so
  errors surface as its `ApiError`s — do not re-wrap.

### 3. `groundItinerary` — the anti-hallucination gate (core deliverable)

```ts
export interface GroundedStop {
  handle: string;
  order: number;
  arrivalHint: string;
  why: string;
  poi: Poi;               // resolved candidate — real UUID, name, coords, category, address
}
export interface GroundedDay {
  dayNumber: number;
  theme: string;
  stops: GroundedStop[];
  empty: boolean;         // true when the model's day had no surviving (grounded) stop
}
export interface GroundedItinerary {
  summary: string;
  days: GroundedDay[];
  droppedHandles: string[];  // handles the model referenced that are NOT in handleMap
  warnings: string[];        // human-readable flags (e.g. "day 3 has no grounded stops")
}

export function groundItinerary(raw: Itinerary, handleMap: Map<string, Poi>): GroundedItinerary;
```

Rules (this is where the merge gate lives):

- For every stop, look up `handleMap.get(stop.handle)`. **If absent, drop the stop** and add
  its handle to `droppedHandles`. A stop that survives carries the resolved `poi` (the
  **handle → real POI/UUID join**), so downstream routing (PR #12) uses real coordinates.
- After dropping, **re-sequence** each day's surviving stops' `order` to a contiguous `1..k`.
- Optionally dedupe a handle repeated within the itinerary (keep the first occurrence) — nice
  to have, note it if you do it.
- A day whose stops all dropped ⇒ `empty: true` and a `warnings` entry. **Keep** the day in
  the output (PR #12 decides how to present/repair empty days); do not delete it.
- `groundItinerary` **never throws** on model mistakes — it repairs and reports. Its output
  is guaranteed to contain **no ungrounded stop**.
- *(Optional helper, if convenient for PR #12)* `toFlatItinerary(g: GroundedItinerary): Itinerary`
  that projects grounded stops back to the flat shared `itinerary` shape. Only add it if you
  also test it.

`GroundedStop`/`GroundedDay`/`GroundedItinerary` are **server-internal types** exported from
this module — **do not** add them to `@meridian/shared`.

---

## Out of scope (do NOT do)

- Fetching candidates from the DB / calling `getPoiCandidates` — PR #12.
- The `POST /api/trips/:id/plan` route, pipeline composition, status transitions, or storing
  the `jsonb` snapshot — PR #12.
- Routing (OSRM), weather, geocoding calls — PR #12 composes those around your functions.
- Any new shared schema, any DB table/migration, any client code.

---

## Tests — `server/src/services/tripPlanningService.test.ts`

Pure unit tests. Mock only the Ollama client for `askOllama`:
```ts
vi.mock("../integrations/ollama.js", () => ({ chatJson: vi.fn() }));
```
Define fixed `Poi[]` fixtures with **known UUIDs** so the handle→UUID join is assertable.
Cover every merge-gate bullet:

1. **`buildPrompt` determinism & mapping:** given 3 candidates → `handleMap` has
   `poi_01/poi_02/poi_03` mapping to the correct POIs; `messages` is `[system, user]`; the
   user message text contains each handle + name and the correct derived day count; calling
   it twice yields identical handles. Assert coordinates/UUID are **not** in the prompt text.
2. **`askOllama` wiring:** mock `chatJson` to resolve a fixed `Itinerary`; assert it was called
   with `format === itineraryJsonSchema` and `schema === itinerary` (identity), the messages
   passed through, and the return value forwarded.
3. **`groundItinerary` happy path:** a raw itinerary referencing only valid handles → all
   stops kept; each `stop.poi.id` equals the `handleMap` entry's UUID (**join correct**);
   `droppedHandles`/`warnings` empty; no `empty` days; orders contiguous `1..k`.
4. **Poisoned output:** a raw stop with a handle **not** in `handleMap` (e.g. `poi_99`) → that
   stop is **dropped**, its handle appears in `droppedHandles`, the valid stops remain, and
   orders re-sequence.
5. **Empty-day flagging:** a day whose every stop is bogus → `day.empty === true` with a
   matching `warnings` entry, while other days are unaffected.
6. **Invariant:** assert that for any grounded output, **every** surviving stop's handle is
   present in `handleMap` (no ungrounded stop can survive).

Determinism: pure functions + fixed fixtures + `chatJson`'s `temperature: 0` ⇒ stable output.

---

## Definition of done / merge gate

- Fixed candidates → a **schema-valid, grounded** itinerary; the handle→UUID join is correct.
- **No ungrounded stop can survive** grounding; poisoned handles are dropped; empty days flagged.
- Deterministic on fixtures; tests need no DB container and no live Ollama.
- From the repo root, all three are green:
  ```bash
  npm run lint
  npm run typecheck
  npm run test
  ```

## PR checklist (paste into the PR description)

- [ ] Types strict, lint + typecheck pass
- [ ] Generation constrained by `itineraryJsonSchema`; output validated by the `itinerary` Zod schema
- [ ] Grounding drops every ungrounded handle, re-sequences orders, flags empty days, never throws on model mistakes
- [ ] Handle → real POI (UUID/coords) join verified by tests
- [ ] No new `@meridian/shared` schema; no DB/migration/route/client changes
- [ ] Tests cover each merge-gate bullet and pass in CI (mocked `chatJson`, no container)

## Git — stage but do NOT commit (read carefully)

When everything above passes, **stage only this PR's implementation files** and leave them
uncommitted:

```bash
git add server/src/services/tripPlanningService.ts server/src/services/tripPlanningService.test.ts
git status   # confirm ONLY the files above are staged
```

- Do **NOT** run `git add -A` / `git add .` — that would sweep in planning docs.
- Do **NOT** stage or commit any `PR-*-PROMPT.md` or `PR-*-REPORT.md` file.
- Do **NOT** create a branch, commit, or push — the reviewer inspects the staged diff and
  commits manually.

You may write a short `PR-11-REPORT.md` at the repo root summarizing what you built and the
merge-gate results, but **leave it untracked** (do not stage it).
