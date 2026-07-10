import { useContext, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TripStatus } from "@meridian/shared";
import { getPlanStatus } from "../../api/plan.ts";
import { PollMsContext } from "./pollMs.ts";

/**
 * The status poll. Refetches every pollMs while the trip is `planning` and
 * stops on any terminal status. When a poll observes the planning → ready |
 * error transition, the trip query is invalidated so the snapshot (or
 * errorDetail) refreshes — done in an effect, not inside refetchInterval
 * (side effects don't belong in the interval predicate), and only on a real
 * transition so an already-terminal first load doesn't trigger a redundant
 * refetch. `exact: true` everywhere — a prefix invalidation of ["trips", id]
 * would match this very query and refetch it pointlessly.
 */
export function usePlanStatus(id: string, opts?: { enabled?: boolean }) {
  const pollMs = useContext(PollMsContext);
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["trips", id, "planStatus"],
    queryFn: () => getPlanStatus(id),
    enabled: opts?.enabled ?? true,
    refetchInterval: (q) => (q.state.data?.status === "planning" ? pollMs : false),
  });

  const status = query.data?.status;
  const previous = useRef<TripStatus | undefined>(undefined);
  useEffect(() => {
    if (previous.current === "planning" && (status === "ready" || status === "error")) {
      void queryClient.invalidateQueries({ queryKey: ["trips", id], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["trips"], exact: true });
    }
    previous.current = status;
  }, [status, id, queryClient]);

  return query;
}
