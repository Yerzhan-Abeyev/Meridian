# PR #13 Report — Async planning job + progress

## What was built

Planning is now **non-blocking**: `POST /api/trips/:id/plan` enqueues the PR #12 pipeline
into a small in-process job runner and returns **202 immediately**; the frontend (PR #14)
observes the `draft → planning → ready | error` lifecycle via a new status poll.
`planTrip` and every pipeline stage are **untouched** — this PR is purely the async
wrapper + progress contract. No SSE, no external queue, no DB migration.

### A. `@meridian/shared` — the progress contract

- `trip.schema.ts`: added `planStatus` / `PlanStatus` after `tripStatus` —
  `{ id: uuid, status: tripStatus, errorDetail: string | null }`, the lightweight
  lifecycle view returned by the 202 and the poll. Barrel untouched (`export *` covers it).

### B. `server/src/jobs/planJob.ts` (new) — in-process serial job runner

A promise-chain queue, **concurrency 1** (one plan at a time protects the single local
Ollama model). Wraps `planTrip` as a black box:

- `enqueuePlan(db, tripId)` — schedules a background plan and returns that job's promise
  (HTTP fires-and-forgets it via `void`; tests await it). **Idempotent**: `inFlight` is
  added synchronously, so a duplicate enqueue while queued/running is a no-op. **Never
  rejects**: `planTrip` owns the failure policy (persists `status:'error'` itself); an
  unexpected throw is caught + logged here.
- `isPlanning(tripId)` — true the instant `enqueuePlan` returns, cleared on job finish.
- `whenSettled()` — resolves when the queue drains (`tail` is extended synchronously, so a
  call right after `enqueuePlan` includes the new job); `_resetForTests()` for isolation.

### C. `server/src/routes/planning.routes.ts` — enqueue + poll

- `POST /:id/plan` → **202 `PlanStatus`**: 404 on unknown trip; if not in-flight in this
  process, `markPlanning` (so an immediate poll already reads `planning` — this also lets
  a fresh POST recover a row left stuck in `planning` by a process restart, the accepted
  v1 limitation) then `void enqueuePlan`.
- `GET /:id/plan/status` → **200 `PlanStatus`** — the source of truth after the 202.
- `app.ts` unchanged: the router was already mounted at `/api/trips`.

Progress granularity is deliberately the coarse status **poll**, not SSE — fine-grained
per-stage progress would require instrumenting `planTrip` (out of scope; SSE arrives with
the assistant in PR #18).

## Tests

- **Shared** (`schemas.test.ts`, 28 passing): `planStatus` round-trip — valid parses
  (nullable `errorDetail`, error variant), bad status / bad uuid rejected.
- **Unit** (`jobs/planJob.test.ts`, new, 4 passing — DB-free, mocked `planTrip`): all four
  merge-gate behaviors verified locally with manually-controlled deferreds:
  non-blocking (synchronous return, `isPlanning` true before the deferred resolves,
  cleared after settle); idempotent (double enqueue ⇒ one `planTrip` call); serial
  (second job's start observably gated on the first's resolution via an order log);
  error-swallow (`whenSettled` resolves on rejection, state clears, queue not poisoned,
  `console.error` spied + asserted).
- **Integration** (`planning.routes.test.ts`, migrated, 8 cases): same harness (real
  PostGIS, both routers, mocked integrations; real `planTrip` runs inside the real job
  runner; `beforeEach` drains + `_resetForTests`). Rewritten from the sync `200 Trip`
  contract to: 202-then-ready with the persisted snapshot re-checked; failed stage →
  202 then `status:"error"` + detail, never a 500; grounding still authoritative (bogus
  handle absent from snapshot); double-submit while in-flight (geocode held pending) →
  both 202, pipeline runs once; fresh draft polls as `draft`; `PLAN_NO_POIS` (kept from
  PR #12); unknown uuid → 404 and non-uuid → 422 on **both** endpoints.

## Merge gate

- `npm run lint` ✅
- `npm run typecheck` ✅ (shared rebuilt)
- `npm run test` — every suite runnable without Docker passes (shared 33; server 53 incl.
  the 4 new job tests). DB-backed suites — including the migrated integration test — are
  skipped **locally only** (no Docker/Colima/Podman on this machine, unchanged situation
  since PR #10); they run in CI. The job runner's async semantics are covered by the
  DB-free unit suite, which does run locally.

## Out of scope (respected)

`planTrip`/pipeline/`finalItinerary` untouched; no SSE/websockets/per-stage events; no
durable queue, retries, or startup sweep (documented v1 limitation + idempotent-re-enqueue
recovery); no client code; no DB migration.

## Status

Staged (uncommitted), exactly:
`packages/shared/src/{trip.schema,schemas.test}.ts`,
`server/src/jobs/{planJob,planJob.test}.ts`,
`server/src/routes/{planning.routes,planning.routes.test}.ts`.
No `git add -A`; all `PR-*-PROMPT/REPORT.md` files left untracked. Note: still on branch
`feat/11-itinerary-grounding` (where the reviewer committed PRs #11–#12); the staged diff
sits on top of it.
