import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().min(1).default("postgres://app:app@localhost:5433/meridian"),
  OLLAMA_BASE_URL: z.url().default("http://localhost:11434"),
  OLLAMA_MODEL: z.string().min(1).default("qwen2.5:7b-instruct"),
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  OLLAMA_PULL_TIMEOUT_MS: z.coerce.number().int().positive().default(1_800_000),
  OLLAMA_KEEP_ALIVE: z.string().min(1).default("5m"),
  NOMINATIM_BASE: z.url().default("https://nominatim.openstreetmap.org"),
  OVERPASS_BASE: z.url().default("https://overpass-api.de/api/interpreter"),
  OSRM_BASE: z.url().default("https://router.project-osrm.org"),
  WIKI_BASE: z.url().default("https://en.wikipedia.org"),
  OPEN_METEO_FORECAST_BASE: z.url().default("https://api.open-meteo.com"),
  OPEN_METEO_ARCHIVE_BASE: z.url().default("https://archive-api.open-meteo.com"),
  CLIMATOLOGY_YEARS: z.coerce.number().int().min(1).max(30).default(10),
  APP_USER_AGENT: z.string().min(1).default("meridian/0.1 (yabeyev@unitedrisk.global)"),
  CACHE_TTL_WEATHER_H: z.coerce.number().positive().default(4),
  CACHE_TTL_GEOCODE_D: z.coerce.number().positive().default(30),
  CACHE_TTL_POIS_D: z.coerce.number().positive().default(7),
  CACHE_TTL_ROUTE_D: z.coerce.number().positive().default(30),
  HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

export type Config = {
  nodeEnv: "development" | "test" | "production";
  port: number;
  databaseUrl: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaTimeoutMs: number;
  ollamaPullTimeoutMs: number;
  ollamaKeepAlive: string;
  nominatimBase: string;
  overpassBase: string;
  osrmBase: string;
  wikiBase: string;
  openMeteoForecastBase: string;
  openMeteoArchiveBase: string;
  climatologyYears: number;
  userAgent: string;
  cacheTtl: { weatherHours: number; geocodeDays: number; poisDays: number; routeDays: number };
  httpTimeoutMs: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    ollamaBaseUrl: e.OLLAMA_BASE_URL,
    ollamaModel: e.OLLAMA_MODEL,
    ollamaTimeoutMs: e.OLLAMA_TIMEOUT_MS,
    ollamaPullTimeoutMs: e.OLLAMA_PULL_TIMEOUT_MS,
    ollamaKeepAlive: e.OLLAMA_KEEP_ALIVE,
    nominatimBase: e.NOMINATIM_BASE,
    overpassBase: e.OVERPASS_BASE,
    osrmBase: e.OSRM_BASE,
    wikiBase: e.WIKI_BASE,
    openMeteoForecastBase: e.OPEN_METEO_FORECAST_BASE,
    openMeteoArchiveBase: e.OPEN_METEO_ARCHIVE_BASE,
    climatologyYears: e.CLIMATOLOGY_YEARS,
    userAgent: e.APP_USER_AGENT,
    cacheTtl: {
      weatherHours: e.CACHE_TTL_WEATHER_H,
      geocodeDays: e.CACHE_TTL_GEOCODE_D,
      poisDays: e.CACHE_TTL_POIS_D,
      routeDays: e.CACHE_TTL_ROUTE_D,
    },
    httpTimeoutMs: e.HTTP_TIMEOUT_MS,
  };
}

// Fail-fast singleton: an invalid env crashes the process at import with the
// aggregated message above (that IS the fail-fast behavior). Tests exercise the
// failure path via `loadConfig(customEnv)` so they never kill their own process.
export const config = loadConfig();
