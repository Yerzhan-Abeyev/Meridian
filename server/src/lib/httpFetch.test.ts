import { afterEach, describe, expect, it, vi } from "vitest";
import { httpFetch } from "./httpFetch.js";
import { ApiError } from "./errors.js";
import { config } from "../config.js";

// Ollama-exempt URL so assertUrlAllowed passes without any DNS lookup.
const URL_OK = "http://localhost:11434/x";

describe("httpFetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sets the user-agent header from config and returns the response on success", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await httpFetch(URL_OK);
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string> | undefined;
    expect(headers?.["user-agent"]).toBe(config.userAgent);
  });

  it("retries once on a 5xx, then returns the successful response", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await httpFetch(URL_OK);
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws ApiError UPSTREAM_UNAVAILABLE when every attempt rejects", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    let caught: unknown;
    try {
      await httpFetch(URL_OK);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).code).toBe("UPSTREAM_UNAVAILABLE");
    expect(fetchMock).toHaveBeenCalledTimes(2); // initial attempt + one retry
  });
});
