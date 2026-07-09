import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { z } from "zod";
import { apiError } from "@meridian/shared";
import { requestId } from "./requestId.js";
import { errorHandler } from "./errorHandler.js";
import { validate } from "./validate.js";
import { ApiError } from "../lib/errors.js";

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(requestId);

  app.get("/teapot", () => {
    throw new ApiError(418, "TEAPOT", "no coffee");
  });
  app.get("/boom", () => {
    throw new Error("boom");
  });
  app.post("/validate", validate({ body: z.object({ name: z.string() }) }), (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/echo", (_req, res) => {
    res.json({ ok: true });
  });

  app.use(errorHandler); // MUST be last
  return app;
}

describe("errorHandler + requestId + validate", () => {
  afterEach(() => vi.restoreAllMocks());

  it("maps ApiError to its status + exact envelope, echoing requestId in the header", async () => {
    const res = await request(buildApp()).get("/teapot");
    expect(res.status).toBe(418);
    expect(res.body).toEqual({
      error: { code: "TEAPOT", message: "no coffee", requestId: expect.any(String) },
    });
    expect(res.headers["x-request-id"]).toBe(res.body.error.requestId);
    expect(apiError.safeParse(res.body).success).toBe(true);
  });

  it("maps an unknown error to 500 INTERNAL and does not leak internals", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request(buildApp()).get("/boom");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: "INTERNAL", message: "Internal server error", requestId: expect.any(String) },
    });
    expect(JSON.stringify(res.body)).not.toContain("boom");
    expect(apiError.safeParse(res.body).success).toBe(true);
  });

  it("forwards 422 VALIDATION_ERROR for an invalid body", async () => {
    const res = await request(buildApp()).post("/validate").send({ name: 123 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(apiError.safeParse(res.body).success).toBe(true);
  });

  it("echoes an inbound X-Request-Id unchanged", async () => {
    const res = await request(buildApp()).get("/echo").set("X-Request-Id", "abc123");
    expect(res.headers["x-request-id"]).toBe("abc123");
  });
});
