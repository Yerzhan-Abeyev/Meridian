import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import type { Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { requestId } from "../middleware/requestId.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { createTripsRouter } from "./trips.routes.js";
import { migrateToLatest } from "../db/migrator.js";
import { startTestDb } from "../db/testdb.js";
import type { Database } from "../db/types.js";
import * as tripService from "../services/tripService.js";
import { trip, tripList, apiError } from "@meridian/shared";
import type { CreateTripRequest } from "@meridian/shared";

const HOOK_TIMEOUT = 120_000;

const validBody: CreateTripRequest = {
  destination: "Paris",
  startDate: "2026-09-20",
  endDate: "2026-09-24",
  preferences: {
    travelStyle: "balanced",
    interests: ["food"],
    pace: "moderate",
    budget: "mid",
    group: "couple",
    mobility: "walking",
  },
};

// A syntactically valid v4 UUID that is never created by the tests.
const UNKNOWN_UUID = "99999999-9999-4999-8999-999999999999";

describe("trips router (real PostGIS via Testcontainers)", () => {
  let container: StartedPostgreSqlContainer;
  let db: Kysely<Database>;
  let app: express.Express;

  beforeAll(async () => {
    const started = await startTestDb();
    container = started.container;
    db = started.db;
    await migrateToLatest(db);

    app = express();
    app.use(express.json());
    app.use(requestId);
    app.use("/api/trips", createTripsRouter(db));
    app.use(errorHandler);
  }, HOOK_TIMEOUT);

  afterAll(async () => {
    await db.destroy();
    await container.stop();
  }, HOOK_TIMEOUT);

  beforeEach(async () => {
    await db.deleteFrom("trips").execute();
  });

  it("POST /api/trips creates a draft trip (201, trip-valid, nulls, ISO timestamps)", async () => {
    const res = await request(app).post("/api/trips").send(validBody);
    expect(res.status).toBe(201);
    expect(trip.safeParse(res.body).success).toBe(true);
    expect(res.body.status).toBe("draft");
    expect(res.body.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(res.body.destination).toBe("Paris");
    expect(res.body.center).toBeNull();
    expect(res.body.bbox).toBeNull();
    expect(res.body.itinerary).toBeNull();
    expect(res.body.errorDetail).toBeNull();
    expect(res.body.displayName).toBeNull();
  });

  it("POST with an invalid body → 422 VALIDATION_ERROR envelope", async () => {
    const badDates = { ...validBody, startDate: "2026-09-24", endDate: "2026-09-20" };
    const r1 = await request(app).post("/api/trips").send(badDates);
    expect(r1.status).toBe(422);
    expect(r1.body.error.code).toBe("VALIDATION_ERROR");
    expect(apiError.safeParse(r1.body).success).toBe(true);

    const shortDest = { ...validBody, destination: "P" };
    const r2 = await request(app).post("/api/trips").send(shortDest);
    expect(r2.status).toBe(422);
    expect(r2.body.error.code).toBe("VALIDATION_ERROR");
    expect(apiError.safeParse(r2.body).success).toBe(true);
  });

  it("GET /api/trips/:id returns the trip; 404 unknown uuid; 422 non-uuid", async () => {
    const created = (await request(app).post("/api/trips").send(validBody)).body;

    const got = await request(app).get(`/api/trips/${created.id}`);
    expect(got.status).toBe(200);
    expect(got.body).toEqual(created);

    const unknown = await request(app).get(`/api/trips/${UNKNOWN_UUID}`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("NOT_FOUND");
    expect(apiError.safeParse(unknown.body).success).toBe(true);

    const bad = await request(app).get("/api/trips/not-a-uuid");
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("GET /api/trips lists with keyset cursor pagination", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await request(app)
        .post("/api/trips")
        .send({ ...validBody, destination: `City ${i}` });
      ids.push(r.body.id as string);
    }

    const p1 = await request(app).get("/api/trips?limit=2");
    expect(p1.status).toBe(200);
    expect(tripList.safeParse(p1.body).success).toBe(true);
    expect(p1.body.items.length).toBe(2);
    expect(p1.body.nextCursor).toBeTruthy();

    const p2 = await request(app).get(
      `/api/trips?limit=2&cursor=${encodeURIComponent(p1.body.nextCursor)}`,
    );
    expect(p2.status).toBe(200);
    expect(p2.body.items.length).toBe(1);
    expect(p2.body.nextCursor).toBeUndefined();

    // union of both pages covers all 3 ids, no duplicates
    const seen = [...p1.body.items, ...p2.body.items].map((t: { id: string }) => t.id);
    expect(new Set(seen).size).toBe(3);
    expect([...seen].sort()).toEqual([...ids].sort());

    // default limit (no query) returns all, no cursor
    const all = await request(app).get("/api/trips");
    expect(all.body.items.length).toBe(3);
    expect(all.body.nextCursor).toBeUndefined();

    // malformed cursor → 400 INVALID_CURSOR
    const malformed = await request(app).get("/api/trips?cursor=not-a-real-cursor");
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe("INVALID_CURSOR");
    expect(apiError.safeParse(malformed.body).success).toBe(true);
  });

  it("DELETE /api/trips/:id → 204 then 404 on re-get and re-delete", async () => {
    const created = (await request(app).post("/api/trips").send(validBody)).body;

    const del = await request(app).delete(`/api/trips/${created.id}`);
    expect(del.status).toBe(204);
    expect(del.body).toEqual({}); // 204 has no body

    const got = await request(app).get(`/api/trips/${created.id}`);
    expect(got.status).toBe(404);

    const del2 = await request(app).delete(`/api/trips/${created.id}`);
    expect(del2.status).toBe(404);
  });

  // Recommended extra (not gated): guards the row→domain mapper directly.
  it("tripService.createTrip → getTrip round-trips a trip-valid entity", async () => {
    const created = await tripService.createTrip(db, validBody);
    const fetched = await tripService.getTrip(db, created.id);
    expect(fetched).not.toBeNull();
    expect(() => trip.parse(fetched)).not.toThrow();
    expect(fetched).toEqual(created);
  });
});
