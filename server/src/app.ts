import express from "express";
import { requestId } from "./middleware/requestId.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createTripsRouter } from "./routes/trips.routes.js";
import { createPlanningRouter } from "./routes/planning.routes.js";
import { createWeatherRouter } from "./routes/weather.routes.js";
import { db } from "./db/kysely.js";

export const app = express();

app.use(express.json());
app.use(requestId);

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

// Feature routers mount here in later PRs.
app.use("/api/trips", createTripsRouter(db));
app.use("/api/trips", createPlanningRouter(db)); // /:id/plan — no collision with the trips router
app.use("/api/weather", createWeatherRouter(db));

app.use(errorHandler); // MUST be registered last
