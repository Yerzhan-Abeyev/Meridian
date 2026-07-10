// Date helpers. Server dates are strict ISO `YYYY-MM-DD` strings; comparisons
// are lexicographic and day counts are INCLUSIVE (Sep 20 → Sep 24 = 5 days),
// matching the server's arithmetic. Formatting pins timeZone:"UTC" so the
// rendered day never shifts in negative-offset locales.

export function dayCount(startDate: string, endDate: string): number {
  return (
    (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000 + 1
  );
}

export function formatDateRange(startDate: string, endDate: string): string {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const withYear = start.getUTCFullYear() !== new Date().getFullYear();
  const fmt = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
    ...(withYear ? { year: "numeric" } : {}),
  });
  return fmt.formatRange(start, end);
}

/** Today as a LOCAL `YYYY-MM-DD` — the `min` for the native date inputs. */
export function todayIso(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** m:ss for the elapsed planning timer. */
export function formatElapsed(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
