import { useController, useFormContext, useWatch } from "react-hook-form";
import type { FieldPath } from "react-hook-form";
import type { CreateTripRequest } from "@meridian/shared";
import { ChoiceChip } from "../../components/ui/ChoiceChip.tsx";
import { SegmentedControl } from "../../components/ui/SegmentedControl.tsx";
import type { SegmentedOption } from "../../components/ui/SegmentedControl.tsx";
import { dayCount, formatDateRange } from "../../lib/dates.ts";
import { BUDGETS, GROUPS, MOBILITY, PACES, TRAVEL_STYLES } from "./options.ts";

function Segmented({
  name,
  legend,
  options,
}: {
  name: FieldPath<CreateTripRequest>;
  legend: string;
  options: readonly SegmentedOption[];
}) {
  const { control } = useFormContext<CreateTripRequest>();
  const { field } = useController({ control, name });
  return (
    <SegmentedControl
      legend={legend}
      name={field.name}
      options={options}
      value={typeof field.value === "string" ? field.value : undefined}
      onChange={field.onChange}
    />
  );
}

function ChipRadioRow({
  name,
  legend,
  options,
}: {
  name: FieldPath<CreateTripRequest>;
  legend: string;
  options: typeof GROUPS | typeof MOBILITY;
}) {
  const { control } = useFormContext<CreateTripRequest>();
  const { field } = useController({ control, name });
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(({ value, label, icon }) => (
          <ChoiceChip
            key={value}
            type="radio"
            name={field.name}
            value={value}
            checked={field.value === value}
            onChange={() => field.onChange(value)}
            label={label}
            icon={icon}
          />
        ))}
      </div>
    </fieldset>
  );
}

// The live summary chip: confirms the trip at a glance right above the submit
// button — it makes the form feel attended-to and catches typos before submit.
function TripSummary() {
  const { control } = useFormContext<CreateTripRequest>();
  const values = useWatch({ control });
  const { destination, startDate, endDate } = values;
  if (!destination || !startDate || !endDate || endDate < startDate) return null;
  const days = dayCount(startDate, endDate);
  const interests = (values.preferences?.interests ?? []).filter(Boolean);
  return (
    <p className="rounded-lg bg-surface-sunken px-3 py-2 text-sm text-ink-muted">
      <span className="font-medium text-ink">{destination}</span> ·{" "}
      {formatDateRange(startDate, endDate)} · {days} {days === 1 ? "day" : "days"}
      {interests.length > 0 && <> · {interests.join(", ")}</>}
    </p>
  );
}

export function StepTravelStyle() {
  return (
    <div className="flex flex-col gap-6">
      <Segmented name="preferences.travelStyle" legend="Travel style" options={TRAVEL_STYLES} />
      <Segmented name="preferences.pace" legend="Pace" options={PACES} />
      <Segmented name="preferences.budget" legend="Budget" options={BUDGETS} />
      <ChipRadioRow name="preferences.group" legend="Who's going?" options={GROUPS} />
      <ChipRadioRow name="preferences.mobility" legend="Getting around" options={MOBILITY} />
      <TripSummary />
    </div>
  );
}
