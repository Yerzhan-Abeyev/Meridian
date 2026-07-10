# Coding-agent task — PR #13: Async planning job + progress

## Role & context

You are implementing **PR #13** of **Meridian** — a self-hosted PERN
(PostgreSQL+PostGIS · Express · React · Node) personal travel guide driven by a **local
Ollama LLM** (no paid APIs). Monorepo: `@meridian/shared` (Zod contracts), `@meridian/server`
(Express API), `@meridian/client` (React).

PRs #1–#12 are merged and `main` is green. PR #12 built the **synchronous** planning pipeline:
`planTrip(db, tripId): Promise<Trip>` (in `services/tripPlanningService.ts`) runs
`resolve → weather → pois → prompt → ollama → ground → route → snapshot`, sets the trip
`status`, and stores a `finalItinerary`. It is currently exposed by a **blocking**
`POST /api/trips/:id/plan` that awaits the whole pipeline and returns `200 Trip`.

**The problem:** local LLM generation takes many seconds. A blocking request is poor UX and
times out reverse proxies. **Your job:** make planning **non-blocking** — wrap (do **not**
rewrite) `planTrip` in a small in-process job runner, change `POST /:id/plan` to **enqueue and
return `202` immediately**, and add a **status poll** endpoint so the frontend (PR #14) can
observe the `draft → planning → ready | error` lifecycle. Single-user, single-process: an
in-memory queue is exactly right — no external queue, no horizontal scaling.

## Study these first (match their style exactly)

- `server/src/services/tripPlanningService.ts` — `planTrip(db, tripId): Promise<Trip>`. **Treat
  it as a black box: do not modify it.** It already owns the full failure policy (only an
  unknown trip throws `404`; every stage failure is caught and persisted as `status:'error'`; it
  starts by calling `markPlanning`). Your runner just calls it in the background.
- `server/src/services/tripService.ts` — `getTrip(db, id): Promise<Trip | null>`,
  `markPlanning(db, id): Promise<void>` (sets `status='planning'`), `SINGLE_USER_ID`.
- `server/src/routes/planning.routes.ts` — the current **synchronous** route you are replacing.
- `server/src/routes/planning.routes.test.ts` — the PR #12 integration test. **Its POST-/plan
  cases assert `200 Trip` and MUST be rewritten to the new async contract** (see Tests).
- `server/src/routes/trips.routes.ts` + `.test.ts` — router + test-harness style (real PostGIS
  via `startTestDb()` + `migrateToLatest`, hand-built `app`, `supertest`, `validate({params})`,
  `res.locals.validated.params`, `ApiError(404,"NOT_FOUND",…)`).
- `packages/shared/src/trip.schema.ts` — where `tripStatus` lives; you add `planStatus` here.

## Conventions (non-negotiable)

- **ESM**: relative imports use the `.js` extension; `import type` for type-only imports.
- Validate inputs with Zod; errors are `ApiError` → the envelope.
- Strict TypeScript; keep `lint` + `typecheck` clean. Do not leave floating promises — use the
  `void` operator on the deliberate fire-and-forget enqueue.
- **Do not rewrite `planTrip`** or any pipeline stage. This PR is purely the async wrapper +
  progress contract.

---

## Scope — build in this order

### A. `@meridian/shared` — the progress contract

**`packages/shared/src/trip.schema.ts`** — add (after `tripStatus`):
```ts
// Lightweight lifecycle view returned by enqueue (202) and the status poll.
export const planStatus = z.object({
  id: z.uuid(),
  status: tripStatus,
  errorDetail: z.string().nullable(),
});
export type PlanStatus = z.infer<typeof planStatus>;
```
The barrel (`index.ts`) already `export *`s this file — no change needed there. Add a small
round-trip test to `packages/shared/src/schemas.test.ts` (valid `planStatus` parses; bad `status`
rejected).

### B. `server/src/jobs/planJob.ts` (new) — in-process serial job runner

A **promise-chain serial queue** (concurrency 1 — one plan at a time protects the single local
Ollama model from thrashing). It wraps `planTrip`; it does not re-implement any pipeline logic.

```ts
import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { planTrip } from "../services/tripPlanningService.js";

const inFlight = new Set<string>();
let tail: Promise<void> = Promise.resolve();

/** True if a plan for this trip is queued or running in THIS process. */
export function isPlanning(tripId: string): boolean {
  return inFlight.has(tripId);
}

/**
 * Schedule a background plan for `tripId` and return a promise that resolves when
 * THAT job finishes. The HTTP handler ignores the promise (fire-and-forget);
 * tests await it. Idempotent: a trip already queued/running is not enqueued twice.
 * Runs serially (concurrency 1). Never rejects — planTrip's own failure policy
 * persists status:'error'; any unexpected throw is caught and logged here.
 */
export function enqueuePlan(db: Kysely<Database>, tripId: string): Promise<void> {
  if (inFlight.has(tripId)) return tail;   // idempotent — already scheduled/running
  inFlight.add(tripId);
  tail = tail.then(async () => {
    try {
      await planTrip(db, tripId);
    } catch (err) {
      console.error(`plan job for trip ${tripId} threw unexpectedly:`, err);
    } finally {
      inFlight.delete(tripId);
    }
  });
  return tail;
}

/** Resolves when the current queue has fully drained. For tests / graceful shutdown. */
export function whenSettled(): Promise<void> {
  return tail;
}

/** Test-only: clear queue state between tests. */
export function _resetForTests(): void {
  inFlight.clear();
  tail = Promise.resolve();
}
```
Notes to preserve: `inFlight` is added **synchronously** in `enqueuePlan` (so `isPlanning` is
true the instant it returns and a duplicate enqueue is a no-op); `tail` is extended
synchronously too, so `whenSettled()` called right after `enqueuePlan` includes the new job.

### C. `server/src/routes/planning.routes.ts` — async enqueue + status poll

Rewrite `createPlanningRouter` to expose two routes:

```ts
// POST /api/trips/:id/plan → 202 PlanStatus (enqueue; returns immediately)
router.post("/:id/plan", validate({ params: idParams }), async (_req, res) => {
  const { id } = res.locals.validated.params as { id: string };
  const trip = await getTrip(db, id);
  if (!trip) throw new ApiError(404, "NOT_FOUND", "Trip not found");

  // Idempotent: if a plan is genuinely in-flight in this process, don't double-enqueue —
  // just report current status. Otherwise (draft/ready/error, OR a 'planning' row left
  // stuck by a prior process restart) (re)enqueue and flip to 'planning' immediately so a
  // status poll right after the 202 already reads 'planning'.
  if (!isPlanning(id)) {
    await markPlanning(db, id);
    void enqueuePlan(db, id);
  }
  const status = isPlanning(id) || trip.status === "planning" ? "planning" : trip.status;
  res.status(202).json({ id, status, errorDetail: trip.errorDetail } satisfies PlanStatus);
});

// GET /api/trips/:id/plan/status → 200 PlanStatus (poll)
router.get("/:id/plan/status", validate({ params: idParams }), async (_req, res) => {
  const { id } = res.locals.validated.params as { id: string };
  const trip = await getTrip(db, id);
  if (!trip) throw new ApiError(404, "NOT_FOUND", "Trip not found");
  res.json({ id: trip.id, status: trip.status, errorDetail: trip.errorDetail } satisfies PlanStatus);
});
```
(After `await markPlanning`, the DB row is `planning`; you may re-read or just report `"planning"`
in the 202 body — the poll endpoint is the source of truth thereafter.) Import `getTrip` +
`markPlanning` from `tripService.js`, `enqueuePlan`/`isPlanning` from `../jobs/planJob.js`,
`planStatus`/`PlanStatus` types from `@meridian/shared`.

`app.ts` needs **no change** — the planning router is already mounted at `/api/trips`, and the two
paths above live inside it.

### Progress granularity — choose the poll (not SSE)

Use the `GET …/plan/status` **poll** for v1: the coarse `draft/planning/ready/error` lifecycle is
all the frontend needs, and it keeps `planTrip` an untouched black box. (Fine-grained per-stage
progress would require instrumenting the pipeline — out of scope. SSE streaming arrives with the
assistant in PR #18; do not build SSE here.)

---

## Out of scope (do NOT do)

- Modifying `planTrip` or any pipeline stage; changing the `finalItinerary` snapshot.
- SSE / websockets / per-stage progress events.
- A distributed/durable queue, retries, or cross-process coordination (single-user, in-process).
- Any client code (PR #14). Auth, rate limiting (PR #20).
- Persisting job state to the DB. (Known, accepted v1 limitation: a process restart mid-plan
  leaves a row stuck in `planning`; the idempotent re-enqueue above lets a fresh `POST /plan`
  recover it. A startup sweep is a later-PR concern — do not add it.)

---

## Tests

### Unit — `server/src/jobs/planJob.test.ts` (new; DB-free, mock `planTrip`)
```ts
vi.mock("../services/tripPlanningService.js", () => ({ planTrip: vi.fn() }));
```
`beforeEach(_resetForTests)`. Cases:
1. **Non-blocking / fast return:** make `planTrip` return a manually-controlled deferred that
   stays pending; assert `enqueuePlan` returns synchronously and `isPlanning(id)` is `true`
   *before* the deferred resolves; resolve it → `whenSettled()` resolves and `isPlanning(id)`
   becomes `false`.
2. **Idempotent:** two `enqueuePlan` calls for the same id while in-flight ⇒ `planTrip` called
   **once**.
3. **Serial (concurrency 1):** enqueue two different ids; assert the second `planTrip` call does
   not start until the first deferred resolves (track call/resolve order).
4. **Errors swallowed:** `planTrip` rejects ⇒ `whenSettled()` still resolves (no unhandled
   rejection), `isPlanning` clears, and a later enqueue still runs.

### Integration — update `server/src/routes/planning.routes.test.ts`
Keep the PR #12 harness (real PostGIS, both routers, `supertest`, integrations mocked so the real
`planTrip` runs deterministically). Import `whenSettled`/`_resetForTests` from the job module;
`beforeEach(_resetForTests)`. **Rewrite the POST-/plan cases** from the old `200 Trip` to the async
contract:
1. **Enqueue returns 202 fast:** stub the integrations for success; `POST /:id/plan` → **202**,
   body is `PlanStatus` with `status:"planning"`. Then `await whenSettled()`; `GET …/plan/status`
   → `status:"ready"`; `GET /api/trips/:id` → the persisted `finalItinerary`.
2. **Failure path:** make a stage integration reject (e.g. `resolveDestination`) → `POST` still
   **202**; after `whenSettled()`, status poll → `status:"error"` with a non-empty `errorDetail`;
   **never a 500**.
3. **Grounding still authoritative:** `chatJson` returns a bogus handle → after settle, the
   persisted snapshot contains only grounded stops.
4. **Idempotent double-submit:** two rapid `POST`s (hold an integration mock pending so the first
   job is still in-flight) → both **202**; after settle, assert the pipeline ran once (e.g. a
   mocked integration called once).
5. **Status endpoint:** `GET …/plan/status` on a fresh `draft` trip → `status:"draft"`; unknown
   uuid → **404** `NOT_FOUND`; non-uuid id → **422** `VALIDATION_ERROR` (both POST and GET).

Tests must not hit the network or a live Ollama. (DB-backed suites need a container runtime, which
CI provides; they may be skipped on a machine without Docker/Colima/Podman.)

---

## Definition of done / merge gate

- `POST /api/trips/:id/plan` returns **`202` immediately** (does not block on generation) and the
  trip transitions `planning → ready | error` observably via `GET …/plan/status`.
- A slow generation does not block the event loop; the failure path yields `status:"error"` +
  `errorDetail` and **no 500**; grounding stays authoritative.
- `planTrip` and the pipeline are **unchanged**; the async wrapper is additive.
- The frontend (PR #14) can build against `PlanStatus` (enqueue 202 + status poll).
- From the repo root, all three are green:
  ```bash
  npm run lint
  npm run typecheck
  npm run test
  ```

## PR checklist (paste into the PR description)

- [ ] Types strict, lint + typecheck pass
- [ ] `planStatus` added to `@meridian/shared` (+ round-trip test)
- [ ] `jobs/planJob.ts`: serial (concurrency 1), idempotent, non-blocking, errors swallowed; `planTrip` untouched
- [ ] `POST /:id/plan` → 202 enqueue; `GET /:id/plan/status` → poll; both validate uuid + 404 unknown trip
- [ ] `planning.routes.test.ts` migrated from the sync 200 contract to the async 202 + poll contract
- [ ] `planJob.test.ts` covers non-blocking, idempotent, serial, error-swallow
- [ ] No SSE, no client code, no pipeline/schema changes beyond `planStatus`, no DB migration

## Git — stage but do NOT commit (read carefully)

When everything above passes, **stage only this PR's implementation + test files** and leave them
uncommitted. Stage each path explicitly — do **NOT** run `git add -A`/`git add .`, and do **NOT**
stage or commit any `PR-*-PROMPT.md` / `PR-*-REPORT.md`:

```bash
git add \
  packages/shared/src/trip.schema.ts \
  packages/shared/src/schemas.test.ts \
  server/src/jobs/planJob.ts \
  server/src/jobs/planJob.test.ts \
  server/src/routes/planning.routes.ts \
  server/src/routes/planning.routes.test.ts
git status   # confirm ONLY implementation/test files are staged (no PR-*.md)
```
(Adjust the list to exactly the files you actually changed — but never include planning docs.)
Do **not** create a branch, commit, or push — the reviewer inspects the staged diff and commits
manually.

You may write a short `PR-13-REPORT.md` at the repo root summarizing what you built and the
merge-gate results, but **leave it untracked** (do not stage it).
