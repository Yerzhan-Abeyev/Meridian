import { describe, it, expect } from "vitest";
import {
  latLng,
  bbox,
  apiError,
  paginationQuery,
  preferences,
  createTripRequest,
  trip,
  planStatus,
  itinerary,
  lineString,
  routeSummary,
  finalStop,
  finalItinerary,
  weatherOutlook,
  poi,
  placeDetails,
  assistRequest,
  assistChunk,
} from "./index.js";

// A reusable valid Preferences fixture (all enums + a non-empty interests array).
const validPreferences = {
  travelStyle: "balanced",
  interests: ["food", "history"],
  pace: "moderate",
  budget: "mid",
  group: "couple",
  mobility: "walking",
} as const;

describe("common.schema", () => {
  it("latLng: valid parses, non-numeric rejected", () => {
    expect(latLng.parse({ lat: 48.85, lng: 2.35 })).toEqual({
      lat: 48.85,
      lng: 2.35,
    });
    expect(latLng.safeParse({ lat: "48.85", lng: 2.35 }).success).toBe(false);
  });

  it("bbox: valid parses, missing edge rejected", () => {
    const b = { south: -1, west: -2, north: 3, east: 4 };
    expect(bbox.parse(b)).toEqual(b);
    expect(bbox.safeParse({ south: -1, west: -2, north: 3 }).success).toBe(false);
  });

  it("apiError: valid parses (requestId optional), missing code rejected", () => {
    expect(apiError.parse({ error: { code: "BAD", message: "nope" } })).toEqual({
      error: { code: "BAD", message: "nope" },
    });
    expect(apiError.safeParse({ error: { message: "no code" } }).success).toBe(false);
  });

  it("paginationQuery: coerces + defaults limit, rejects out-of-range", () => {
    // .default(20) => limit is optional on input but present on output.
    expect(paginationQuery.parse({})).toEqual({ limit: 20 });
    // z.coerce.number() turns the string "50" into 50.
    expect(paginationQuery.parse({ limit: "50" })).toEqual({ limit: 50 });
    expect(paginationQuery.safeParse({ limit: 0 }).success).toBe(false);
    expect(paginationQuery.safeParse({ limit: 101 }).success).toBe(false);
  });
});

describe("trip.schema", () => {
  it("preferences: valid parses, empty interests rejected", () => {
    expect(preferences.parse(validPreferences)).toEqual(validPreferences);
    expect(preferences.safeParse({ ...validPreferences, interests: [] }).success).toBe(false);
  });

  it("preferences: unknown enum value rejected", () => {
    expect(preferences.safeParse({ ...validPreferences, pace: "sprint" }).success).toBe(false);
  });

  it("createTripRequest: valid parses", () => {
    const res = createTripRequest.safeParse({
      destination: "Paris",
      startDate: "2026-09-20",
      endDate: "2026-09-24",
      preferences: validPreferences,
    });
    expect(res.success).toBe(true);
  });

  it("createTripRequest: rejects endDate < startDate (the .refine)", () => {
    const res = createTripRequest.safeParse({
      destination: "Paris",
      startDate: "2026-09-24",
      endDate: "2026-09-20",
      preferences: validPreferences,
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0]?.path).toEqual(["endDate"]);
    }
  });

  it("createTripRequest: rejects too-short destination", () => {
    expect(
      createTripRequest.safeParse({
        destination: "P",
        startDate: "2026-09-20",
        endDate: "2026-09-24",
        preferences: validPreferences,
      }).success,
    ).toBe(false);
  });

  it("trip: full valid entity parses, bad uuid rejected", () => {
    const validTrip = {
      id: "123e4567-e89b-12d3-a456-426614174000",
      destination: "Paris",
      displayName: null,
      center: { lat: 48.85, lng: 2.35 },
      bbox: { south: 48.8, west: 2.2, north: 48.9, east: 2.4 },
      startDate: "2026-09-20",
      endDate: "2026-09-24",
      preferences: validPreferences,
      status: "ready",
      // The snapshot is the resolved + routed finalItinerary (PR #12).
      itinerary: {
        summary: "A short trip.",
        days: [
          {
            dayNumber: 1,
            theme: "Old town",
            stops: [
              {
                poiId: "123e4567-e89b-12d3-a456-426614174001",
                name: "Louvre",
                category: "museum",
                lat: 48.86,
                lng: 2.34,
                address: "Rue de Rivoli",
                order: 1,
                arrivalHint: "morning",
                why: "Iconic landmark.",
              },
            ],
            route: null,
          },
        ],
        warnings: [],
      },
      errorDetail: null,
      createdAt: "2026-07-08T12:00:00Z",
      updatedAt: "2026-07-08T12:00:00Z",
    };
    expect(trip.parse(validTrip)).toEqual(validTrip);
    expect(trip.safeParse({ ...validTrip, id: "not-a-uuid" }).success).toBe(false);
  });

  it("planStatus: valid parses (errorDetail nullable); bad status rejected", () => {
    const ok = {
      id: "123e4567-e89b-12d3-a456-426614174000",
      status: "planning",
      errorDetail: null,
    };
    expect(planStatus.parse(ok)).toEqual(ok);
    expect(
      planStatus.safeParse({ ...ok, status: "error", errorDetail: "PLAN_NO_POIS: none found" })
        .success,
    ).toBe(true);
    expect(planStatus.safeParse({ ...ok, status: "cooking" }).success).toBe(false);
    expect(planStatus.safeParse({ ...ok, id: "not-a-uuid" }).success).toBe(false);
  });

  it("trip: nullable fields accept null (itinerary null until ready)", () => {
    const draft = {
      id: "123e4567-e89b-12d3-a456-426614174000",
      destination: "Paris",
      displayName: null,
      center: null,
      bbox: null,
      startDate: "2026-09-20",
      endDate: "2026-09-24",
      preferences: validPreferences,
      status: "draft",
      itinerary: null,
      errorDetail: null,
      createdAt: "2026-07-08T12:00:00Z",
      updatedAt: "2026-07-08T12:00:00Z",
    };
    expect(trip.safeParse(draft).success).toBe(true);
  });
});

describe("itinerary.schema", () => {
  const validItinerary = {
    summary: "Three days in Paris.",
    days: [
      {
        dayNumber: 1,
        theme: "Left Bank",
        stops: [
          {
            handle: "poi_01",
            order: 1,
            arrivalHint: "09:00",
            why: "Start early to beat the crowds.",
          },
        ],
      },
    ],
  };

  it("valid itinerary parses", () => {
    expect(itinerary.parse(validItinerary)).toEqual(validItinerary);
  });

  it("rejects empty days array", () => {
    expect(itinerary.safeParse({ ...validItinerary, days: [] }).success).toBe(false);
  });

  it("rejects a day with no stops", () => {
    expect(
      itinerary.safeParse({
        summary: "x",
        days: [{ dayNumber: 1, theme: "t", stops: [] }],
      }).success,
    ).toBe(false);
  });
});

describe("finalItinerary (resolved + routed snapshot)", () => {
  const validFinalStop = {
    poiId: "123e4567-e89b-12d3-a456-426614174001",
    name: "Louvre",
    category: "museum",
    lat: 48.8606,
    lng: 2.3376,
    address: "Rue de Rivoli",
    order: 1,
    arrivalHint: "morning",
    why: "Iconic landmark.",
  };
  const validRoute = {
    geometry: {
      type: "LineString",
      coordinates: [
        [2.3376, 48.8606],
        [2.3266, 48.86],
      ],
    },
    distanceMeters: 1234.5,
    durationSeconds: 900,
  };
  const validFinal = {
    summary: "One routed day.",
    days: [
      {
        dayNumber: 1,
        theme: "Art",
        stops: [validFinalStop, { ...validFinalStop, poiId: "123e4567-e89b-12d3-a456-426614174002", order: 2 }],
        route: validRoute,
      },
    ],
    warnings: ["day 2 has no grounded stops"],
  };

  it("a resolved + routed sample round-trips", () => {
    expect(finalItinerary.parse(validFinal)).toEqual(validFinal);
    expect(lineString.safeParse(validRoute.geometry).success).toBe(true);
    expect(routeSummary.safeParse(validRoute).success).toBe(true);
  });

  it("warnings defaults to []; route and address are nullable; stops may be empty", () => {
    const minimal = {
      summary: "Free day only.",
      days: [{ dayNumber: 1, theme: "At leisure", stops: [], route: null }],
    };
    expect(finalItinerary.parse(minimal).warnings).toEqual([]);
    expect(
      finalStop.safeParse({ ...validFinalStop, address: null }).success,
    ).toBe(true);
  });

  it("rejects a finalStop missing poiId (and a non-uuid poiId)", () => {
    const { poiId: _poiId, ...noPoiId } = validFinalStop;
    expect(finalStop.safeParse(noPoiId).success).toBe(false);
    expect(finalStop.safeParse({ ...validFinalStop, poiId: "not-a-uuid" }).success).toBe(false);
  });

  it("rejects an empty days array", () => {
    expect(finalItinerary.safeParse({ summary: "x", days: [], warnings: [] }).success).toBe(false);
  });
});

describe("weather.schema", () => {
  const validOutlook = {
    mode: "climatology",
    latitude: 48.85,
    longitude: 2.35,
    timezone: "Europe/Paris",
    days: [
      {
        date: "2026-09-20",
        tempMinC: 12,
        tempMaxC: 21,
        precipitationMm: 0.4,
        precipitationProbabilityPct: 20,
        weatherCode: 61,
        summary: "light rain",
      },
    ],
  };

  it("valid weatherOutlook parses (probability nullable)", () => {
    expect(weatherOutlook.parse(validOutlook)).toEqual(validOutlook);
    expect(
      weatherOutlook.safeParse({
        ...validOutlook,
        days: [{ ...validOutlook.days[0], precipitationProbabilityPct: null }],
      }).success,
    ).toBe(true);
  });

  it("rejects unknown mode and negative precipitation", () => {
    expect(weatherOutlook.safeParse({ ...validOutlook, mode: "guess" }).success).toBe(false);
    expect(
      weatherOutlook.safeParse({
        ...validOutlook,
        days: [{ ...validOutlook.days[0], precipitationMm: -1 }],
      }).success,
    ).toBe(false);
  });
});

describe("place.schema", () => {
  const validPoi = {
    id: "123e4567-e89b-12d3-a456-426614174000",
    name: "Louvre",
    category: "museum",
    lat: 48.86,
    lng: 2.34,
    address: null,
  };

  it("poi: valid parses, tags defaults to {}", () => {
    // .default({}) => tags optional on input but present on output.
    expect(poi.parse(validPoi)).toEqual({ ...validPoi, tags: {} });
    expect(poi.parse({ ...validPoi, tags: { wikidata: "Q19675" } }).tags).toEqual({
      wikidata: "Q19675",
    });
  });

  it("poi: rejects bad uuid", () => {
    expect(poi.safeParse({ ...validPoi, id: "nope" }).success).toBe(false);
  });

  it("placeDetails: valid with about, rejects bad url", () => {
    const ok = {
      ...validPoi,
      about: {
        text: "A famous museum.",
        source: "wikipedia",
        url: "https://en.wikipedia.org/wiki/Louvre",
      },
    };
    expect(placeDetails.safeParse(ok).success).toBe(true);
    // about is nullable.
    expect(placeDetails.safeParse({ ...validPoi, about: null }).success).toBe(true);
    expect(
      placeDetails.safeParse({
        ...ok,
        about: { ...ok.about, url: "not-a-url" },
      }).success,
    ).toBe(false);
  });
});

describe("chat.schema", () => {
  it("assistRequest: valid parses, history defaults to []", () => {
    // .default([]) => history optional on input but present on output.
    expect(assistRequest.parse({ message: "hi" })).toEqual({
      message: "hi",
      history: [],
    });
    expect(
      assistRequest.parse({
        message: "hi",
        history: [{ role: "user", content: "earlier" }],
      }).history,
    ).toHaveLength(1);
  });

  it("assistRequest: rejects empty message", () => {
    expect(assistRequest.safeParse({ message: "" }).success).toBe(false);
  });

  it("assistChunk: each valid variant parses", () => {
    expect(assistChunk.safeParse({ type: "token", text: "hi" }).success).toBe(true);
    expect(assistChunk.safeParse({ type: "itinerary-updated" }).success).toBe(true);
    expect(assistChunk.safeParse({ type: "done" }).success).toBe(true);
    expect(assistChunk.safeParse({ type: "error", message: "boom" }).success).toBe(true);
  });

  it("assistChunk: rejects unknown type", () => {
    expect(assistChunk.safeParse({ type: "mystery" }).success).toBe(false);
  });
});
