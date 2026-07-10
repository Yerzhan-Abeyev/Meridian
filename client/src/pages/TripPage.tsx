import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { startPlan } from "../api/plan.ts";
import { ApiRequestError } from "../api/http.ts";
import { Button } from "../components/ui/Button.tsx";
import { Card } from "../components/ui/Card.tsx";
import { ErrorBanner } from "../components/ui/ErrorBanner.tsx";
import { Skeleton } from "../components/ui/Skeleton.tsx";
import { PlanningProgress } from "../features/planning/PlanningProgress.tsx";
import { ReadyTeaser } from "../features/planning/ReadyTeaser.tsx";
import { PlanError } from "../features/planning/PlanError.tsx";
import { usePlanStatus } from "../features/planning/usePlanStatus.ts";
import { useTrip } from "../features/trips/useTrip.ts";

const STATUS_ANNOUNCEMENTS = {
  draft: "This trip hasn't been planned yet.",
  planning: "Planning your trip…",
  ready: "Your trip is ready.",
  error: "Planning failed.",
} as const;

function TripSkeleton() {
  return (
    <div className="flex flex-col items-center gap-6 py-10">
      <Skeleton className="h-7 w-64" />
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-16 w-56" />
      <Skeleton className="h-4 w-72" />
    </div>
  );
}

function TripNotFound() {
  return (
    <Card className="mx-auto max-w-md text-center">
      <h1 className="font-display text-2xl text-ink">This trip isn't on the map.</h1>
      <p className="mt-2 text-ink-muted">It may have been deleted, or the link is wrong.</p>
      <p className="mt-4">
        <Link to="/" className="font-medium text-brand underline underline-offset-4">
          Plan a new trip
        </Link>
      </p>
    </Card>
  );
}

// Renders by trip lifecycle status. The plan-status poll is the source of
// truth once planning starts; the trip query carries the snapshot.
export function TripPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();

  const tripQuery = useTrip(id);
  const statusQuery = usePlanStatus(id, { enabled: tripQuery.data != null });

  // "Start planning" (draft) and "Try again" (error) share this mutation.
  const plan = useMutation({
    mutationFn: () => startPlan(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["trips", id, "planStatus"], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["trips", id], exact: true });
    },
  });

  if (tripQuery.isPending) return <TripSkeleton />;

  if (tripQuery.isError) {
    const err = tripQuery.error;
    if (err instanceof ApiRequestError && (err.status === 404 || err.status === 422)) {
      return <TripNotFound />;
    }
    return (
      <ErrorBanner
        title="Something went wrong loading this trip."
        message="The response didn't look right. Try reloading."
        onRetry={() => void tripQuery.refetch()}
        retryLabel="Reload"
        className="mx-auto max-w-lg"
      />
    );
  }

  const trip = tripQuery.data;
  const status = statusQuery.data?.status ?? trip.status;
  const errorDetail = statusQuery.data?.errorDetail ?? trip.errorDetail;

  return (
    <>
      {/* One persistent polite live region: status transitions are announced
          without stealing focus. */}
      <p role="status" className="sr-only">
        {STATUS_ANNOUNCEMENTS[status]}
      </p>

      {status === "planning" && <PlanningProgress trip={trip} />}
      {status === "ready" && <ReadyTeaser trip={trip} />}
      {status === "error" && (
        <PlanError
          trip={trip}
          errorDetail={errorDetail}
          onRetry={() => plan.mutate()}
          retrying={plan.isPending}
        />
      )}
      {status === "draft" && (
        <Card className="mx-auto flex max-w-md flex-col items-center gap-4 text-center">
          <h1 className="font-display text-2xl text-ink">
            {trip.displayName ?? trip.destination}
          </h1>
          <p className="text-ink-muted">This trip hasn't been planned yet.</p>
          <Button size="lg" onClick={() => plan.mutate()} loading={plan.isPending}>
            Start planning
          </Button>
        </Card>
      )}
    </>
  );
}
