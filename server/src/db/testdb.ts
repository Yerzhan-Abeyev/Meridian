import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { Pool } from "pg";
import type { Kysely } from "kysely";
import { createDb } from "./kysely.js";
import { createPool } from "./pool.js";
import type { Database } from "./types.js";

export interface TestDb {
  container: StartedPostgreSqlContainer;
  pool: Pool;
  db: Kysely<Database>;
}

export async function startTestDb(): Promise<TestDb> {
  const container = await new PostgreSqlContainer("postgis/postgis:16-3.4").start();
  const pool = createPool(container.getConnectionUri());
  const db = createDb(pool);
  return { container, pool, db };
}
