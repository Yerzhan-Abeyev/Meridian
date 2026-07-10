# Meridian — PR #10–#13 Prompt & Delivery Report

**Scope of this report:** the four planning-agent prompts I designed for Meridian (the
PERN + local-Ollama travel guide) and their delivery status. My role across these was: study
the codebase + action plan, **author a detailed coding-agent prompt** for each PR, **review**
the agent's output, and **commit** the accepted work under the project's git rules.

## At a glance

| PR | Title | Prompt | Commit | Branch | Status |
|----|-------|--------|--------|--------|--------|
| #10 | Ollama client + model management | `PR-10-PROMPT.md` | `39028f6` | `main` | ✅ implemented, reviewed, committed |
| #11 | Itinerary generation + grounding | `PR-11-PROMPT.md` | `8cfb042` | `feat/11-itinerary-grounding` | ✅ implemented, reviewed, committed |
| #12 | Planning pipeline (synchronous) | `PR-12-PROMPT.md` | `a9a01b6` | `feat/11-itinerary-grounding` | ✅ implemented, reviewed, committed |
| #13 | Async planning job + progress | `PR-13-PROMPT.md` | `9898de1` | `feat/11-itinerary-grounding` | ✅ implemented, reviewed, committed |

All four merged commits use conventional-commit messages with **no** `Co-Authored-By` /
"Claude Code" trailer, and each commit contains **code only** — the `PR-*-PROMPT.md` /
`PR-*-REPORT.md` planning artifacts (and this report) were deliberately left untracked.

---

## PR #10 — Ollama client + model management

**Prompt intent:** the thin, well-tested client every later PR uses to talk to the local
Ollama model. Client-only — no prompt building, grounding, or SSE.

**Key decisions I baked into the prompt (from reading the code):**
- **Reuse, don't re-add PR #4's work.** `config.ts` already had `ollamaBaseUrl`/`ollamaModel`
  and `ssrfGuard` already exempted the Ollama host — the prompt said *verify*, not duplicate.
- **DB-free / no cache** (unlike the other integrations — generation is the point), so its
  tests need no PostGIS container.
- **`retries: 0` + a long `OLLAMA_TIMEOUT_MS`** — an expensive generation must never be
  auto-re-POSTed, and 10 s (the HTTP default) is far too short. Added `OLLAMA_PULL_TIMEOUT_MS`
  and `OLLAMA_KEEP_ALIVE`.
- Contract: `chatJson` (top-level `format`/`think:false`/`keep_alive`, `temperature:0`,
  envelope validated → `message.content` JSON-parsed → Zod-validated), `listModels`
  (`/api/tags`), `pullModel` (NDJSON stream), optional `ensureModelAvailable`.

**Delivery:** implemented faithfully — 16 fixture-only tests, SSRF exemption untouched.
Committed `39028f6` on `main`.

**Lesson carried forward:** the agent's `git add -A` swept in the prompt doc. From PR #11 on I
made the staging instruction explicit (stage listed files only; never `PR-*.md`).

---

## PR #11 — Itinerary generation + grounding (the anti-hallucination core)

**Prompt intent:** turn real POI candidates into a schema-valid, *grounded* itinerary where
**no place the model invented can survive**. Three composable, DB-free functions.

**Key decisions:**
- `buildPrompt` assigns deterministic `poi_01…` handles + a `handleMap`; the model sees **only**
  handle/name/category/address — never coordinates or UUIDs (withholding them is part of the
  grounding story).
- `askOllama` wraps PR #10's `chatJson` with `itineraryJsonSchema` (grammar-constrained `format`)
  + the `itinerary` Zod validator.
- `groundItinerary` drops any stop whose handle isn't in the map, dedupes repeats, re-sequences
  `order`, flags empty days, joins handle → real POI (UUID/coords), and **never throws** on model
  mistakes — it repairs and reports.
- **Server-internal grounded types**, *not* a new `@meridian/shared` schema — honoring the
  `trip.schema.ts` note that v1's snapshot stays flat.

**Delivery:** implemented precisely — 12 pure unit tests; staged exactly the two files I listed.
Committed `8cfb042` on `feat/11-itinerary-grounding`.

**Lesson carried forward:** the agent flagged that `toFlatItinerary` can't represent empty days
(flat contract needs ≥1 stop/day) — which directly shaped the PR #12 snapshot design.

---

## PR #12 — Planning pipeline (synchronous)

**Prompt intent:** compose `resolve → weather → pois → prompt → ollama → ground → route →
snapshot` into `planTrip`, exposed by a synchronous `POST /api/trips/:id/plan` that persists a
snapshot and sets `status`.

**Decision escalated to you:** the stored-snapshot shape was genuinely underspecified in the
materials I had (the design doc §3/§7 isn't in the repo) and it rippled into the shared contract,
so I asked. **You chose "Resolved stops + routes."** Rationale: generation is non-deterministic
and can't be re-derived, so everything the frontend needs must be persisted at plan time.

**Key decisions:**
- Introduced the **`finalItinerary`** shared schema (+ a GeoJSON `lineString`): each stop carries
  the real POI (`poiId`/name/coords), each day carries its route. The flat `itinerary` /
  `itineraryJsonSchema` stayed untouched — they remain the *LLM generation* contract; the two
  coexist by design.
- **No DB migration** — `trips.itinerary` was already a flexible `jsonb` column, so this was a
  type change only (`db/types.ts`, `tripService`, plus `markPlanning`/`saveTripResult`/
  `saveTripError` writing `center` via `pointFromLngLat`, never touching `updated_at`).
- Clear **fatal vs non-fatal policy**: geocode/pois/generation fatal; weather (best-effort
  pre-warm, not stored) and per-day routing non-fatal. Stage failures persist `status:"error"` +
  detail and return **no 500**; only "trip not found" escapes as 404. Grounding stays authoritative.

**Delivery:** implemented to spec (shared 27 tests, server unit 14, plus a real-PostGIS
composition integration test); staged exactly the 11 files I listed. Committed `a9a01b6` on
`feat/11-itinerary-grounding`.

---

## PR #13 — Async planning job + progress

**Prompt intent:** make planning non-blocking by **wrapping (not rewriting)** `planTrip`.

**Key decisions in the prompt:**
- **`jobs/planJob.ts`** — a minimal in-process **promise-chain serial queue** (concurrency 1 to
  protect the single local Ollama model), idempotent per trip, non-blocking, errors swallowed
  (`planTrip` already owns the failure policy). Exposes `whenSettled()` / `_resetForTests()` so
  the async path is *deterministically testable* rather than timing-flaky.
- **Contract change flagged loudly:** `POST /:id/plan` moves from sync `200 Trip` → async `202`
  enqueue; adds `GET /:id/plan/status` poll and a new `PlanStatus` shared schema. The prompt
  explicitly instructs rewriting PR #12's route test (which asserts `200 Trip`).
- **Poll over SSE** (keeps `planTrip` a black box; SSE lands with the PR #18 assistant), and an
  **idempotent, restart-resilient re-submit** (not a hard 409).

**Delivery:** implemented faithfully — the exact serial promise-chain queue, idempotent enqueue,
202 + poll, and `PlanStatus` schema; lint/typecheck pass, 4 new DB-free job-mechanics tests plus
the migrated async-contract integration test. Reviewed and committed `9898de1` on
`feat/11-itinerary-grounding`.

> **Process note:** the PR #13 agent ran in the background and pre-staged its files. My first
> attempt bundled them into the report commit under a mislabeled `docs:` message; I unwound that
> (`reset --soft`, nothing was pushed), reviewed the diff, and recommitted the code cleanly as the
> `feat:` above — keeping the code and this report in separate, correctly-labeled histories.

---

## How I worked (conventions & rhythm)

- **Rhythm per PR:** read the agent's report + diff → verify it matched the prompt and codebase
  conventions → commit under the git rules → design the next PR's prompt, folding in any lesson
  from the last one.
- **Git rules (constant):** conventional-commit messages, **no** co-author/Claude Code trailer;
  branch target per your instruction (PR #10 → `main`; PR #11–#13 → `feat/11-itinerary-grounding`).
- **Agent staging rule (constant):** stage only the explicitly-listed implementation/test files;
  never stage `PR-*-PROMPT.md` / `PR-*-REPORT.md`; stage but **do not commit** (I commit after review).
- **Design fidelity:** every prompt reused established patterns (`httpFetch`/`ssrfGuard`, `ApiError`
  envelope, Zod-validated external responses, ESM `.js` imports) and respected the flat-`itinerary`
  = LLM-contract boundary. The one architectural fork (PR #12 snapshot shape) I escalated to you
  rather than guess.

## Current repository state

- **Branch:** `feat/11-itinerary-grounding`
- **Commits (newest first):** `9898de1` (PR #13) · `a9a01b6` (PR #12) · `8cfb042` (PR #11) · `39028f6` (PR #10) · `9a314f4` (prior).
- **Untracked planning docs:** `PR-10..13-PROMPT.md`, `PR-10..13-REPORT.md`, this report, and a
  redundant `PR10-13-report.md` the PR #13 agent auto-generated (safe to delete).
- **Next step:** PR #14 — Frontend foundation + questionnaire (depends on #2, #5, #13), which can
  now build against the async `PlanStatus` contract.
