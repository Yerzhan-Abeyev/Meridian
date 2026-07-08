import pg from "pg";

// `pg` is CommonJS; under NodeNext use the default import then destructure.
const { Pool, types } = pg;

// node-postgres parses DATE/TIMESTAMP/TIMESTAMPTZ into JS Date objects by default.
// Our Kysely row types and the @meridian/shared contract use ISO strings, so keep
// these columns as text and let services decide on parsing.
types.setTypeParser(1082, (v) => v); // date
types.setTypeParser(1114, (v) => v); // timestamp (no tz)
types.setTypeParser(1184, (v) => v); // timestamptz

export function createPool(connectionString: string): pg.Pool {
  return new Pool({ connectionString });
}

// Proper zod-parsed, fail-fast config arrives in PR #4. For now read env with the
// dev default from .env.example.
export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL ?? "postgres://app:app@localhost:5433/meridian";
}
