import type { Kysely } from "kysely";
import { sql } from "kysely";
import { z } from "zod";
import { poi } from "@meridian/shared";
import type { Poi, Preferences, BBox, LatLng } from "@meridian/shared";
import type { Database } from "../db/types.js";
import { config } from "../config.js";
import { httpFetch } from "../lib/httpFetch.js";
import { pointFromLngLat, lngFrom, latFrom, intersectsBbox, knnDistance } from "../lib/geo.js";
import { ApiError } from "../lib/errors.js";

type Interest = Preferences["interests"][number];

const POI_CANDIDATE_LIMIT = 40; // prominence cap on what we persist/return
const OVERPASS_HARD_CAP = 200; // `out` cap before prominence filtering
const OVERPASS_TIMEOUT_MS = 30_000; // Overpass is slow; override httpFetch default

export interface PoiQuery {
  bbox: BBox;
  center: LatLng;
  interests: readonly Interest[];
  limit?: number;
}

// Interest → Overpass tag selectors (bracket-body strings). A reasonable, tunable
// v1 mapping; `"key"` alone matches presence, `"key"="value"` matches exactly.
const INTEREST_FILTERS: Record<Interest, string[]> = {
  food: ['"amenity"="restaurant"', '"amenity"="cafe"', '"amenity"="fast_food"'],
  history: ['"historic"', '"tourism"="museum"', '"tourism"="memorial"'],
  nature: ['"leisure"="park"', '"tourism"="viewpoint"', '"natural"="peak"'],
  art: ['"tourism"="gallery"', '"tourism"="museum"', '"amenity"="arts_centre"'],
  nightlife: ['"amenity"="bar"', '"amenity"="pub"', '"amenity"="nightclub"'],
  shopping: ['"shop"="mall"', '"shop"="department_store"', '"shop"="marketplace"'],
  adventure: ['"tourism"="attraction"', '"leisure"="water_park"', '"sport"="climbing"'],
  architecture: ['"tourism"="attraction"', '"historic"="monument"', '"man_made"="tower"'],
};

// ---- external response (validate what Overpass returns) ----
const overpassElement = z.object({
  type: z.string(),
  id: z.number(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  center: z.object({ lat: z.number(), lon: z.number() }).optional(),
  tags: z.record(z.string(), z.string()).optional(),
});
const overpassResponse = z.object({ elements: z.array(overpassElement) });

interface Candidate {
  sourceId: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  address: string | null;
  tags: Record<string, string>;
  score: number;
}

const CATEGORY_KEYS = [
  "tourism",
  "historic",
  "amenity",
  "leisure",
  "natural",
  "shop",
  "man_made",
  "building",
];
function deriveCategory(tags: Record<string, string>): string {
  for (const k of CATEGORY_KEYS) {
    const v = tags[k];
    if (v && v !== "yes") return v; // e.g. "museum", "restaurant"
    if (v === "yes") return k; // e.g. historic=yes → "historic"
  }
  return "poi";
}
function composeAddress(tags: Record<string, string>): string | null {
  const parts = [tags["addr:street"], tags["addr:housenumber"], tags["addr:city"]].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function toCandidate(el: z.infer<typeof overpassElement>): Candidate | null {
  const tags = el.tags ?? {};
  const name = tags.name;
  if (!name) return null; // nameless POIs can't be shown — drop
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (lat == null || lng == null) return null;
  const hasWiki = Boolean(tags.wikidata ?? tags.wikipedia);
  return {
    sourceId: `${el.type}/${el.id}`,
    name,
    category: deriveCategory(tags),
    lat,
    lng,
    address: composeAddress(tags),
    tags,
    // prominence: wiki-linked dominates, then tag richness
    score: (hasWiki ? 1_000_000 : 0) + Object.keys(tags).length,
  };
}

function buildQuery(bbox: BBox, filters: string[]): string {
  const bb = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const clauses = filters.map((f) => `nwr[${f}](${bb});`).join("");
  return `[out:json][timeout:25];(${clauses});out center tags ${OVERPASS_HARD_CAP};`;
}

async function fetchFromOverpass(bbox: BBox, interests: readonly Interest[]): Promise<Candidate[]> {
  const filters = [...new Set(interests.flatMap((i) => INTEREST_FILTERS[i] ?? []))];
  if (filters.length === 0) return [];

  const ql = buildQuery(bbox, filters);
  const res = await httpFetch(config.overpassBase, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: `data=${encodeURIComponent(ql)}`,
    timeoutMs: OVERPASS_TIMEOUT_MS,
  });
  if (!res.ok) throw new ApiError(502, "POIS_UPSTREAM", `Overpass returned HTTP ${res.status}`);

  const parsed = overpassResponse.safeParse(await res.json());
  if (!parsed.success)
    throw new ApiError(502, "POIS_BAD_RESPONSE", "Unexpected Overpass response shape");

  const byId = new Map<string, Candidate>();
  for (const el of parsed.data.elements) {
    const c = toCandidate(el);
    if (c && !byId.has(c.sourceId)) byId.set(c.sourceId, c); // dedupe by OSM id
  }
  return [...byId.values()].sort((a, b) => b.score - a.score).slice(0, POI_CANDIDATE_LIMIT);
}

async function upsertPois(db: Kysely<Database>, cands: Candidate[]): Promise<void> {
  if (cands.length === 0) return;
  await db
    .insertInto("pois")
    .values(
      cands.map((c) => ({
        source: "osm" as const,
        source_id: c.sourceId,
        name: c.name,
        category: c.category,
        location: pointFromLngLat(c.lng, c.lat),
        address: c.address,
        tags: JSON.stringify(c.tags),
      })),
    )
    .onConflict((oc) =>
      oc.columns(["source", "source_id"]).doUpdateSet((eb) => ({
        name: eb.ref("excluded.name"),
        category: eb.ref("excluded.category"),
        location: eb.ref("excluded.location"),
        address: eb.ref("excluded.address"),
        tags: eb.ref("excluded.tags"),
        last_fetched: sql<string>`now()`,
      })),
    )
    .execute();
}

async function hasFreshPois(db: Kysely<Database>, bbox: BBox, ttlSeconds: number): Promise<boolean> {
  const row = await db
    .selectFrom("pois")
    .select(sql<number>`count(*)::int`.as("n"))
    .where(intersectsBbox("location", bbox))
    .where(sql<boolean>`last_fetched > now() - make_interval(secs => ${ttlSeconds})`)
    .executeTakeFirst();
  return (row?.n ?? 0) > 0;
}

async function selectCandidates(
  db: Kysely<Database>,
  bbox: BBox,
  center: LatLng,
  limit: number,
): Promise<Poi[]> {
  const rows = await db
    .selectFrom("pois")
    .select([
      "id",
      "name",
      "category",
      "address",
      "tags",
      lngFrom("location").as("lng"),
      latFrom("location").as("lat"),
    ])
    .where(intersectsBbox("location", bbox))
    .orderBy(knnDistance("location", center.lng, center.lat)) // nearest-first
    .limit(limit)
    .execute();

  return rows.map((r) =>
    poi.parse({
      id: r.id,
      name: r.name,
      category: r.category,
      lat: r.lat,
      lng: r.lng,
      address: r.address,
      tags: r.tags ?? {},
    }),
  );
}

/**
 * Return proximity-ordered POI candidates for a destination. Fetches from Overpass
 * + upserts into `pois` on a cache miss (no fresh POIs in the bbox), otherwise serves
 * the persisted rows. Internal (used by the planning pipeline). Throws ApiError on
 * Overpass failure; a failed fetch persists nothing.
 */
export async function getPoiCandidates(db: Kysely<Database>, q: PoiQuery): Promise<Poi[]> {
  const limit = q.limit ?? POI_CANDIDATE_LIMIT;
  const ttlSeconds = config.cacheTtl.poisDays * 24 * 60 * 60;

  if (!(await hasFreshPois(db, q.bbox, ttlSeconds))) {
    const fetched = await fetchFromOverpass(q.bbox, q.interests);
    await upsertPois(db, fetched);
  }
  return selectCandidates(db, q.bbox, q.center, limit);
}
