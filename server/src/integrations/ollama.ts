import { z } from "zod";
import { config } from "../config.js";
import { httpFetch } from "../lib/httpFetch.js";
import { ApiError } from "../lib/errors.js";

// Stateless, DB-free client for the local Ollama instance. Unlike the other
// integrations there is deliberately no cache: LLM generation is the point,
// and its output is non-deterministic to cache. All calls go through httpFetch
// (the Ollama host is the one host the SSRF guard exempts).

export interface OllamaChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatJsonOptions<T> {
  messages: OllamaChatMessage[];
  format: unknown; // a JSON Schema object (e.g. itineraryJsonSchema)
  schema: z.ZodType<T>; // Zod validator applied to the parsed model output
  model?: string; // default: config.ollamaModel
  keepAlive?: string | number; // default: config.ollamaKeepAlive
  timeoutMs?: number; // default: config.ollamaTimeoutMs
  signal?: AbortSignal; // caller cancellation (composed with the timeout)
}

// --- external response contracts (validate what Ollama returns) ---
const chatEnvelope = z.object({
  model: z.string(),
  message: z.object({ role: z.string(), content: z.string() }),
  done: z.boolean().optional(),
});

const tagsResponse = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      model: z.string().optional(),
      size: z.number().optional(),
      digest: z.string().optional(),
      modified_at: z.string().optional(),
    }),
  ),
});

export interface PullProgress {
  status: string;
  total?: number;
  completed?: number;
}
const pullProgress = z.object({
  status: z.string(),
  total: z.number().optional(),
  completed: z.number().optional(),
});

/**
 * Schema-constrained, non-streaming generation. Sends `format` (a JSON Schema)
 * so Ollama constrains decoding, then parses `message.content` (a JSON string)
 * and validates it with the caller's Zod schema — no unvalidated model output
 * can escape. `temperature: 0` for determinism; `retries: 0` because an
 * expensive generation must never be auto-re-POSTed. Throws ApiError on failure.
 */
export async function chatJson<T>(opts: ChatJsonOptions<T>): Promise<T> {
  const url = new URL("/api/chat", config.ollamaBaseUrl);
  const body = {
    model: opts.model ?? config.ollamaModel,
    messages: opts.messages,
    stream: false,
    format: opts.format,
    think: false, // suppress reasoning tokens
    keep_alive: opts.keepAlive ?? config.ollamaKeepAlive, // keep model warm in VRAM
    options: { temperature: 0 },
  };

  const res = await httpFetch(url.toString(), {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    timeoutMs: opts.timeoutMs ?? config.ollamaTimeoutMs,
    retries: 0,
    signal: opts.signal,
  });
  if (!res.ok) throw new ApiError(502, "OLLAMA_UPSTREAM", `Ollama returned HTTP ${res.status}`);

  const parsed = chatEnvelope.safeParse(await res.json());
  if (!parsed.success)
    throw new ApiError(502, "OLLAMA_BAD_RESPONSE", "Unexpected Ollama response shape");

  // With `format` set, message.content is a JSON string — parse and validate it.
  try {
    return opts.schema.parse(JSON.parse(parsed.data.message.content));
  } catch (err) {
    throw new ApiError(502, "OLLAMA_BAD_RESPONSE", "Model output was not valid schema JSON", err);
  }
}

/** List installed model names via `/api/tags`. Throws ApiError on failure. */
export async function listModels(): Promise<string[]> {
  const url = new URL("/api/tags", config.ollamaBaseUrl);
  const res = await httpFetch(url.toString(), { headers: { accept: "application/json" } });
  if (!res.ok) throw new ApiError(502, "OLLAMA_UPSTREAM", `Ollama returned HTTP ${res.status}`);

  const parsed = tagsResponse.safeParse(await res.json());
  if (!parsed.success)
    throw new ApiError(502, "OLLAMA_BAD_RESPONSE", "Unexpected Ollama response shape");
  return parsed.data.models.map((m) => m.name);
}

/**
 * Pull (download) a model via `/api/pull`, consuming the NDJSON progress
 * stream. Setup/ops helper only — never on the request path. A model download
 * can take minutes, hence the dedicated `config.ollamaPullTimeoutMs`.
 * Resolves when the stream ends (a terminal `{"status":"success"}` line is the
 * normal end); rejects with OLLAMA_PULL_FAILED on a non-2xx or an error line.
 */
export async function pullModel(
  model: string,
  onProgress?: (p: PullProgress) => void,
): Promise<void> {
  const url = new URL("/api/pull", config.ollamaBaseUrl);
  const res = await httpFetch(url.toString(), {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/x-ndjson" },
    body: JSON.stringify({ model, stream: true }),
    timeoutMs: config.ollamaPullTimeoutMs,
    retries: 0,
  });
  if (!res.ok) throw new ApiError(502, "OLLAMA_PULL_FAILED", `Ollama returned HTTP ${res.status}`);
  if (!res.body) throw new ApiError(502, "OLLAMA_PULL_FAILED", "Ollama pull returned no body");

  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let json: unknown;
    try {
      json = JSON.parse(trimmed);
    } catch {
      return; // tolerate a malformed progress line; errors surface as {"error": …}
    }
    if (json !== null && typeof json === "object" && "error" in json) {
      throw new ApiError(502, "OLLAMA_PULL_FAILED", String((json as { error: unknown }).error));
    }
    const p = pullProgress.safeParse(json);
    if (p.success) onProgress?.(p.data);
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? ""; // keep the trailing partial line buffered
    for (const line of lines) handleLine(line);
  }
  buffer += decoder.decode();
  if (buffer.trim()) handleLine(buffer);
}

/**
 * Cheap warm-start guard: pull `model` only if it is not already installed.
 * Installed tags may carry a `:tag` suffix, so "qwen2.5" matches "qwen2.5:7b".
 */
export async function ensureModelAvailable(model: string = config.ollamaModel): Promise<void> {
  const installed = await listModels();
  const present = installed.some((name) => name === model || name.startsWith(`${model}:`));
  if (!present) await pullModel(model);
}
