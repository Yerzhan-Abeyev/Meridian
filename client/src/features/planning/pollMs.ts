import { createContext } from "react";

// Poll cadence for the plan-status query. Tests provide a tiny value through
// this context instead of faking timers (fake timers + MSW + React Query is a
// flake factory).
export const PLAN_POLL_MS = 1500;
export const PollMsContext = createContext(PLAN_POLL_MS);
