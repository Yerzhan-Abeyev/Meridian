import { describe, expect, it } from "vitest";
import { createTripRequest, finalItinerary, planStatus, trip, tripList } from "@meridian/shared";
import {
  draftStatus,
  draftTrip,
  errorStatus,
  errorTrip,
  fixtureItinerary,
  fixturePreferences,
  planningStatus,
  planningTrip,
  readyStatus,
  readyTrip,
} from "./fixtures.ts";

// The contract firewall: if a fixture drifts from the shared schemas, the
// whole client suite is lying — fail here first.
describe("fixtures validate against the shared schemas", () => {
  it("trips parse", () => {
    for (const t of [draftTrip, planningTrip, readyTrip, errorTrip]) {
      expect(() => trip.parse(t)).not.toThrow();
    }
  });

  it("itinerary parses", () => {
    expect(() => finalItinerary.parse(fixtureItinerary)).not.toThrow();
  });

  it("plan statuses parse", () => {
    for (const s of [draftStatus, planningStatus, readyStatus, errorStatus]) {
      expect(() => planStatus.parse(s)).not.toThrow();
    }
  });

  it("trip list parses", () => {
    expect(() => tripList.parse({ items: [draftTrip, readyTrip] })).not.toThrow();
  });

  it("a full questionnaire answer parses as createTripRequest", () => {
    expect(() =>
      createTripRequest.parse({
        destination: "Paris",
        startDate: "2026-09-20",
        endDate: "2026-09-24",
        preferences: fixturePreferences,
      }),
    ).not.toThrow();
  });
});
