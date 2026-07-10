import { cx } from "../../lib/cx.ts";

// Loading placeholder — an opacity pulse (allowed under reduced motion, unlike
// a translating shimmer). Size it with className (h-*, w-*).
export function Skeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cx("animate-pulse rounded-md bg-surface-sunken", className)} />
  );
}
