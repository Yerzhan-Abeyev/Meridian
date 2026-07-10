# External Review — PRs #10–#13 vs. Action Plan (Steps 10–13)

**Reviewer role:** independent evaluator judging another coding agent's work.
**Scope of review:** action-plan items #10–#13 (Ollama client, itinerary generation +
grounding, synchronous planning pipeline, async planning job).
**Method:** read the actual source + tests at `HEAD` (branch `feat/11-itinerary-grounding`),
cross-checked each against the action plan's *Scope / Out-of-scope / Tests / Merge gate*,
and re-ran the verifiable checks locally. I did **not** take the agent's own
`PR-*-REPORT.md` / `PR10-13-report.md` at face value.

---

## Verdict at a glance

| PR | Action-plan step | Scope covered | Tests as specified | Merge gate met | Verdict |
|----|------------------|---------------|--------------------|----------------|---------|
| #10 | Ollama client + model mgmt | ✅ Full (+extra) | ✅ | ✅ | **Pass** |
| #11 | Itinerary generation + grounding | ✅ Full | ✅ | ✅ | **Pass** |
| #12 | Planning pipeline (synchronous) | ✅ Full* | ✅ | ✅ | **Pass** (see note) |
| #13 | Async planning job + progress | ✅ Full | ✅ | ✅ | **Pass** |

\* PR #12's *synchronous* `POST /plan → 200` was intentionally superseded by PR #13's
`202` async contract; it survives only in git history (`a9a01b6`), not at `HEAD`. Expected
evolution, but flagged below for anyone signing off on #12 as a standalone unit.

**Bottom line:** Steps 10–13 are **substantively and faithfully implemented.** The
anti-hallucination core — the single biggest product risk called out in the plan's risk map
— is real, correct, and well tested. Nothing in the four steps' *merge gates* is missing. The
gaps I found are minor, mostly deliberate deferrals the plan itself permits, plus one genuine
loose end (model-management helpers are wired to nothing).

---

## What I verified locally (evidence, not claims)

| Check | Command | Result |
|-------|---------|--------|
| Typecheck (all workspaces) | `npm run typecheck` | ✅ clean |
| Lint | `npm run lint` | ✅ clean |
| Ollama client tests | `vitest run …/ollama.test.ts` | ✅ 16 passed |
| Grounding/pipeline unit tests | `vitest run …/tripPlanningService.test.ts` | ✅ 14 passed |
| Job-runner tests | `vitest run …/jobs/planJob.test.ts` | ✅ 4 passed |
| DB-backed integration (`planning.routes.test.ts`) | needs PostGIS container | ⚠️ **cannot run here** — no Docker/Colima on this host |

**34 DB-free tests pass locally; typecheck + lint clean.** The DB-backed integration suites
(testcontainers + PostGIS) could not be executed on this machine (no container runtime),
so their *green* status is asserted by CI only, not re-verified by me. This matches the
agent's own stated caveat and is an environmental limit, not a defect in the work — but it
does mean the async 202-then-poll integration behavior is **unverified outside CI** from
where I sit.

---

## PR-by-PR assessment

### PR #10 — Ollama client + model management → **Pass**

Everything in the action-plan scope is present in
[server/src/integrations/ollama.ts](server/src/integrations/ollama.ts):

- `chatJson` posts to `/api/chat` with top-level `format` (JSON-Schema grammar), `think:false`,
  `keep_alive`, `options.temperature:0`, `stream:false`, and `retries:0` (an expensive
  generation is never auto-re-POSTed — a sound deviation from the shared default of 1 retry).
- "AbortController timeout" (plan wording) is delegated to `httpFetch`, which builds a real
  `AbortController` per attempt and composes the caller's `signal` via `AbortSignal.any`
  ([httpFetch.ts:28-34](server/src/lib/httpFetch.ts#L28-L34)). Requirement satisfied.
- `listModels` (`/api/tags`) and `pullModel` (`/api/pull`, NDJSON stream with buffered
  partial lines + error-line detection) — both present.
- SSRF guard exempts the Ollama host *before* the private-range check
  ([ssrfGuard.ts:48-50](server/src/lib/ssrfGuard.ts#L48-L50)) — exactly as required, since
  the dev Ollama host is loopback.
- New env knobs (`OLLAMA_TIMEOUT_MS`, `OLLAMA_PULL_TIMEOUT_MS`, `OLLAMA_KEEP_ALIVE`) are in
  `config.ts` and `.env.example`.

**Tests:** 16, fixtures-only (mocked `httpFetch`). Covers schema-valid JSON, non-2xx →
`OLLAMA_UPSTREAM`, invalid/schema-violating content → `OLLAMA_BAD_RESPONSE`, timeout
propagation, `/api/tags` parse, pull progress + error-line, and `ensureModelAvailable`
pull-if-absent. The plan allowed "live Ollama **or** a recorded fixture in CI" — the fixture
path is satisfied.

**Merge gate** ("returns schema-valid JSON deterministically at `temperature:0`") — met and
directly asserted.

> **Beyond scope (credit):** `ensureModelAvailable` warm-start guard with `:tag`-prefix
> matching. Not required; useful.

### PR #11 — Itinerary generation + grounding → **Pass**

The anti-hallucination core in
[server/src/services/tripPlanningService.ts](server/src/services/tripPlanningService.ts) is
exactly the three functions the plan specifies:

- `buildPrompt` — deterministic zero-padded `poi_NN` handles + `handleMap`, compact candidate
  lines exposing **only** handle/name/category/address(+cuisine). Tests assert UUIDs and
  coordinates are *never* in either message — the grounding story is enforced at the prompt
  boundary, not just the output.
- `askOllama` — thin `chatJson` wrapper bound to the shared `itineraryJsonSchema` (format) +
  `itinerary` (Zod) pair.
- `groundItinerary` — **the gate**: unknown handles dropped + recorded, cross-trip duplicate
  handles de-duped (first wins, warned), per-day orders re-sequenced to `1..k`, fully-invented
  days kept-but-flagged `empty`. Never throws on model mistakes.

**Tests:** 14 (12 for #11 + 2 routing added by #12). The critical **invariant test** —
"no ungrounded stop can survive, for any model output" — is present and passing, plus a
poisoned-handle test, an all-invented-day test, and the handle→UUID join assertions.

**Merge gate** ("no ungrounded stop can survive; deterministic on fixtures") — met, and it is
the strongest-tested part of the whole batch. This is the right thing to have over-invested in.

### PR #12 — Synchronous planning pipeline → **Pass** (with a lifecycle note)

`planTrip(db, tripId)` composes the plan's exact pipeline order:
`resolve → weather → pois → prompt → ollama → ground → route → snapshot`
([tripPlanningService.ts:323-385](server/src/services/tripPlanningService.ts#L323-L385)).

- **Failure policy is exactly as specified and well-tested:** an unknown trip is the *only*
  escaping error (404); every post-`markPlanning` stage failure is persisted as
  `status:'error'` + `errorDetail` and returned as the trip — **never a 500**. Empty
  candidates → `PLAN_NO_POIS`; zero grounded stops → `PLAN_EMPTY`.
- **Snapshot** persisted as the shared `finalItinerary` jsonb (resolved POI facts per stop +
  per-day OSRM route). Routing is per-day best-effort (`route:null` + warning on a miss),
  correctly skipped for <2-stop days.
- **Tests:** stage-level units + a real-PostGIS integration with all five integrations mocked
  and real grounding/persistence.

> **Lifecycle note (not a defect):** the plan's PR #12 asks for a *synchronous* `POST /plan`
> returning `200 Trip`. That existed at commit `a9a01b6`, but PR #13 replaced it with the
> `202` async contract and rewrote the integration test accordingly. So at `HEAD` there is no
> synchronous endpoint — correct per the plan's overall arc, but a reviewer grading #12 in
> isolation is really grading `planTrip` (which persists) plus a now-removed route.

### PR #13 — Async planning job + progress → **Pass**

- [server/src/jobs/planJob.ts](server/src/jobs/planJob.ts) — in-process promise-chain queue,
  **concurrency 1** (protects the single local model). `inFlight`/`tail` are updated
  *synchronously* in `enqueuePlan`, giving the invariants the routes rely on: `isPlanning`
  true the instant enqueue returns, idempotent duplicate enqueues, never rejects (planTrip
  owns failure). `planTrip` itself is untouched — the plan said "wrap, not rewrite." Honored.
- Routes: `POST /:id/plan` → **202 `PlanStatus`** immediately; `GET /:id/plan/status` → poll
  (the source of truth). Restart-stuck `planning` rows are recovered by re-enqueue on the
  next POST.
- **`planStatus`** shared contract added for both the 202 and the poll.
- **Tests:** 4 DB-free job tests (non-blocking, idempotent, serial concurrency-1, error-
  swallowing via controlled deferreds) + the integration suite migrated to 8 async cases.

**Merge gate** ("planning is non-blocking; frontend can build against the async contract") —
met. The "slow generation doesn't block the event loop" requirement is demonstrated
concretely by the *double-submit-while-in-flight* integration case (a second HTTP request is
served with 202 while the first job's geocode stage is held pending).

> The plan permitted "SSE **or** a poll" — the poll was chosen deliberately; SSE arrives with
> PR #18. Compliant.

---

## Gaps, risks & things to flag

Ranked most to least worth attention. None block the four merge gates.

1. **Model-management helpers are wired to nothing** *(minor, genuine loose end).*
   `listModels` / `pullModel` / `ensureModelAvailable` exist and are unit-tested, but **no
   caller anywhere** invokes them — not at server boot ([index.ts](server/src/index.ts) only
   migrates + listens), not via an npm script, not via a route. So the "management" half of
   PR #10 is a **library with no operator surface**: a fresh deploy whose model isn't pulled
   yet will fail the first plan with `OLLAMA_UPSTREAM` rather than auto-pulling or warning at
   startup. Defensible as an "ops helper only," but if the intent was operable model
   management, a boot-time `ensureModelAvailable(config.ollamaModel)` (warn, don't block) or a
   `npm run ollama:pull` script is the obvious missing 3 lines.

2. **Async 202/poll integration behavior is CI-only-verified.** All DB-backed suites skip
   without a container runtime. Locally I confirmed 34 DB-free tests + typecheck + lint; the
   end-to-end async lifecycle (202 → background → ready/error → poll) rests on CI. Worth an
   explicit "CI green" screenshot/log link in the PR before merge, since it's the contract the
   frontend builds against.

3. **Weather is a pipeline stage that produces nothing persisted.** In `planTrip`, weather is
   a best-effort **cache pre-warm** (failure only `console.warn`s; result is discarded). This
   is a reasonable reading of the design (the client reads `GET /api/weather` separately), but
   it means the "weather" box in the plan's pipeline diagram is a warm-up, not part of the
   snapshot. Reviewers expecting weather *in* the trip result should know it isn't there.

4. **Invented/empty days survive into the stored snapshot.** A fully-hallucinated day is kept
   with `empty:true` and flows into `finalItinerary` as a day with an empty `stops` array and
   `route:null`. `PLAN_EMPTY` only fires when *every* day is empty. So a partial itinerary can
   persist blank days that the UI must handle. This is a deferred presentation decision (the
   code comments say "PR #12 decides how to present"), not a bug — but the decision was
   deferred again, not made.

5. **No reaper for orphaned `planning` rows.** Recovery exists only on the *next* POST for that
   trip. A trip whose process died mid-plan and is never re-POSTed reports `planning` forever.
   Acknowledged single-user v1 limitation; fine for now, worth a tracking note for PR #20
   hardening.

6. **Grounding drops are invisible to the API consumer.** `droppedHandles` / `warnings` are
   computed and carried into `finalItinerary.warnings`, but the `202`/poll `PlanStatus` only
   exposes `status` + `errorDetail`. That's acceptable (warnings live on the trip snapshot),
   just noting the observability surface is thin during planning.

---

## Cross-cutting strengths (worth crediting)

- **The grounding invariant is enforced at two boundaries** — inputs (no UUID/coords in the
  prompt, asserted) and outputs (`handleMap` gate, asserted for arbitrary model output). This
  is the plan's #1 risk and it was handled correctly rather than hopefully.
- **Failure policy is coherent and tested end-to-end:** a pipeline failure is *always* a
  persisted `error` status, *never* a 500 — verified at both the service and route layers.
- **Contract discipline:** the flat `itinerary` (LLM generation contract) and `finalItinerary`
  (storage/serving snapshot) are cleanly separated; the LLM JSON Schema is *generated from* the
  Zod source (`z.toJSONSchema`) so it can't drift.
- **Job runner correctness** (synchronous state updates → race-free idempotency/serialization)
  is subtle and was both reasoned about in comments and pinned by tests.

---

## Recommendation

**Accept PRs #10–#13 as covering action-plan steps 10–13.** All four merge gates are met and
independently spot-checked where a container runtime wasn't required. Before/around merge, I'd
ask the author to:

1. Wire `ensureModelAvailable` into boot (non-blocking warn) **or** add a documented
   `npm run ollama:pull` — close the item #1 loose end so "model management" is operable.
2. Attach the CI run showing the PostGIS-backed async integration suite green (item #2).
3. Add a one-line note to the tracker that empty-day presentation (item #4) and orphaned-
   `planning` reaping (item #5) are consciously deferred to the frontend / PR #20.

These are cleanups, not blockers. The core work — a locally-generated, hallucination-proof,
routed itinerary produced by a non-blocking API — is present, correct, and tested.
