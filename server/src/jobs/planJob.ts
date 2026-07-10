import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { planTrip } from "../services/tripPlanningService.js";

// In-process serial job runner for the planning pipeline (PR #13). A promise-
// chain queue with concurrency 1 — one plan at a time protects the single local
// Ollama model from thrashing. Single-user, single-process: deliberately no
// external queue, no persistence, no cross-process coordination. `planTrip` is
// a black box that owns the whole failure policy (it persists status:'error'
// itself); this module only schedules it.
//
// Invariants relied on by the routes/tests: `inFlight` is added and `tail` is
// extended SYNCHRONOUSLY in enqueuePlan, so `isPlanning(id)` is true the
// instant it returns (a duplicate enqueue is a no-op) and `whenSettled()`
// called right after already includes the new job.

const inFlight = new Set<string>();
let tail: Promise<void> = Promise.resolve();

/** True if a plan for this trip is queued or running in THIS process. */
export function isPlanning(tripId: string): boolean {
  return inFlight.has(tripId);
}

/**
 * Schedule a background plan for `tripId` and return a promise that resolves
 * when THAT job finishes. The HTTP handler ignores the promise
 * (fire-and-forget); tests await it. Idempotent: a trip already queued/running
 * is not enqueued twice. Runs serially (concurrency 1). Never rejects —
 * planTrip's own failure policy persists status:'error'; any unexpected throw
 * is caught and logged here.
 */
export function enqueuePlan(db: Kysely<Database>, tripId: string): Promise<void> {
  if (inFlight.has(tripId)) return tail; // idempotent — already scheduled/running
  inFlight.add(tripId);
  tail = tail.then(async () => {
    try {
      await planTrip(db, tripId);
    } catch (err) {
      console.error(`plan job for trip ${tripId} threw unexpectedly:`, err);
    } finally {
      inFlight.delete(tripId);
    }
  });
  return tail;
}

/** Resolves when the current queue has fully drained. For tests / graceful shutdown. */
export function whenSettled(): Promise<void> {
  return tail;
}

/** Test-only: clear queue state between tests. */
export function _resetForTests(): void {
  inFlight.clear();
  tail = Promise.resolve();
}
