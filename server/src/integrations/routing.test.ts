import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import type { Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { migrateToLatest } from "../db/migrator.js";
import { startTestDb } from "../db/testdb.js";
import type { Database } from "../db/types.js";
import { httpFetch } from "../lib/httpFetch.js";
import { getRoute, routeResult } from "./routing.js";

// Mock the guarded client so no real HTTP/DNS happens; route_cache stays real.
vi.mock("../lib/httpFetch.js", () => ({ httpFetch: vi.fn() }));
const mockedFetch = vi.mocked(httpFetch);

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const okFixture = {
  code: "Ok",
  routes: [
    {
      distance: 1234.5,
      duration: 678.9,
      geometry: {
        type: "LineString",
        coordinates: [
          [2.35, 48.85],
          [2.36, 48.86],
          [2.37, 48.87],
        ],
      },
    },
  ],
};
const threePoints = [
  { lat: 48.85, lng: 2.35 },
  { lat: 48.86, lng: 2.36 },
  { lat: 48.87, lng: 2.37 },
];

const HOOK_TIMEOUT = 120_000;

describe("getRoute (real PostGIS + mocked httpFetch)", () => {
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
    await db.deleteFrom("route_cache").execute();
    mockedFetch.mockReset();
  });

  it("routes 3 ordered points → geometry + distance + duration (lng,lat request)", async () => {
    mockedFetch.mockImplementation(async () => jsonResponse(okFixture));

    const result = await getRoute(db, threePoints);

    expect(result.distanceMeters).toBe(1234.5);
    expect(result.durationSeconds).toBe(678.9);
    expect(result.geometry).toEqual({
      type: "LineString",
      coordinates: [
        [2.35, 48.85],
        [2.36, 48.86],
        [2.37, 48.87],
      ],
    });
    expect(routeResult.safeParse(result).success).toBe(true);

    const url = mockedFetch.mock.calls[0]?.[0] ?? "";
    expect(url).toContain("/route/v1/driving/");
    expect(url).toContain("2.35,48.85;2.36,48.86;2.37,48.87"); // longitude-first, not URL-encoded
    expect(url).toContain("overview=full");
    expect(url).toContain("geometries=geojson");
  });

  it("serves an identical request from cache without re-fetching", async () => {
    mockedFetch.mockImplementation(async () => jsonResponse(okFixture));

    const first = await getRoute(db, threePoints);
    const callsAfterFirst = mockedFetch.mock.calls.length;
    const second = await getRoute(db, threePoints);

    expect(second).toEqual(first);
    expect(mockedFetch.mock.calls.length).toBe(callsAfterFirst); // no re-fetch

    const rows = await db.selectFrom("route_cache").select("key").execute();
    expect(rows.length).toBe(1);
  });

  it("throws 422 ROUTE_TOO_FEW_POINTS without calling httpFetch", async () => {
    await expect(getRoute(db, [{ lat: 48.85, lng: 2.35 }])).rejects.toMatchObject({
      code: "ROUTE_TOO_FEW_POINTS",
      status: 422,
    });
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it("throws 502 ROUTE_NO_ROUTE when code != 'Ok' and caches nothing", async () => {
    mockedFetch.mockImplementation(async () => jsonResponse({ code: "NoRoute" }));

    await expect(getRoute(db, threePoints)).rejects.toMatchObject({
      code: "ROUTE_NO_ROUTE",
      status: 502,
    });
    const rows = await db.selectFrom("route_cache").select("key").execute();
    expect(rows.length).toBe(0);
  });

  it("throws 502 ROUTE_UPSTREAM on a non-ok HTTP response", async () => {
    mockedFetch.mockImplementation(async () => new Response("boom", { status: 500 }));

    await expect(getRoute(db, threePoints)).rejects.toMatchObject({
      code: "ROUTE_UPSTREAM",
      status: 502,
    });
  });

  it("throws 502 ROUTE_BAD_RESPONSE when the body fails the schema", async () => {
    mockedFetch.mockImplementation(async () => jsonResponse({ code: "Ok", routes: [{ distance: "x" }] }));

    await expect(getRoute(db, threePoints)).rejects.toMatchObject({
      code: "ROUTE_BAD_RESPONSE",
      status: 502,
    });
  });

  // Recommended extra: profile is part of the cache key → different profiles fetch independently.
  it("keys the cache by profile (driving vs walking fetch separately)", async () => {
    mockedFetch.mockImplementation(async () => jsonResponse(okFixture));

    await getRoute(db, threePoints, "driving");
    await getRoute(db, threePoints, "walking");

    expect(mockedFetch.mock.calls.length).toBe(2); // distinct keys → both hit Overpass
    const rows = await db.selectFrom("route_cache").select("key").execute();
    expect(rows.length).toBe(2);
  });
});
