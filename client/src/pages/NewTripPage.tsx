import { MeridianArc } from "../components/MeridianArc.tsx";
import { Wizard } from "../features/questionnaire/Wizard.tsx";
import { RecentTrips } from "../features/trips/RecentTrips.tsx";

export function NewTripPage() {
  return (
    <>
      <section className="pb-8 text-center sm:pb-10">
        <h1 className="font-display text-3xl text-ink">Where to next?</h1>
        <MeridianArc className="mx-auto mt-1 h-8 w-40 opacity-80" />
        <p className="mx-auto mt-2 max-w-md text-ink-muted">
          Answer a few questions. Meridian plans the rest — entirely on your own hardware.
        </p>
      </section>
      <Wizard />
      <RecentTrips />
    </>
  );
}
