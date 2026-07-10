import { describe, it, expect, beforeEach, vi } from "vitest";
import { z } from "zod";
import { config } from "../config.js";
import { httpFetch } from "../lib/httpFetch.js";
import { ApiError } from "../lib/errors.js";
import { chatJson, listModels, pullModel, ensureModelAvailable } from "./ollama.js";
import type { PullProgress } from "./ollama.js";

// Mock the guarded client so no real HTTP/DNS happens. No DB: the Ollama
// client is deliberately stateless and cache-free.
vi.mock("../lib/httpFetch.js", () => ({ httpFetch: vi.fn() }));
const mockedFetch = vi.mocked(httpFetch);

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Small fixture contract so the tests don't depend on the itinerary schema.
const fixtureSchema = z.object({ ok: z.boolean(), n: z.number() });

const chatFixture = (content: string) => ({
  model: "qwen2.5:7b-instruct",
  message: { role: "assistant", content },
  done: true,
});

const chatOpts = {
  messages: [{ role: "user" as const, content: "hello" }],
  format: { type: "object" },
  schema: fixtureSchema,
};

const tagsFixture = {
  models: [
    { name: "qwen2.5:7b-instruct", model: "qwen2.5:7b-instruct", size: 4_680_000_000 },
    { name: "llama3.2:1b" },
  ],
};

beforeEach(() => {
  mockedFetch.mockReset();
});

describe("chatJson", () => {
  it("returns schema-valid JSON and sends the right request", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(chatFixture(JSON.stringify({ ok: true, n: 3 }))));

    const result = await chatJson(chatOpts);
    expect(result).toEqual({ ok: true, n: 3 });

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockedFetch.mock.calls[0] ?? [];
    expect(String(url)).toMatch(/\/api\/chat$/);
    expect(init?.method).toBe("POST");
    expect(init?.retries).toBe(0); // never auto-re-POST an expensive generation
    expect(init?.timeoutMs).toBe(config.ollamaTimeoutMs); // long generation timeout

    const body = JSON.parse(init?.body ?? "{}");
    expect(body.model).toBe(config.ollamaModel);
    expect(body.stream).toBe(false);
    expect(body.think).toBe(false);
    expect(body.format).toEqual({ type: "object" }); // top-level JSON Schema
    expect(body.keep_alive).toBe(config.ollamaKeepAlive);
    expect(body.options.temperature).toBe(0); // determinism
  });

  it("honors per-call model/keepAlive/timeoutMs overrides", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(chatFixture(JSON.stringify({ ok: true, n: 1 }))));

    await chatJson({ ...chatOpts, model: "llama3.2:1b", keepAlive: 0, timeoutMs: 5_000 });

    const [, init] = mockedFetch.mock.calls[0] ?? [];
    expect(init?.timeoutMs).toBe(5_000);
    const body = JSON.parse(init?.body ?? "{}");
    expect(body.model).toBe("llama3.2:1b");
    expect(body.keep_alive).toBe(0);
  });

  it("throws 502 OLLAMA_UPSTREAM on a non-2xx response", async () => {
    mockedFetch.mockResolvedValue(new Response("boom", { status: 500 }));

    await expect(chatJson(chatOpts)).rejects.toMatchObject({
      code: "OLLAMA_UPSTREAM",
      status: 502,
    });
  });

  it("throws 502 OLLAMA_BAD_RESPONSE when message.content is not valid JSON", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(chatFixture("definitely not json {")));

    await expect(chatJson(chatOpts)).rejects.toMatchObject({
      code: "OLLAMA_BAD_RESPONSE",
      status: 502,
    });
  });

  it("throws 502 OLLAMA_BAD_RESPONSE when content is JSON but violates the schema", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(chatFixture(JSON.stringify({ ok: "yes", n: "3" }))));

    await expect(chatJson(chatOpts)).rejects.toMatchObject({
      code: "OLLAMA_BAD_RESPONSE",
      status: 502,
    });
  });

  it("throws 502 OLLAMA_BAD_RESPONSE on a wrong envelope shape (missing message)", async () => {
    mockedFetch.mockResolvedValue(jsonResponse({ model: "qwen2.5:7b-instruct", done: true }));

    await expect(chatJson(chatOpts)).rejects.toMatchObject({
      code: "OLLAMA_BAD_RESPONSE",
      status: 502,
    });
  });

  it("propagates httpFetch's ApiError on timeout/network failure", async () => {
    mockedFetch.mockRejectedValue(
      new ApiError(502, "UPSTREAM_UNAVAILABLE", "Request to http://localhost:11434/api/chat failed"),
    );

    await expect(chatJson(chatOpts)).rejects.toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      status: 502,
    });
  });
});

describe("listModels", () => {
  it("returns installed model names from /api/tags", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(tagsFixture));

    const names = await listModels();
    expect(names).toEqual(["qwen2.5:7b-instruct", "llama3.2:1b"]);

    const url = String(mockedFetch.mock.calls[0]?.[0] ?? "");
    expect(url).toMatch(/\/api\/tags$/);
  });

  it("throws 502 OLLAMA_UPSTREAM on a non-2xx response", async () => {
    mockedFetch.mockResolvedValue(new Response("boom", { status: 503 }));

    await expect(listModels()).rejects.toMatchObject({ code: "OLLAMA_UPSTREAM", status: 502 });
  });

  it("throws 502 OLLAMA_BAD_RESPONSE when the body fails the schema", async () => {
    mockedFetch.mockResolvedValue(jsonResponse({ models: [{ size: "big" }] }));

    await expect(listModels()).rejects.toMatchObject({
      code: "OLLAMA_BAD_RESPONSE",
      status: 502,
    });
  });
});

describe("pullModel", () => {
  const ndjson = (lines: string[]): Response =>
    new Response(lines.join("\n") + "\n", {
      status: 200,
      headers: { "content-type": "application/x-ndjson" },
    });

  it("consumes the NDJSON stream and reports progress per line", async () => {
    mockedFetch.mockResolvedValue(
      ndjson([
        '{"status":"pulling manifest"}',
        '{"status":"downloading","total":100,"completed":50}',
        '{"status":"success"}',
      ]),
    );

    const seen: PullProgress[] = [];
    await pullModel("llama3.2:1b", (p) => seen.push(p));

    expect(seen).toEqual([
      { status: "pulling manifest" },
      { status: "downloading", total: 100, completed: 50 },
      { status: "success" },
    ]);

    const [url, init] = mockedFetch.mock.calls[0] ?? [];
    expect(String(url)).toMatch(/\/api\/pull$/);
    expect(init?.retries).toBe(0);
    expect(init?.timeoutMs).toBe(config.ollamaPullTimeoutMs); // generous download timeout
    expect(JSON.parse(init?.body ?? "{}")).toEqual({ model: "llama3.2:1b", stream: true });
  });

  it("rejects with OLLAMA_PULL_FAILED on an error line", async () => {
    mockedFetch.mockResolvedValue(
      ndjson(['{"status":"pulling manifest"}', '{"error":"no such model"}']),
    );

    await expect(pullModel("nope:latest")).rejects.toMatchObject({
      code: "OLLAMA_PULL_FAILED",
      status: 502,
    });
  });

  it("rejects with OLLAMA_PULL_FAILED on a non-2xx response", async () => {
    mockedFetch.mockResolvedValue(new Response("not found", { status: 404 }));

    await expect(pullModel("nope:latest")).rejects.toMatchObject({
      code: "OLLAMA_PULL_FAILED",
      status: 502,
    });
  });
});

describe("ensureModelAvailable", () => {
  it("does not pull when the model is already installed", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(tagsFixture));

    await ensureModelAvailable("qwen2.5:7b-instruct");

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    expect(String(mockedFetch.mock.calls[0]?.[0] ?? "")).toMatch(/\/api\/tags$/);
  });

  it("matches an untagged name against an installed :tag variant", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(tagsFixture));

    await ensureModelAvailable("llama3.2"); // installed as "llama3.2:1b"

    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it("pulls when the model is absent", async () => {
    mockedFetch
      .mockResolvedValueOnce(jsonResponse({ models: [{ name: "other:latest" }] }))
      .mockResolvedValueOnce(
        new Response('{"status":"success"}\n', {
          status: 200,
          headers: { "content-type": "application/x-ndjson" },
        }),
      );

    await ensureModelAvailable("llama3.2:1b");

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(String(mockedFetch.mock.calls[1]?.[0] ?? "")).toMatch(/\/api\/pull$/);
  });
});
