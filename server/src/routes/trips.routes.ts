import { Router } from "express";
import { z } from "zod";
import type { Kysely } from "kysely";
import { createTripRequest, paginationQuery } from "@meridian/shared";
import type { CreateTripRequest, PaginationQuery } from "@meridian/shared";
import type { Database } from "../db/types.js";
import { validate } from "../middleware/validate.js";
import { ApiError } from "../lib/errors.js";
import * as tripService from "../services/tripService.js";

const idParams = z.object({ id: z.uuid() });

export function createTripsRouter(db: Kysely<Database>): Router {
  const router = Router();

  // POST /api/trips → 201 Created, returns the new draft Trip
  router.post("/", validate({ body: createTripRequest }), async (req, res) => {
    const input = req.body as CreateTripRequest; // validate() replaced req.body with the parsed value
    const trip = await tripService.createTrip(db, input);
    res.status(201).json(trip);
  });

  // GET /api/trips?limit&cursor → 200 { items, nextCursor? }
  router.get("/", validate({ query: paginationQuery }), async (_req, res) => {
    const { limit, cursor } = res.locals.validated.query as PaginationQuery;
    const list = await tripService.listTrips(db, { limit, cursor });
    res.json(list);
  });

  // GET /api/trips/:id → 200 Trip | 404
  router.get("/:id", validate({ params: idParams }), async (_req, res) => {
    const { id } = res.locals.validated.params as { id: string };
    const trip = await tripService.getTrip(db, id);
    if (!trip) throw new ApiError(404, "NOT_FOUND", "Trip not found");
    res.json(trip);
  });

  // DELETE /api/trips/:id → 204 | 404
  router.delete("/:id", validate({ params: idParams }), async (_req, res) => {
    const { id } = res.locals.validated.params as { id: string };
    const deleted = await tripService.deleteTrip(db, id);
    if (!deleted) throw new ApiError(404, "NOT_FOUND", "Trip not found");
    res.status(204).end();
  });

  return router;
}
