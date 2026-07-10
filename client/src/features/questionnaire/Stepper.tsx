import { cx } from "../../lib/cx.ts";
import { STEP_TITLES } from "./steps.ts";

// "Step n of 3" + names. Completed steps are clickable (go back only); the
// hairline under the list fills in accent as the user advances.
export function Stepper({ step, onStepClick }: { step: number; onStepClick: (s: number) => void }) {
  return (
    <nav aria-label={`Step ${step + 1} of ${STEP_TITLES.length}`}>
      <ol className="flex items-center gap-4 sm:gap-6">
        {STEP_TITLES.map((title, index) => {
          const isCurrent = index === step;
          const isDone = index < step;
          return (
            <li key={title} aria-current={isCurrent ? "step" : undefined}>
              {isDone ? (
                <button
                  type="button"
                  onClick={() => onStepClick(index)}
                  className="text-sm text-ink-muted underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline"
                >
                  {title}
                </button>
              ) : (
                <span className={cx("text-sm", isCurrent ? "font-medium text-ink" : "text-ink-muted")}>
                  {title}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <div className="mt-3 h-px w-full bg-edge" aria-hidden="true">
        <div
          className="h-px bg-accent transition-[width] duration-250 motion-reduce:transition-none"
          style={{ width: `${((step + 1) / STEP_TITLES.length) * 100}%` }}
        />
      </div>
    </nav>
  );
}
