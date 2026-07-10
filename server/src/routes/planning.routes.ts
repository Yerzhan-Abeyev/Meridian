import { Router } from "express";
import { z } from "zod";
import type { Kysely } from "kysely";
import type { PlanStatus } from "@meridian/shared";
import type { Database } from "../db/types.js";
import { validate } from "../middleware/validate.js";
import { ApiError } from "../lib/errors.js";
import { getTrip, markPlanning } from "../services/tripService.js";
import { enqueuePlan, isPlanning } from "../jobs/planJob.js";

const idParams = z.object({ id: z.uuid() });

export function createPlanningRouter(db: Kysely<Database>): Router {
  const router = Router();

  // POST /api/trips/:id/plan → 202 PlanStatus (enqueue; returns immediately).
  // Local LLM generation takes many seconds — the pipeline runs in the
  // background job runner and the frontend observes draft → planning →
  // ready | error via the status poll below.
  router.post("/:id/plan", validate({ params: idParams }), async (_req, res) => {
    const { id } = res.locals.validated.params as { id: string };
    const trip = await getTrip(db, id);
    if (!trip) throw new ApiError(404, "NOT_FOUND", "Trip not found");

    // Idempotent: if a plan is genuinely in-flight in this process, don't
    // double-enqueue — just report current status. Otherwise (draft/ready/
    // error, OR a 'planning' row left stuck by a prior process restart)
    // (re)enqueue and flip to 'planning' immediately so a status poll right
    // after the 202 already reads 'planning'.
    if (!isPlanning(id)) {
      await markPlanning(db, id);
      void enqueuePlan(db, id); // deliberate fire-and-forget
    }
    const status = isPlanning(id) || trip.status === "planning" ? "planning" : trip.status;
    res.status(202).json({ id, status, errorDetail: trip.errorDetail } satisfies PlanStatus);
  });

  // GET /api/trips/:id/plan/status → 200 PlanStatus (poll; the source of truth
  // after the 202 — planTrip persists every lifecycle transition).
  router.get("/:id/plan/status", validate({ params: idParams }), async (_req, res) => {
    const { id } = res.locals.validated.params as { id: string };
    const trip = await getTrip(db, id);
    if (!trip) throw new ApiError(404, "NOT_FOUND", "Trip not found");
    res.json({
      id: trip.id,
      status: trip.status,
      errorDetail: trip.errorDetail,
    } satisfies PlanStatus);
  });

  return router;
}
