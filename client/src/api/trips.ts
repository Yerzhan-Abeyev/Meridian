import { trip, tripList } from "@meridian/shared";
import type { CreateTripRequest, Trip, TripList } from "@meridian/shared";
import { request, requestVoid } from "./http.ts";

export function createTrip(input: CreateTripRequest): Promise<Trip> {
  return request("/api/trips", trip, { method: "POST", body: JSON.stringify(input) });
}

export function getTrip(id: string): Promise<Trip> {
  return request(`/api/trips/${id}`, trip);
}

export function listTrips(params?: { limit?: number; cursor?: string }): Promise<TripList> {
  const q = new URLSearchParams();
  if (params?.limit != null) q.set("limit", String(params.limit));
  if (params?.cursor != null) q.set("cursor", params.cursor);
  const qs = q.size > 0 ? `?${q.toString()}` : "";
  return request(`/api/trips${qs}`, tripList);
}

// No delete UI this PR — kept for completeness of the trips API surface.
export function deleteTrip(id: string): Promise<void> {
  return requestVoid(`/api/trips/${id}`, { method: "DELETE" });
}
