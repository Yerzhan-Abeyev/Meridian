import { z } from "zod";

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
