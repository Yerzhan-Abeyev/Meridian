import { useFormContext } from "react-hook-form";
import type { CreateTripRequest } from "@meridian/shared";
import { TextField } from "../../components/ui/TextField.tsx";
import { DateField } from "../../components/ui/DateField.tsx";
import { todayIso } from "../../lib/dates.ts";

// Friendly copy for validation states — the shared schema's raw zod messages
// are developer-speak; the mapping below keeps the contract while speaking
// like a person. Matched by MESSAGE (the standard-schema resolver doesn't
// carry zod issue codes through as error types).
function endDateError(message: string | undefined): string {
  return message === "endDate before startDate"
    ? "Your return can't be before you leave."
    : "Pick a return date.";
}

export function StepWhereWhen() {
  const {
    register,
    watch,
    formState: { errors },
  } = useFormContext<CreateTripRequest>();
  const startDate = watch("startDate");

  return (
    <div className="flex flex-col gap-5">
      <TextField
        label="Destination"
        placeholder="Lisbon, Kyoto, Mexico City…"
        autoFocus
        error={
          errors.destination ? "Tell us where you're headed — at least 2 characters." : undefined
        }
        {...register("destination")}
      />
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <DateField
          label="First day"
          min={todayIso()}
          error={errors.startDate ? "Pick a departure date." : undefined}
          {...register("startDate")}
        />
        <DateField
          label="Last day"
          min={startDate || todayIso()}
          error={errors.endDate ? endDateError(errors.endDate.message) : undefined}
          {...register("endDate")}
        />
      </div>
    </div>
  );
}
