import { Router } from "express";
import { z } from "zod";
import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { validate } from "../middleware/validate.js";
import { planTrip } from "../services/tripPlanningService.js";

const idParams = z.object({ id: z.uuid() });

export function createPlanningRouter(db: Kysely<Database>): Router {
  const router = Router();

  // POST /api/trips/:id/plan → 200 Trip (status 'ready' | 'error').
  // Synchronous on purpose — PR #13 wraps this in an async job. planTrip owns
  // the failure policy: only an unknown trip escapes (404 envelope); stage
  // failures come back as the trip with status:'error'.
  router.post("/:id/plan", validate({ params: idParams }), async (_req, res) => {
    const { id } = res.locals.validated.params as { id: string };
    const trip = await planTrip(db, id);
    res.json(trip);
  });

  return router;
}
