import { Kysely, PostgresDialect } from "kysely";
import type { Pool } from "pg";
import type { Database } from "./types.js";
import { createPool, getDatabaseUrl } from "./pool.js";

export function createDb(pool: Pool): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

// App-wide instance from env (used at boot). Constructing a Pool does not open a
// connection, so importing this module has no side effect until a query runs.
export const db = createDb(createPool(getDatabaseUrl()));
