import type { Kysely } from "kysely";
// kysely 0.29 moved the migration API to the `kysely/migration` subpath (the
// main-entry re-exports are now type-error deprecation shims).
import { Migrator, NO_MIGRATIONS } from "kysely/migration";
import type { Database } from "./types.js";
import { migrations } from "./migrations/index.js";

export function createMigrator(db: Kysely<Database>): Migrator {
  return new Migrator({ db, provider: { getMigrations: async () => migrations } });
}

export async function migrateToLatest(db: Kysely<Database>): Promise<void> {
  const { error, results } = await createMigrator(db).migrateToLatest();
  results?.forEach((r) =>
    r.status === "Success"
      ? console.log(`migration "${r.migrationName}" applied`)
      : console.error(`migration "${r.migrationName}" ${r.status}`),
  );
  if (error) throw error instanceof Error ? error : new Error(String(error));
}

// Full teardown for tests: migrate all the way down.
export async function migrateToBottom(db: Kysely<Database>): Promise<void> {
  const { error } = await createMigrator(db).migrateTo(NO_MIGRATIONS);
  if (error) throw error instanceof Error ? error : new Error(String(error));
}
