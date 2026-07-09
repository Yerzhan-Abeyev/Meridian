import { Router } from "express";
import { z } from "zod";
import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { validate } from "../middleware/validate.js";
import { getWeatherOutlook } from "../integrations/weather.js";

const weatherQuery = z
  .object({
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: "endDate before startDate",
    path: ["endDate"],
  });
type WeatherQuery = z.infer<typeof weatherQuery>;

export function createWeatherRouter(db: Kysely<Database>): Router {
  const router = Router();

  // GET /api/weather?latitude&longitude&startDate&endDate → 200 WeatherOutlook
  router.get("/", validate({ query: weatherQuery }), async (_req, res) => {
    const { latitude, longitude, startDate, endDate } = res.locals.validated.query as WeatherQuery;
    const outlook = await getWeatherOutlook(db, { latitude, longitude, startDate, endDate });
    res.json(outlook);
  });

  return router;
}
