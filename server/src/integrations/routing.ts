import { createHash } from "node:crypto";
import type { Kysely } from "kysely";
import { z } from "zod";
import type { LatLng } from "@meridian/shared";
import type { Database } from "../db/types.js";
import { config } from "../config.js";
import { httpFetch } from "../lib/httpFetch.js";
import { getOrFetch } from "../lib/cache.js";
import { ApiError } from "../lib/errors.js";

const DEFAULT_PROFILE = "driving";
const COORD_PRECISION = 6; // ~0.1 m; also stabilizes the cache key

// --- external response contract (validate what OSRM returns) ---
const lineString = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(z.tuple([z.number(), z.number()])), // [lng, lat]
});
const osrmResponse = z.object({
  code: z.string(),
  routes: z
    .array(
      z.object({
        distance: z.number(),
        duration: z.number(),
        geometry: lineString,
      }),
    )
    .optional(),
});

// --- our resolved, cached shape (server-internal; not in @meridian/shared) ---
export const routeResult = z.object({
  distanceMeters: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
  geometry: lineString, // GeoJSON LineString, coordinates in [lng, lat] order
});
export type RouteResult = z.infer<typeof routeResult>;

function round(n: number): number {
  return Math.round(n * 10 ** COORD_PRECISION) / 10 ** COORD_PRECISION;
}

// OSRM path coordinates: "lng,lat;lng,lat;…" (longitude first!)
function toCoordString(points: readonly LatLng[]): string {
  return points.map((p) => `${round(p.lng)},${round(p.lat)}`).join(";");
}

async function fetchFromOsrm(coordString: string, profile: string): Promise<RouteResult> {
  // Absolute path (assumes osrmBase has no path prefix); `,`/`;` stay literal.
  const url = new URL(`/route/v1/${profile}/${coordString}`, config.osrmBase);
  url.searchParams.set("overview", "full");
  url.searchParams.set("geometries", "geojson");
  url.searchParams.set("steps", "false");
  url.searchParams.set("alternatives", "false");

  const res = await httpFetch(url.toString(), { headers: { accept: "application/json" } });
  if (!res.ok) throw new ApiError(502, "ROUTE_UPSTREAM", `OSRM returned HTTP ${res.status}`);

  const parsed = osrmResponse.safeParse(await res.json());
  if (!parsed.success)
    throw new ApiError(502, "ROUTE_BAD_RESPONSE", "Unexpected OSRM response shape");
  if (parsed.data.code !== "Ok") {
    throw new ApiError(502, "ROUTE_NO_ROUTE", `OSRM could not route (code: ${parsed.data.code})`);
  }
  const route = parsed.data.routes?.[0];
  if (!route) throw new ApiError(502, "ROUTE_NO_ROUTE", "OSRM returned no route");

  return {
    distanceMeters: route.distance,
    durationSeconds: route.duration,
    geometry: route.geometry,
  };
}

/**
 * Route through the given points **in order** (no optimization). Returns geometry
 * (GeoJSON LineString, [lng,lat]) + total distance (m) + duration (s). Cached in
 * `route_cache` for `config.cacheTtl.routeDays` days, keyed by a hash of the ordered
 * coordinates + profile. Internal (planning / map). Throws ApiError on failure.
 */
export async function getRoute(
  db: Kysely<Database>,
  points: readonly LatLng[],
  profile: string = DEFAULT_PROFILE,
): Promise<RouteResult> {
  if (points.length < 2) {
    throw new ApiError(422, "ROUTE_TOO_FEW_POINTS", "A route needs at least 2 points");
  }
  const coordString = toCoordString(points);
  const key = createHash("sha256").update(`${profile}|${coordString}`).digest("hex");
  const ttlSeconds = config.cacheTtl.routeDays * 24 * 60 * 60;

  const result = await getOrFetch<RouteResult>(
    db,
    { table: "route_cache", keyColumn: "key" },
    key,
    ttlSeconds,
    () => fetchFromOsrm(coordString, profile),
  );
  return routeResult.parse(result); // guard corrupt/stale cache rows
}
