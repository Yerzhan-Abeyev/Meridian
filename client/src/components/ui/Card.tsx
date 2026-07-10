import type { HTMLAttributes } from "react";
import { cx } from "../../lib/cx.ts";

// The one card level. Never nest a Card inside a Card — hierarchy comes from
// space and type, not boxes.
export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cx("rounded-xl border border-edge bg-surface p-6 shadow-soft sm:p-8", className)}
      {...rest}
    />
  );
}
