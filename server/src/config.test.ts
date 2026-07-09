import { describe, it, expect } from "vitest";
import { loadConfig } from "./config.js";

describe("loadConfig", () => {
  it("returns all defaults for an empty env", () => {
    const c = loadConfig({});
    expect(c.port).toBe(3001);
    expect(c.databaseUrl).toBe("postgres://app:app@localhost:5433/meridian");
    expect(c.nodeEnv).toBe("development");
    expect(c.ollamaBaseUrl).toBe("http://localhost:11434");
    expect(c.ollamaModel).toBe("qwen2.5:7b-instruct");
    expect(c.cacheTtl.weatherHours).toBe(4);
    expect(c.cacheTtl.geocodeDays).toBe(30);
    expect(c.cacheTtl.poisDays).toBe(7);
    expect(c.cacheTtl.routeDays).toBe(30);
    expect(c.httpTimeoutMs).toBe(10_000);
    expect(c.openMeteoForecastBase).toBe("https://api.open-meteo.com");
    expect(c.openMeteoArchiveBase).toBe("https://archive-api.open-meteo.com");
    expect(c.climatologyYears).toBe(10);
  });

  it("parses and coerces valid overrides", () => {
    const c = loadConfig({
      PORT: "8080",
      NODE_ENV: "production",
      CACHE_TTL_WEATHER_H: "12",
      CACHE_TTL_GEOCODE_D: "10",
      CACHE_TTL_POIS_D: "2",
      CACHE_TTL_ROUTE_D: "5",
      CLIMATOLOGY_YEARS: "3",
      HTTP_TIMEOUT_MS: "500",
    });
    expect(c.port).toBe(8080);
    expect(c.nodeEnv).toBe("production");
    expect(c.cacheTtl.weatherHours).toBe(12);
    expect(c.cacheTtl.geocodeDays).toBe(10);
    expect(c.cacheTtl.poisDays).toBe(2);
    expect(c.cacheTtl.routeDays).toBe(5);
    expect(c.climatologyYears).toBe(3);
    expect(c.httpTimeoutMs).toBe(500);
  });

  it("throws a clear message mentioning the offending key on malformed env", () => {
    expect(() => loadConfig({ PORT: "abc" })).toThrow(/PORT/);
  });
});
