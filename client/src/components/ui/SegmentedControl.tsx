import { cx } from "../../lib/cx.ts";

export interface SegmentedOption {
  value: string;
  label: string;
  flavor?: string;
}

interface SegmentedControlProps {
  legend: string;
  name: string;
  options: readonly SegmentedOption[];
  value: string | undefined;
  onChange: (value: string) => void;
  className?: string;
}

// A real <fieldset> radiogroup rendered as one connected bar. The active thumb
// slides between segments (transform — gated behind motion-safe). The selected
// option's flavor line renders below, so the control explains itself.
export function SegmentedControl({
  legend,
  name,
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps) {
  const activeIndex = options.findIndex((o) => o.value === value);
  const active = activeIndex >= 0 ? options[activeIndex] : undefined;

  return (
    <fieldset className={cx("flex flex-col gap-1.5", className)}>
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      <div className="relative rounded-lg border border-edge bg-surface-sunken p-1">
        {active && (
          <div
            aria-hidden="true"
            className="absolute inset-y-1 rounded-md bg-surface shadow-soft transition-transform duration-150 motion-reduce:transition-none"
            style={{
              width: `calc((100% - 0.5rem) / ${options.length})`,
              transform: `translateX(${activeIndex * 100}%)`,
            }}
          />
        )}
        <div
          className="relative grid"
          style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
        >
          {options.map((option) => {
            const checked = option.value === value;
            return (
              <label key={option.value} className="cursor-pointer">
                <input
                  type="radio"
                  name={name}
                  value={option.value}
                  checked={checked}
                  onChange={() => onChange(option.value)}
                  className="peer sr-only"
                />
                <span
                  className={cx(
                    "flex min-h-11 items-center justify-center rounded-md px-2 py-1.5 text-sm",
                    "transition-colors duration-150 select-none",
                    checked ? "font-medium text-ink" : "text-ink-muted hover:text-ink",
                    "peer-focus-visible:outline-2 peer-focus-visible:outline-accent peer-focus-visible:outline-offset-2",
                  )}
                >
                  {option.label}
                </span>
              </label>
            );
          })}
        </div>
      </div>
      {active?.flavor && <p className="text-sm text-ink-muted">{active.flavor}</p>}
    </fieldset>
  );
}
