import { Link } from "react-router";
import { StatusBadge } from "../../components/ui/StatusBadge.tsx";
import { formatDateRange } from "../../lib/dates.ts";
import { useTrips } from "./useTrips.ts";

// The only way back to an in-flight plan after closing the tab. Renders
// nothing at all while loading, on error, or when the list is empty — the
// first-run landing stays clean.
export function RecentTrips() {
  const { data } = useTrips();
  if (!data || data.items.length === 0) return null;

  return (
    <section aria-labelledby="recent-trips-heading" className="mt-12">
      <h2 id="recent-trips-heading" className="font-display text-lg text-ink">
        Recent trips
      </h2>
      <ul className="mt-3 flex flex-col divide-y divide-edge rounded-xl border border-edge bg-surface">
        {data.items.map((trip) => (
          <li key={trip.id}>
            <Link
              to={`/trips/${trip.id}`}
              className="flex min-h-11 items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-sunken"
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium text-ink">
                  {trip.displayName ?? trip.destination}
                </span>
                <span className="text-sm text-ink-muted">
                  {formatDateRange(trip.startDate, trip.endDate)}
                </span>
              </span>
              <StatusBadge status={trip.status} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
