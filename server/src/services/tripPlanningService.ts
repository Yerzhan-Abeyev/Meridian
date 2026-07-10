import { itinerary, itineraryJsonSchema } from "@meridian/shared";
import type { Itinerary, Poi, Preferences, Stop } from "@meridian/shared";
import { chatJson } from "../integrations/ollama.js";
import type { OllamaChatMessage } from "../integrations/ollama.js";

// The anti-hallucination core: buildPrompt → askOllama → groundItinerary.
// All three are stateless and DB-free; PR #12 composes them into the planning
// pipeline. The model only ever sees opaque handles ("poi_01") + name/category/
// address — never UUIDs or coordinates — and groundItinerary guarantees that no
// stop the model invented survives: place facts come only from our data.

const HANDLE_PAD = 2; // candidate cap is 40, so 2 digits: poi_01 … poi_40

// travelStyle sets the stops-per-day band; pace nudges within it. A reasonable,
// tunable v1 default (mirrors INTEREST_FILTERS' "tunable mapping" approach).
const STOPS_PER_DAY: Record<Preferences["travelStyle"], { min: number; max: number }> = {
  relaxed: { min: 2, max: 3 },
  balanced: { min: 3, max: 4 },
  packed: { min: 4, max: 6 },
};

export interface PromptContext {
  displayName: string; // resolved destination, e.g. "Paris, Île-de-France, France"
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD (>= startDate; enforced by the trip schema)
  preferences: Preferences;
}

export interface BuiltPrompt {
  messages: OllamaChatMessage[]; // [system, user]
  handleMap: Map<string, Poi>; // "poi_01" -> the candidate Poi (carries real UUID+coords)
}

// ---------- prompt building ----------

function inclusiveDayCount(startDate: string, endDate: string): number {
  return (
    (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000 + 1
  );
}

// One compact line per candidate: handle, name, category, address when present,
// plus cuisine (the one human-useful tag for food picks). No coords, no UUID —
// the model needs neither, and withholding them is part of the grounding story.
function formatCandidate(handle: string, p: Poi): string {
  const address = p.address ? `, ${p.address}` : "";
  const cuisine = p.tags["cuisine"] ? ` [cuisine: ${p.tags["cuisine"]}]` : "";
  return `${handle} — ${p.name} (${p.category})${address}${cuisine}`;
}

function stopsPerDayHint(prefs: Preferences): string {
  const band = STOPS_PER_DAY[prefs.travelStyle];
  const lean =
    prefs.pace === "slow"
      ? "lean toward the lower end"
      : prefs.pace === "fast"
        ? "lean toward the upper end"
        : "aim for the middle";
  return `${band.min}-${band.max} stops per day (${lean} given the "${prefs.pace}" pace)`;
}

function systemMessage(dayCount: number, prefs: Preferences): string {
  return [
    "You are a careful travel-itinerary planner.",
    "Rules you MUST follow:",
    '- Use ONLY the candidate places listed in the user message, referencing each by its EXACT handle (e.g. "poi_03").',
    "- NEVER invent places, handles, or facts. If unsure, use fewer stops.",
    `- Plan exactly ${dayCount} day(s), with dayNumber running 1..${dayCount}.`,
    "- Use each handle at most once across the whole trip.",
    `- Plan ${stopsPerDayHint(prefs)}.`,
    '- Let the group, budget, mobility and interests shape which places you pick and the tone of each "why".',
    '- Keep each "why" short and grounded in its candidate line. "arrivalHint" is a short hint like "morning" or "13:00". Give each day a short "theme".',
    '- Return JSON only, matching: {"summary": string, "days": [{"dayNumber": number, "theme": string, "stops": [{"handle": string, "order": number, "arrivalHint": string, "why": string}]}]}.',
  ].join("\n");
}

function userMessage(ctx: PromptContext, dayCount: number, candidateLines: string[]): string {
  const p = ctx.preferences;
  return [
    `Destination: ${ctx.displayName}`,
    `Dates: ${ctx.startDate} to ${ctx.endDate} (${dayCount} day(s); day 1 is ${ctx.startDate})`,
    `Preferences: ${p.travelStyle} style, ${p.pace} pace, ${p.budget} budget, travelling as ${p.group}, getting around by ${p.mobility}. Interests: ${p.interests.join(", ")}.`,
    "",
    "Candidate places (the ONLY places you may use):",
    candidateLines.length > 0 ? candidateLines.join("\n") : "(none)",
  ].join("\n");
}

/**
 * Assign deterministic handles (poi_01, poi_02, … in the given candidate order),
 * and build the [system, user] messages for the planner. Pure: same input ⇒ same
 * handles and same messages; no I/O, no throw for normal input. An empty
 * candidate list still yields a valid prompt + empty handleMap (PR #12 decides
 * how to handle "no candidates").
 */
export function buildPrompt(candidates: Poi[], ctx: PromptContext): BuiltPrompt {
  const dayCount = inclusiveDayCount(ctx.startDate, ctx.endDate);
  const handleMap = new Map<string, Poi>();
  const lines = candidates.map((p, i) => {
    const handle = `poi_${String(i + 1).padStart(HANDLE_PAD, "0")}`;
    handleMap.set(handle, p);
    return formatCandidate(handle, p);
  });

  const messages: OllamaChatMessage[] = [
    { role: "system", content: systemMessage(dayCount, ctx.preferences) },
    { role: "user", content: userMessage(ctx, dayCount, lines) },
  ];
  return { messages, handleMap };
}

// ---------- generation ----------

/**
 * Schema-constrained generation: grammar-constrained by `itineraryJsonSchema`
 * (Ollama `format`) and validated by the shared `itinerary` Zod schema. Returns
 * a schema-valid but NOT-yet-grounded itinerary — handles may still be invented;
 * groundItinerary is the gate. Errors surface as chatJson's ApiErrors (not
 * re-wrapped).
 */
export async function askOllama(
  messages: OllamaChatMessage[],
  opts?: { model?: string; signal?: AbortSignal },
): Promise<Itinerary> {
  return chatJson<Itinerary>({
    messages,
    format: itineraryJsonSchema,
    schema: itinerary,
    model: opts?.model,
    signal: opts?.signal,
  });
}

// ---------- grounding (the anti-hallucination gate) ----------
// Server-internal types — deliberately NOT in @meridian/shared (the v1 trip
// snapshot stays the flat `itinerary`; see trip.schema.ts).

export interface GroundedStop {
  handle: string;
  order: number;
  arrivalHint: string;
  why: string;
  poi: Poi; // resolved candidate — real UUID, name, coords, category, address
}

export interface GroundedDay {
  dayNumber: number;
  theme: string;
  stops: GroundedStop[];
  empty: boolean; // true when the model's day had no surviving (grounded) stop
}

export interface GroundedItinerary {
  summary: string;
  days: GroundedDay[];
  droppedHandles: string[]; // handles the model referenced that are NOT in handleMap
  warnings: string[]; // human-readable flags (e.g. "day 3 has no grounded stops")
}

/**
 * Repair the model's output so that no invented place can survive:
 * - a stop whose handle is not in handleMap is dropped (handle recorded once in
 *   `droppedHandles`);
 * - a handle repeated within the itinerary keeps its first occurrence only
 *   (later repeats dropped with a warning);
 * - each day's surviving stops are re-sequenced to a contiguous order 1..k;
 * - a day with no surviving stop is kept, flagged `empty: true` + a warning
 *   (PR #12 decides how to present/repair empty days).
 * Never throws on model mistakes — it repairs and reports. Every surviving stop
 * carries its resolved `poi` (the handle → real UUID/coords join).
 */
export function groundItinerary(raw: Itinerary, handleMap: Map<string, Poi>): GroundedItinerary {
  const droppedHandles: string[] = [];
  const dropped = new Set<string>();
  const warnings: string[] = [];
  const used = new Set<string>();

  const days = raw.days.map((d): GroundedDay => {
    const surviving: { stop: Stop; poi: Poi }[] = [];
    for (const s of d.stops) {
      const poi = handleMap.get(s.handle);
      if (!poi) {
        if (!dropped.has(s.handle)) {
          dropped.add(s.handle);
          droppedHandles.push(s.handle);
        }
        continue;
      }
      if (used.has(s.handle)) {
        warnings.push(
          `day ${d.dayNumber}: handle ${s.handle} repeated — kept the first occurrence only`,
        );
        continue;
      }
      used.add(s.handle);
      surviving.push({ stop: s, poi });
    }

    surviving.sort((a, b) => a.stop.order - b.stop.order); // stable → model order preserved on ties
    const stops = surviving.map(
      ({ stop: s, poi }, i): GroundedStop => ({
        handle: s.handle,
        order: i + 1, // contiguous 1..k after drops
        arrivalHint: s.arrivalHint,
        why: s.why,
        poi,
      }),
    );

    const empty = stops.length === 0;
    if (empty) warnings.push(`day ${d.dayNumber} has no grounded stops`);
    return { dayNumber: d.dayNumber, theme: d.theme, stops, empty };
  });

  return { summary: raw.summary, days, droppedHandles, warnings };
}

/**
 * Project a grounded itinerary back to the flat shared `itinerary` shape (the
 * v1 trip snapshot). Empty days are omitted — the shared contract requires at
 * least one stop per day, so an empty day is unrepresentable there; PR #12
 * should repair/present empty days BEFORE flattening if it wants them kept.
 */
export function toFlatItinerary(g: GroundedItinerary): Itinerary {
  return {
    summary: g.summary,
    days: g.days
      .filter((d) => !d.empty)
      .map((d) => ({
        dayNumber: d.dayNumber,
        theme: d.theme,
        stops: d.stops.map(({ handle, order, arrivalHint, why }) => ({
          handle,
          order,
          arrivalHint,
          why,
        })),
      })),
  };
}
