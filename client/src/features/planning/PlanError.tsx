import type { Trip } from "@meridian/shared";
import { ErrorBanner } from "../../components/ui/ErrorBanner.tsx";
import { formatDateRange } from "../../lib/dates.ts";

export function PlanError({
  trip,
  errorDetail,
  onRetry,
  retrying,
}: {
  trip: Trip;
  errorDetail: string | null;
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <section className="flex flex-col gap-6">
      <header>
        <h1 className="font-display text-2xl text-ink">{trip.displayName ?? trip.destination}</h1>
        <p className="mt-1 text-sm text-ink-muted">
          {formatDateRange(trip.startDate, trip.endDate)}
        </p>
      </header>
      <ErrorBanner
        title="Planning hit a snag."
        message="Nothing was lost — you can retry right away."
        detail={errorDetail ?? undefined}
        onRetry={onRetry}
        retrying={retrying}
      />
    </section>
  );
}
