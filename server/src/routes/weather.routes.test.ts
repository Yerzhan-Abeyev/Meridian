import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { weatherOutlook, apiError } from "@meridian/shared";
import { requestId } from "../middleware/requestId.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { migrateToLatest } from "../db/migrator.js";
import { startTestDb } from "../db/testdb.js";
import type { Database } from "../db/types.js";
import { httpFetch } from "../lib/httpFetch.js";
import { createWeatherRouter } from "./weather.routes.js";

vi.mock("../lib/httpFetch.js", () => ({ httpFetch: vi.fn() }));
const mockedFetch = vi.mocked(httpFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// A date `offsetDays` from today (UTC), so the range lands in the forecast window.
function isoFromToday(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

const HOOK_TIMEOUT = 120_000;

describe("GET /api/weather (real PostGIS + mocked httpFetch)", () => {
  let container: StartedPostgreSqlContainer;
  let db: Kysely<Database>;
  let app: express.Express;

  beforeAll(async () => {
    const started = await startTestDb();
    container = started.container;
    db = started.db;
    await migrateToLatest(db);

    app = express();
    app.use(express.json());
    app.use(requestId);
    app.use("/api/weather", createWeatherRouter(db));
    app.use(errorHandler);
  }, HOOK_TIMEOUT);

  afterAll(async () => {
    await db.destroy();
    await container.stop();
  }, HOOK_TIMEOUT);

  beforeEach(async () => {
    await db.deleteFrom("weather_cache").execute();
    mockedFetch.mockReset();
  });

  it("returns 200 and a valid WeatherOutlook for a valid near-today query", async () => {
    const startDate = isoFromToday(2);
    const endDate = isoFromToday(4);
    const forecastFixture = {
      latitude: 48.85,
      longitude: 2.35,
      timezone: "Europe/Paris",
      daily: {
        time: [startDate, isoFromToday(3), endDate],
        weather_code: [1, 2, 3],
        temperature_2m_max: [20, 21, 22],
        temperature_2m_min: [10, 11, 12],
        precipitation_sum: [0, 0.2, 0],
        precipitation_probability_max: [10, 20, null],
      },
    };
    mockedFetch.mockResolvedValue(jsonResponse(forecastFixture));

    const res = await request(app).get(
      `/api/weather?latitude=48.85&longitude=2.35&startDate=${startDate}&endDate=${endDate}`,
    );

    expect(res.status).toBe(200);
    expect(weatherOutlook.safeParse(res.body).success).toBe(true);
    expect(["forecast", "climatology"]).toContain(res.body.mode);
  });

  it("returns 422 VALIDATION_ERROR for out-of-range coordinates", async () => {
    const res = await request(app).get(
      "/api/weather?latitude=999&longitude=2.35&startDate=2026-06-02&endDate=2026-06-04",
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(apiError.safeParse(res.body).success).toBe(true);
  });

  it("returns 422 VALIDATION_ERROR when endDate is before startDate", async () => {
    const res = await request(app).get(
      "/api/weather?latitude=48.85&longitude=2.35&startDate=2026-06-04&endDate=2026-06-02",
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});
