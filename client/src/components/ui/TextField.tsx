import { useId } from "react";
import type { InputHTMLAttributes, Ref } from "react";
import { cx } from "../../lib/cx.ts";

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
  ref?: Ref<HTMLInputElement>;
}

// Label above, optional hint below, error wired via aria-describedby +
// aria-invalid. React 19: ref is a regular prop (RHF's register spreads one).
export function TextField({ label, hint, error, id, className, ref, ...rest }: TextFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;

  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={inputId} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : hint ? hintId : undefined}
        className={cx(
          "min-h-11 rounded-lg border bg-surface px-3 text-base text-ink",
          "placeholder:text-ink-muted transition-colors duration-150",
          error ? "border-danger" : "border-edge hover:border-ink-muted",
        )}
        {...rest}
      />
      {hint && !error && (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
