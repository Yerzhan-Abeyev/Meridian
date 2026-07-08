import { z } from "zod";

export const latLng = z.object({ lat: z.number(), lng: z.number() });
export type LatLng = z.infer<typeof latLng>;

export const bbox = z.object({
  south: z.number(),
  west: z.number(),
  north: z.number(),
  east: z.number(),
});
export type BBox = z.infer<typeof bbox>;

export const apiError = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof apiError>;

// Pagination (§9: GET /api/trips ?limit&cursor → { items, nextCursor? }).
export const paginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuery>;

export const paginated = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().optional() });
