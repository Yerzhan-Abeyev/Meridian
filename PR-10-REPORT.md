# PR #10 Report — Ollama client + model management

## What was built

**`server/src/integrations/ollama.ts`** — a stateless, DB-free client for the local Ollama
instance. All outbound HTTP goes through `httpFetch` (the Ollama host is the one SSRF-guard
exemption); every external response is Zod-validated; deliberately no cache (unlike the
other integrations — generation is the point).

| Function | Endpoint | Notes |
| --- | --- | --- |
| `chatJson<T>` | `POST /api/chat` | Non-streaming, schema-constrained generation. Top-level `format` (JSON Schema), `think: false`, `keep_alive`, `options.temperature: 0`, `stream: false`. `retries: 0` (never re-POST a generation), long `config.ollamaTimeoutMs`. Envelope Zod-validated, then `message.content` is `JSON.parse`d and validated with the caller's Zod schema — no unvalidated model output can escape. |
| `listModels` | `GET /api/tags` | Returns installed model names. |
| `pullModel` | `POST /api/pull` | Consumes the NDJSON progress stream (buffered trailing partial line), fires `onProgress` per line; `{"error": …}` line or non-2xx → `OLLAMA_PULL_FAILED`. Setup/ops helper, uses `config.ollamaPullTimeoutMs`. |
| `ensureModelAvailable` | — | Warm-start guard: pulls only if the model is absent (exact or `name:`-prefix tag match). |

Error mapping: non-2xx → `ApiError(502, "OLLAMA_UPSTREAM")`; bad envelope / invalid or
schema-violating model JSON → `ApiError(502, "OLLAMA_BAD_RESPONSE")`.

## Config surface

Added to `server/src/config.ts` + `.env.example` (existing `OLLAMA_BASE_URL` / `OLLAMA_MODEL` kept):

- `OLLAMA_TIMEOUT_MS` → `ollamaTimeoutMs` (default 120 000)
- `OLLAMA_PULL_TIMEOUT_MS` → `ollamaPullTimeoutMs` (default 1 800 000)
- `OLLAMA_KEEP_ALIVE` → `ollamaKeepAlive` (default `"5m"`)

## Tests

**`server/src/integrations/ollama.test.ts`** — 16 tests, all passing; mocked `httpFetch`
only (no DB container, no network). Covers every merge-gate bullet: happy path with full
request-body/options assertions, per-call overrides, non-2xx, non-JSON content,
schema-violating content, wrong envelope, network-failure propagation, `/api/tags`
parsing + bad shape, pull progress/error-line/non-2xx, and all three
`ensureModelAvailable` cases.

## Merge gate

- `npm run lint` ✅
- `npm run typecheck` ✅
- `npm run test` — all 16 new Ollama tests pass ✅. Pre-existing DB-backed suites fail
  **locally only** because no container runtime (Docker/Colima/Podman) is installed on
  this machine; verified via `git stash` that clean `main` fails identically. Expected
  green in CI.
- SSRF exemption verified intact (`server/src/lib/ssrfGuard.ts:48-50`) — no changes made.

## Out of scope (respected)

No prompt building/grounding (PR #11), no streaming SSE relay (PR #18), no HTTP routes,
no DB tables/migrations/cache rows.

## Status

All changes **staged, not committed** per the task instructions. Note: `git add -A` also
staged `PR-10-PROMPT.md` (the task file) — unstage with
`git restore --staged PR-10-PROMPT.md` if it shouldn't ship.
