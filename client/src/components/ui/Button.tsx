import type { ButtonHTMLAttributes } from "react";
import { cx } from "../../lib/cx.ts";
import { Spinner } from "./Spinner.tsx";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "lg";
  /** Shows an inline spinner + aria-busy + disables — without shifting layout. */
  loading?: boolean;
}

const variants = {
  primary: "bg-brand text-on-brand hover:bg-brand-hover",
  secondary: "border border-edge bg-surface text-ink hover:border-ink-muted",
  ghost: "text-ink hover:bg-surface-sunken",
  danger: "bg-danger text-on-brand hover:opacity-90",
} as const;

const sizes = {
  md: "min-h-11 px-4 text-sm",
  lg: "min-h-12 px-6 text-base",
} as const;

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        "relative inline-flex items-center justify-center gap-2 rounded-lg font-medium",
        "transition-colors duration-150 motion-safe:active:scale-[0.98] motion-safe:transition-transform",
        "disabled:opacity-60 disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {/* Spinner overlays a transparent label so the button never changes width. */}
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center">
          <Spinner />
        </span>
      )}
      <span className={cx("inline-flex items-center gap-2", loading && "opacity-0")}>
        {children}
      </span>
    </button>
  );
}
