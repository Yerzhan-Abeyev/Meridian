import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { CreateTripRequest, Preferences } from "@meridian/shared";

// The ONLY Zustand store: the questionnaire draft (answers + step), persisted
// to sessionStorage so a mid-questionnaire refresh loses nothing. Server state
// never lives here — that's React Query's job.

export type TripDraft = Omit<Partial<CreateTripRequest>, "preferences"> & {
  preferences: Partial<Preferences> & { interests: Preferences["interests"] };
};

// Sensible defaults so step 3 starts alive, not empty.
export const initialDraft: TripDraft = {
  destination: "",
  startDate: "",
  endDate: "",
  preferences: {
    travelStyle: "balanced",
    pace: "moderate",
    budget: "mid",
    group: "solo",
    mobility: "walking",
    interests: [],
  },
};

interface TripDraftStore {
  step: number;
  draft: TripDraft;
  setStep: (step: number) => void;
  patch: (draft: TripDraft) => void;
  reset: () => void;
}

// Key is versioned so a future draft-shape change can discard stale drafts.
export const DRAFT_STORAGE_KEY = "meridian.trip-draft.v1";

export const useTripDraft = create<TripDraftStore>()(
  persist(
    (set) => ({
      step: 0,
      draft: initialDraft,
      setStep: (step) => set({ step }),
      patch: (draft) => set({ draft }),
      reset: () => {
        set({ step: 0, draft: initialDraft });
        // Drop the persisted copy entirely — a successful submit clears the draft.
        useTripDraft.persist.clearStorage();
      },
    }),
    {
      name: DRAFT_STORAGE_KEY,
      storage: createJSONStorage(() => sessionStorage),
      partialize: (s) => ({ step: s.step, draft: s.draft }),
    },
  ),
);
