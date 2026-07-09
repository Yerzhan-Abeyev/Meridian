import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { startTestDb } from "../db/testdb.js";
import { migrateToLatest } from "../db/migrator.js";
import type { Database } from "../db/types.js";
import { getOrFetch } from "./cache.js";

const HOOK_TIMEOUT = 120_000;

describe("cache.getOrFetch (real PostGIS via Testcontainers)", () => {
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

  it("miss: calls the fetcher once, persists a row, and returns the value", async () => {
    const fetcher = vi.fn(async () => ({ temp: 21 }));
    const val = await getOrFetch(
      db,
      { table: "weather_cache", keyColumn: "key" },
      "k1",
      3600,
      fetcher,
    );
    expect(val).toEqual({ temp: 21 });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const { rows } =
      await sql<{ n: number }>`select count(*)::int as n from weather_cache where key = ${"k1"}`.execute(
        db,
      );
    expect(rows[0]?.n).toBe(1);
  });

  it("fresh hit: returns the cached value without calling the fetcher again", async () => {
    const fetcher = vi.fn(async () => ({ temp: 999 }));
    const val = await getOrFetch(
      db,
      { table: "weather_cache", keyColumn: "key" },
      "k1",
      3600,
      fetcher,
    );
    expect(val).toEqual({ temp: 21 }); // original cached value, NOT 999
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("expired: ignores the stale row, refetches, and refreshes expires_at", async () => {
    await sql`update weather_cache set expires_at = now() - interval '1 hour' where key = ${"k1"}`.execute(
      db,
    );
    const fetcher = vi.fn(async () => ({ temp: 5 }));
    const val = await getOrFetch(
      db,
      { table: "weather_cache", keyColumn: "key" },
      "k1",
      3600,
      fetcher,
    );
    expect(val).toEqual({ temp: 5 });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const { rows } =
      await sql<{ future: boolean }>`select expires_at > now() as future from weather_cache where key = ${"k1"}`.execute(
        db,
      );
    expect(rows[0]?.future).toBe(true);
  });

  it("works for the query-keyed geocode_cache table", async () => {
    const fetcher = vi.fn(async () => [{ lat: 1, lng: 2 }]);
    const val = await getOrFetch(
      db,
      { table: "geocode_cache", keyColumn: "query" },
      "Paris",
      3600,
      fetcher,
    );
    expect(val).toEqual([{ lat: 1, lng: 2 }]);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Second call round-trips from cache (proves the `query`-keyed table works).
    const fetcher2 = vi.fn(async () => [{ lat: 9, lng: 9 }]);
    const val2 = await getOrFetch(
      db,
      { table: "geocode_cache", keyColumn: "query" },
      "Paris",
      3600,
      fetcher2,
    );
    expect(val2).toEqual([{ lat: 1, lng: 2 }]);
    expect(fetcher2).not.toHaveBeenCalled();
  });
});
