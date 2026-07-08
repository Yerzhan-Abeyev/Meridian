import { z } from "zod";

export const poi = z.object({
  id: z.uuid(),
  name: z.string(),
  category: z.string(),
  lat: z.number(),
  lng: z.number(),
  address: z.string().nullable(),
  tags: z.record(z.string(), z.string()).default({}), // raw OSM tags incl. wikidata/wikipedia
});
export type Poi = z.infer<typeof poi>;

export const placeDetails = poi.extend({
  about: z
    .object({
      text: z.string(),
      source: z.literal("wikipedia"),
      url: z.url(),
    })
    .nullable(),
});
export type PlaceDetails = z.infer<typeof placeDetails>;
