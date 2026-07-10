# Coding-agent task — PR #10: Ollama client + model management

## Role & context

You are implementing **PR #10** of the **Meridian** project — a self-hosted PERN
(PostgreSQL+PostGIS · Express · React · Node) personal travel guide that uses a **local
Ollama LLM** (no paid APIs). This is an npm-workspaces monorepo:

- `@meridian/shared` — Zod contracts/types shared by server & client (`packages/shared`)
- `@meridian/server` — the Express API (`server`)
- `@meridian/client` — the React app (`client`)

PRs #1–#9 are merged and `main` is green: monorepo scaffolding, shared Zod contracts,
DB (Kysely + PostGIS), backend foundation (config/middleware/httpFetch/ssrfGuard/cache),
Trip CRUD, and the Nominatim/Open-Meteo/Overpass/OSRM integrations.

**Your job:** build the Ollama integration client — the thin, well-tested layer every
later PR uses to talk to the local model. This PR is client-only: **no prompt building,
no grounding (that is PR #11), and no streaming chat relay (that is PR #18).**

## Study these first (match their style exactly)

- `server/src/integrations/routing.ts` and `server/src/integrations/weather.ts` — the
  canonical integration shape: validate the external response with a local Zod schema,
  throw `ApiError` on upstream/shape failures.
- `server/src/integrations/routing.test.ts` and `.../geocode.test.ts` — the test pattern
  you must follow: `vi.mock("../lib/httpFetch.js")` + fixture `Response` objects.
- `server/src/lib/httpFetch.ts` — the only allowed outbound HTTP entry point.
- `server/src/lib/ssrfGuard.ts` — note lines ~48–50 already **exempt the Ollama host**.
- `server/src/lib/errors.ts` — `ApiError(status, code, message, details?)`.
- `server/src/config.ts` and `.env.example` — where env is parsed (fail-fast).
- `packages/shared/src/index.ts` — exports `itineraryJsonSchema` (the JSON Schema your
  `chatJson` will eventually receive as `format`; PR #11 wires it, not you).

## Conventions (non-negotiable)

- **ESM**: all relative imports use the `.js` extension (e.g. `../config.js`). Use
  `import type` for type-only imports.
- **All outbound HTTP goes through `httpFetch`** (which internally calls the SSRF guard;
  the Ollama host is the one exempted host). **Never call `fetch` directly.**
- **Validate every external response** with a Zod schema via `safeParse`; on mismatch
  throw `ApiError(502, "OLLAMA_BAD_RESPONSE", …)`.
- Strict TypeScript; keep `lint` + `typecheck` clean.
- The Ollama client is **stateless and DB-free** — no `Kysely`/`db` parameter, no caching
  (LLM output is non-deterministic to cache and generation is the point). This is the
  deliberate difference from the routing/weather/geocode integrations.

---

## Scope — what to build

### 1. `server/src/integrations/ollama.ts`

Export a small, typed client with three primary functions plus one optional convenience.

#### a) `chatJson<T>` — schema-constrained, non-streaming generation (the core)

```ts
export interface OllamaChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatJsonOptions<T> {
  messages: OllamaChatMessage[];
  format: unknown;              // a JSON Schema object (e.g. itineraryJsonSchema)
  schema: z.ZodType<T>;         // Zod validator applied to the parsed model output
  model?: string;               // default: config.ollamaModel
  keepAlive?: string | number;  // default: config.ollamaKeepAlive
  timeoutMs?: number;           // default: config.ollamaTimeoutMs
  signal?: AbortSignal;         // caller cancellation (composed with the timeout)
}

export async function chatJson<T>(opts: ChatJsonOptions<T>): Promise<T>;
```

- POST to `new URL("/api/chat", config.ollamaBaseUrl)` with body:

  ```jsonc
  {
    "model": "<model>",
    "messages": [...],
    "stream": false,
    "format": <the JSON Schema object>,   // TOP-LEVEL (Ollama structured outputs)
    "think": false,                        // TOP-LEVEL (suppress reasoning tokens)
    "keep_alive": "<keepAlive>",           // TOP-LEVEL (keep model warm in VRAM)
    "options": { "temperature": 0 }        // determinism
  }
  ```

- Call `httpFetch(url, { method: "POST", headers: { "content-type": "application/json",
  accept: "application/json" }, body: JSON.stringify(...), timeoutMs, retries: 0, signal })`.
  - **`retries: 0` is required** — never auto-re-POST an expensive generation.
  - **`timeoutMs` defaults to `config.ollamaTimeoutMs`**, which is far larger than the
    10 s `HTTP_TIMEOUT_MS` default (generation takes seconds to minutes).
- On non-2xx: `throw new ApiError(502, "OLLAMA_UPSTREAM", \`Ollama returned HTTP ${res.status}\`)`.
- Validate the envelope with a local Zod schema, e.g.:
  ```ts
  const chatEnvelope = z.object({
    model: z.string(),
    message: z.object({ role: z.string(), content: z.string() }),
    done: z.boolean().optional(),
  });
  ```
  On mismatch → `ApiError(502, "OLLAMA_BAD_RESPONSE", "Unexpected Ollama response shape")`.
- `message.content` is a JSON **string** when `format` is set. `JSON.parse` it, then
  `opts.schema.parse(...)`. Any throw here (parse error or schema violation) →
  `ApiError(502, "OLLAMA_BAD_RESPONSE", "Model output was not valid schema JSON", err)`.
- Return the validated `T`.

#### b) `listModels` — `/api/tags`

```ts
export async function listModels(): Promise<string[]>;  // installed model names
```

- GET `new URL("/api/tags", config.ollamaBaseUrl)`.
- Validate: `z.object({ models: z.array(z.object({ name: z.string(), model: z.string().optional(), size: z.number().optional(), digest: z.string().optional(), modified_at: z.string().optional() })) })`.
- Non-2xx → `OLLAMA_UPSTREAM`; bad shape → `OLLAMA_BAD_RESPONSE`. Return `models.map(m => m.name)`.

#### c) `pullModel` — `/api/pull` (streaming progress)

```ts
export interface PullProgress { status: string; total?: number; completed?: number; }
export async function pullModel(
  model: string,
  onProgress?: (p: PullProgress) => void,
): Promise<void>;
```

- POST `new URL("/api/pull", config.ollamaBaseUrl)` with `{ model, stream: true }`.
- Use `httpFetch` with `retries: 0` and a **generous timeout** (a model download can take
  minutes — pass e.g. `timeoutMs: config.ollamaPullTimeoutMs`, see config below).
- Read `res.body` as an NDJSON stream (Web `ReadableStream` + `TextDecoder`), splitting on
  `\n`, buffering the trailing partial line. For each JSON line:
  - if it has an `error` field → `throw new ApiError(502, "OLLAMA_PULL_FAILED", String(line.error))`;
  - otherwise `safeParse` as `PullProgress` and, if valid, call `onProgress?.(p)`.
- Resolve when the stream ends (a terminal `{"status":"success"}` line is the normal end).
- This is a **setup/ops helper** (not on the request path). Document that in a comment.

#### d) *(Optional, recommended)* `ensureModelAvailable`

```ts
export async function ensureModelAvailable(model = config.ollamaModel): Promise<void>;
```

- `listModels()`; if `model` (allowing an exact or `name`-prefix match, since tags may
  carry a `:tag` suffix) is absent, `await pullModel(model)`. Cheap warm-start guard other
  PRs can call. If you add it, test it (mock: absent → pull called; present → not called).

### 2. `server/src/config.ts` + `.env.example` — add Ollama tuning knobs

Add to `envSchema`, the `Config` type, and the return object:

```ts
OLLAMA_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),      // generation
OLLAMA_PULL_TIMEOUT_MS: z.coerce.number().int().positive().default(1_800_000), // 30 min pull
OLLAMA_KEEP_ALIVE: z.string().min(1).default("5m"),
```
→ `ollamaTimeoutMs`, `ollamaPullTimeoutMs`, `ollamaKeepAlive` on `Config`. Mirror them in
`.env.example` (keep the existing `OLLAMA_BASE_URL` / `OLLAMA_MODEL` entries). Follow the
existing camelCase-mapping style in the file exactly.

### 3. SSRF guard — **verify only, do not change**

Confirm `server/src/lib/ssrfGuard.ts` still returns early for `config.ollamaBaseUrl`'s host
(so a loopback Ollama URL is allowed). It already does — do not remove or duplicate it.

---

## Out of scope (do NOT do)

- Prompt construction, `poi_NN` handles, grounding → **PR #11**.
- Streaming `/api/chat` relayed as SSE to the browser → **PR #18**.
- Any HTTP route/endpoint. This PR exposes internal functions only. (An optional
  `tsx`-run dev script that calls `ensureModelAvailable` is acceptable but not required;
  do not add an Express route.)
- Any DB table, migration, or cache row for Ollama.

---

## Tests — `server/src/integrations/ollama.test.ts`

Mirror `routing.test.ts` structure but **without a PostGIS container** (this client is
DB-free). Mock the guarded client at the top:

```ts
vi.mock("../lib/httpFetch.js", () => ({ httpFetch: vi.fn() }));
```

Use a small fixture Zod schema for `chatJson`, e.g. `z.object({ ok: z.boolean(), n: z.number() })`,
so the tests don't depend on the itinerary contract. Cover every merge-gate bullet:

1. **Happy path (deterministic):** mock a valid chat envelope whose `message.content` is
   `JSON.stringify({ ok: true, n: 3 })` → `chatJson` returns `{ ok: true, n: 3 }`. Assert the
   request: URL ends `/api/chat`; body has `stream:false`, `think:false`, a `format` object,
   `options.temperature === 0`, `keep_alive` present; and that `httpFetch` was called with
   `retries: 0` and the long `timeoutMs` (inspect `mockedFetch.mock.calls[0][1]`).
2. **Non-200 →** `ApiError` `{ status: 502, code: "OLLAMA_UPSTREAM" }`.
3. **`message.content` is not valid JSON →** `OLLAMA_BAD_RESPONSE`.
4. **`content` is valid JSON but violates the Zod schema →** `OLLAMA_BAD_RESPONSE`.
5. **Envelope shape wrong** (e.g. missing `message`) **→** `OLLAMA_BAD_RESPONSE`.
6. **Timeout/network failure:** make `httpFetch` reject (as it does on abort) and assert
   `chatJson` rejects with an `ApiError` (it propagates `httpFetch`'s 502).
7. **`listModels`:** fixture `/api/tags` body → returns the expected name array; bad shape →
   `OLLAMA_BAD_RESPONSE`.
8. **`pullModel`:** build a `Response` from a multi-line NDJSON string
   (`{"status":"pulling manifest"}\n{"status":"downloading","total":100,"completed":50}\n{"status":"success"}\n`)
   → resolves and `onProgress` fires per progress line. A line with `{"error":"no such model"}`
   (or a non-200) → rejects with `OLLAMA_PULL_FAILED`.
9. *(If you added `ensureModelAvailable`)* absent model → `pullModel` invoked; present → not.

An **optional** live-Ollama integration test is fine only if it is skipped unless an env
flag is set (e.g. `describe.skipIf(!process.env.OLLAMA_LIVE)`), so CI never hits a real host.

---

## Definition of done / merge gate

- `chatJson` returns **schema-valid JSON deterministically at `temperature:0`**; no
  ungrounded/unvalidated output can escape (parse + Zod validation enforced).
- Timeout and non-200 paths handled and tested; `/api/tags` parsed; `/api/pull` stream
  consumed with progress + error handling.
- All new tests pass on fixtures with **no network access** (CI cannot reach Ollama).
- `.env.example`, `config.ts` updated for the new env vars; SSRF exemption verified intact.
- From the repo root, all three are green:
  ```bash
  npm run lint
  npm run typecheck
  npm run test
  ```

## PR checklist (paste into the PR description)

- [ ] Types strict, lint + typecheck pass
- [ ] External responses validated with Zod; errors use `ApiError` → envelope
- [ ] Tests cover each merge-gate bullet and pass in CI (fixtures, no live Ollama)
- [ ] No DB/migration touched (Ollama client is stateless)
- [ ] No `fetch` bypasses `httpFetch`/`ssrfGuard`; Ollama host exemption unchanged
- [ ] `.env.example` + `config.ts` updated for new surface

## Final step — stage but do not commit

When everything above passes, **stage all changes but do NOT commit**:

```bash
git add -A
git status   # show the staged changes for review
```

Leave the changes staged and uncommitted. Do not create a branch, commit, or push — the
reviewer will inspect the staged diff and commit manually.
