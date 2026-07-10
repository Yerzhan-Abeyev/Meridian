import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { Kysely } from "kysely";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { requestId } from "../middleware/requestId.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { createTripsRouter } from "./trips.routes.js";
import { createPlanningRouter } from "./planning.routes.js";
import { migrateToLatest } from "../db/migrator.js";
import { startTestDb } from "../db/testdb.js";
import type { Database } from "../db/types.js";
import * as tripService from "../services/tripService.js";
import { whenSettled, _resetForTests } from "../jobs/planJob.js";
import { ApiError } from "../lib/errors.js";
import { resolveDestination } from "../integrations/geocode.js";
import { getWeatherOutlook } from "../integrations/weather.js";
import { getPoiCandidates } from "../integrations/pois.js";
import { chatJson } from "../integrations/ollama.js";
import { getRoute } from "../integrations/routing.js";
import { trip, planStatus, apiError } from "@meridian/shared";
import type { CreateTripRequest, Itinerary, Poi, WeatherOutlook } from "@meridian/shared";

// Mock every integration so the pipeline is deterministic and offline.
// buildPrompt + groundItinerary + the REAL planTrip run inside the real job
// runner; trip persistence uses the real DB.
vi.mock("../integrations/geocode.js", () => ({ resolveDestination: vi.fn() }));
vi.mock("../integrations/weather.js", () => ({ getWeatherOutlook: vi.fn() }));
vi.mock("../integrations/pois.js", () => ({ getPoiCandidates: vi.fn() }));
vi.mock("../integrations/ollama.js", () => ({ chatJson: vi.fn() }));
vi.mock("../integrations/routing.js", () => ({ getRoute: vi.fn() }));
const mockedResolve = vi.mocked(resolveDestination);
const mockedWeather = vi.mocked(getWeatherOutlook);
const mockedPois = vi.mocked(getPoiCandidates);
const mockedChatJson = vi.mocked(chatJson);
const mockedGetRoute = vi.mocked(getRoute);

const HOOK_TIMEOUT = 120_000;

const validBody: CreateTripRequest = {
  destination: "Paris",
  startDate: "2026-09-20",
  endDate: "2026-09-24",
  preferences: {
    travelStyle: "balanced",
    interests: ["food", "art"],
    pace: "moderate",
    budget: "mid",
    group: "couple",
    mobility: "walking",
  },
};

// A syntactically valid v4 UUID that is never created by the tests.
const UNKNOWN_UUID = "99999999-9999-4999-8999-999999999999";

// ---------- deterministic pipeline fixtures ----------

const geoFixture = {
  center: { lat: 48.8535, lng: 2.3484 },
  bbox: { south: 48.8156, west: 2.2241, north: 48.9022, east: 2.4698 },
  displayName: "Paris, Île-de-France, France",
};

const louvre: Poi = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  name: "Louvre Museum",
  category: "museum",
  lat: 48.8606,
  lng: 2.3376,
  address: "Rue de Rivoli, Paris",
  tags: { tourism: "museum" },
};
const orsay: Poi = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
  name: "Musée d'Orsay",
  category: "museum",
  lat: 48.86,
  lng: 2.3266,
  address: "1 Rue de la Légion d'Honneur",
  tags: { tourism: "museum" },
};
const bistro: Poi = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
  name: "Le Petit Bistro",
  category: "restaurant",
  lat: 48.8566,
  lng: 2.3522,
  address: null,
  tags: { amenity: "restaurant", cuisine: "french" },
};
const candidates = [louvre, orsay, bistro]; // → handles poi_01/poi_02/poi_03

const stopFor = (handle: string, order: number) => ({
  handle,
  order,
  arrivalHint: "morning",
  why: "A famous, well-reviewed place.",
});

// What the (mocked) model returns — references only real handles.
const rawItinerary: Itinerary = {
  summary: "Art then food in Paris.",
  days: [
    { dayNumber: 1, theme: "Art classics", stops: [stopFor("poi_01", 1), stopFor("poi_02", 2)] },
    { dayNumber: 2, theme: "Food day", stops: [stopFor("poi_03", 1)] },
  ],
};

const routeFixture = {
  distanceMeters: 1234.5,
  durationSeconds: 678.9,
  geometry: {
    type: "LineString" as const,
    coordinates: [
      [louvre.lng, louvre.lat] as [number, number],
      [orsay.lng, orsay.lat] as [number, number],
    ],
  },
};

describe("planning router — async 202 + poll (real PostGIS, mocked integrations)", () => {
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
    app.use("/api/trips", createPlanningRouter(db));
    app.use(errorHandler);
  }, HOOK_TIMEOUT);

  afterAll(async () => {
    await db.destroy();
    await container.stop();
  }, HOOK_TIMEOUT);

  beforeEach(async () => {
    await whenSettled(); // never leak a running job into the next test
    _resetForTests();
    await db.deleteFrom("trips").execute();
    vi.clearAllMocks();
    // Default happy-path stubs; individual tests override what they break.
    mockedResolve.mockResolvedValue(geoFixture);
    mockedWeather.mockResolvedValue({} as WeatherOutlook); // pre-warm only; result unused
    mockedPois.mockResolvedValue(candidates);
    mockedChatJson.mockResolvedValue(rawItinerary);
    mockedGetRoute.mockResolvedValue(routeFixture);
  });

  it("enqueues and returns 202 immediately; after settle the snapshot is ready and persisted", async () => {
    const created = await tripService.createTrip(db, validBody);

    const res = await request(app).post(`/api/trips/${created.id}/plan`);

    // The 202 comes back before the pipeline has run.
    expect(res.status).toBe(202);
    expect(planStatus.safeParse(res.body).success).toBe(true);
    expect(res.body).toEqual({ id: created.id, status: "planning", errorDetail: null });

    await whenSettled(); // background job completes

    const poll = await request(app).get(`/api/trips/${created.id}/plan/status`);
    expect(poll.status).toBe(200);
    expect(poll.body).toEqual({ id: created.id, status: "ready", errorDetail: null });

    // The persisted grounded + routed snapshot (same assertions as the sync PR #12 test).
    const got = await request(app).get(`/api/trips/${created.id}`);
    expect(got.status).toBe(200);
    expect(got.body.status).toBe("ready");
    expect(trip.safeParse(got.body).success).toBe(true);
    expect(got.body.displayName).toBe(geoFixture.displayName);
    expect(got.body.center.lat).toBeCloseTo(geoFixture.center.lat, 6);
    expect(got.body.bbox).toEqual(geoFixture.bbox);
    const days = got.body.itinerary.days;
    expect(days).toHaveLength(2);
    expect(days[0].stops.map((s: { poiId: string }) => s.poiId)).toEqual([louvre.id, orsay.id]);
    expect(days[0].route).toEqual(routeFixture); // ≥2 stops → routed
    expect(days[1].stops[0].poiId).toBe(bistro.id);
    expect(days[1].route).toBeNull(); // 1 stop → no route
  });

  it("a failed stage still returns 202; the poll then reports status:error — never a 500", async () => {
    mockedResolve.mockRejectedValue(new ApiError(502, "GEOCODE_UPSTREAM", "geocoder down"));
    const created = await tripService.createTrip(db, validBody);

    const res = await request(app).post(`/api/trips/${created.id}/plan`);
    expect(res.status).toBe(202); // failure surfaces via the poll, not the enqueue

    await whenSettled();

    const poll = await request(app).get(`/api/trips/${created.id}/plan/status`);
    expect(poll.status).toBe(200);
    expect(poll.body.status).toBe("error");
    expect(poll.body.errorDetail).toContain("GEOCODE_UPSTREAM");
  });

  it("grounding stays authoritative: an invented handle never reaches the snapshot", async () => {
    mockedChatJson.mockResolvedValue({
      summary: "Contains an invented place.",
      days: [
        {
          dayNumber: 1,
          theme: "Mixed",
          stops: [stopFor("poi_01", 1), stopFor("poi_99", 2)], // poi_99 does not exist
        },
      ],
    });
    const created = await tripService.createTrip(db, validBody);

    await request(app).post(`/api/trips/${created.id}/plan`);
    await whenSettled();

    const got = await request(app).get(`/api/trips/${created.id}`);
    expect(got.body.status).toBe("ready");
    const stops = got.body.itinerary.days[0].stops as { poiId: string }[];
    expect(stops).toHaveLength(1); // the invented stop was dropped
    expect(stops[0]?.poiId).toBe(louvre.id);
  });

  it("double-submit while in-flight: both 202, the pipeline runs once", async () => {
    // Hold the first stage pending so the job is genuinely in-flight for the 2nd POST.
    let releaseGeo!: (g: typeof geoFixture) => void;
    mockedResolve.mockImplementation(
      () => new Promise((resolve) => (releaseGeo = resolve)),
    );
    const created = await tripService.createTrip(db, validBody);

    const first = await request(app).post(`/api/trips/${created.id}/plan`);
    const second = await request(app).post(`/api/trips/${created.id}/plan`);
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(second.body.status).toBe("planning");

    releaseGeo(geoFixture);
    await whenSettled();

    expect(mockedResolve).toHaveBeenCalledTimes(1); // not double-enqueued
    const poll = await request(app).get(`/api/trips/${created.id}/plan/status`);
    expect(poll.body.status).toBe("ready");
  });

  it("zero POI candidates → 202, then status:error with PLAN_NO_POIS detail", async () => {
    mockedPois.mockResolvedValue([]);
    const created = await tripService.createTrip(db, validBody);

    const res = await request(app).post(`/api/trips/${created.id}/plan`);
    expect(res.status).toBe(202);

    await whenSettled();

    const poll = await request(app).get(`/api/trips/${created.id}/plan/status`);
    expect(poll.body.status).toBe("error");
    expect(poll.body.errorDetail).toContain("PLAN_NO_POIS");
    expect(mockedChatJson).not.toHaveBeenCalled(); // pipeline stopped before generation
  });

  it("status poll on a fresh draft reports draft (no job involved)", async () => {
    const created = await tripService.createTrip(db, validBody);

    const poll = await request(app).get(`/api/trips/${created.id}/plan/status`);
    expect(poll.status).toBe(200);
    expect(poll.body).toEqual({ id: created.id, status: "draft", errorDetail: null });
    expect(planStatus.safeParse(poll.body).success).toBe(true);
  });

  it("unknown uuid → 404 NOT_FOUND envelope on both POST and GET", async () => {
    const post = await request(app).post(`/api/trips/${UNKNOWN_UUID}/plan`);
    expect(post.status).toBe(404);
    expect(post.body.error.code).toBe("NOT_FOUND");
    expect(apiError.safeParse(post.body).success).toBe(true);

    const get = await request(app).get(`/api/trips/${UNKNOWN_UUID}/plan/status`);
    expect(get.status).toBe(404);
    expect(get.body.error.code).toBe("NOT_FOUND");
  });

  it("non-uuid id → 422 VALIDATION_ERROR envelope on both POST and GET", async () => {
    const post = await request(app).post("/api/trips/not-a-uuid/plan");
    expect(post.status).toBe(422);
    expect(post.body.error.code).toBe("VALIDATION_ERROR");

    const get = await request(app).get("/api/trips/not-a-uuid/plan/status");
    expect(get.status).toBe(422);
    expect(get.body.error.code).toBe("VALIDATION_ERROR");
    expect(apiError.safeParse(get.body).success).toBe(true);
  });
});
