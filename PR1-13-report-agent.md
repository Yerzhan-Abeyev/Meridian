# Full-Stack Review — PRs #1–#13 vs. Action Plan

**Reviewer role:** experienced full-stack developer independently verifying that every feature
promised by action-plan PRs #1–#13 actually shipped.
**Method:** read the entire codebase at `HEAD` (branch `feat/11-itinerary-grounding`,
commit `9898de1`) — every migration, service, integration, route, middleware, schema, and
test file — cross-checked each against the plan's *Scope / Out-of-scope / Tests / Merge
gate*, and re-ran everything runnable on this machine. Self-authored reports
(`PR-*-REPORT.md`) were treated as claims to verify, not evidence.

---

## Verdict at a glance

| PR | Title | Scope | Tests | Merge gate | Verdict |
|----|-------|-------|-------|-----------|---------|
| 1 | Monorepo scaffolding & CI | ✅ full (+extras) | ✅ | ✅ | **Pass** |
| 2 | Shared Zod contract package | ✅ full | ✅ 33 | ✅ | **Pass** |
| 3 | DB: Kysely + PostGIS + migrations | ✅ full | ✅ (CI) | ✅ | **Pass** (deviation noted) |
| 4 | Backend foundation | ✅ full | ✅ | ✅ | **Pass** |
| 5 | Trip CRUD | ✅ full (+extra) | ✅ (CI) | ✅ | **Pass** |
| 6 | Geocoding (Nominatim) | ✅ full | ✅ (CI) | ✅ | **Pass** (etiquette note) |
| 7 | Weather (Open-Meteo) | ✅ full | ✅ (CI) | ✅ | **Pass** |
| 8 | POIs (Overpass) | ✅ full | ✅ (CI) | ✅ | **Pass** (1 quality gap found) |
| 9 | Routing (OSRM) | ✅ full | ✅ (CI) | ✅ | **Pass** |
| 10 | Ollama client + model mgmt | ✅ full | ✅ 16 | ✅ | **Pass** (helpers unwired) |
| 11 | Generation + grounding | ✅ full | ✅ 14 | ✅ | **Pass** |
| 12 | Planning pipeline (sync) | ✅ full* | ✅ (CI) | ✅ | **Pass** |
| 13 | Async planning job + progress | ✅ full | ✅ 4 + 8 (CI) | ✅ | **Pass** |

\* PR #12's synchronous `POST /plan → 200` was deliberately superseded by #13's `202`
contract; it exists in history (`a9a01b6`) but not at `HEAD`. Correct evolution.

**Bottom line: every feature promised by PRs #1–#13 is present, implemented at or above
the plan's bar, and tested.** Nothing in any merge gate is missing. The backend is
genuinely feature-complete for the frontend (PR #14) to build against. I found **one
substantive functional gap** the plan doesn't cover (POI candidate reuse ignores
interests — §Findings #1), a handful of minor loose ends, and several places where the
implementation *exceeds* the plan.

---

## What I verified by execution (this machine, no container runtime)

| Check | Result |
|---|---|
| `npm run lint` | ✅ clean |
| `npm run typecheck` (all workspaces, shared rebuilt) | ✅ clean |
| `@meridian/shared` tests | ✅ 33/33 pass |
| Server DB-free tests (ollama 16, planning 14, planJob 4, httpFetch, ssrfGuard 8, errorHandler, config, health) | ✅ 53/53 pass |
| Server DB-backed tests (testcontainers + PostGIS: migrations, geo, cache, trips, geocode, weather, pois, routing, planning-async) | ⚠️ 51 skipped + `migrate.test.ts` hook-fails — **no Docker here; these run in CI** (ubuntu runners provide Docker) |
| Raw-`fetch` bypass audit (`grep` for `fetch(` outside `lib/httpFetch.ts`) | ✅ none — every outbound call goes through `httpFetch` → `ssrfGuard` |

The DB-backed suites' *content* was reviewed line-by-line even though they couldn't
execute here; their assertions match the merge gates (details per PR below).

---

## PR-by-PR assessment

### PR #1 — Monorepo scaffolding & CI → **Pass**

Everything in scope exists: npm workspaces (`packages/*`, `server`, `client`),
[tsconfig.base.json](tsconfig.base.json) (strict **plus** `noUncheckedIndexedAccess` —
above the bar), flat-config ESLint + Prettier ([eslint.config.js](eslint.config.js) —
modern replacement for the plan's `.eslintrc`), [.env.example](.env.example),
[docker-compose.yml](docker-compose.yml) (postgis 16-3.4 + adminer + healthcheck), root
`dev/build/test/lint/typecheck` scripts, `GET /api/health` +
[app.test.ts](server/src/app.test.ts), CI running lint/typecheck/test on Node 26.
**Extras:** Makefile, `.nvmrc`, LICENSE, a README that already documents setup.
**Deviation (documented):** DB published on host port **5433** (5432 occupied on the dev
machine) — consistently reflected in compose, `.env.example`, config default, and README.

### PR #2 — Shared Zod contract package → **Pass**

All six schema files (`common`, `trip`, `itinerary`, `weather`, `place`, `chat`) exist and
match the design's shapes; the JSON-Schema emitter is
[index.ts:14](packages/shared/src/index.ts#L14) — `z.toJSONSchema(itinerary, { target: "draft-7" })`,
generated from the same Zod source so the LLM grammar cannot drift. Tests: 28 round-trip
cases + 5 JSON-Schema cases **including an Ajv compile check and a closed-schema
(unknown-property rejection) check** — exactly the plan's merge gate. `place`/`chat`
schemas are correctly dormant until PRs #17/#18. Imports cleanly from the server (the
client consumes it in PR #14).

### PR #3 — DB: Kysely + PostGIS + initial migrations → **Pass**

- [0001_init.ts](server/src/db/migrations/0001_init.ts): `trips` (status CHECK, date
  CHECK, single-user `owner_id` default), `pois` (`UNIQUE(source, source_id)`,
  `geography(Point,4326)`), four cache tables (`geocode/weather/route/wiki`) with
  `expires_at` indexes, and the `set_updated_at` trigger. Fully reversible `down`
  (extension dropped CASCADE, with a justifying comment).
- [0002_postgis.ts](server/src/db/migrations/0002_postgis.ts): the GiST spatial index as
  its own step — **so the seeded-DB migration test can prove it applies on a populated
  table**, which [migrate.test.ts:84-](server/src/db/migrate.test.ts#L84) does (design
  §8.4, verbatim from the plan).
- [lib/geo.ts](server/src/lib/geo.ts): the point mappers **plus** `withinMeters`,
  `intersectsBbox`, and KNN `<->` ordering — more than the plan asked.
- Migrator runs on boot ([index.ts](server/src/index.ts)); static migration registry with
  a sound rationale (tsx/vitest/node parity); `migrateToBottom` for full teardown.
- Tests cover: up→down full reversal (tables + index + trigger), the seeded-DB case, geo
  round-trip, `ST_DWithin` proximity ordering, and the trigger advancing `updated_at`.
- Out-of-scope respected: no `users` / `place_comments`.

**Deviation (improvement):** the plan put "all v1 tables" across 0001+0002 with PostGIS in
0002; here 0001 creates the extension + all tables and 0002 is index-only. The
re-partition is deliberate and better — it's what makes the seeded-index test meaningful.
**Note:** there is no `poi_cache` table — POI caching rides on `pois.last_fetched`
freshness (see PR #8), so a table for it would be redundant.

### PR #4 — Backend foundation → **Pass**

- [config.ts](server/src/config.ts): zod-parsed env, fail-fast singleton with an
  aggregated per-key error message; `loadConfig(env)` injectable so tests exercise the
  failure path without killing the process. All TTLs/bases/UA centralized.
- [middleware](server/src/middleware/): `validate` (body/query/params → 422 envelope,
  parsed values on `res.locals.validated`), `errorHandler` (ApiError → exact envelope +
  `requestId`; unknown → 500 INTERNAL, **`details` never leaks to the wire** — documented
  in [errors.ts](server/src/lib/errors.ts)), `requestId` (honors sane inbound
  `X-Request-Id`, echoes header).
- [httpFetch.ts](server/src/lib/httpFetch.ts): per-attempt AbortController timeout, one
  retry on 5xx/rejection, UA injection, and composition of a caller's signal via
  `AbortSignal.any` (what lets Ollama calls be cancellable later).
- [ssrfGuard.ts](server/src/lib/ssrfGuard.ts): blocks loopback/private/link-local/
  unique-local/IPv4-mapped/zone-id'd literals, DNS-resolves hostnames and checks every
  address, treats malformed input as unsafe, exempts exactly the configured Ollama host.
  The bracketed-IPv6 edge got its own fix commit (`ae3f51e`) and `it.each` block-case
  tests (8 pass locally).
- [cache.ts](server/src/lib/cache.ts): `getOrFetch` honoring `expires_at`, upsert on
  conflict; tests cover miss/hit/expired/geocode-keyed — all four merge-gate bullets.

### PR #5 — Trip CRUD → **Pass** (above the bar)

[tripService.ts](server/src/services/tripService.ts) + [trips.routes.ts](server/src/routes/trips.routes.ts):
create/get/list/delete, `SINGLE_USER_ID` matching the migration default (documented as a
MUST-equal invariant), one canonical projection converting geography → `lat/lng` and
timestamps → ISO-8601 UTC. The plan asked for "a simple cursor"; the implementation is a
proper **keyset pagination** (`(created_at, id) <` tuple predicate, base64url cursor,
garbage cursor → clean 400 `INVALID_CURSOR`). Integration tests hit real PostGIS and cover
201/422/404/204 + pagination + entity round-trip. Later, PR #12 added the persistence trio
(`markPlanning`/`saveTripResult`/`saveTripError`) here, all owner-scoped, `updated_at`
left to the trigger.

### PR #6 — Geocoding (Nominatim) → **Pass** (one etiquette note)

[geocode.ts](server/src/integrations/geocode.ts): jsonv2 `/search` behind `httpFetch`
(UA comes from the global wrapper), normalized cache key (trim/collapse/lowercase), 30-day
TTL, correct `boundingbox` `[S,N,W,E]` mapping (tested by name), full ApiError taxonomy
(422 too-short / 404 not-found / 502 upstream / 502 bad-response), and a re-`parse` guard
against corrupt cache rows. Internal-only (no public route) — as planned.
**Note:** the plan's "≤1 req/s etiquette" is met *implicitly* (30-day cache + single-user
+ one call per plan) — there is no explicit throttle. Acceptable for v1; see Findings #4.

### PR #7 — Weather (Open-Meteo) → **Pass**

[weather.ts](server/src/integrations/weather.ts): forecast within a 16-day horizon;
**climatology fallback** that averages `CLIMATOLOGY_YEARS` (10) of archive data matched by
month-day — with leap-day (`02-29 → 02-28`) and year-crossing range handling, modal WMO
code, and `precipitationProbabilityPct: null` for historical mode (honest labeling).
`mode:"forecast"|"climatology"` present; cache 4 h (within the plan's 3–6 h band) keyed by
mode + rounded coords + range; 92-day span guard. [weather.routes.ts](server/src/routes/weather.routes.ts)
serves `GET /api/weather` with coordinate/date validation. Tests cover near→forecast,
far→climatology, cache hit, and the 422s — the merge gate verbatim.

### PR #8 — POIs (Overpass) → **Pass** (with the review's most substantive finding)

[pois.ts](server/src/integrations/pois.ts): interest → Overpass tag filters (tunable v1
mapping for all 8 interests), one batched `nwr` query per bbox, response validation,
dedupe by `type/id`, **prominence heuristic exactly as planned** (name required;
wiki-linked dominates at +1,000,000; then tag richness), cap 40, upsert on
`(source, source_id)`, and candidate selection via `ST_Intersects(bbox)` ordered by KNN
`<->` nearest-first — the design §8.2 query. Freshness caching via `pois.last_fetched`
(7 d). Tests cover cap+dedupe+persistence, proximity ordering, cache hit, both failure
codes, and tag/category/address round-trip — every merge-gate bullet.
**However:** candidate *reuse* ignores interests — see Findings #1. The plan's letter is
satisfied; trip quality for a specific scenario is not.

### PR #9 — Routing (OSRM) → **Pass**

[routing.ts](server/src/integrations/routing.ts): `/route/v1/{profile}/{lng,lat;…}` with
`overview=full&geometries=geojson`, order preserved (no optimization — explicitly matching
the plan's v1 trade-off), distance + duration + LineString returned, cached 30 d in
`route_cache` keyed by **sha256 of profile + rounded ordered coords** (coordinate rounding
stabilizes the key), env-configurable base (demo → self-host). Tests: 3-point route, cache
hit, `ROUTE_TOO_FEW_POINTS` 422, `code!=Ok`, upstream/bad-response, and **profile
segregation in the cache key**. Merge gate met.

### PRs #10–#13 — LLM stack → **Pass** (previously deep-verified)

Re-confirmed this session; full detail in `PR10-13-external-agent-report.md`. Summary:

- **#10** [ollama.ts](server/src/integrations/ollama.ts): `chatJson` (top-level JSON-Schema
  `format`, `think:false`, `keep_alive`, `temperature:0`, `retries:0`, envelope + output
  Zod-validated), `listModels`, `pullModel` (buffered NDJSON), `ensureModelAvailable`;
  SSRF exemption; 3 env knobs in config + `.env.example`; 16 fixture-only tests.
- **#11** [tripPlanningService.ts](server/src/services/tripPlanningService.ts):
  `buildPrompt` (deterministic `poi_NN` handles; **no UUIDs/coords ever reach the model —
  asserted**), `askOllama`, `groundItinerary` (unknown handles dropped, repeats deduped,
  orders re-sequenced, empty days flagged, never throws). The no-ungrounded-stop-survives
  invariant is tested against arbitrary model output. The plan's #1 risk, handled.
- **#12**: `planTrip` composes `resolve → weather → pois → prompt → ollama → ground →
  route → snapshot`; failure policy (only unknown-trip escapes; every stage failure →
  persisted `status:'error'`, never a 500; `PLAN_NO_POIS`/`PLAN_EMPTY`); `finalItinerary`
  snapshot persisted; per-day best-effort routing with `profileFor` mobility mapping.
- **#13** [planJob.ts](server/src/jobs/planJob.ts): serial (concurrency 1), idempotent,
  non-blocking, never-rejecting promise-chain queue wrapping an untouched `planTrip`;
  `POST /:id/plan → 202 PlanStatus` + `GET /:id/plan/status` poll; stuck-`planning`
  recovery on re-POST; 4 deferred-controlled unit tests + the 8-case async integration
  suite.

---

## Cross-cutting conventions audit (the plan's reusable checklist)

| Convention | Status |
|---|---|
| Every PR includes tests; lint + typecheck clean | ✅ 86 DB-free tests green locally; 51 DB-backed asserted in CI; lint/typecheck verified clean |
| DB PRs: migrations up **and** down against seeded PostGIS in CI | ✅ both cases exist in `migrate.test.ts`; CI (ubuntu, Docker available) runs them |
| Inputs & external responses validated with shared Zod schemas | ✅ every integration validates the upstream body **and** re-parses cache reads; every route validates via `validate()` |
| No outbound fetch bypasses `httpFetch` + `ssrfGuard` (Ollama exempt) | ✅ grep-verified: zero raw `fetch` outside `lib/httpFetch.ts` |
| No place facts sourced from the LLM | ✅ enforced at both prompt input (no coords/UUIDs) and output (grounding gate), both tested |
| Docs/README/`.env.example` updated when surface changed | ✅ `.env.example` complete and current; README accurate for setup (see Findings #6 for staleness nit) |
| Branch/commit conventions | ✅ conventional-commit titles throughout history |

---

## Findings (ranked)

None block PR #1–#13 sign-off; #1 deserves a fix before or alongside the frontend work.

1. **POI candidate reuse ignores interests** *(functional gap — the one real defect found).*
   [pois.ts:163-171](server/src/integrations/pois.ts#L163-L171): `hasFreshPois(bbox)` asks
   only "does *any* fresh POI intersect this bbox?", and `selectCandidates` filters by bbox
   + proximity but **never by category/interest**. Scenario: Trip A ("food") for Paris
   populates ~40 restaurants; within 7 days Trip B ("art") for Paris finds fresh rows →
   skips Overpass entirely → the *art* trip's LLM candidates are… restaurants. The
   grounding layer guarantees the stops are real, but they're the wrong kind of real. Same
   mechanism affects partially-overlapping bboxes (a neighboring destination's fringe POIs
   can suppress a fetch). Fix options: include interests in the freshness check (e.g.
   fetch when requested categories aren't represented), or filter `selectCandidates` by
   the interest→category mapping. The plan's test list didn't ask for this case, which is
   why it survived; it will surface as "why is my art trip full of cafés" in real use.

2. **Model-management helpers are wired to nothing** *(carry-over from the PR #10 review).*
   `listModels`/`pullModel`/`ensureModelAvailable` have no caller — no boot warm-start, no
   script, no route. First plan on a fresh install fails `OLLAMA_UPSTREAM` instead of
   pulling. (The Makefile's `models:` target even pulls `llama3.2:3b` — **not** the
   configured default `qwen2.5:7b-instruct` — so the one operator affordance that exists
   pulls the wrong model.) ~3 lines at boot, or fix the Makefile target.

3. **DB-backed suites fail (not skip) without a container runtime.** There's no
   `describe.skipIf(noDocker)` guard: on a machine without Docker, `npm run test` exits
   non-zero with hook errors (observed: 51 skipped + 2 hook-failures). CI is unaffected,
   but the "all green locally" experience only exists on Docker-equipped machines. A small
   runtime-detection guard would make local runs honest instead of noisy.

4. **Nominatim/archive etiquette is implicit, not enforced.** No throttle anywhere;
   geocoding relies on the 30-day cache, and climatology fires `CLIMATOLOGY_YEARS` (10)
   archive requests in a single `Promise.all` burst. Fine at single-user scale, and the
   plan's risk map only demands fixture-based tests (respected — no test touches the
   network), but a runaway loop would have no guard. Worth a note for PR #20 hardening.

5. **Known accepted v1 limitations (documented in code, re-confirmed):** a process restart
   mid-plan leaves `planning` rows recoverable only by re-POST (no reaper — deferred to
   #20); weather is a cache pre-warm, not part of the snapshot (client reads
   `GET /api/weather` — PR #15 must know this); fully-hallucinated days persist as
   `empty:true` days for the UI to present; grounding warnings live only in
   `finalItinerary.warnings`, not in `PlanStatus`.

6. **README staleness nit:** still says "Status: early scaffolding … features land in
   subsequent PRs" while 13 PRs of features exist, and it never mentions Ollama as a
   prerequisite (the Makefile hints at it). The full README overhaul is planned for #20,
   so this is a nit, not a gap.

---

## Where the implementation exceeds the plan

- `noUncheckedIndexedAccess` on top of `strict` (few teams turn this on; it shows).
- Keyset pagination with cursor validation where "a simple cursor" was asked (#5).
- Cache reads are re-validated against schemas everywhere (corrupt-row defense the plan
  never demanded).
- Climatology handles leap days, year-crossing ranges, and modal weather codes (#7).
- The 0001/0002 migration re-partition that makes the seeded-index test genuinely prove
  something (#3).
- SSRF guard depth: IPv4-mapped IPv6, zone IDs, bracketed literals, malformed-input-is-
  unsafe — plus a dedicated regression commit (#4).
- The grounding invariant enforced at *both* prompt-input and output boundaries (#11).

---

## What is *not* built (correctly — it belongs to PRs #14–#20)

Frontend beyond the Vite scaffold (#14–#16), Wikipedia enrichment + `/api/places/:poiId`
(#17 — though `wiki_cache` and `placeDetails` already wait for it), assistant chat/SSE
(#18–#19 — `chat` schemas ready), helmet/CORS/rate-limiting/cache-cleanup-cron/Dockerfiles/
e2e (#20). No stray half-implementations of future PRs were found — scope discipline held.

---

## Recommendation

**Sign off on PRs #1–#13: the action plan's steps 1–13 are fully and faithfully
delivered**, with a codebase quality noticeably above the plan's minimum bar. Before the
frontend makes these behaviors user-visible, I recommend:

1. **Fix Finding #1** (interest-aware POI freshness/selection) — it directly degrades the
   product's core output for repeat destinations, and it's a contained change in
   `pois.ts` + one new test case.
2. Close the model-management loose end (#2) and correct the Makefile `models` target.
3. Optionally add the no-Docker skip guard (#3) to make local `npm run test` truthful.

Everything else is either an accepted-and-documented v1 limitation or scheduled later in
the plan.
