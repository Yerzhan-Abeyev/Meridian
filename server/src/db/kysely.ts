import { Kysely, PostgresDialect } from "kysely";
import type { Pool } from "pg";
import type { Database } from "./types.js";
import { createPool } from "./pool.js";
import { config } from "../config.js";

export function createDb(pool: Pool): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

// App-wide instance from config (used at boot). Constructing a Pool does not open
// a connection, so importing this module has no side effect until a query runs.
export const db = createDb(createPool(config.databaseUrl));
