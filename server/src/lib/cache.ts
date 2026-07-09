import { sql, type Kysely } from "kysely";
import type { Database } from "../db/types.js";

export type CacheTable =
  | { table: "geocode_cache"; keyColumn: "query" }
  | { table: "weather_cache"; keyColumn: "key" }
  | { table: "route_cache"; keyColumn: "key" }
  | { table: "wiki_cache"; keyColumn: "key" };

export async function getOrFetch<T>(
  db: Kysely<Database>,
  spec: CacheTable,
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  const table = sql.id(spec.table);
  const col = sql.id(spec.keyColumn);

  const hit = await sql<{ result: T }>`
    select result from ${table} where ${col} = ${key} and expires_at > now()
  `.execute(db);
  const row = hit.rows[0];
  if (row) return row.result;

  const value = await fetcher();
  await sql`
    insert into ${table} (${col}, result, expires_at)
    values (${key}, ${sql.val(JSON.stringify(value))}::jsonb, now() + make_interval(secs => ${ttlSeconds}))
    on conflict (${col}) do update set result = excluded.result, expires_at = excluded.expires_at
  `.execute(db);
  return value;
}
