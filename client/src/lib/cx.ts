// Tiny class-name combiner — enough for our variant needs; no CVA dependency.
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
