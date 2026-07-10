import { planStatus } from "@meridian/shared";
import type { PlanStatus } from "@meridian/shared";
import { request } from "./http.ts";

/** Enqueue the async planning job — returns immediately with 202. */
export function startPlan(id: string): Promise<PlanStatus> {
  return request(`/api/trips/${id}/plan`, planStatus, { method: "POST" });
}

/** Poll the trip lifecycle: draft → planning → ready | error. */
export function getPlanStatus(id: string): Promise<PlanStatus> {
  return request(`/api/trips/${id}/plan/status`, planStatus);
}
