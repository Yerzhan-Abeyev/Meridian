import { type Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  // PostGIS must exist before any geography column.
  await sql`CREATE EXTENSION IF NOT EXISTS postgis`.execute(db);

  await sql`
    CREATE TABLE trips (
      id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id     uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001',
      destination  text NOT NULL,
      display_name text,
      center       geography(Point, 4326),
      bbox         jsonb,
      start_date   date NOT NULL,
      end_date     date NOT NULL,
      preferences  jsonb NOT NULL,
      status       text NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft','planning','ready','error')),
      itinerary    jsonb,
      error_detail text,
      created_at   timestamptz NOT NULL DEFAULT now(),
      updated_at   timestamptz NOT NULL DEFAULT now(),
      CHECK (end_date >= start_date)
    )
  `.execute(db);

  await sql`
    CREATE TABLE pois (
      id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source       text NOT NULL CHECK (source IN ('osm')),
      source_id    text NOT NULL,
      name         text NOT NULL,
      category     text NOT NULL,
      location     geography(Point, 4326) NOT NULL,
      address      text,
      tags         jsonb NOT NULL DEFAULT '{}'::jsonb,
      last_fetched timestamptz NOT NULL DEFAULT now(),
      UNIQUE (source, source_id)
    )
  `.execute(db);
  await sql`CREATE INDEX pois_category_idx ON pois (category)`.execute(db);

  // Cache tables: no TTL in Postgres — expires_at + query-time filter + cleanup job (later PR).
  await sql`CREATE TABLE geocode_cache (query text PRIMARY KEY, result jsonb NOT NULL, expires_at timestamptz NOT NULL)`.execute(
    db,
  );
  await sql`CREATE TABLE weather_cache (key   text PRIMARY KEY, result jsonb NOT NULL, expires_at timestamptz NOT NULL)`.execute(
    db,
  );
  await sql`CREATE TABLE route_cache   (key   text PRIMARY KEY, result jsonb NOT NULL, expires_at timestamptz NOT NULL)`.execute(
    db,
  );
  await sql`CREATE TABLE wiki_cache    (key   text PRIMARY KEY, result jsonb NOT NULL, expires_at timestamptz NOT NULL)`.execute(
    db,
  );
  await sql`CREATE INDEX geocode_cache_exp ON geocode_cache (expires_at)`.execute(db);
  await sql`CREATE INDEX weather_cache_exp ON weather_cache (expires_at)`.execute(db);
  await sql`CREATE INDEX route_cache_exp   ON route_cache   (expires_at)`.execute(db);
  await sql`CREATE INDEX wiki_cache_exp    ON wiki_cache    (expires_at)`.execute(db);

  // updated_at maintenance via trigger (so app code can't forget it).
  await sql`
    CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
    BEGIN NEW.updated_at = now(); RETURN NEW; END; $$ LANGUAGE plpgsql
  `.execute(db);
  await sql`
    CREATE TRIGGER trips_set_updated_at BEFORE UPDATE ON trips
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TRIGGER IF EXISTS trips_set_updated_at ON trips`.execute(db);
  await sql`DROP FUNCTION IF EXISTS set_updated_at()`.execute(db);
  await sql`DROP TABLE IF EXISTS wiki_cache`.execute(db);
  await sql`DROP TABLE IF EXISTS route_cache`.execute(db);
  await sql`DROP TABLE IF EXISTS weather_cache`.execute(db);
  await sql`DROP TABLE IF EXISTS geocode_cache`.execute(db);
  await sql`DROP TABLE IF EXISTS pois`.execute(db);
  await sql`DROP TABLE IF EXISTS trips`.execute(db);
  // CASCADE because the postgis/postgis image also pre-installs postgis_topology
  // and postgis_tiger_geocoder, which depend on postgis; a bare DROP EXTENSION
  // would fail. Safe: the `meridian` DB is dedicated and all our tables are gone.
  await sql`DROP EXTENSION IF EXISTS postgis CASCADE`.execute(db);
}
