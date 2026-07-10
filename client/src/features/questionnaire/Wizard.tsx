import { useEffect, useRef } from "react";
import { FormProvider, useForm } from "react-hook-form";
import type { DefaultValues, FieldErrors } from "react-hook-form";
import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { createTripRequest } from "@meridian/shared";
import type { CreateTripRequest, Preferences } from "@meridian/shared";
import { Button } from "../../components/ui/Button.tsx";
import { Card } from "../../components/ui/Card.tsx";
import { useTripDraft } from "../../store/tripDraft.ts";
import type { TripDraft } from "../../store/tripDraft.ts";
import { useStartPlanning } from "../planning/useStartPlanning.ts";
import { Stepper } from "./Stepper.tsx";
import { STEP_FIELDS, STEP_TITLES, stepForErrors } from "./steps.ts";
import { StepWhereWhen } from "./StepWhereWhen.tsx";
import { StepInterests } from "./StepInterests.tsx";
import { StepTravelStyle } from "./StepTravelStyle.tsx";

const DRAFT_DEBOUNCE_MS = 250;

type Interest = Preferences["interests"][number];

// Normalize RHF's DeepPartial watch payload into the store's draft shape.
function toDraft(v: Partial<CreateTripRequest>): TripDraft {
  return {
    destination: v.destination ?? "",
    startDate: v.startDate ?? "",
    endDate: v.endDate ?? "",
    preferences: {
      travelStyle: v.preferences?.travelStyle ?? "balanced",
      pace: v.preferences?.pace ?? "moderate",
      budget: v.preferences?.budget ?? "mid",
      group: v.preferences?.group ?? "solo",
      mobility: v.preferences?.mobility ?? "walking",
      interests: (v.preferences?.interests ?? []).filter((i): i is Interest => i != null),
    },
  };
}

// ONE form wrapping a 3-step wizard — steps show/hide field groups (values
// persist across unmounts; shouldUnregister stays false). Server state never
// touches the store: the only Zustand state is this draft.
export function Wizard() {
  const { step, draft, setStep, patch } = useTripDraft();
  const startPlanning = useStartPlanning();

  const form = useForm<CreateTripRequest>({
    resolver: standardSchemaResolver(createTripRequest),
    mode: "onTouched",
    defaultValues: draft as DefaultValues<CreateTripRequest>,
  });

  // Mirror form changes into the sessionStorage-persisted draft (debounced) so
  // a mid-questionnaire refresh loses nothing.
  const debounce = useRef<number | undefined>(undefined);
  useEffect(() => {
    const sub = form.watch((values) => {
      window.clearTimeout(debounce.current);
      debounce.current = window.setTimeout(
        () => patch(toDraft(values as Partial<CreateTripRequest>)),
        DRAFT_DEBOUNCE_MS,
      );
    });
    return () => {
      sub.unsubscribe();
      window.clearTimeout(debounce.current);
    };
  }, [form, patch]);

  // Focus the step heading on step CHANGE (not on mount — the destination
  // field autofocuses there) so keyboard/screen-reader users know where they
  // are. Compare against the previous step rather than a "mounted" flag: under
  // StrictMode the effect runs twice on mount, and a flag would make the second
  // run steal focus from the autofocused input (whose blur then triggers
  // onTouched validation on a pristine form).
  const headingRef = useRef<HTMLHeadingElement>(null);
  const prevStep = useRef(step);
  useEffect(() => {
    if (prevStep.current !== step) headingRef.current?.focus();
    prevStep.current = step;
  }, [step]);

  const next = async () => {
    const ok = await form.trigger([...STEP_FIELDS[step]!], { shouldFocus: true });
    if (!ok) return;
    if (step === 0) {
      // The shared schema's endDate refine only runs once the WHOLE object
      // parses (interests are still empty at step 1) — enforce the cross-field
      // rule here so the error lands at the step where the dates live.
      const { startDate, endDate } = form.getValues();
      if (startDate && endDate && endDate < startDate) {
        form.setError("endDate", { type: "custom", message: "endDate before startDate" });
        form.setFocus("endDate");
        return;
      }
    }
    setStep(step + 1);
  };

  const back = () => setStep(Math.max(0, step - 1));

  const onValid = (values: CreateTripRequest) => {
    // Cancel any pending draft mirror so it can't resurrect the draft after reset.
    window.clearTimeout(debounce.current);
    startPlanning.mutate(values);
  };

  // A submit-time error on a field from an earlier step can't focus a hidden
  // input — jump to the step that owns it instead.
  const onInvalid = (errors: FieldErrors<CreateTripRequest>) => {
    setStep(stepForErrors(errors));
  };

  const isLast = step === STEP_TITLES.length - 1;

  return (
    <Card>
      <FormProvider {...form}>
        <form onSubmit={form.handleSubmit(onValid, onInvalid)} noValidate>
          <Stepper step={step} onStepClick={setStep} />

          <h2
            ref={headingRef}
            tabIndex={-1}
            className="mt-6 font-display text-xl text-ink outline-none"
          >
            {STEP_TITLES[step]}
          </h2>

          {/* key remounts the panel so the entrance animation plays per step */}
          <div key={step} className="mt-5 motion-safe:animate-step">
            {step === 0 && <StepWhereWhen />}
            {step === 1 && <StepInterests />}
            {step === 2 && <StepTravelStyle />}
          </div>

          <div className="mt-8 flex items-center justify-between gap-3">
            {step > 0 ? (
              <Button variant="ghost" onClick={back}>
                Back
              </Button>
            ) : (
              <span />
            )}
            {isLast ? (
              <Button type="submit" size="lg" loading={startPlanning.isPending}>
                Plan my trip
              </Button>
            ) : (
              <Button onClick={() => void next()}>Next</Button>
            )}
          </div>
        </form>
      </FormProvider>
    </Card>
  );
}
