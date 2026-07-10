import { useQuery } from "@tanstack/react-query";
import { listTrips } from "../../api/trips.ts";

export function useTrips(limit = 5) {
  return useQuery({
    queryKey: ["trips"],
    queryFn: () => listTrips({ limit }),
  });
}
