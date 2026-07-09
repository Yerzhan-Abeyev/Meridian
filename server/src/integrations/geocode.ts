import { z } from "zod";
import type { Kysely } from "kysely";
import { latLng, bbox } from "@meridian/shared";
import type { Database } from "../db/types.js";
import { config } from "../config.js";
import { httpFetch } from "../lib/httpFetch.js";
import { getOrFetch } from "../lib/cache.js";
import { ApiError } from "../lib/errors.js";

// --- External response contract (validate what Nominatim actually returns). ---
// jsonv2 /search: boundingbox is [minLat, maxLat, minLon, maxLon] = [south, north, west, east].
const nominatimItem = z.object({
  lat: z.string(),
  lon: z.string(),
  display_name: z.string(),
  boundingbox: z.tuple([z.string(), z.string(), z.string(), z.string()]),
});
const nominatimResponse = z.array(nominatimItem);

// --- Our resolved, cached shape (composed from the shared contract). ---
export const geocodeResult = z.object({
  center: latLng,
  bbox,
  displayName: z.string(),
});
export type GeocodeResult = z.infer<typeof geocodeResult>;

// Stable cache key: trim, collapse internal whitespace, lowercase.
function normalizeQuery(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function num(value: string, label: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new ApiError(502, "GEOCODE_BAD_RESPONSE", `Non-numeric ${label} from geocoder`);
  }
  return n;
}

function mapItem(item: z.infer<typeof nominatimItem>): GeocodeResult {
  const [south, north, west, east] = item.boundingbox; // [minLat, maxLat, minLon, maxLon]
  return {
    center: { lat: num(item.lat, "lat"), lng: num(item.lon, "lon") },
    bbox: {
      south: num(south, "bbox.south"),
      north: num(north, "bbox.north"),
      west: num(west, "bbox.west"),
      east: num(east, "bbox.east"),
    },
    displayName: item.display_name,
  };
}

async function fetchFromNominatim(query: string): Promise<GeocodeResult> {
  const url = new URL("/search", config.nominatimBase);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("addressdetails", "0");

  const res = await httpFetch(url.toString(), { headers: { accept: "application/json" } });
  if (!res.ok) {
    throw new ApiError(502, "GEOCODE_UPSTREAM", `Geocoder returned HTTP ${res.status}`);
  }

  const parsed = nominatimResponse.safeParse(await res.json());
  if (!parsed.success) {
    throw new ApiError(502, "GEOCODE_BAD_RESPONSE", "Unexpected geocoder response shape");
  }
  const first = parsed.data[0];
  if (!first) {
    throw new ApiError(404, "GEOCODE_NOT_FOUND", `No location found for "${query}"`);
  }
  return mapItem(first);
}

/**
 * Resolve a destination string to coordinates + bounding box + display name.
 * Internal (used by the planning pipeline). Cached `config.cacheTtl.geocodeDays`
 * days in `geocode_cache`. Throws ApiError on empty/upstream/bad-response.
 */
export async function resolveDestination(
  db: Kysely<Database>,
  query: string,
): Promise<GeocodeResult> {
  const key = normalizeQuery(query);
  if (key.length < 2) {
    throw new ApiError(422, "GEOCODE_QUERY_TOO_SHORT", "Destination query too short");
  }
  const ttlSeconds = config.cacheTtl.geocodeDays * 24 * 60 * 60;
  const result = await getOrFetch<GeocodeResult>(
    db,
    { table: "geocode_cache", keyColumn: "query" },
    key,
    ttlSeconds,
    () => fetchFromNominatim(key),
  );
  // Guard against a corrupt/stale cache row (older schema, hand-edited jsonb, …).
  return geocodeResult.parse(result);
}
