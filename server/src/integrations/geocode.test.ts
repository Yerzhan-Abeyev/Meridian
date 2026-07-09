import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import type { Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { migrateToLatest } from "../db/migrator.js";
import { startTestDb } from "../db/testdb.js";
import type { Database } from "../db/types.js";
import { httpFetch } from "../lib/httpFetch.js";
import { resolveDestination } from "./geocode.js";

// Mock the guarded client so no real HTTP/DNS happens (the SSRF guard would
// otherwise dns.lookup the Nominatim host). getOrFetch/geocode_cache stay real.
vi.mock("../lib/httpFetch.js", () => ({ httpFetch: vi.fn() }));
const mockedFetch = vi.mocked(httpFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// A realistic jsonv2 fixture for "Paris" (boundingbox = [south, north, west, east]).
const parisFixture = [
  {
    lat: "48.8534951",
    lon: "2.3483915",
    display_name: "Paris, Île-de-France, France métropolitaine, France",
    boundingbox: ["48.8155755", "48.9021560", "2.2241220", "2.4697602"],
  },
];
const parisResolved = {
  center: { lat: 48.8534951, lng: 2.3483915 },
  bbox: { south: 48.8155755, north: 48.902156, west: 2.224122, east: 2.4697602 },
  displayName: "Paris, Île-de-France, France métropolitaine, France",
};

const HOOK_TIMEOUT = 120_000;

describe("resolveDestination (real PostGIS + mocked httpFetch)", () => {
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
    await db.deleteFrom("geocode_cache").execute();
    mockedFetch.mockReset();
  });

  it("maps a known city correctly and builds the right request URL", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(parisFixture));

    const result = await resolveDestination(db, "Paris");

    expect(result.center.lat).toBeCloseTo(48.8534951, 6);
    expect(result.center.lng).toBeCloseTo(2.3483915, 6);
    // Explicit field mapping — catches a boundingbox-order bug.
    expect(result.bbox).toEqual({
      south: 48.8155755,
      west: 2.224122,
      north: 48.902156,
      east: 2.4697602,
    });
    expect(result.displayName).toContain("Paris");

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    const calledUrl = mockedFetch.mock.calls[0]?.[0] ?? "";
    expect(calledUrl).toContain("/search");
    expect(calledUrl).toContain("q=paris");
    expect(calledUrl).toContain("format=jsonv2");
    expect(calledUrl).toContain("limit=1");
  });

  it("writes a geocode_cache row keyed by the normalized query", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(parisFixture));
    await resolveDestination(db, "Paris");

    const rows = await db
      .selectFrom("geocode_cache")
      .select(["query", "result"])
      .where("query", "=", "paris")
      .execute();
    expect(rows.length).toBe(1);
    expect(rows[0]?.result).toEqual(parisResolved);
  });

  it("serves an identical (normalized) call from cache without re-fetching", async () => {
    mockedFetch.mockResolvedValue(jsonResponse(parisFixture));

    const first = await resolveDestination(db, "Paris");
    const second = await resolveDestination(db, "  PARIS "); // normalizes to "paris"

    expect(second).toEqual(first);
    expect(mockedFetch).toHaveBeenCalledTimes(1); // fetcher not hit the 2nd time
  });

  it("throws 404 GEOCODE_NOT_FOUND and caches nothing when there is no match", async () => {
    mockedFetch.mockResolvedValue(jsonResponse([]));

    await expect(resolveDestination(db, "asdfqwerzxcv")).rejects.toMatchObject({
      code: "GEOCODE_NOT_FOUND",
      status: 404,
    });

    const rows = await db
      .selectFrom("geocode_cache")
      .select("query")
      .where("query", "=", "asdfqwerzxcv")
      .execute();
    expect(rows.length).toBe(0);
  });

  it("throws 502 GEOCODE_UPSTREAM on a non-ok response and caches nothing", async () => {
    mockedFetch.mockResolvedValue(new Response("upstream boom", { status: 500 }));

    await expect(resolveDestination(db, "Paris")).rejects.toMatchObject({
      code: "GEOCODE_UPSTREAM",
      status: 502,
    });

    const rows = await db.selectFrom("geocode_cache").select("query").execute();
    expect(rows.length).toBe(0);
  });

  it("throws 502 GEOCODE_BAD_RESPONSE when the body fails the schema", async () => {
    mockedFetch.mockResolvedValue(jsonResponse([{ lat: "x" }])); // missing fields

    await expect(resolveDestination(db, "Paris")).rejects.toMatchObject({
      code: "GEOCODE_BAD_RESPONSE",
      status: 502,
    });
  });

  // Recommended extra: nails the boundingbox [S,N,W,E] → BBox{south,north,west,east} order.
  it("maps boundingbox [S,N,W,E] to BBox fields by name", async () => {
    mockedFetch.mockResolvedValue(
      jsonResponse([
        { lat: "10", lon: "20", display_name: "X", boundingbox: ["1", "2", "3", "4"] },
      ]),
    );

    const r = await resolveDestination(db, "somewhere");
    expect(r.bbox).toEqual({ south: 1, north: 2, west: 3, east: 4 });
    expect(r.center).toEqual({ lat: 10, lng: 20 });
  });
});
