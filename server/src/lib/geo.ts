import { sql, type RawBuilder } from "kysely";
import type { BBox } from "@meridian/shared";

// Build a geography(Point,4326) for INSERT/UPDATE from lng/lat.
export function pointFromLngLat(lng: number, lat: number): RawBuilder<string> {
  return sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;
}

// SELECT fragments to read lng/lat back out of a geography column.
export function lngFrom(column: string): RawBuilder<number> {
  return sql<number>`ST_X(${sql.ref(column)}::geometry)`;
}
export function latFrom(column: string): RawBuilder<number> {
  return sql<number>`ST_Y(${sql.ref(column)}::geometry)`;
}

// Proximity predicate (geography → meters). The real candidate-POI query is PR #8;
// this reusable helper is what the ST_DWithin test exercises now.
export function withinMeters(
  column: string,
  lng: number,
  lat: number,
  meters: number,
): RawBuilder<boolean> {
  return sql<boolean>`ST_DWithin(${sql.ref(column)}, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography, ${meters})`;
}

// True when the geography column falls inside the bbox. ST_MakeEnvelope takes
// (xmin=west, ymin=south, xmax=east, ymax=north, srid); compare against ::geometry.
export function intersectsBbox(column: string, b: BBox): RawBuilder<boolean> {
  return sql<boolean>`ST_Intersects(${sql.ref(column)}::geometry, ST_MakeEnvelope(${b.west}, ${b.south}, ${b.east}, ${b.north}, 4326))`;
}

// KNN distance for ORDER BY (nearest-first). `<->` on geography is index-assisted
// by the GiST index and returns metric distance.
export function knnDistance(column: string, lng: number, lat: number): RawBuilder<number> {
  return sql<number>`${sql.ref(column)} <-> ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;
}
