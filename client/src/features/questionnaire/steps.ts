import type { FieldPath } from "react-hook-form";
import type { CreateTripRequest } from "@meridian/shared";

export const STEP_TITLES = ["Where & when", "What do you love?", "How do you travel?"] as const;

// Field groups validated by trigger() before each step advance.
export const STEP_FIELDS: ReadonlyArray<ReadonlyArray<FieldPath<CreateTripRequest>>> = [
  ["destination", "startDate", "endDate"],
  ["preferences.interests"],
  [
    "preferences.travelStyle",
    "preferences.pace",
    "preferences.budget",
    "preferences.group",
    "preferences.mobility",
  ],
];

/** Which step owns the first invalid field — used to jump back on submit errors. */
export function stepForErrors(errors: Record<string, unknown>): number {
  if ("destination" in errors || "startDate" in errors || "endDate" in errors) return 0;
  const prefs = errors["preferences"];
  if (prefs && typeof prefs === "object" && "interests" in prefs) return 1;
  return 2;
}
