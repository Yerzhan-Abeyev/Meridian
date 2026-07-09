import type { Kysely } from "kysely";
import { z } from "zod";
import { weatherOutlook } from "@meridian/shared";
import type { WeatherOutlook, DailyWeather } from "@meridian/shared";
import type { Database } from "../db/types.js";
import { config } from "../config.js";
import { httpFetch } from "../lib/httpFetch.js";
import { getOrFetch } from "../lib/cache.js";
import { ApiError } from "../lib/errors.js";

const FORECAST_HORIZON_DAYS = 16;
const MAX_RANGE_DAYS = 92; // guard: refuse absurd spans (bounds archive fan-out too)

export interface WeatherParams {
  latitude: number;
  longitude: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD (>= startDate; enforced by the route schema)
}

// ---------- WMO code → human summary ----------
const WMO: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Light freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Heavy freezing rain",
  71: "Slight snow fall",
  73: "Moderate snow fall",
  75: "Heavy snow fall",
  77: "Snow grains",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Slight snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};
function wmoSummary(code: number): string {
  return WMO[code] ?? "Unknown";
}

// ---------- date helpers (UTC, string-based) ----------
function isoDateUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDateUtc(d);
}
function eachDate(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  const last = new Date(`${endIso}T00:00:00Z`);
  for (let d = new Date(`${startIso}T00:00:00Z`); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(isoDateUtc(d));
  }
  return out;
}
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// ---------- external response schemas ----------
const forecastDaily = z.object({
  time: z.array(z.string()),
  weather_code: z.array(z.number()),
  temperature_2m_max: z.array(z.number()),
  temperature_2m_min: z.array(z.number()),
  precipitation_sum: z.array(z.number()),
  precipitation_probability_max: z.array(z.number().nullable()).optional(),
});
const forecastResponse = z.object({
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.string(),
  daily: forecastDaily,
});
const archiveDaily = z.object({
  time: z.array(z.string()),
  weather_code: z.array(z.number()),
  temperature_2m_max: z.array(z.number()),
  temperature_2m_min: z.array(z.number()),
  precipitation_sum: z.array(z.number()),
});
const archiveResponse = z.object({
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.string(),
  daily: archiveDaily,
});

function bad(msg: string): never {
  throw new ApiError(502, "WEATHER_BAD_RESPONSE", msg);
}

// ---------- FORECAST ----------
async function fetchForecast(p: WeatherParams): Promise<WeatherOutlook> {
  const url = new URL("/v1/forecast", config.openMeteoForecastBase);
  url.searchParams.set("latitude", String(p.latitude));
  url.searchParams.set("longitude", String(p.longitude));
  url.searchParams.set("start_date", p.startDate);
  url.searchParams.set("end_date", p.endDate);
  url.searchParams.set("timezone", "auto");
  url.searchParams.set(
    "daily",
    "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max",
  );

  const res = await httpFetch(url.toString(), { headers: { accept: "application/json" } });
  if (!res.ok) throw new ApiError(502, "WEATHER_UPSTREAM", `Weather API returned HTTP ${res.status}`);
  const parsed = forecastResponse.safeParse(await res.json());
  if (!parsed.success) bad("Unexpected forecast response shape");

  const d = parsed.data.daily;
  const n = d.time.length;
  if (n === 0) bad("Forecast returned no days");
  if (
    d.weather_code.length !== n ||
    d.temperature_2m_max.length !== n ||
    d.temperature_2m_min.length !== n ||
    d.precipitation_sum.length !== n
  ) {
    bad("Forecast arrays are not index-aligned");
  }

  const days: DailyWeather[] = d.time.map((date, i) => {
    const code = d.weather_code[i] ?? bad("missing weather_code");
    return {
      date,
      tempMinC: round1(d.temperature_2m_min[i] ?? bad("missing tmin")),
      tempMaxC: round1(d.temperature_2m_max[i] ?? bad("missing tmax")),
      precipitationMm: Math.max(0, d.precipitation_sum[i] ?? bad("missing precip")),
      precipitationProbabilityPct: d.precipitation_probability_max?.[i] ?? null,
      weatherCode: code,
      summary: wmoSummary(code),
    };
  });

  return {
    mode: "forecast",
    latitude: parsed.data.latitude,
    longitude: parsed.data.longitude,
    timezone: parsed.data.timezone,
    days,
  };
}

// ---------- CLIMATOLOGY (multi-year historical average, matched by month-day) ----------
interface DaySamples {
  tmin: number[];
  tmax: number[];
  precip: number[];
  codes: number[];
}
function modal(codes: number[]): number {
  const counts = new Map<number, number>();
  let best = codes[0] ?? 0;
  let bestN = 0;
  for (const c of codes) {
    const n = (counts.get(c) ?? 0) + 1;
    counts.set(c, n);
    if (n > bestN) {
      bestN = n;
      best = c;
    }
  }
  return best;
}
function avg(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

async function fetchArchiveYear(
  p: WeatherParams,
  aStart: string,
  aEnd: string,
): Promise<z.infer<typeof archiveResponse>> {
  const url = new URL("/v1/archive", config.openMeteoArchiveBase);
  url.searchParams.set("latitude", String(p.latitude));
  url.searchParams.set("longitude", String(p.longitude));
  url.searchParams.set("start_date", aStart);
  url.searchParams.set("end_date", aEnd);
  url.searchParams.set("timezone", "auto");
  url.searchParams.set(
    "daily",
    "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum",
  );
  const res = await httpFetch(url.toString(), { headers: { accept: "application/json" } });
  if (!res.ok) throw new ApiError(502, "WEATHER_UPSTREAM", `Archive API returned HTTP ${res.status}`);
  const parsed = archiveResponse.safeParse(await res.json());
  if (!parsed.success) bad("Unexpected archive response shape");
  return parsed.data;
}

async function fetchClimatology(p: WeatherParams, now: Date): Promise<WeatherOutlook> {
  const startMd = p.startDate.slice(5); // "MM-DD"
  const endMd = p.endDate.slice(5);
  const crossesYear = endMd < startMd; // e.g. "01-02" < "12-30"
  const currentYear = now.getUTCFullYear();

  // One archive request per past year, for the analog month-day window in that year.
  const requests = Array.from({ length: config.climatologyYears }, (_v, k) => {
    const y = currentYear - 1 - k;
    return fetchArchiveYear(p, `${y}-${startMd}`, `${crossesYear ? y + 1 : y}-${endMd}`);
  });
  const responses = await Promise.all(requests);

  // Accumulate samples keyed by month-day.
  const byMd = new Map<string, DaySamples>();
  let timezone = "GMT";
  for (const r of responses) {
    timezone = r.timezone;
    const d = r.daily;
    for (let i = 0; i < d.time.length; i++) {
      const iso = d.time[i];
      if (!iso) continue;
      const md = iso.slice(5);
      const s = byMd.get(md) ?? { tmin: [], tmax: [], precip: [], codes: [] };
      const tmin = d.temperature_2m_min[i];
      const tmax = d.temperature_2m_max[i];
      const pr = d.precipitation_sum[i];
      const code = d.weather_code[i];
      if (tmin != null) s.tmin.push(tmin);
      if (tmax != null) s.tmax.push(tmax);
      if (pr != null) s.precip.push(Math.max(0, pr));
      if (code != null) s.codes.push(code);
      byMd.set(md, s);
    }
  }

  const days: DailyWeather[] = eachDate(p.startDate, p.endDate).map((date) => {
    const md = date.slice(5);
    const s = byMd.get(md) ?? (md === "02-29" ? byMd.get("02-28") : undefined);
    if (!s || s.tmin.length === 0 || s.tmax.length === 0) {
      bad(`No historical samples for ${md}`);
    }
    const code = s.codes.length ? modal(s.codes) : 0;
    return {
      date,
      tempMinC: round1(avg(s.tmin)),
      tempMaxC: round1(avg(s.tmax)),
      precipitationMm: s.precip.length ? round1(avg(s.precip)) : 0,
      precipitationProbabilityPct: null, // historical average has no probability
      weatherCode: code,
      summary: wmoSummary(code),
    };
  });

  return {
    mode: "climatology",
    latitude: responses[0]?.latitude ?? p.latitude,
    longitude: responses[0]?.longitude ?? p.longitude,
    timezone,
    days,
  };
}

// ---------- public entry ----------
export async function getWeatherOutlook(
  db: Kysely<Database>,
  params: WeatherParams,
  now: Date = new Date(),
): Promise<WeatherOutlook> {
  const spanDays =
    (Date.parse(`${params.endDate}T00:00:00Z`) - Date.parse(`${params.startDate}T00:00:00Z`)) /
      86_400_000 +
    1;
  if (spanDays > MAX_RANGE_DAYS) {
    throw new ApiError(422, "WEATHER_RANGE_TOO_LONG", `Range exceeds ${MAX_RANGE_DAYS} days`);
  }

  const today = isoDateUtc(now);
  const horizon = addDaysIso(today, FORECAST_HORIZON_DAYS);
  const useForecast = params.startDate >= today && params.endDate <= horizon;
  const mode = useForecast ? "forecast" : "climatology";

  // Cache key: mode + rounded coords + range. Rounding (~11 m) lets near-identical
  // coordinates share a row; `mode` keeps a forecast row from masking a climatology row.
  const key = `${mode}:${params.latitude.toFixed(4)}:${params.longitude.toFixed(4)}:${params.startDate}:${params.endDate}`;
  const ttlSeconds = config.cacheTtl.weatherHours * 60 * 60;

  const result = await getOrFetch<WeatherOutlook>(
    db,
    { table: "weather_cache", keyColumn: "key" },
    key,
    ttlSeconds,
    () => (useForecast ? fetchForecast(params) : fetchClimatology(params, now)),
  );
  return weatherOutlook.parse(result); // guard corrupt/stale cache rows
}
