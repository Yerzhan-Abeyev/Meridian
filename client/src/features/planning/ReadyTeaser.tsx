import { PartyPopper } from "lucide-react";
import type { Trip } from "@meridian/shared";
import { Button } from "../../components/ui/Button.tsx";
import { Card } from "../../components/ui/Card.tsx";
import { Skeleton } from "../../components/ui/Skeleton.tsx";
import { formatDateRange } from "../../lib/dates.ts";

// Deliberately a TEASER, not a result page — the full itinerary panels arrive
// in PR #15. Warnings on the snapshot also render there, not here.
export function ReadyTeaser({ trip }: { trip: Trip }) {
  const itinerary = trip.itinerary;
  const stopCount = itinerary?.days.reduce((n, d) => n + d.stops.length, 0) ?? 0;

  return (
    <section className="flex flex-col gap-6">
      <header>
        <h1 className="font-display text-2xl text-ink">{trip.displayName ?? trip.destination}</h1>
        <p className="mt-1 text-sm text-ink-muted">
          {formatDateRange(trip.startDate, trip.endDate)}
        </p>
      </header>

      <Card className="flex flex-col gap-4">
        <p className="flex items-center gap-2 font-medium text-ink">
          <PartyPopper aria-hidden="true" className="size-5 text-accent" />
          Your trip is ready.
        </p>
        {itinerary ? (
          <>
            <p className="text-ink-muted">{itinerary.summary}</p>
            <p className="text-sm text-ink-muted">
              {itinerary.days.length} {itinerary.days.length === 1 ? "day" : "days"} · {stopCount}{" "}
              {stopCount === 1 ? "stop" : "stops"}
            </p>
          </>
        ) : (
          // Status flipped to ready before the trip snapshot refetch landed.
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}
        <div>
          <Button disabled title="Arrives in PR #15">
            View full itinerary
          </Button>
          <p className="mt-2 text-xs text-ink-muted">arrives in PR #15</p>
        </div>
      </Card>
    </section>
  );
}
