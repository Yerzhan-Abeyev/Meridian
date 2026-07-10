import { useController, useFormContext } from "react-hook-form";
import type { CreateTripRequest, Preferences } from "@meridian/shared";
import { ChoiceChip } from "../../components/ui/ChoiceChip.tsx";
import { INTERESTS } from "./options.ts";

type Interest = Preferences["interests"][number];

export function StepInterests() {
  const { control, trigger } = useFormContext<CreateTripRequest>();
  const {
    field,
    fieldState: { error },
  } = useController({ control, name: "preferences.interests" });
  const selected: readonly Interest[] = field.value ?? [];

  const toggle = (interest: Interest) => {
    const next = selected.includes(interest)
      ? selected.filter((i) => i !== interest)
      : [...selected, interest];
    field.onChange(next);
    // Pre-submit, RHF doesn't revalidate an untouched controller field on
    // change — clear the min-1 error the moment a pick makes it stale.
    if (error) void trigger("preferences.interests");
  };

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="sr-only">Interests</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {INTERESTS.map(({ value, label, icon }) => (
          <ChoiceChip
            key={value}
            type="checkbox"
            name="interests"
            value={value}
            checked={selected.includes(value)}
            onChange={() => toggle(value)}
            label={label}
            icon={icon}
          />
        ))}
      </div>
      {error && <p className="text-sm text-danger">Pick at least one — we won't judge.</p>}
    </fieldset>
  );
}
