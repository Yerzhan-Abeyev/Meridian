import { type Kysely, sql } from "kysely";

// The spatial index is built as its own step so the seeded-DB migration test can
// prove it applies cleanly on a populated `pois` table (design §8.4).
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`CREATE INDEX pois_location_gix ON pois USING GIST (location)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS pois_location_gix`.execute(db);
}
