import { sql, type Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { lngFrom, latFrom, pointFromLngLat } from "../lib/geo.js";
import { ApiError } from "../lib/errors.js";
import type {
  Trip,
  TripList,
  TripStatus,
  CreateTripRequest,
  Preferences,
  BBox,
  LatLng,
  FinalItinerary,
} from "@meridian/shared";

// Single-user v1: every row shares this owner. MUST equal the DB default in
// migration 0001_init (a `users` table + real ownership arrives in PR #21).
export const SINGLE_USER_ID = "00000000-0000-0000-0000-000000000001";

// The DB-projection row shape (what the SELECT below returns).
interface TripRow {
  id: string;
  destination: string;
  display_name: string | null;
  center_lng: number | null; // ST_X(center) — null when center is null
  center_lat: number | null; // ST_Y(center)
  bbox: BBox | null;
  start_date: string;
  end_date: string;
  preferences: Preferences;
  status: TripStatus;
  itinerary: FinalItinerary | null;
  error_detail: string | null;
  created_at: string; // ISO-8601 UTC (via to_char) — NOT the raw pg text
  updated_at: string;
}

// One canonical projection reused by get + list. Timestamps → ISO; geography → lng/lat.
function tripSelection() {
  return [
    "id",
    "destination",
    "display_name",
    "bbox",
    "start_date",
    "end_date",
    "preferences",
    "status",
    "itinerary",
    "error_detail",
    lngFrom("center").as("center_lng"),
    latFrom("center").as("center_lat"),
    sql<string>`to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`.as("created_at"),
    sql<string>`to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`.as("updated_at"),
  ] as const;
}

function mapTripRow(row: TripRow): Trip {
  return {
    id: row.id,
    destination: row.destination,
    displayName: row.display_name,
    center:
      row.center_lat != null && row.center_lng != null
        ? { lat: row.center_lat, lng: row.center_lng }
        : null,
    bbox: row.bbox,
    startDate: row.start_date,
    endDate: row.end_date,
    preferences: row.preferences,
    status: row.status,
    itinerary: row.itinerary,
    errorDetail: row.error_detail,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Opaque cursor = the id of the last item on the page (keyset uses it via subquery).
function encodeCursor(id: string): string {
  return Buffer.from(id, "utf8").toString("base64url");
}
function decodeCursor(cursor: string): string {
  const id = Buffer.from(cursor, "base64url").toString("utf8");
  // reject anything that isn't a plausible uuid so a garbage cursor is a clean 400
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new ApiError(400, "INVALID_CURSOR", "Malformed pagination cursor");
  }
  return id;
}

export async function createTrip(db: Kysely<Database>, input: CreateTripRequest): Promise<Trip> {
  const { id } = await db
    .insertInto("trips")
    .values({
      owner_id: SINGLE_USER_ID,
      destination: input.destination,
      start_date: input.startDate,
      end_date: input.endDate,
      preferences: JSON.stringify(input.preferences), // JSONColumnType insert type is string
      status: "draft",
      // nullable columns are REQUIRED on insert in this Kysely version — pass null:
      display_name: null,
      center: null,
      bbox: null,
      itinerary: null,
      error_detail: null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const created = await getTrip(db, id);
  if (!created) throw new ApiError(500, "INTERNAL", "Trip vanished immediately after insert");
  return created;
}

export async function getTrip(db: Kysely<Database>, id: string): Promise<Trip | null> {
  const row = await db
    .selectFrom("trips")
    .select(tripSelection())
    .where("id", "=", id)
    .where("owner_id", "=", SINGLE_USER_ID)
    .executeTakeFirst();
  return row ? mapTripRow(row) : null;
}

export async function listTrips(
  db: Kysely<Database>,
  opts: { limit: number; cursor?: string },
): Promise<TripList> {
  let q = db
    .selectFrom("trips")
    .select(tripSelection())
    .where("owner_id", "=", SINGLE_USER_ID)
    // Qualified columns → the REAL timestamptz/uuid columns (full precision), NOT
    // the to_char alias. Keeps ordering consistent with the keyset predicate below.
    .orderBy("trips.created_at", "desc")
    .orderBy("trips.id", "desc")
    .limit(opts.limit + 1); // fetch one extra to detect a next page

  if (opts.cursor) {
    const cursorId = decodeCursor(opts.cursor);
    q = q.where(
      sql<boolean>`(trips.created_at, trips.id) < (select created_at, id from trips where id = ${cursorId}::uuid)`,
    );
  }

  const rows = await q.execute();
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const items = page.map(mapTripRow);
  const last = page.at(-1);
  const nextCursor = hasMore && last ? encodeCursor(last.id) : undefined;
  return { items, nextCursor };
}

// ---------- planning-pipeline persistence (PR #12) ----------
// updated_at is maintained by a DB trigger — never set it here. Every write is
// scoped to SINGLE_USER_ID like the reads above.

export async function markPlanning(db: Kysely<Database>, id: string): Promise<void> {
  await db
    .updateTable("trips")
    .set({ status: "planning" })
    .where("id", "=", id)
    .where("owner_id", "=", SINGLE_USER_ID)
    .execute();
}

export async function saveTripResult(
  db: Kysely<Database>,
  id: string,
  data: { displayName: string; center: LatLng; bbox: BBox; itinerary: FinalItinerary },
): Promise<Trip> {
  await db
    .updateTable("trips")
    .set({
      status: "ready",
      display_name: data.displayName,
      center: pointFromLngLat(data.center.lng, data.center.lat),
      bbox: JSON.stringify(data.bbox),
      itinerary: JSON.stringify(data.itinerary),
      error_detail: null,
    })
    .where("id", "=", id)
    .where("owner_id", "=", SINGLE_USER_ID)
    .execute();

  const updated = await getTrip(db, id);
  if (!updated) throw new ApiError(500, "INTERNAL", "Trip vanished while saving plan result");
  return updated;
}

export async function saveTripError(
  db: Kysely<Database>,
  id: string,
  detail: string,
): Promise<void> {
  await db
    .updateTable("trips")
    .set({ status: "error", error_detail: detail }) // itinerary left as-is
    .where("id", "=", id)
    .where("owner_id", "=", SINGLE_USER_ID)
    .execute();
}

export async function deleteTrip(db: Kysely<Database>, id: string): Promise<boolean> {
  const res = await db
    .deleteFrom("trips")
    .where("id", "=", id)
    .where("owner_id", "=", SINGLE_USER_ID)
    .executeTakeFirst();
  return Number(res.numDeletedRows) > 0;
}
