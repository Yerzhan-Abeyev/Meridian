import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import type { CreateTripRequest, Trip } from "@meridian/shared";
import { createTrip } from "../../api/trips.ts";
import { startPlan } from "../../api/plan.ts";
import { useTripDraft } from "../../store/tripDraft.ts";

/**
 * The submit flow: create the trip, kick off the async plan, navigate.
 * Resilience: if createTrip succeeds but startPlan throws, we STILL navigate —
 * the trip exists as `draft` and the trip page offers "Start planning". A
 * created trip must never be stranded behind an error toast.
 */
export function useStartPlanning() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const resetDraft = useTripDraft((s) => s.reset);

  return useMutation({
    mutationFn: async (input: CreateTripRequest): Promise<Trip> => {
      const trip = await createTrip(input);
      try {
        await startPlan(trip.id);
      } catch {
        // Deliberately swallowed: the draft trip page recovers this state.
      }
      return trip;
    },
    onSuccess: (trip) => {
      resetDraft();
      void queryClient.invalidateQueries({ queryKey: ["trips"], exact: true });
      void navigate(`/trips/${trip.id}`);
    },
  });
}
