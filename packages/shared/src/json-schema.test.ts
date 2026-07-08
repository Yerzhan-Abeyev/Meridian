import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { itineraryJsonSchema } from "./index.js";

// itineraryJsonSchema is emitted with { target: "draft-7" }, so the default
// Ajv import (draft-07) can compile it directly.
const ajv = new Ajv();
const validate = ajv.compile(itineraryJsonSchema);

// A hand-written sample itinerary in the shape of design Appendix C.
const sampleItinerary = {
  summary: "Two relaxed days exploring central Paris on foot.",
  days: [
    {
      dayNumber: 1,
      theme: "Historic core",
      stops: [
        {
          handle: "poi_01",
          order: 1,
          arrivalHint: "morning",
          why: "Beat the queues at the cathedral.",
        },
        {
          handle: "poi_04",
          order: 2,
          arrivalHint: "13:00",
          why: "Lunch near the river, then a slow riverside walk.",
        },
      ],
    },
    {
      dayNumber: 2,
      theme: "Art & gardens",
      stops: [
        {
          handle: "poi_09",
          order: 1,
          arrivalHint: "10:00",
          why: "World-class collection; go early for the highlights.",
        },
      ],
    },
  ],
};

describe("itineraryJsonSchema (Ajv)", () => {
  it("is a valid draft-07 JSON Schema that Ajv can compile", () => {
    expect(itineraryJsonSchema).toMatchObject({
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
    });
    expect(typeof validate).toBe("function");
  });

  it("validates a well-formed sample itinerary", () => {
    expect(validate(sampleItinerary)).toBe(true);
    expect(validate.errors).toBeNull();
  });

  it("rejects an itinerary missing `days`", () => {
    const { days: _days, ...noDays } = sampleItinerary;
    expect(validate(noDays)).toBe(false);
  });

  it("rejects a stop missing `handle`", () => {
    const malformed = {
      summary: "Broken.",
      days: [
        {
          dayNumber: 1,
          theme: "x",
          stops: [{ order: 1, arrivalHint: "morning", why: "no handle" }],
        },
      ],
    };
    expect(validate(malformed)).toBe(false);
  });

  it("rejects unknown top-level properties (schema is closed)", () => {
    expect(validate({ ...sampleItinerary, extra: "nope" })).toBe(false);
  });
});
