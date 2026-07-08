import { sql, type RawBuilder } from "kysely";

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
