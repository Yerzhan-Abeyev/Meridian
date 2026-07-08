import { z } from "zod";
import { latLng, bbox } from "./common.schema.js";
import { itinerary } from "./itinerary.schema.js";

export const preferences = z.object({
  travelStyle: z.enum(["relaxed", "balanced", "packed"]),
  interests: z
    .array(
      z.enum([
        "food",
        "history",
        "nature",
        "art",
        "nightlife",
        "shopping",
        "adventure",
        "architecture",
      ]),
    )
    .min(1),
  pace: z.enum(["slow", "moderate", "fast"]),
  budget: z.enum(["shoestring", "mid", "luxury"]),
  group: z.enum(["solo", "couple", "family", "friends"]),
  mobility: z.enum(["walking", "transit", "car"]),
});
export type Preferences = z.infer<typeof preferences>;

export const createTripRequest = z
  .object({
    destination: z.string().min(2).max(120),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    preferences,
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: "endDate before startDate",
    path: ["endDate"],
  });
export type CreateTripRequest = z.infer<typeof createTripRequest>;

export const tripStatus = z.enum(["draft", "planning", "ready", "error"]);
export type TripStatus = z.infer<typeof tripStatus>;

export const trip = z.object({
  id: z.uuid(),
  destination: z.string(),
  displayName: z.string().nullable(),
  center: latLng.nullable(),
  bbox: bbox.nullable(),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  preferences,
  status: tripStatus,
  // Grounded itinerary snapshot; null until status === "ready".
  // NOTE: v1 uses the flat `itinerary` shape here. The richer routed/enriched
  // "FinalItinerary" (real coords, per-day routes, place enrichment) is introduced
  // in later PRs (#12/#16/#17) when those fields exist — do NOT invent it now.
  itinerary: itinerary.nullable(),
  errorDetail: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Trip = z.infer<typeof trip>;

export const tripList = z.object({
  items: z.array(trip),
  nextCursor: z.string().optional(),
});
export type TripList = z.infer<typeof tripList>;
