import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { sql, type Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { poi } from "@meridian/shared";
import { migrateToLatest } from "../db/migrator.js";
import { startTestDb } from "../db/testdb.js";
import type { Database } from "../db/types.js";
import { httpFetch } from "../lib/httpFetch.js";
import { config } from "../config.js";
import { getPoiCandidates, type PoiQuery } from "./pois.js";

// Mock the guarded client so no real HTTP/DNS happens; the pois table stays real.
vi.mock("../lib/httpFetch.js", () => ({ httpFetch: vi.fn() }));
const mockedFetch = vi.mocked(httpFetch);

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const PARIS_BBOX = { south: 48.8, west: 2.2, north: 48.92, east: 2.47 };
const PARIS_CENTER = { lat: 48.8566, lng: 2.3522 };

const HOOK_TIMEOUT = 120_000;

describe("getPoiCandidates (real PostGIS + mocked httpFetch)", () => {
  let container: StartedPostgreSqlContainer;
  let db: Kysely<Database>;

  async function poiCount(): Promise<number> {
    const row = await db
      .selectFrom("pois")
      .select(sql<number>`count(*)::int`.as("n"))
      .executeTakeFirst();
    return row?.n ?? 0;
  }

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
    await db.deleteFrom("pois").execute();
    mockedFetch.mockReset();
  });

  it("dedupes by id, drops nameless, persists only unique named POIs (POST data=)", async () => {
    const fixture = {
      elements: [
        { type: "node", id: 1, lat: 48.8606, lon: 2.3376, tags: { name: "Louvre", tourism: "museum" } },
        { type: "node", id: 2, lat: 48.853, lon: 2.3499, tags: { name: "Notre-Dame", historic: "church" } },
        {
          type: "way",
          id: 3,
          center: { lat: 48.8738, lon: 2.295 },
          tags: { name: "Arc de Triomphe", historic: "monument" },
        },
        { type: "node", id: 1, lat: 48.8606, lon: 2.3376, tags: { name: "Louvre dup", tourism: "museum" } },
        { type: "node", id: 9, lat: 48.86, lon: 2.34, tags: { historic: "yes" } }, // nameless → dropped
      ],
    };
    mockedFetch.mockImplementation(async () => jsonResponse(fixture));

    const result = await getPoiCandidates(db, {
      bbox: PARIS_BBOX,
      center: PARIS_CENTER,
      interests: ["history"],
    });

    expect(result.length).toBe(3);
    result.forEach((p) => expect(poi.safeParse(p).success).toBe(true));
    expect(await poiCount()).toBe(3);

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    const call = mockedFetch.mock.calls[0];
    expect(call?.[0]).toBe(config.overpassBase);
    expect(call?.[1]?.method).toBe("POST");
    expect(call?.[1]?.body ?? "").toContain("data=");
  });

  it("caps at 40 by prominence and keeps the wiki-linked POI", async () => {
    const elements: Record<string, unknown>[] = [];
    for (let i = 1; i <= 40; i++) {
      elements.push({
        type: "node",
        id: i,
        lat: 48.85 + i * 0.0001,
        lon: 2.35,
        tags: { name: `Cafe ${i}`, amenity: "cafe" },
      });
    }
    elements.push({
      type: "node",
      id: 1000,
      lat: 48.8566,
      lon: 2.3522,
      tags: { name: "Wiki Museum", tourism: "museum", wikidata: "Q123" },
    });
    mockedFetch.mockImplementation(async () => jsonResponse({ elements }));

    await getPoiCandidates(db, { bbox: PARIS_BBOX, center: PARIS_CENTER, interests: ["food"] });

    expect(await poiCount()).toBe(40);
    const wiki = await db
      .selectFrom("pois")
      .select("source_id")
      .where("source_id", "=", "node/1000")
      .executeTakeFirst();
    expect(wiki?.source_id).toBe("node/1000");
  });

  it("returns candidates ordered nearest-to-center", async () => {
    const fixture = {
      elements: [
        { type: "node", id: 1, lat: 48.86, lon: 2.3522, tags: { name: "Far" } },
        { type: "node", id: 2, lat: 48.852, lon: 2.3522, tags: { name: "Mid" } },
        { type: "node", id: 3, lat: 48.8511, lon: 2.3522, tags: { name: "Near" } },
      ],
    };
    mockedFetch.mockImplementation(async () => jsonResponse(fixture));

    const result = await getPoiCandidates(db, {
      bbox: PARIS_BBOX,
      center: { lat: 48.851, lng: 2.3522 },
      interests: ["history"],
    });
    expect(result.map((p) => p.name)).toEqual(["Near", "Mid", "Far"]);
  });

  it("serves a repeat call from the pois table without re-hitting Overpass", async () => {
    const fixture = {
      elements: [
        { type: "node", id: 1, lat: 48.8606, lon: 2.3376, tags: { name: "Louvre", tourism: "museum" } },
        { type: "node", id: 2, lat: 48.853, lon: 2.3499, tags: { name: "Notre-Dame", historic: "church" } },
      ],
    };
    mockedFetch.mockImplementation(async () => jsonResponse(fixture));
    const q: PoiQuery = { bbox: PARIS_BBOX, center: PARIS_CENTER, interests: ["history"] };

    const first = await getPoiCandidates(db, q);
    const callsAfterFirst = mockedFetch.mock.calls.length;
    const second = await getPoiCandidates(db, q);

    expect(second).toEqual(first);
    expect(mockedFetch.mock.calls.length).toBe(callsAfterFirst); // fresh POIs in bbox → skip Overpass
  });

  it("throws 502 POIS_UPSTREAM and persists nothing on a non-ok response", async () => {
    mockedFetch.mockImplementation(async () => new Response("boom", { status: 500 }));

    await expect(
      getPoiCandidates(db, { bbox: PARIS_BBOX, center: PARIS_CENTER, interests: ["history"] }),
    ).rejects.toMatchObject({ code: "POIS_UPSTREAM", status: 502 });
    expect(await poiCount()).toBe(0);
  });

  it("throws 502 POIS_BAD_RESPONSE when the body fails the schema", async () => {
    mockedFetch.mockImplementation(async () => jsonResponse({})); // no `elements`

    await expect(
      getPoiCandidates(db, { bbox: PARIS_BBOX, center: PARIS_CENTER, interests: ["history"] }),
    ).rejects.toMatchObject({ code: "POIS_BAD_RESPONSE", status: 502 });
    expect(await poiCount()).toBe(0);
  });

  // Recommended extra: tags (incl. wikidata) + derived category/address round-trip.
  it("round-trips OSM tags, derived category, and address into the Poi", async () => {
    const fixture = {
      elements: [
        {
          type: "node",
          id: 1,
          lat: 48.8606,
          lon: 2.3376,
          tags: {
            name: "Louvre",
            tourism: "museum",
            wikidata: "Q19675",
            "addr:street": "Rue de Rivoli",
          },
        },
      ],
    };
    mockedFetch.mockImplementation(async () => jsonResponse(fixture));

    const result = await getPoiCandidates(db, {
      bbox: PARIS_BBOX,
      center: PARIS_CENTER,
      interests: ["history"],
    });
    expect(result.length).toBe(1);
    expect(result[0]?.tags.wikidata).toBe("Q19675");
    expect(result[0]?.category).toBe("museum");
    expect(result[0]?.address).toBe("Rue de Rivoli");
  });
});
