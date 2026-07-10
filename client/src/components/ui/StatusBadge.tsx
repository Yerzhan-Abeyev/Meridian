import type { TripStatus } from "@meridian/shared";
import { cx } from "../../lib/cx.ts";

const config: Record<TripStatus, { label: string; classes: string; dot: string }> = {
  draft: { label: "Draft", classes: "border-edge text-ink-muted", dot: "bg-ink-muted" },
  planning: {
    label: "Planning",
    classes: "border-accent/40 text-ink",
    dot: "bg-accent animate-pulse-soft",
  },
  ready: { label: "Ready", classes: "border-success/40 text-success", dot: "bg-success" },
  error: { label: "Failed", classes: "border-danger/40 text-danger", dot: "bg-danger" },
};

export function StatusBadge({ status, className }: { status: TripStatus; className?: string }) {
  const c = config[status];
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        c.classes,
        className,
      )}
    >
      <span aria-hidden="true" className={cx("size-1.5 rounded-full", c.dot)} />
      {c.label}
    </span>
  );
}
