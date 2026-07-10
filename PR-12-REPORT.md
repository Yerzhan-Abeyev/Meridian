# PR #12 Report — Planning pipeline (synchronous)

## What was built

The synchronous planning pipeline
`resolve → weather → pois → prompt → ollama → ground → route → snapshot`, exposed as
`POST /api/trips/:id/plan`, with the new **`finalItinerary`** shared contract as the
persisted, resolved + routed snapshot. Kept synchronous on purpose — PR #13 wraps it in an
async job.

### A. `@meridian/shared` — the `finalItinerary` contract

- `common.schema.ts`: added `lineString` (GeoJSON, `[lng, lat]`, mirrors routing.ts).
- `itinerary.schema.ts`: added `routeSummary`, `finalStop` (real POI facts: `poiId`/name/
  coords/address + order/arrivalHint/why), `finalDay` (stops **may** be empty; `route`
  nullable), `finalItinerary` (`warnings` defaults `[]`). The flat `itinerary` /
  `itineraryJsonSchema` are **unchanged** — still the LLM generation contract.
- `trip.schema.ts`: `trip.itinerary` retyped to `finalItinerary.nullable()`, comment updated.
- `index.ts`: untouched — the barrel already `export *`s both schema files.

### B/C. Server persistence

- `db/types.ts`: `TripsTable.itinerary` → `JSONColumnType<FinalItinerary> | null`.
- `tripService.ts`: `TripRow` retyped; added `markPlanning` (status='planning'),
  `saveTripResult` (status='ready', display_name, `center` via `pointFromLngLat`,
  bbox/itinerary as jsonb, `error_detail=null`, returns the re-read Trip) and
  `saveTripError` (status='error' + detail, itinerary left as-is). All writes scoped to
  `SINGLE_USER_ID`; `updated_at` never touched (DB trigger).

### D. `tripPlanningService.ts` — the orchestrator

- `profileFor(mobility)`: walking → `"walking"`, car/transit → `"driving"` (public OSRM
  demo only serves driving; documented).
- `routeAndAssemble(db, grounded, mobility)`: maps grounded stops to `FinalStop[]`
  (the handle→UUID/coords join carried into the snapshot); ≥2-stop days get
  `getRoute(...)` through the stops in order; a routing failure is caught → `route: null`
  + warning (**non-fatal**); 0–1-stop days get `route: null`; grounded warnings carried
  through ahead of routing warnings.
- `planTrip(db, tripId)`: unknown trip → `404 NOT_FOUND` (the **only** escaping error);
  after `markPlanning`, every stage failure is caught → `saveTripError` with
  `"CODE: message"` (ApiError) or `"Unexpected planning error"` (logged) and the
  status:'error' trip is **returned** — never a 500. Weather is a best-effort cache
  pre-warm (non-fatal, not stored); empty candidates → `PLAN_NO_POIS`; zero surviving
  grounded stops → `PLAN_EMPTY`.
- `toFlatItinerary` removed (superseded by `routeAndAssemble`), along with its test.

### E. Route + wiring

- `routes/planning.routes.ts`: `POST /:id/plan` → 200 Trip (`ready` | `error`), uuid
  params validated.
- `app.ts`: mounted alongside the trips router under `/api/trips` (no collision).

## Tests

- **Shared** (`schemas.test.ts`, 27 passing): trip fixture migrated to the
  `finalItinerary` shape; new round-trip suite (valid resolved+routed sample parses;
  `warnings` defaults; missing/non-uuid `poiId` rejected; empty `days` rejected).
  `json-schema.test.ts` untouched (flat LLM contract).
- **Unit** (`tripPlanningService.test.ts`, 14 passing): `profileFor` all three mobilities;
  `routeAndAssemble` with mocked `getRoute` — poiId join, routed ≥2-stop day (points +
  profile asserted), 1-stop day `route: null`, routing throw → null + warning (non-fatal),
  grounded warnings carried through.
- **Integration** (`planning.routes.test.ts`, new): real PostGIS + both routers +
  supertest; all five integrations mocked (`buildPrompt`/`groundItinerary`/persistence run
  real). Covers all six merge-gate cases: happy path (ready + persisted snapshot + re-GET),
  bogus handle never persisted, forced geocode failure → status:error not 500, empty
  candidates → `PLAN_NO_POIS`, unknown uuid → 404 envelope, non-uuid → 422.

## Merge gate

- `npm run lint` ✅
- `npm run typecheck` ✅ (shared rebuilt)
- `npm run test` — all suites runnable without Docker pass (shared 32, server 49 incl. the
  14 planning-service unit tests). The DB-backed suites — including the new
  `planning.routes.test.ts` — are skipped **locally only**: no container runtime
  (Docker/Colima/Podman) is installed on this machine, exactly as on clean `main`
  (verified via stash during PR #10). The new integration file collects cleanly (imports +
  mock factories resolve); it will execute in CI where a runtime exists.

## Out of scope (respected)

No async/job/SSE code, no weather stored on the trip, no client code, no Wikipedia/map/
assistant work, **no DB migration** (jsonb column already existed), flat `itinerary` and
`itineraryJsonSchema` untouched.

## Status

Staged (uncommitted), exactly the implementation/test files:
`packages/shared/src/{common.schema,itinerary.schema,trip.schema,schemas.test}.ts`,
`server/src/db/types.ts`, `server/src/services/{tripService,tripPlanningService,tripPlanningService.test}.ts`,
`server/src/routes/{planning.routes,planning.routes.test}.ts`, `server/src/app.ts`.
No `git add -A`; prompt/report docs left untracked. Note: the working branch switched to
`feat/11-itinerary-grounding` mid-session (not by me); the staged diff sits on that branch.
