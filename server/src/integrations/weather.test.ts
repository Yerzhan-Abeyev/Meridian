import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import type { Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { weatherOutlook } from "@meridian/shared";
import { migrateToLatest } from "../db/migrator.js";
import { startTestDb } from "../db/testdb.js";
import type { Database } from "../db/types.js";
import { httpFetch } from "../lib/httpFetch.js";
import { getWeatherOutlook } from "./weather.js";

// Mock the guarded client so no real HTTP/DNS happens; getOrFetch/weather_cache stay real.
vi.mock("../lib/httpFetch.js", () => ({ httpFetch: vi.fn() }));
const mockedFetch = vi.mocked(httpFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const NOW = new Date("2026-06-01T00:00:00Z");

// Forecast fixture (Open-Meteo /v1/forecast shape), 3 index-aligned days.
const forecastFixture = {
  latitude: 48.85,
  longitude: 2.35,
  timezone: "Europe/Paris",
  daily: {
    time: ["2026-06-02", "2026-06-03", "2026-06-04"],
    weather_code: [61, 3, 0],
    temperature_2m_max: [21.34, 19.0, 24.6],
    temperature_2m_min: [12.12, 10.5, 14.0],
    precipitation_sum: [0.44, 0.0, 0.0],
    precipitation_probability_max: [20, 0, null],
  },
};
const forecastParams = {
  latitude: 48.85,
  longitude: 2.35,
  startDate: "2026-06-02",
  endDate: "2026-06-04",
};

// Archive fixture (/v1/archive shape — no probability), month-days 12-20..12-22.
const archiveFixture = {
  latitude: 48.85,
  longitude: 2.35,
  timezone: "Europe/Paris",
  daily: {
    time: ["2025-12-20", "2025-12-21", "2025-12-22"],
    weather_code: [3, 61, 3],
    temperature_2m_max: [7.0, 6.0, 8.0],
    temperature_2m_min: [2.0, 1.0, 3.0],
    precipitation_sum: [1.0, 2.0, 0.0],
  },
};

const HOOK_TIMEOUT = 120_000;

describe("getWeatherOutlook (real PostGIS + mocked httpFetch)", () => {
  let container: StartedPostgreSqlContainer;
  let db: Kysely<Database>;

  beforeAll(async () => {
    const started = await startTestDb();
    container = started.container;
    db = started.db;
    await migrateToLatest(db);
  }, HOOK_TIMEOUT);

  afterAll(async () => {
    await db.destroy();
    await container.stop();
  }, HOOK_TIMEOUT);

  beforeEach(async () => {
    await db.deleteFrom("weather_cache").execute();
    mockedFetch.mockReset();
  });

  it("labels a near-date range as forecast and maps fields correctly", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(forecastFixture));

    const result = await getWeatherOutlook(db, forecastParams, NOW);

    expect(result.mode).toBe("forecast");
    expect(weatherOutlook.safeParse(result).success).toBe(true);
    expect(result.days.length).toBe(3);
    expect(result.days[0]).toMatchObject({
      date: "2026-06-02",
      tempMinC: 12.1,
      tempMaxC: 21.3,
      precipitationMm: 0.44,
      precipitationProbabilityPct: 20,
      weatherCode: 61,
      summary: "Slight rain",
    });
    expect(result.days[2]?.precipitationProbabilityPct).toBeNull();
    expect(result.days[2]?.summary).toBe("Clear sky");

    const url = mockedFetch.mock.calls[0]?.[0] ?? "";
    expect(url).toContain("/v1/forecast");
    expect(url).toContain("start_date=2026-06-02");
    expect(url).toContain("end_date=2026-06-04");
  });

  it("labels a far-future range as climatology with null probability", async () => {
    // Fresh Response per call — climatology fans out many concurrent archive fetches
    // and a Response body can only be read once.
    mockedFetch.mockImplementation(async () => jsonResponse(archiveFixture));

    const result = await getWeatherOutlook(
      db,
      { latitude: 48.85, longitude: 2.35, startDate: "2026-12-20", endDate: "2026-12-22" },
      NOW,
    );

    expect(result.mode).toBe("climatology");
    expect(weatherOutlook.safeParse(result).success).toBe(true);
    expect(result.days.length).toBe(3);
    expect(result.days.every((d) => d.precipitationProbabilityPct === null)).toBe(true);
    expect(mockedFetch).toHaveBeenCalled(); // climatologyYears archive calls (do not hard-code)

    const url = mockedFetch.mock.calls[0]?.[0] ?? "";
    expect(url).toContain("/v1/archive");
  });

  it("serves a repeat identical request from cache without re-fetching", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(forecastFixture));

    const first = await getWeatherOutlook(db, forecastParams, NOW);
    const callsAfterFirst = mockedFetch.mock.calls.length;
    const second = await getWeatherOutlook(db, forecastParams, NOW);

    expect(second).toEqual(first);
    expect(mockedFetch.mock.calls.length).toBe(callsAfterFirst); // no new fetch

    const rows = await db.selectFrom("weather_cache").select("key").execute();
    expect(rows.some((r) => r.key.startsWith("forecast:"))).toBe(true);
  });

  it("throws 502 WEATHER_UPSTREAM on a non-ok response and caches nothing", async () => {
    mockedFetch.mockResolvedValue(new Response("boom", { status: 500 }));

    await expect(getWeatherOutlook(db, forecastParams, NOW)).rejects.toMatchObject({
      code: "WEATHER_UPSTREAM",
      status: 502,
    });

    const rows = await db.selectFrom("weather_cache").select("key").execute();
    expect(rows.length).toBe(0);
  });

  it("throws 502 WEATHER_BAD_RESPONSE when the body fails the schema", async () => {
    mockedFetch.mockResolvedValue(jsonResponse({ latitude: 1, longitude: 2 })); // missing daily/timezone

    await expect(getWeatherOutlook(db, forecastParams, NOW)).rejects.toMatchObject({
      code: "WEATHER_BAD_RESPONSE",
      status: 502,
    });
  });

  it("throws 422 WEATHER_RANGE_TOO_LONG without attempting a fetch", async () => {
    await expect(
      getWeatherOutlook(
        db,
        { latitude: 48.85, longitude: 2.35, startDate: "2026-06-01", endDate: "2026-12-01" },
        NOW,
      ),
    ).rejects.toMatchObject({ code: "WEATHER_RANGE_TOO_LONG", status: 422 });

    expect(mockedFetch).not.toHaveBeenCalled();
  });
});
