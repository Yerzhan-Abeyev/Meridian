import { useQuery } from "@tanstack/react-query";
import { getTrip } from "../../api/trips.ts";

export function useTrip(id: string) {
  return useQuery({
    queryKey: ["trips", id],
    queryFn: () => getTrip(id),
    enabled: id.length > 0,
  });
}
