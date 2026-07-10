import { z } from "zod";
import { lineString } from "./common.schema.js";

// ---------- flat itinerary — the LLM generation contract (do not change) ----------
// askOllama validates against `itinerary`; `itineraryJsonSchema` (index.ts) is the
// Ollama grammar `format`. Stops carry only opaque handles, never place facts.

export const stop = z.object({
  handle: z.string(), // MUST equal a candidate handle, e.g. "poi_07" (grounding key)
  order: z.number().int().min(1),
  arrivalHint: z.string().max(40), // "morning" | "13:00"
  why: z.string().max(240),
});
export type Stop = z.infer<typeof stop>;

export const day = z.object({
  dayNumber: z.number().int().min(1),
  theme: z.string().max(80),
  stops: z.array(stop).min(1),
});
export type Day = z.infer<typeof day>;

export const itinerary = z.object({
  summary: z.string().max(600),
  days: z.array(day).min(1),
});
export type Itinerary = z.infer<typeof itinerary>;

// ---------- finalItinerary — the resolved + routed snapshot (PR #12) ----------
// Server-produced storage/serving shape: each stop carries the real POI
// (poiId/name/coords), each day its route. Persisted at plan time because
// generation is non-deterministic and cannot be re-derived later.

export const routeSummary = z.object({
  geometry: lineString,
  distanceMeters: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
});
export type RouteSummary = z.infer<typeof routeSummary>;

export const finalStop = z.object({
  poiId: z.uuid(),
  name: z.string(),
  category: z.string(),
  lat: z.number(),
  lng: z.number(),
  address: z.string().nullable(),
  order: z.number().int().min(1),
  arrivalHint: z.string().max(40),
  why: z.string().max(240),
});
export type FinalStop = z.infer<typeof finalStop>;

export const finalDay = z.object({
  dayNumber: z.number().int().min(1),
  theme: z.string().max(80),
  stops: z.array(finalStop), // MAY be empty (a "free"/unfilled day)
  route: routeSummary.nullable(), // null for 0–1 stop days or on a routing miss
});
export type FinalDay = z.infer<typeof finalDay>;

export const finalItinerary = z.object({
  summary: z.string().max(600),
  days: z.array(finalDay).min(1),
  warnings: z.array(z.string()).default([]),
});
export type FinalItinerary = z.infer<typeof finalItinerary>;
