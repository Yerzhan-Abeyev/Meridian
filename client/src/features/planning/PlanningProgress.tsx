import { useEffect, useState } from "react";
import type { Trip } from "@meridian/shared";
import { MeridianArc } from "../../components/MeridianArc.tsx";
import { formatDateRange, formatElapsed } from "../../lib/dates.ts";

// Rotating hint copy — deliberately COSMETIC. The backend only exposes a
// coarse `planning` status, so these must never pretend to track real stages
// (honest progress: no fake percentages, no fake steps).
export const PLANNING_HINTS = [
  "Finding places worth your time…",
  "Checking the weather outlook…",
  "Asking your local model to shape the days…",
  "Drawing the routes…",
] as const;

const HINT_ROTATE_MS = 4000;

// The emotional peak of the product: a local LLM takes a minute or more, and
// this screen is what the user stares at. It must feel alive — ambient arc,
// rotating hints, a real elapsed timer — never broken or dishonest.
export function PlanningProgress({ trip }: { trip: Trip }) {
  const [hintIndex, setHintIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const hintTimer = window.setInterval(
      () => setHintIndex((i) => (i + 1) % PLANNING_HINTS.length),
      HINT_ROTATE_MS,
    );
    const elapsedTimer = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => {
      window.clearInterval(hintTimer);
      window.clearInterval(elapsedTimer);
    };
  }, []);

  return (
    <section className="flex flex-col items-center gap-6 py-10 text-center">
      <header>
        <h1 className="font-display text-2xl text-ink">
          {trip.displayName ?? trip.destination}
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          {formatDateRange(trip.startDate, trip.endDate)}
        </p>
      </header>

      <MeridianArc animated className="h-16 w-56" />

      <div className="flex flex-col items-center gap-2">
        <p className="text-ink">{PLANNING_HINTS[hintIndex]}</p>
        <p className="text-sm tabular-nums text-ink-muted">{formatElapsed(elapsed)}</p>
      </div>

      <p className="max-w-sm text-sm text-ink-muted">
        This runs a local language model — first plans can take a minute or two.
      </p>
    </section>
  );
}
