import type { ChangeEventHandler } from "react";
import type { LucideIcon } from "lucide-react";
import { cx } from "../../lib/cx.ts";

interface ChoiceChipProps {
  type: "checkbox" | "radio";
  name: string;
  value: string;
  checked: boolean;
  onChange: ChangeEventHandler<HTMLInputElement>;
  label: string;
  icon?: LucideIcon;
  flavor?: string;
  className?: string;
}

// A visually-hidden REAL input + styled label — never a div onClick. The focus
// ring rides :focus-visible of the hidden input via the peer- variants.
export function ChoiceChip({
  type,
  name,
  value,
  checked,
  onChange,
  label,
  icon: Icon,
  flavor,
  className,
}: ChoiceChipProps) {
  return (
    <label className={cx("cursor-pointer", className)}>
      <input
        type={type}
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        className="peer sr-only"
      />
      <span
        className={cx(
          "flex min-h-11 items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm",
          "transition-colors duration-150 select-none",
          "border-edge bg-surface text-ink-muted hover:border-ink-muted",
          "peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-ink",
          "peer-focus-visible:outline-2 peer-focus-visible:outline-accent peer-focus-visible:outline-offset-2",
        )}
      >
        {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
        <span className="flex flex-col">
          <span className="font-medium">{label}</span>
          {flavor && <span className="text-xs text-ink-muted">{flavor}</span>}
        </span>
      </span>
    </label>
  );
}
