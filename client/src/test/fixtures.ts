import type { FinalItinerary, PlanStatus, Preferences, Trip } from "@meridian/shared";

// Fixtures MUST pass the shared schemas — fixtures.test.ts asserts it, so
// client tests can never drift from the contract.

export const TRIP_ID = "6f9619ff-8b86-4d01-b42d-00cf4fc964ff";

export const fixturePreferences: Preferences = {
  travelStyle: "balanced",
  interests: ["food", "art"],
  pace: "moderate",
  budget: "mid",
  group: "solo",
  mobility: "walking",
};

const base = {
  id: TRIP_ID,
  destination: "Paris",
  displayName: null,
  center: null,
  bbox: null,
  startDate: "2026-09-20",
  endDate: "2026-09-24",
  preferences: fixturePreferences,
  itinerary: null,
  errorDetail: null,
  createdAt: "2026-07-08T12:00:00Z",
  updatedAt: "2026-07-08T12:00:00Z",
};

export const draftTrip: Trip = { ...base, status: "draft" };
export const planningTrip: Trip = { ...base, status: "planning" };

export const fixtureItinerary: FinalItinerary = {
  summary: "Two easy days across the Seine: pastries, paintings, and a slow golden-hour walk.",
  days: [
    {
      dayNumber: 1,
      theme: "Left Bank classics",
      stops: [
        {
          poiId: "11111111-1111-4111-8111-111111111111",
          name: "Musée d'Orsay",
          category: "museum",
          lat: 48.86,
          lng: 2.3266,
          address: "1 Rue de la Légion d'Honneur",
          order: 1,
          arrivalHint: "morning",
          why: "Impressionist icons in a former railway station.",
        },
        {
          poiId: "22222222-2222-4222-8222-222222222222",
          name: "Luxembourg Gardens",
          category: "park",
          lat: 48.8462,
          lng: 2.3372,
          address: null,
          order: 2,
          arrivalHint: "14:00",
          why: "A slow afternoon around the fountain.",
        },
      ],
      route: {
        geometry: {
          type: "LineString",
          coordinates: [
            [2.3266, 48.86],
            [2.3372, 48.8462],
          ],
        },
        distanceMeters: 2100,
        durationSeconds: 1620,
      },
    },
    {
      dayNumber: 2,
      theme: "Right Bank wander",
      stops: [
        {
          poiId: "33333333-3333-4333-8333-333333333333",
          name: "Marché des Enfants Rouges",
          category: "marketplace",
          lat: 48.8629,
          lng: 2.3617,
          address: "39 Rue de Bretagne",
          order: 1,
          arrivalHint: "morning",
          why: "The oldest covered market in Paris — lunch here.",
        },
      ],
      route: null,
    },
  ],
  warnings: [],
};

export const readyTrip: Trip = {
  ...base,
  status: "ready",
  displayName: "Paris, Île-de-France, France",
  center: { lat: 48.8535, lng: 2.3484 },
  bbox: { south: 48.8156, west: 2.2241, north: 48.9022, east: 2.4698 },
  itinerary: fixtureItinerary,
};

export const ERROR_DETAIL = "GEOCODE_UPSTREAM: Geocoder returned HTTP 502";
export const errorTrip: Trip = { ...base, status: "error", errorDetail: ERROR_DETAIL };

export const draftStatus: PlanStatus = { id: TRIP_ID, status: "draft", errorDetail: null };
export const planningStatus: PlanStatus = { id: TRIP_ID, status: "planning", errorDetail: null };
export const readyStatus: PlanStatus = { id: TRIP_ID, status: "ready", errorDetail: null };
export const errorStatus: PlanStatus = { id: TRIP_ID, status: "error", errorDetail: ERROR_DETAIL };
