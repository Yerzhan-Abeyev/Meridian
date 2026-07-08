export * from "./common.schema.js";
export * from "./trip.schema.js";
export * from "./itinerary.schema.js";
export * from "./weather.schema.js";
export * from "./place.schema.js";
export * from "./chat.schema.js";

import { z } from "zod";
import { itinerary } from "./itinerary.schema.js";

// JSON Schema for Ollama's grammar-constrained `format` (design §6, §11.1).
// Generated from the same Zod source so the contract cannot drift. draft-7 target
// keeps it compatible with the broadest set of validators (and Ollama's grammar).
export const itineraryJsonSchema = z.toJSONSchema(itinerary, { target: "draft-7" });
