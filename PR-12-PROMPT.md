# Coding-agent task — PR #12: Planning pipeline (synchronous)

## Role & context

You are implementing **PR #12** of **Meridian** — a self-hosted PERN
(PostgreSQL+PostGIS · Express · React · Node) personal travel guide driven by a **local
Ollama LLM** (no paid APIs). Monorepo: `@meridian/shared` (Zod contracts), `@meridian/server`
(Express API), `@meridian/client` (React).

PRs #1–#11 are merged and `main` is green. You now have all the pieces the pipeline needs:
- geocoding `resolveDestination(db, text) → { center, bbox, displayName }` (`integrations/geocode.ts`)
- weather `getWeatherOutlook(db, { latitude, longitude, startDate, endDate }) → WeatherOutlook` (`integrations/weather.ts`)
- POIs `getPoiCandidates(db, { bbox, center, interests, limit? }) → Poi[]` (`integrations/pois.ts`)
- routing `getRoute(db, points: LatLng[], profile?) → { geometry, distanceMeters, durationSeconds }` (`integrations/routing.ts`)
- generation + grounding `buildPrompt` / `askOllama` / `groundItinerary` (`services/tripPlanningService.ts`, PR #11)

**Your job:** compose these into the planning pipeline
`resolve → weather → pois → prompt → ollama → ground → route → snapshot`, exposed as a
**synchronous** `POST /api/trips/:id/plan` that runs it, sets the trip `status`, and stores a
persisted itinerary snapshot. Kept synchronous **on purpose** — PR #13 wraps this in an async
job; this PR exists to validate pipeline correctness simply.

### Decision already made (build to this)

The stored snapshot is a **resolved + routed** itinerary, persisted at plan time because
generation is non-deterministic and cannot be re-derived later. You will **introduce a new
`finalItinerary` shared schema** — each stop carries the real POI (`poiId`/name/coords), each
day carries its route (geometry + distance + duration). The `trips.itinerary` **jsonb** column
already exists (migration 0001), so this is a **type change only — no DB migration**.

Note the flat `itinerary` schema stays exactly as-is: it is the **LLM generation contract**
(`askOllama` validates against it; `itineraryJsonSchema` is the Ollama `format`). Do **not**
change the flat `itinerary`/`itineraryJsonSchema`. `finalItinerary` is a *separate*,
server-produced storage/serving shape.

## Study these first (match their style exactly)

- `server/src/services/tripPlanningService.ts` (PR #11) — you extend this file. Note the
  `GroundedItinerary` shape (`days[].stops[].poi: Poi`, `days[].empty`, `warnings`,
  `droppedHandles`) — that is your input to the route+assemble step. Note also `toFlatItinerary`
  and its caveat (empty days are unrepresentable in the flat shape); it is **superseded** by the
  new assembly — remove it and its test.
- `server/src/services/tripService.ts` — the persistence layer + `mapTripRow` projection;
  `SINGLE_USER_ID`. `center` is a geography column written via `pointFromLngLat(lng, lat)`
  (`lib/geo.ts`); `bbox`/`itinerary`/`preferences` are jsonb written with `JSON.stringify`.
  `updated_at` is maintained by a DB trigger — never set it in app code.
- `server/src/routes/trips.routes.ts` — router style: `validate({ params: idParams })`,
  read from `res.locals.validated.params`, throw `ApiError(404, "NOT_FOUND", …)`. Express 5
  auto-forwards async rejections to `errorHandler`.
- `server/src/routes/trips.routes.test.ts` — the integration-test harness: real PostGIS via
  `startTestDb()` + `migrateToLatest(db)`, a hand-built `app` (`express().use(json).use(requestId)
  .use(router).use(errorHandler)`), `supertest`. Copy this shape for the planning test.
- `packages/shared/src/{common,itinerary,trip}.schema.ts` and `index.ts` — where you add the
  new schemas and re-export them.
- `server/src/integrations/routing.ts` — its local `lineString`/`routeResult` shape is exactly
  what your shared `lineString`/`routeSummary` must mirror (GeoJSON `[lng, lat]`).

## Conventions (non-negotiable)

- **ESM**: relative imports use the `.js` extension; `import type` for type-only imports.
- Validate inputs and external responses with Zod; errors are `ApiError` → the envelope.
- Strict TypeScript; keep `lint` + `typecheck` clean.
- No fetch bypasses `httpFetch`/`ssrfGuard`; no new place facts from the LLM (grounding stays authoritative).

---

## Scope — build in this order

### A. `@meridian/shared` — the `finalItinerary` contract

**`packages/shared/src/common.schema.ts`** — add a GeoJSON LineString (mirrors routing.ts):
```ts
export const lineString = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(z.tuple([z.number(), z.number()])), // [lng, lat]
});
export type LineString = z.infer<typeof lineString>;
```

**`packages/shared/src/itinerary.schema.ts`** — add below the existing (unchanged) flat schema:
```ts
export const routeSummary = z.object({
  geometry: lineString,                       // import from ./common.schema.js
  distanceMeters: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
});
export type RouteSummary = z.infer<typeof routeSummary>;

export const finalStop = z.object({
  poiId: z.uuid(),
  name: z.string(),
  category: z.string(),
  lat: z.number(),
  lng: z.number(),
  address: z.string().nullable(),
  order: z.number().int().min(1),
  arrivalHint: z.string().max(40),
  why: z.string().max(240),
});
export type FinalStop = z.infer<typeof finalStop>;

export const finalDay = z.object({
  dayNumber: z.number().int().min(1),
  theme: z.string().max(80),
  stops: z.array(finalStop),      // MAY be empty (a "free"/unfilled day)
  route: routeSummary.nullable(), // null for 0–1 stop days or on a routing miss
});
export type FinalDay = z.infer<typeof finalDay>;

export const finalItinerary = z.object({
  summary: z.string().max(600),
  days: z.array(finalDay).min(1),
  warnings: z.array(z.string()).default([]),
});
export type FinalItinerary = z.infer<typeof finalItinerary>;
```

**`packages/shared/src/trip.schema.ts`** — change the snapshot field + its note:
```ts
itinerary: finalItinerary.nullable(),   // was: itinerary.nullable()
```
Update the comment: the stored/served snapshot is now the **resolved + routed** `finalItinerary`
(introduced in this PR); the flat `itinerary` remains the LLM generation contract only.

**`packages/shared/src/index.ts`** — ensure the new exports are surfaced (the barrel already
`export *`s the schema files; just confirm `lineString`/`finalItinerary` are reachable).

**Shared tests** — update any sample that builds a `trip` with the old flat `itinerary` (e.g.
`schemas.test.ts`) to the new `finalItinerary` shape, and add a round-trip test for
`finalItinerary` (a resolved+routed sample parses; a `finalStop` missing `poiId` is rejected).
`json-schema.test.ts` tests `itineraryJsonSchema` (the flat LLM format) — that is **unchanged**,
leave it.

### B. `server/src/db/types.ts`
Change `itinerary: JSONColumnType<Itinerary> | null` → `JSONColumnType<FinalItinerary> | null`
(update the import).

### C. `server/src/services/tripService.ts`
- Retype `TripRow.itinerary` and the `Trip` mapping to `FinalItinerary | null` (update imports).
- Add persistence functions (mirror the existing style; `center` via `pointFromLngLat`, jsonb via
  `JSON.stringify`, never touch `updated_at`):
  ```ts
  export async function markPlanning(db, id: string): Promise<void>;
  // sets status='planning'

  export async function saveTripResult(
    db, id: string,
    data: { displayName: string; center: LatLng; bbox: BBox; itinerary: FinalItinerary },
  ): Promise<Trip>;
  // sets status='ready', display_name, center, bbox, itinerary, error_detail=null; returns getTrip(id)

  export async function saveTripError(db, id: string, detail: string): Promise<void>;
  // sets status='error', error_detail=detail (leaves itinerary as-is)
  ```
  Scope every write with `where("owner_id","=",SINGLE_USER_ID)`.

### D. `server/src/services/tripPlanningService.ts` — the orchestrator

Add (keep the PR #11 functions; remove `toFlatItinerary` + its test):

```ts
export async function planTrip(db: Kysely<Database>, tripId: string): Promise<Trip>;
```
Pipeline + failure policy:
1. `getTrip`; if missing → `throw new ApiError(404,"NOT_FOUND","Trip not found")` (this is the
   **only** error that escapes to the handler; everything else below is caught → status:error).
2. `markPlanning`.
3. Wrap stages 4–9 in a try/catch. On catch: build a detail string
   (`err instanceof ApiError ? \`${err.code}: ${err.message}\` : "Unexpected planning error"`),
   `console.error` unexpected (non-ApiError) errors, `await saveTripError(db, tripId, detail)`,
   and `return (await getTrip(db, tripId))!` (status:'error' + errorDetail). **Never** let a stage
   failure become a 500.
4. **resolve** — `resolveDestination(db, trip.destination)` → `geo`. *(fatal)*
5. **weather** — best-effort pre-warm so the result page loads instantly:
   `try { await getWeatherOutlook(db, { latitude: geo.center.lat, longitude: geo.center.lng, startDate: trip.startDate, endDate: trip.endDate }); } catch (e) { console.warn(...); }`.
   **Non-fatal**; not stored on the trip (the client reads `GET /api/weather` separately).
6. **pois** — `getPoiCandidates(db, { bbox: geo.bbox, center: geo.center, interests: trip.preferences.interests })`.
   If empty → `throw new ApiError(422,"PLAN_NO_POIS","No points of interest found for this destination")`. *(fatal)*
7. **prompt + generate + ground** —
   `buildPrompt(candidates, { displayName: geo.displayName, startDate, endDate, preferences })`
   → `askOllama(messages)` → `groundItinerary(raw, handleMap)`. If the grounded result has **zero
   total surviving stops** → `throw new ApiError(422,"PLAN_EMPTY","Generation produced no usable stops")`. *(fatal)*
8. **route + assemble** — `const final = await routeAndAssemble(db, grounded, trip.preferences.mobility)`.
9. `return await saveTripResult(db, tripId, { displayName: geo.displayName, center: geo.center, bbox: geo.bbox, itinerary: final })`.

Helper — **`routeAndAssemble(db, grounded, mobility) → Promise<FinalItinerary>`**:
- `profile = profileFor(mobility)` (see below).
- For each `GroundedDay`: map its stops → `FinalStop[]` (`poiId: stop.poi.id`, `name/category/
  lat/lng/address` from `stop.poi`, plus `order/arrivalHint/why`). If `stops.length >= 2`, call
  `getRoute(db, stops.map(s => ({ lat: s.poi.lat, lng: s.poi.lng })), profile)` and set
  `route = { geometry, distanceMeters, durationSeconds }`; **on a routing error catch it,
  set `route = null`, and push a warning** (routing is a per-day enhancement — **non-fatal**).
  Days with 0–1 stops → `route = null`.
- Return `{ summary: grounded.summary, days, warnings: [...grounded.warnings, ...routeWarnings] }`.

Helper — **`profileFor(mobility) → string`**: `walking → "walking"`, `car → "driving"`,
`transit → "driving"`. Add a comment: the public OSRM demo (`router.project-osrm.org`) only
serves the driving backend, so non-driving profiles may yield `route: null` (acceptable,
non-fatal); a self-hosted multi-profile OSRM at `config.osrmBase` enables the rest.

### E. Route + wiring

**`server/src/routes/planning.routes.ts`** (new):
```ts
export function createPlanningRouter(db: Kysely<Database>): Router {
  const router = Router();
  const idParams = z.object({ id: z.uuid() });
  // POST /api/trips/:id/plan → 200 Trip (status 'ready' | 'error')
  router.post("/:id/plan", validate({ params: idParams }), async (_req, res) => {
    const { id } = res.locals.validated.params as { id: string };
    const trip = await planTrip(db, id);
    res.json(trip);
  });
  return router;
}
```
**`server/src/app.ts`** — mount it under the same base as trips:
`app.use("/api/trips", createPlanningRouter(db));` (path `/:id/plan` doesn't collide with the
trips router; register it alongside).

---

## Out of scope (do NOT do)

- **Async execution / job queue / progress / SSE** — that is PR #13. Keep `/plan` fully synchronous.
- Storing weather on the trip; any weather UI; any client code.
- Wikipedia enrichment (PR #17), the map (PR #16), assistant (PR #18).
- Any DB migration (the jsonb column already exists) or new table.
- Changing the flat `itinerary` schema or `itineraryJsonSchema`.

---

## Tests

### Unit — extend `server/src/services/tripPlanningService.test.ts`
- `profileFor`: each mobility → expected profile.
- `routeAndAssemble` (mock `../integrations/routing.js` `getRoute`): a grounded fixture (known
  POI UUIDs/coords) → `FinalItinerary` where each `finalStop.poiId` equals the grounded
  `poi.id`; a ≥2-stop day gets a `route`; a 1-stop day gets `route: null`; a `getRoute` throw →
  that day's `route: null` **and** a warning (non-fatal); grounded `warnings` are carried through.
- Remove the old `toFlatItinerary` test.

### Integration — new `server/src/routes/planning.routes.test.ts`
Copy the `trips.routes.test.ts` harness (real PostGIS, hand-built `app` mounting **both** the
trips and planning routers, `supertest`). Mock the integration modules so the pipeline is
deterministic and offline:
```ts
vi.mock("../integrations/geocode.js");
vi.mock("../integrations/weather.js");
vi.mock("../integrations/pois.js");
vi.mock("../integrations/ollama.js");   // control chatJson → the raw itinerary askOllama returns
vi.mock("../integrations/routing.js");
```
(`buildPrompt` + `groundItinerary` run for real; trip persistence uses the real DB.)
Cases:
1. **Happy path:** create a draft trip (via `tripService.createTrip`), stub geocode/pois/chatJson/
   routing → `POST /:id/plan` → **200**, body `status:"ready"`, `itinerary` present with resolved
   stops (each `poiId`/name/coords matching the stubbed POIs) and a per-day `route`; `displayName`/
   `center`/`bbox` populated. Re-`GET /:id` → same persisted snapshot.
2. **Grounding still authoritative:** make `chatJson` return an itinerary containing a **bogus
   handle** → the persisted snapshot contains only grounded stops (bogus one absent); status ready.
3. **Forced integration failure:** make `resolveDestination` (or `getPoiCandidates`) reject →
   response is **not a 500**; trip `status:"error"` with a non-empty `errorDetail`. Re-`GET` confirms.
4. **No candidates:** `getPoiCandidates` → `[]` → status `error`, detail mentions `PLAN_NO_POIS`.
5. **Unknown trip:** `POST /<unknown-uuid>/plan` → **404** `NOT_FOUND` (this one *does* use the envelope).
6. **Bad id:** non-uuid → **422** `VALIDATION_ERROR`.

Tests must not hit the network or a live Ollama. (Note: DB-backed suites need a container
runtime — Docker/Colima/Podman — which CI provides; they may be skipped on a machine without one.)

---

## Definition of done / merge gate

- `POST /api/trips/:id/plan` on a draft trip produces a correct **grounded + routed** snapshot,
  persisted, with `status:"ready"`; a re-GET returns it.
- A forced stage failure yields `status:"error"` + `errorDetail` and **no 500**; grounding remains
  authoritative (no invented stop is ever persisted).
- New `finalItinerary` contract added; flat `itinerary`/`itineraryJsonSchema` untouched; no migration.
- From the repo root, all three are green:
  ```bash
  npm run lint
  npm run typecheck
  npm run test
  ```

## PR checklist (paste into the PR description)

- [ ] Types strict, lint + typecheck pass
- [ ] `finalItinerary` (+ `lineString`) added to `@meridian/shared`; `trip.itinerary` retyped; barrel exports updated
- [ ] Flat `itinerary` / `itineraryJsonSchema` unchanged (still the LLM contract)
- [ ] `db/types.ts` + `tripService` retyped; persistence writes `center` via `pointFromLngLat`, never touches `updated_at`
- [ ] Pipeline composes resolve→weather(best-effort)→pois→prompt→ollama→ground→route→snapshot; failure path clean (status:error, no 500)
- [ ] Routing is per-day best-effort (null + warning on miss); grounding stays authoritative
- [ ] Unit tests (profileFor, routeAndAssemble) + composition integration test (all merge-gate cases) pass; no network/live-Ollama
- [ ] No DB migration; no async/job code (deferred to PR #13)

## Git — stage but do NOT commit (read carefully)

When everything above passes, **stage only this PR's implementation + test files** and leave them
uncommitted. Stage each path explicitly — do **NOT** run `git add -A`/`git add .`, and do **NOT**
stage or commit any `PR-*-PROMPT.md` or `PR-*-REPORT.md`:

```bash
git add \
  packages/shared/src/common.schema.ts \
  packages/shared/src/itinerary.schema.ts \
  packages/shared/src/trip.schema.ts \
  packages/shared/src/index.ts \
  packages/shared/src/schemas.test.ts \
  server/src/db/types.ts \
  server/src/services/tripService.ts \
  server/src/services/tripPlanningService.ts \
  server/src/services/tripPlanningService.test.ts \
  server/src/routes/planning.routes.ts \
  server/src/routes/planning.routes.test.ts \
  server/src/app.ts
git status   # confirm ONLY implementation/test files are staged (no PR-*.md)
```
(Adjust the list to exactly the files you actually changed — but never include planning docs.)
Do **not** create a branch, commit, or push — the reviewer inspects the staged diff and commits
manually.

You may write a short `PR-12-REPORT.md` at the repo root summarizing what you built and the
merge-gate results, but **leave it untracked** (do not stage it).
