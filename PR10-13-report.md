# Meridian — Consolidated Report: PRs #10–#13

Four PRs implemented in sequence, building the complete LLM planning stack for Meridian —
from the raw Ollama client up to a non-blocking planning API. Each PR was implemented per
its prompt, verified against its merge gate, staged for review (never committed), and
individually documented (`PR-10-REPORT.md` … `PR-13-REPORT.md`).

## The arc

```
PR #10            PR #11                 PR #12                        PR #13
Ollama client  →  generation+grounding → synchronous pipeline       →  async job + progress
(chatJson)        (anti-hallucination)   (POST /plan → snapshot)       (202 + status poll)
```

Together they deliver the product's core promise: a locally-generated, **hallucination-proof**
travel itinerary — place facts come only from our PostGIS/OSM data, never from the model —
persisted as a routed snapshot and produced by a non-blocking API the frontend can poll.

---

## PR #10 — Ollama client + model management

**Files:** `server/src/integrations/ollama.ts` (+ test), `config.ts`, `.env.example`
(committed by reviewer as `39028f6`)

- `chatJson<T>` — schema-constrained, non-streaming generation against `POST /api/chat`:
  top-level JSON-Schema `format` (grammar-constrained decoding), `think: false`,
  `keep_alive`, `options.temperature: 0`, **`retries: 0`** (an expensive generation is
  never auto-re-POSTed), long `OLLAMA_TIMEOUT_MS`. Envelope validated with Zod, then
  `message.content` is `JSON.parse`d and validated by the caller's Zod schema — no
  unvalidated model output can escape.
- `listModels` (`/api/tags`), `pullModel` (`/api/pull` NDJSON progress stream with
  buffered partial lines, error-line → `OLLAMA_PULL_FAILED`), `ensureModelAvailable`
  (pull-if-absent warm-start guard with `:tag`-prefix matching).
- Deliberately stateless/DB-free (unlike the other integrations — generation is the
  point); all HTTP through `httpFetch` (SSRF guard exempts only the Ollama host).
- New env knobs: `OLLAMA_TIMEOUT_MS` (120 s), `OLLAMA_PULL_TIMEOUT_MS` (30 min),
  `OLLAMA_KEEP_ALIVE` ("5m").
- **16 unit tests**, fixtures only (no network, no DB).

## PR #11 — Itinerary generation + grounding (anti-hallucination core)

**Files:** `server/src/services/tripPlanningService.ts` (+ test)
(committed as `8cfb042`)

Three composable, stateless functions:

- `buildPrompt(candidates, ctx)` — deterministic zero-padded handles (`poi_01`…40) in
  candidate order + `handleMap` (handle → real `Poi`). The model sees **only**
  handle/name/category/address (+ cuisine tag) — never UUIDs or coordinates (asserted in
  tests). Inclusive day count from the date range; tunable stops-per-day band from
  `travelStyle` (2–3 / 3–4 / 4–6) leaned by `pace`.
- `askOllama(messages)` — thin wrapper over `chatJson` with the shared
  `itineraryJsonSchema` (format) + `itinerary` (Zod) pair; returns a schema-valid but
  **not-yet-grounded** itinerary.
- `groundItinerary(raw, handleMap)` — **the gate**: unknown handles dropped into
  `droppedHandles`; repeated handles keep first occurrence (warned); per-day orders
  re-sequenced to contiguous `1..k`; fully-invented days kept but flagged
  `empty: true`; never throws on model mistakes. Every surviving stop carries its
  resolved `poi` — the handle → real UUID/coords join.
- **12 unit tests** incl. the invariant: for any model output, no ungrounded stop
  survives. (Its `toFlatItinerary` helper was later superseded and removed in PR #12.)

## PR #12 — Synchronous planning pipeline + `finalItinerary` snapshot

**Files:** shared `common/itinerary/trip` schemas + `schemas.test.ts`, `db/types.ts`,
`tripService.ts`, `tripPlanningService.ts` (+ test), `routes/planning.routes.ts` (+ test),
`app.ts` (committed as `a9a01b6`)

- **New shared contract** `finalItinerary` (+ `lineString`, `routeSummary`, `finalStop`,
  `finalDay`): the resolved + routed snapshot — each stop carries the real POI
  (`poiId`/name/coords/address), each day a nullable route. `trip.itinerary` retyped to
  it (type change only — the jsonb column existed; **no migration**). The flat
  `itinerary`/`itineraryJsonSchema` stayed untouched as the LLM contract.
- **Persistence**: `markPlanning` / `saveTripResult` (center via `pointFromLngLat`, jsonb
  via `JSON.stringify`, `updated_at` never touched) / `saveTripError`, all scoped to
  `SINGLE_USER_ID`.
- **Orchestrator** `planTrip(db, tripId)`:
  `resolve → weather(best-effort pre-warm) → pois → prompt → ollama → ground → route → snapshot`.
  Failure policy: unknown trip is the **only** escaping error (404); every stage failure
  is persisted as `status:'error'` + `errorDetail` and returned as the trip — **never a
  500**. Empty candidates → `PLAN_NO_POIS`; zero grounded stops → `PLAN_EMPTY`.
- `routeAndAssemble` — the grounded→final join; ≥2-stop days routed via OSRM
  (`profileFor`: walking→walking, car/transit→driving), per-day best-effort
  (`route: null` + warning on a miss).
- Blocking `POST /api/trips/:id/plan` → `200 Trip` (deliberately synchronous, to validate
  correctness simply).
- **14 unit tests** + a **6-case integration test** (real PostGIS harness, all five
  integrations mocked, real grounding + persistence).

## PR #13 — Async planning job + progress

**Files:** shared `trip.schema.ts` + `schemas.test.ts`, `server/src/jobs/planJob.ts`
(+ test), `routes/planning.routes.ts` (+ test) — **currently staged, uncommitted**

- **`planStatus`** shared contract: `{ id, status, errorDetail }` for the 202 and the poll.
- **`jobs/planJob.ts`** — in-process promise-chain queue, **concurrency 1** (protects the
  single local Ollama model). Synchronous `inFlight`/`tail` updates give the key
  invariants: `isPlanning` true the instant `enqueuePlan` returns; duplicate enqueues are
  no-ops; `whenSettled()` immediately includes the new job; never rejects (`planTrip`
  owns the failure policy). `planTrip` itself untouched.
- **Routes**: `POST /:id/plan` → 404 unknown / `markPlanning` (also recovers rows stuck
  in `planning` after a restart — accepted v1 limitation) / `void enqueuePlan` →
  **202 `PlanStatus`** immediately. `GET /:id/plan/status` → the poll (source of truth).
  Coarse poll chosen over SSE deliberately (SSE arrives with PR #18).
- **4 DB-free unit tests** proving non-blocking, idempotent, serial, error-swallowing
  behavior with controlled deferreds; the integration test **migrated** from the sync
  `200 Trip` contract to 8 async cases (202-then-ready, failure→error never 500,
  grounding authoritative, double-submit runs once, draft poll, `PLAN_NO_POIS`, 404/422
  on both endpoints).

---

## Merge-gate results (every PR)

| Check | Result |
| --- | --- |
| `npm run lint` | ✅ clean on all four PRs |
| `npm run typecheck` | ✅ clean on all four PRs (shared rebuilt each time) |
| `npm run test` | ✅ every suite runnable on this machine passes; see caveat |

**Standing caveat:** this machine has **no container runtime** (Docker/Colima/Podman), so
the DB-backed suites (testcontainers + PostGIS) — including the planning integration
tests from PRs #12–#13 — collect cleanly but skip locally. Verified via `git stash` (PR
#10) that clean `main` behaves identically, so it's environmental, not regression. CI
provides Docker and runs them. Everything DB-free — including all of PR #10, all of PR
#11, PR #12's unit layer, and PR #13's job runner — passes locally: **86 non-Docker tests
green** as of PR #13 (shared 33 + server 53).

## Cumulative surface added

- **Shared:** `lineString`, `routeSummary`, `finalStop`, `finalDay`, `finalItinerary`,
  `planStatus` (+ retyped `trip.itinerary`). Flat `itinerary` / `itineraryJsonSchema`
  untouched throughout.
- **Server:** `integrations/ollama.ts`; `services/tripPlanningService.ts` (prompt/
  generate/ground/route/plan); `jobs/planJob.ts`; `routes/planning.routes.ts`
  (`POST /:id/plan` 202 + `GET /:id/plan/status`); persistence trio in `tripService.ts`;
  3 Ollama env vars. **No DB migrations, no client code, no new tables** — exactly as
  scoped.
- **Tests:** 16 (ollama) + 12→14 (planning service) + 4 (job) unit; 6→8-case planning
  integration; shared schema tests grown to 33.

## Process & git state

Per each prompt's git instructions: implementation files staged explicitly (never
`git add -A` after PR #10, where the prompt required it and swept in `PR-10-PROMPT.md` —
flagged to the reviewer), never committed/branched/pushed by me; the reviewer committed
each staged diff (`39028f6`, `8cfb042`, `a9a01b6`). **Current state:** PR #13's six files
are staged and awaiting review on branch `feat/11-itinerary-grounding` (the checkout moved
from `main` to this branch mid-session, not by me — worth reconciling before merging).
All `PR-*-PROMPT.md` / `PR-*-REPORT.md` files (and this report) are untracked.
