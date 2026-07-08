import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql, type Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { startTestDb } from "./testdb.js";
import { createMigrator, migrateToBottom, migrateToLatest } from "./migrator.js";
import type { Database } from "./types.js";
import { pointFromLngLat } from "../lib/geo.js";

const HOOK_TIMEOUT = 120_000;

const ALL_TABLES = [
  "trips",
  "pois",
  "geocode_cache",
  "weather_cache",
  "route_cache",
  "wiki_cache",
] as const;

async function tableExists(db: Kysely<Database>, name: string): Promise<boolean> {
  const { rows } = await sql<{ exists: boolean }>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = ${name}
    ) AS exists
  `.execute(db);
  return rows[0]?.exists ?? false;
}

async function indexExists(db: Kysely<Database>, name: string): Promise<boolean> {
  const { rows } = await sql<{ exists: boolean }>`
    SELECT EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = ${name}
    ) AS exists
  `.execute(db);
  return rows[0]?.exists ?? false;
}

async function triggerExists(db: Kysely<Database>, name: string): Promise<boolean> {
  const { rows } = await sql<{ exists: boolean }>`
    SELECT EXISTS (
      SELECT 1 FROM pg_trigger WHERE tgname = ${name} AND NOT tgisinternal
    ) AS exists
  `.execute(db);
  return rows[0]?.exists ?? false;
}

describe("migrations (fresh PostGIS container)", () => {
  let container: StartedPostgreSqlContainer;
  let db: Kysely<Database>;

  beforeEach(async () => {
    const started = await startTestDb();
    container = started.container;
    db = started.db;
  }, HOOK_TIMEOUT);

  afterEach(async () => {
    await db.destroy();
    await container.stop();
  }, HOOK_TIMEOUT);

  it(
    "applies up, then down fully reverses up (tables + spatial index gone)",
    async () => {
      await migrateToLatest(db);

      for (const t of ALL_TABLES) {
        expect(await tableExists(db, t), `table ${t} should exist after up`).toBe(true);
      }
      expect(await indexExists(db, "pois_location_gix")).toBe(true);
      expect(await triggerExists(db, "trips_set_updated_at")).toBe(true);

      await migrateToBottom(db);

      for (const t of ALL_TABLES) {
        expect(await tableExists(db, t), `table ${t} should be gone after down`).toBe(false);
      }
      expect(await indexExists(db, "pois_location_gix")).toBe(false);
    },
    HOOK_TIMEOUT,
  );

  it(
    "applies 0002 GiST index on a seeded, non-empty pois table (design §8.4)",
    async () => {
      // Migrate up to 0001 only: geography columns exist, spatial index does not.
      const { error } = await createMigrator(db).migrateTo("0001_init");
      expect(error).toBeUndefined();
      expect(await indexExists(db, "pois_location_gix")).toBe(false);

      // Seed a real POI (with a geography location) and a trip so the table is non-empty.
      await db
        .insertInto("pois")
        .values({
          source: "osm",
          source_id: "seed-1",
          name: "Seeded POI",
          category: "landmark",
          location: pointFromLngLat(2.2945, 48.8584),
          tags: JSON.stringify({ wikidata: "Q243" }),
        })
        .execute();

      await db
        .insertInto("trips")
        .values({
          destination: "Paris",
          start_date: "2026-06-01",
          end_date: "2026-06-05",
          status: "draft",
          preferences: JSON.stringify({
            travelStyle: "balanced",
            interests: ["history"],
            pace: "moderate",
            budget: "mid",
            group: "solo",
            mobility: "walking",
          }),
        })
        .execute();

      // 0002 builds the GiST index on the now-populated table — must succeed.
      await migrateToLatest(db);
      expect(await indexExists(db, "pois_location_gix")).toBe(true);
    },
    HOOK_TIMEOUT,
  );
});
