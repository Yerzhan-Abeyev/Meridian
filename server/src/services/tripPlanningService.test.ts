import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Kysely } from "kysely";
import { itinerary, itineraryJsonSchema } from "@meridian/shared";
import type { Itinerary, Poi, Preferences } from "@meridian/shared";
import type { Database } from "../db/types.js";
import { chatJson } from "../integrations/ollama.js";
import { getRoute } from "../integrations/routing.js";
import {
  buildPrompt,
  askOllama,
  groundItinerary,
  profileFor,
  routeAndAssemble,
} from "./tripPlanningService.js";
import type { PromptContext, GroundedItinerary } from "./tripPlanningService.js";

// Mock only the Ollama client + routing — these functions are pure/DB-free (the
// db handle is only forwarded to the mocked getRoute), so the tests need no
// PostGIS container and no live Ollama.
vi.mock("../integrations/ollama.js", () => ({ chatJson: vi.fn() }));
vi.mock("../integrations/routing.js", () => ({ getRoute: vi.fn() }));
const mockedChatJson = vi.mocked(chatJson);
const mockedGetRoute = vi.mocked(getRoute);

const fakeDb = {} as unknown as Kysely<Database>; // never touched: getRoute is mocked

// ---------- fixtures (known UUIDs so the handle→UUID join is assertable) ----------

const louvre: Poi = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Louvre Museum",
  category: "museum",
  lat: 48.8606,
  lng: 2.3376,
  address: "Rue de Rivoli, Paris",
  tags: { tourism: "museum", wikidata: "Q19675" },
};
const orsay: Poi = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Musée d'Orsay",
  category: "museum",
  lat: 48.86,
  lng: 2.3266,
  address: "1 Rue de la Légion d'Honneur",
  tags: { tourism: "museum" },
};
const bistro: Poi = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Le Petit Bistro",
  category: "restaurant",
  lat: 48.8566,
  lng: 2.3522,
  address: null,
  tags: { amenity: "restaurant", cuisine: "french" },
};
const candidates = [louvre, orsay, bistro];

const preferences: Preferences = {
  travelStyle: "balanced",
  interests: ["art", "food"],
  pace: "moderate",
  budget: "mid",
  group: "couple",
  mobility: "walking",
};

const ctx: PromptContext = {
  displayName: "Paris, Île-de-France, France",
  startDate: "2026-08-01",
  endDate: "2026-08-03", // inclusive → 3 days
  preferences,
};

const stopFor = (handle: string, order: number) => ({
  handle,
  order,
  arrivalHint: "morning",
  why: "A famous, well-reviewed place.",
});

const validRaw: Itinerary = {
  summary: "Two days of art and food in Paris.",
  days: [
    { dayNumber: 1, theme: "Art classics", stops: [stopFor("poi_01", 1), stopFor("poi_02", 2)] },
    { dayNumber: 2, theme: "Food day", stops: [stopFor("poi_03", 1)] },
  ],
};

beforeEach(() => {
  mockedChatJson.mockReset();
  mockedGetRoute.mockReset();
});

// ---------- 1. buildPrompt ----------

describe("buildPrompt", () => {
  it("assigns zero-padded handles in candidate order and maps them to the right POIs", () => {
    const { messages, handleMap } = buildPrompt(candidates, ctx);

    expect([...handleMap.keys()]).toEqual(["poi_01", "poi_02", "poi_03"]);
    expect(handleMap.get("poi_01")).toBe(louvre);
    expect(handleMap.get("poi_02")).toBe(orsay);
    expect(handleMap.get("poi_03")).toBe(bistro);

    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[1]?.role).toBe("user");
  });

  it("puts each handle + name, the derived day count, and the preferences in the user message", () => {
    const { messages } = buildPrompt(candidates, ctx);
    const user = messages[1]?.content ?? "";

    expect(user).toContain("poi_01 — Louvre Museum (museum), Rue de Rivoli, Paris");
    expect(user).toContain("poi_02 — Musée d'Orsay (museum), 1 Rue de la Légion d'Honneur");
    expect(user).toContain("poi_03 — Le Petit Bistro (restaurant) [cuisine: french]");
    expect(user).toContain("Paris, Île-de-France, France");
    expect(user).toContain("3 day(s)"); // 2026-08-01..03 inclusive
    expect(user).toContain("balanced");
    expect(user).toContain("art, food");

    const system = messages[0]?.content ?? "";
    expect(system).toContain("1..3");
    expect(system).toContain("NEVER invent");
    expect(system).toContain("3-4 stops per day"); // balanced band
  });

  it("never exposes coordinates or UUIDs to the model", () => {
    const { messages } = buildPrompt(candidates, ctx);
    const all = messages.map((m) => m.content).join("\n");

    for (const p of candidates) {
      expect(all).not.toContain(p.id);
      expect(all).not.toContain(String(p.lat));
      expect(all).not.toContain(String(p.lng));
    }
  });

  it("is deterministic: same input ⇒ identical handles and messages", () => {
    const a = buildPrompt(candidates, ctx);
    const b = buildPrompt(candidates, ctx);

    expect([...a.handleMap.keys()]).toEqual([...b.handleMap.keys()]);
    expect(a.messages).toEqual(b.messages);
  });

  it("returns a valid prompt and an empty handleMap for zero candidates", () => {
    const { messages, handleMap } = buildPrompt([], ctx);

    expect(handleMap.size).toBe(0);
    expect(messages).toHaveLength(2);
    expect(messages[1]?.content).toContain("(none)");
  });
});

// ---------- 2. askOllama ----------

describe("askOllama", () => {
  it("wires chatJson with the shared JSON Schema + Zod validator and forwards the result", async () => {
    mockedChatJson.mockResolvedValue(validRaw);
    const { messages } = buildPrompt(candidates, ctx);

    const result = await askOllama(messages, { model: "llama3.2:1b" });
    expect(result).toBe(validRaw); // return value forwarded

    expect(mockedChatJson).toHaveBeenCalledTimes(1);
    const arg = mockedChatJson.mock.calls[0]?.[0];
    expect(arg?.format).toBe(itineraryJsonSchema); // identity, not a copy
    expect(arg?.schema).toBe(itinerary); // identity, not a copy
    expect(arg?.messages).toBe(messages); // passed through
    expect(arg?.model).toBe("llama3.2:1b");
  });
});

// ---------- 3–6. groundItinerary ----------

describe("groundItinerary", () => {
  it("keeps all stops on valid handles with the correct handle→UUID join", () => {
    const { handleMap } = buildPrompt(candidates, ctx);

    const g = groundItinerary(validRaw, handleMap);

    expect(g.droppedHandles).toEqual([]);
    expect(g.warnings).toEqual([]);
    expect(g.days.map((d) => d.empty)).toEqual([false, false]);
    expect(g.days.map((d) => d.stops.length)).toEqual([2, 1]);

    // The join: each surviving stop carries the real POI (UUID + coords).
    expect(g.days[0]?.stops[0]?.poi.id).toBe(louvre.id);
    expect(g.days[0]?.stops[1]?.poi.id).toBe(orsay.id);
    expect(g.days[1]?.stops[0]?.poi.id).toBe(bistro.id);
    expect(g.days[1]?.stops[0]?.poi.lat).toBe(bistro.lat);

    // Orders contiguous 1..k per day.
    for (const day of g.days) {
      expect(day.stops.map((s) => s.order)).toEqual(day.stops.map((_s, i) => i + 1));
    }
  });

  it("drops a poisoned handle, records it, and re-sequences the surviving orders", () => {
    const { handleMap } = buildPrompt(candidates, ctx);
    const poisoned: Itinerary = {
      summary: "Contains an invented place.",
      days: [
        {
          dayNumber: 1,
          theme: "Mixed",
          stops: [stopFor("poi_01", 1), stopFor("poi_99", 2), stopFor("poi_02", 3)],
        },
      ],
    };

    const g = groundItinerary(poisoned, handleMap);

    expect(g.droppedHandles).toEqual(["poi_99"]);
    expect(g.days[0]?.empty).toBe(false);
    expect(g.days[0]?.stops.map((s) => s.handle)).toEqual(["poi_01", "poi_02"]);
    expect(g.days[0]?.stops.map((s) => s.order)).toEqual([1, 2]); // re-sequenced after the drop
  });

  it("flags a fully-poisoned day as empty (kept, warned) without touching other days", () => {
    const { handleMap } = buildPrompt(candidates, ctx);
    const raw: Itinerary = {
      summary: "Day 2 is entirely invented.",
      days: [
        { dayNumber: 1, theme: "Real", stops: [stopFor("poi_01", 1)] },
        { dayNumber: 2, theme: "Fake", stops: [stopFor("poi_98", 1), stopFor("poi_99", 2)] },
        { dayNumber: 3, theme: "Real again", stops: [stopFor("poi_03", 1)] },
      ],
    };

    const g = groundItinerary(raw, handleMap);

    expect(g.days).toHaveLength(3); // the empty day is kept, not deleted
    expect(g.days[1]?.empty).toBe(true);
    expect(g.days[1]?.stops).toEqual([]);
    expect(g.warnings.some((w) => w.includes("day 2") && w.includes("no grounded stops"))).toBe(
      true,
    );
    expect(g.droppedHandles).toEqual(["poi_98", "poi_99"]);

    expect(g.days[0]?.empty).toBe(false);
    expect(g.days[2]?.empty).toBe(false);
    expect(g.days[2]?.stops[0]?.poi.id).toBe(bistro.id);
  });

  it("dedupes a handle repeated across the trip (keeps the first occurrence, warns)", () => {
    const { handleMap } = buildPrompt(candidates, ctx);
    const raw: Itinerary = {
      summary: "Reuses the Louvre twice.",
      days: [
        { dayNumber: 1, theme: "Art", stops: [stopFor("poi_01", 1), stopFor("poi_02", 2)] },
        { dayNumber: 2, theme: "Art again", stops: [stopFor("poi_01", 1), stopFor("poi_03", 2)] },
      ],
    };

    const g = groundItinerary(raw, handleMap);

    expect(g.days[0]?.stops.map((s) => s.handle)).toEqual(["poi_01", "poi_02"]);
    expect(g.days[1]?.stops.map((s) => s.handle)).toEqual(["poi_03"]); // repeat dropped
    expect(g.days[1]?.stops.map((s) => s.order)).toEqual([1]); // re-sequenced
    expect(g.droppedHandles).toEqual([]); // poi_01 IS grounded — a repeat, not an invention
    expect(g.warnings.some((w) => w.includes("poi_01") && w.includes("repeated"))).toBe(true);
  });

  it("invariant: no ungrounded stop can survive, for any model output", () => {
    const { handleMap } = buildPrompt(candidates, ctx);
    const rawOutputs: Itinerary[] = [
      validRaw,
      {
        summary: "All invented.",
        days: [{ dayNumber: 1, theme: "Fake", stops: [stopFor("poi_77", 1)] }],
      },
      {
        summary: "Mixed mess.",
        days: [
          { dayNumber: 1, theme: "A", stops: [stopFor("poi_99", 1), stopFor("poi_02", 2)] },
          { dayNumber: 2, theme: "B", stops: [stopFor("poi_02", 1), stopFor("poi_00", 2)] },
        ],
      },
    ];

    for (const raw of rawOutputs) {
      const g = groundItinerary(raw, handleMap);
      for (const day of g.days) {
        for (const stop of day.stops) {
          expect(handleMap.has(stop.handle)).toBe(true);
          expect(stop.poi).toBe(handleMap.get(stop.handle)); // and the join is exact
        }
      }
    }
  });
});

// ---------- routing + assembly (PR #12) ----------

describe("profileFor", () => {
  it("maps each mobility to the expected OSRM profile", () => {
    expect(profileFor("walking")).toBe("walking");
    expect(profileFor("car")).toBe("driving");
    expect(profileFor("transit")).toBe("driving");
  });
});

describe("routeAndAssemble", () => {
  const groundedStop = (handle: string, order: number, poi: Poi) => ({
    handle,
    order,
    arrivalHint: "morning",
    why: "A famous, well-reviewed place.",
    poi,
  });

  const groundedFixture: GroundedItinerary = {
    summary: "Art then food.",
    days: [
      {
        dayNumber: 1,
        theme: "Art",
        stops: [groundedStop("poi_01", 1, louvre), groundedStop("poi_02", 2, orsay)],
        empty: false,
      },
      { dayNumber: 2, theme: "Food", stops: [groundedStop("poi_03", 1, bistro)], empty: false },
    ],
    droppedHandles: [],
    warnings: ["day 3 has no grounded stops"],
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

  it("resolves stops to real POI facts and routes ≥2-stop days (1-stop days get route: null)", async () => {
    mockedGetRoute.mockResolvedValue(routeFixture);

    const final = await routeAndAssemble(fakeDb, groundedFixture, "walking");

    // The handle→POI join carried into the snapshot.
    expect(final.days[0]?.stops.map((s) => s.poiId)).toEqual([louvre.id, orsay.id]);
    expect(final.days[0]?.stops[0]).toMatchObject({
      name: louvre.name,
      category: louvre.category,
      lat: louvre.lat,
      lng: louvre.lng,
      address: louvre.address,
      order: 1,
      arrivalHint: "morning",
    });
    expect(final.days[1]?.stops[0]?.poiId).toBe(bistro.id);

    // Routing: only the 2-stop day is routed, with the right points + profile.
    expect(final.days[0]?.route).toEqual({
      geometry: routeFixture.geometry,
      distanceMeters: 1234.5,
      durationSeconds: 678.9,
    });
    expect(final.days[1]?.route).toBeNull();
    expect(mockedGetRoute).toHaveBeenCalledTimes(1);
    expect(mockedGetRoute).toHaveBeenCalledWith(
      fakeDb,
      [
        { lat: louvre.lat, lng: louvre.lng },
        { lat: orsay.lat, lng: orsay.lng },
      ],
      "walking",
    );

    // Grounded warnings carried through; no routing warnings added.
    expect(final.warnings).toEqual(["day 3 has no grounded stops"]);
  });

  it("a routing failure is non-fatal: route null + warning, other days unaffected", async () => {
    mockedGetRoute.mockRejectedValue(new Error("OSRM down"));

    const final = await routeAndAssemble(fakeDb, groundedFixture, "car");

    expect(final.days[0]?.route).toBeNull();
    expect(final.days[0]?.stops).toHaveLength(2); // stops survive a routing miss
    expect(final.days[1]?.route).toBeNull(); // 1-stop day: never routed
    expect(final.warnings).toEqual([
      "day 3 has no grounded stops", // grounded warnings first
      expect.stringContaining("day 1: routing failed"),
    ]);
  });
});
