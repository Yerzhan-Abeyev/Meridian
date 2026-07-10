import type { Generated, JSONColumnType } from "kysely";
import type { BBox, Preferences, FinalItinerary } from "@meridian/shared";

export type TripStatus = "draft" | "planning" | "ready" | "error";

export interface TripsTable {
  id: Generated<string>;
  owner_id: Generated<string>;
  destination: string;
  display_name: string | null;
  center: string | null; // geography(Point,4326); read/written via lib/geo `sql` fragments
  bbox: JSONColumnType<BBox> | null;
  start_date: string; // DATE, kept as ISO 'YYYY-MM-DD' (see pool.ts type parser)
  end_date: string;
  preferences: JSONColumnType<Preferences>;
  status: TripStatus;
  itinerary: JSONColumnType<FinalItinerary> | null; // resolved+routed snapshot; null until 'ready'
  error_detail: string | null;
  created_at: Generated<string>;
  updated_at: Generated<string>;
}

export interface PoisTable {
  id: Generated<string>;
  source: "osm";
  source_id: string;
  name: string;
  category: string;
  location: string; // geography(Point,4326) NOT NULL; via lib/geo
  address: string | null;
  tags: JSONColumnType<Record<string, string>>;
  last_fetched: Generated<string>;
}

// Cache payloads are opaque JSON blobs at the DB layer (a response object, or an
// array such as Nominatim's). The domain schemas that give them precise shapes
// arrive with the integrations (later PRs); `object | array` is the widest type
// kysely's JSONColumnType accepts (its constraint is `object | null`, not `unknown`).
type CachedJson = Record<string, unknown> | unknown[];

// geocode_cache is keyed by `query`; the others by `key` (design §7).
export interface GeocodeCacheTable {
  query: string;
  result: JSONColumnType<CachedJson>;
  expires_at: string;
}
export interface KeyedCacheTable {
  key: string;
  result: JSONColumnType<CachedJson>;
  expires_at: string;
}

export interface Database {
  trips: TripsTable;
  pois: PoisTable;
  geocode_cache: GeocodeCacheTable;
  weather_cache: KeyedCacheTable;
  route_cache: KeyedCacheTable;
  wiki_cache: KeyedCacheTable;
}
