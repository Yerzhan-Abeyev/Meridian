import { cx } from "../lib/cx.ts";

// The product's visual fingerprint: a stylized meridian line. It appears in
// exactly two places — the flourish under the landing headline (animated=false)
// and the planning indicator (animated=true, a dot of light travelling the
// arc). The travel is a stroke-dashoffset transform-free animation, but it is
// still motion — so it hides under reduced motion, replaced by a static arc
// with a gently pulsing endpoint (opacity only, which is allowed).
export function MeridianArc({
  animated = false,
  className,
}: {
  animated?: boolean;
  className?: string;
}) {
  const d = "M4 56 C 60 6, 140 6, 196 56";
  return (
    <svg viewBox="0 0 200 60" fill="none" aria-hidden="true" className={className}>
      <path d={d} className="stroke-edge" strokeWidth="1.5" strokeLinecap="round" />
      {animated && (
        <>
          <path
            d={d}
            pathLength={100}
            strokeDasharray="4 96"
            className={cx("stroke-accent motion-safe:animate-arc motion-reduce:hidden")}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle
            cx="196"
            cy="56"
            r="3.5"
            className="hidden fill-accent motion-reduce:block animate-pulse-soft"
          />
        </>
      )}
      {!animated && <circle cx="100" cy="18.5" r="2.5" className="fill-accent" />}
    </svg>
  );
}
