# PR #11 Report — Itinerary generation + grounding

## What was built

**`server/src/services/tripPlanningService.ts`** — the anti-hallucination core: three
composable, stateless/DB-free functions (plus the optional flattening helper) that PR #12
will wire into the planning pipeline as
`buildPrompt → askOllama → groundItinerary`. The guarantee: **no place the model invented
can survive** — place facts come only from our POI data, never from the LLM.

| Function | What it does |
| --- | --- |
| `buildPrompt(candidates, ctx)` | Deterministically assigns zero-padded handles (`poi_01`…) in candidate order, builds `handleMap` (handle → real `Poi`), and returns `[system, user]` messages. The model sees **only** handle/name/category/address (+ `cuisine` tag when present) — never UUIDs or coordinates. Day count derived inclusively from the date range (weather.ts-style UTC arithmetic); `travelStyle` sets a tunable stops-per-day band (relaxed 2–3, balanced 3–4, packed 4–6) with `pace` leaning within it; `group`/`budget`/`mobility`/`interests` shape selection and `why` tone. Empty candidate list still yields a valid prompt + empty map. |
| `askOllama(messages, opts?)` | Thin wrapper over PR #10's `chatJson`: `format: itineraryJsonSchema` (grammar-constrained decoding) + `schema: itinerary` (Zod validation), both from `@meridian/shared`. Returns a schema-valid but **not-yet-grounded** itinerary; `chatJson`'s `ApiError`s propagate un-rewrapped. |
| `groundItinerary(raw, handleMap)` | The gate. Stops with unknown handles are **dropped** (recorded once in `droppedHandles`); a handle repeated across the trip keeps its **first occurrence only** (warning; implemented per the "nice to have" note); each day's survivors are re-sequenced to contiguous `order` 1..k; fully-dropped days are **kept** with `empty: true` + a warning. Never throws on model mistakes. Every surviving stop carries its resolved `poi` — the handle → real UUID/coords join for PR #12 routing. |
| `toFlatItinerary(g)` | Optional helper: projects a grounded itinerary back to the flat shared `itinerary` snapshot shape. Empty days are omitted (the shared contract requires ≥1 stop per day, so they are unrepresentable there) — documented so PR #12 repairs empty days *before* flattening if it wants them kept. |

`GroundedStop` / `GroundedDay` / `GroundedItinerary` are **server-internal** types exported
from this module — nothing was added to `@meridian/shared`, per the v1 flat-snapshot rule
in `trip.schema.ts`.

## Tests

**`server/src/services/tripPlanningService.test.ts`** — 12 pure unit tests, all passing;
only `chatJson` is mocked (no PostGIS container, no live Ollama). Fixtures use known UUIDs
so the handle→UUID join is directly assertable. Coverage per merge-gate bullet:

1. `buildPrompt`: handle assignment/order + map correctness; `[system, user]` shape; user
   message contains each handle + name, the derived day count (3), and preferences;
   coordinates/UUIDs asserted **absent** from prompt text; determinism (two calls ⇒
   identical output); zero-candidate case.
2. `askOllama`: `chatJson` called with `format === itineraryJsonSchema` and
   `schema === itinerary` (identity), messages passed through, result forwarded.
3. Happy path: all stops kept, `stop.poi.id` equals the fixture UUID, no drops/warnings/
   empty days, orders contiguous.
4. Poisoned handle (`poi_99`): dropped + recorded, valid stops remain, orders re-sequence.
5. Fully-poisoned day: kept with `empty: true` + matching warning; other days unaffected.
6. Invariant: for multiple adversarial raw outputs, every surviving stop's handle is in
   `handleMap` and `stop.poi` is the exact map entry.
7. Extras: repeated-handle dedupe (first kept, warned, **not** in `droppedHandles`);
   `toFlatItinerary` round-trip validates against the shared `itinerary` schema.

## Merge gate

- `npm run lint` ✅
- `npm run typecheck` ✅
- `npm run test` — all 12 new tests pass ✅ (47 non-Docker tests green overall, including
  PR #10's). Pre-existing DB-backed suites fail **locally only** because no container
  runtime (Docker/Colima/Podman) is installed on this machine — identical failures occur
  on clean `main` (verified via `git stash` during PR #10). Expected green in CI.

## Out of scope (respected)

No DB access / `getPoiCandidates` call, no `POST /api/trips/:id/plan` route or pipeline
composition, no OSRM/weather/geocoding calls, no new shared schema, no migrations, no
client code.

## Status

Staged (uncommitted): `server/src/services/tripPlanningService.ts` and
`server/src/services/tripPlanningService.test.ts` — **only** these two files, per the git
instructions. This report and the `PR-*-PROMPT.md` files are left untracked.
