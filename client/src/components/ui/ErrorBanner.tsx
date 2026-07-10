import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../../lib/cx.ts";
import { Button } from "./Button.tsx";

interface ErrorBannerProps {
  title: string;
  message?: string;
  /** Developer-honest raw detail, rendered verbatim in a sunken block. */
  detail?: string;
  requestId?: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  className?: string;
  children?: ReactNode;
}

export function ErrorBanner({
  title,
  message,
  detail,
  requestId,
  onRetry,
  retryLabel = "Try again",
  retrying = false,
  className,
  children,
}: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className={cx("rounded-xl border border-danger/30 bg-danger/5 p-5", className)}
    >
      <div className="flex items-start gap-3">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-danger" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="font-medium text-ink">{title}</p>
          {message && <p className="text-sm text-ink-muted">{message}</p>}
          {detail && (
            <pre className="overflow-x-auto rounded-lg bg-surface-sunken p-3 font-mono text-xs text-ink-muted whitespace-pre-wrap">
              {detail}
            </pre>
          )}
          {children}
          {requestId && <p className="text-xs text-ink-muted">Request ID: {requestId}</p>}
          {onRetry && (
            <div>
              <Button variant="secondary" onClick={onRetry} loading={retrying}>
                {retryLabel}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
