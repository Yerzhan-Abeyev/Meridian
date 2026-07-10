import { http, HttpResponse } from "msw";
import { draftTrip, planningStatus, planningTrip } from "../fixtures.ts";

// Default happy-path handlers; individual tests override with server.use(…).
export const handlers = [
  http.get("/api/trips", () => HttpResponse.json({ items: [] })),
  http.post("/api/trips", () => HttpResponse.json(draftTrip, { status: 201 })),
  http.get("/api/trips/:id", () => HttpResponse.json(planningTrip)),
  http.post("/api/trips/:id/plan", () => HttpResponse.json(planningStatus, { status: 202 })),
  http.get("/api/trips/:id/plan/status", () => HttpResponse.json(planningStatus)),
];
