import { cx } from "../../lib/cx.ts";

// A quiet stroke spinner. The spin is a transform animation, so it is gated
// behind motion-safe; reduced-motion users get a soft opacity pulse instead.
export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={cx("size-4 motion-safe:animate-spin motion-reduce:animate-pulse-soft", className)}
    >
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path
        d="M14.5 8a6.5 6.5 0 0 0-6.5-6.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
