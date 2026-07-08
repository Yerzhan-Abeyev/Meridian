import { z } from "zod";

export const weatherMode = z.enum(["forecast", "climatology"]);
export type WeatherMode = z.infer<typeof weatherMode>;

export const dailyWeather = z.object({
  date: z.iso.date(),
  tempMinC: z.number(),
  tempMaxC: z.number(),
  precipitationMm: z.number().nonnegative(),
  precipitationProbabilityPct: z.number().min(0).max(100).nullable(),
  weatherCode: z.number().int(), // WMO weather code
  summary: z.string(), // human-readable, e.g. "light rain"
});
export type DailyWeather = z.infer<typeof dailyWeather>;

export const weatherOutlook = z.object({
  mode: weatherMode,
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.string(),
  days: z.array(dailyWeather).min(1),
});
export type WeatherOutlook = z.infer<typeof weatherOutlook>;
