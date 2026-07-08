import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { startTestDb } from "./testdb.js";
import { migrateToLatest } from "./migrator.js";
import type { Database } from "./types.js";
import { latFrom, lngFrom, pointFromLngLat, withinMeters } from "../lib/geo.js";

const HOOK_TIMEOUT = 120_000;

describe("PostGIS geo mappers (fresh PostGIS container)", () => {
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

  it("round-trips a point through pointFromLngLat / lngFrom / latFrom", async () => {
    const lng = 2.2945; // Eiffel Tower
    const lat = 48.8584;

    await db
      .insertInto("pois")
      .values({
        source: "osm",
        source_id: "geo-roundtrip",
        name: "Eiffel Tower",
        category: "landmark",
        location: pointFromLngLat(lng, lat),
        tags: JSON.stringify({}),
      })
      .execute();

    const row = await db
      .selectFrom("pois")
      .select([lngFrom("location").as("lng"), latFrom("location").as("lat")])
      .where("source_id", "=", "geo-roundtrip")
      .executeTakeFirstOrThrow();

    expect(row.lng).toBeCloseTo(lng, 6);
    expect(row.lat).toBeCloseTo(lat, 6);
  });

  it("withinMeters returns near POIs, excludes far ones, ordered nearest-first", async () => {
    // Reference point near Notre-Dame, Paris.
    const lng = 2.3499;
    const lat = 48.8529;

    const seed = [
      { id: "dw-near-1", lng: 2.3499, lat: 48.8529 }, // 0 m (reference point itself)
      { id: "dw-near-2", lng: 2.3599, lat: 48.8529 }, // ~730 m east
      { id: "dw-far-1", lng: 2.5, lat: 48.8529 }, // ~11 km east
      { id: "dw-far-2", lng: 7.27, lat: 43.71 }, // Nice, ~690 km
    ];
    for (const s of seed) {
      await db
        .insertInto("pois")
        .values({
          source: "osm",
          source_id: s.id,
          name: s.id,
          category: "dwithin-test",
          location: pointFromLngLat(s.lng, s.lat),
          tags: JSON.stringify({}),
        })
        .execute();
    }

    const radius = 2000; // meters
    const rows = await db
      .selectFrom("pois")
      .select("source_id")
      .where(withinMeters("location", lng, lat, radius))
      .where("category", "=", "dwithin-test") // isolate this test's rows
      // Nearest-first ordering. The reusable distance mapper lands with the
      // candidate-POI query in PR #8; a local raw fragment keeps this test scoped.
      .orderBy(
        sql<number>`ST_Distance(location, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography)`,
      )
      .execute();

    const ids = rows.map((r) => r.source_id);
    expect(ids).toEqual(["dw-near-1", "dw-near-2"]);
  });

  // Recommended extra (not a merge gate): the set_updated_at trigger fires on UPDATE.
  it("trips_set_updated_at advances updated_at on UPDATE", async () => {
    const before = await db
      .insertInto("trips")
      .values({
        destination: "Rome",
        start_date: "2026-03-01",
        end_date: "2026-03-04",
        status: "draft",
        preferences: JSON.stringify({
          travelStyle: "relaxed",
          interests: ["food"],
          pace: "slow",
          budget: "mid",
          group: "couple",
          mobility: "walking",
        }),
      })
      .returning(["id", "updated_at"])
      .executeTakeFirstOrThrow();

    await new Promise((resolve) => setTimeout(resolve, 20));

    await db
      .updateTable("trips")
      .set({ destination: "Roma" })
      .where("id", "=", before.id)
      .execute();

    const after = await db
      .selectFrom("trips")
      .select("updated_at")
      .where("id", "=", before.id)
      .executeTakeFirstOrThrow();

    // updated_at is kept as an ISO string (pool.ts type parser); year-first
    // timestamps compare lexically, so a later value is strictly greater.
    expect(after.updated_at > before.updated_at).toBe(true);
  });
});
