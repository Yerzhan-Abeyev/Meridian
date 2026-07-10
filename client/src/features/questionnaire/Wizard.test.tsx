import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createTripRequest } from "@meridian/shared";
import { server } from "../../test/msw/server.ts";
import { renderWithProviders } from "../../test/renderWithProviders.tsx";
import { draftTrip, planningStatus } from "../../test/fixtures.ts";
import { DRAFT_STORAGE_KEY, initialDraft, useTripDraft } from "../../store/tripDraft.ts";

// The store is a module singleton — reset it (and its persisted copy) per test.
beforeEach(() => {
  sessionStorage.clear();
  useTripDraft.setState({ step: 0, draft: initialDraft });
});

async function fillStepOne(
  user: UserEvent,
  { destination = "Paris", start = "2026-09-20", end = "2026-09-24" } = {},
) {
  if (destination) await user.type(screen.getByLabelText("Destination"), destination);
  fireEvent.change(screen.getByLabelText("First day"), { target: { value: start } });
  fireEvent.change(screen.getByLabelText("Last day"), { target: { value: end } });
}

describe("questionnaire — step 1 validation", () => {
  it("blocks Next on empty destination, shows the inline error, and focuses the field", async () => {
    const { user } = renderWithProviders();
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(
      await screen.findByText("Tell us where you're headed — at least 2 characters."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Destination")).toHaveFocus();
    // Still on step 1
    expect(screen.getByRole("heading", { name: "Where & when" })).toBeInTheDocument();
  });

  it("shows the cross-field refine message under the end date when endDate < startDate", async () => {
    const { user } = renderWithProviders();
    await fillStepOne(user, { start: "2026-09-24", end: "2026-09-20" });
    await user.click(screen.getByRole("button", { name: "Next" }));

    const error = await screen.findByText("Your return can't be before you leave.");
    expect(error).toBeInTheDocument();
    // Wired to the end-date input via aria-describedby
    const endInput = screen.getByLabelText("Last day");
    expect(endInput).toHaveAttribute("aria-invalid", "true");
    expect(endInput.getAttribute("aria-describedby")).toBe(error.id);
  });
});

describe("questionnaire — interests gate", () => {
  it("requires at least one interest; selecting a real focusable checkbox clears the error", async () => {
    const { user } = renderWithProviders();
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "What do you love?" });

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Pick at least one — we won't judge.")).toBeInTheDocument();

    // The chip is a REAL checkbox, reachable by role.
    const food = screen.getByRole("checkbox", { name: "Food" });
    await user.click(food);
    expect(food).toBeChecked();
    await waitFor(() =>
      expect(screen.queryByText("Pick at least one — we won't judge.")).not.toBeInTheDocument(),
    );
  });
});

describe("questionnaire — happy path", () => {
  it("submits the exact contract body, kicks off the plan, and lands on the planning view", async () => {
    let captured: unknown;
    server.use(
      http.post("/api/trips", async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json(draftTrip, { status: 201 });
      }),
    );

    const { user } = renderWithProviders();

    // Step 1
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "What do you love?" });

    // Step 2 — one by mouse, one by keyboard (keyboard-first is a hard gate)
    await user.click(screen.getByRole("checkbox", { name: "Food" }));
    const art = screen.getByRole("checkbox", { name: "Art" });
    art.focus();
    await user.keyboard(" ");
    expect(art).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "How do you travel?" });

    // Step 3 — defaults preselected; the live summary confirms the trip
    expect(screen.getByText(/5 days/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Plan my trip" }));

    // The POST body IS the shared contract
    await waitFor(() => expect(captured).toBeDefined());
    const expected = {
      destination: "Paris",
      startDate: "2026-09-20",
      endDate: "2026-09-24",
      preferences: {
        travelStyle: "balanced",
        interests: ["food", "art"],
        pace: "moderate",
        budget: "mid",
        group: "solo",
        mobility: "walking",
      },
    };
    expect(createTripRequest.parse(captured)).toEqual(expected);

    // Landed on /trips/:id in the planning state, announced politely
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Planning your trip…"),
    );
    expect(
      screen.getByText("This runs a local language model — first plans can take a minute or two."),
    ).toBeInTheDocument();

    // Successful submit clears the persisted draft
    await waitFor(() => expect(sessionStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull());
  });
});

describe("questionnaire — create succeeds but plan fails", () => {
  it("still navigates to the trip page and offers Start planning", async () => {
    server.use(
      http.post("/api/trips/:id/plan", () =>
        HttpResponse.json(
          { error: { code: "INTERNAL", message: "Internal server error" } },
          { status: 500 },
        ),
      ),
      http.get("/api/trips/:id", () => HttpResponse.json(draftTrip)),
      http.get("/api/trips/:id/plan/status", () =>
        HttpResponse.json({ ...planningStatus, status: "draft" }),
      ),
    );

    const { user } = renderWithProviders();
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "What do you love?" });
    await user.click(screen.getByRole("checkbox", { name: "Food" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "How do you travel?" });
    await user.click(screen.getByRole("button", { name: "Plan my trip" }));

    // No stranded state: the draft trip page offers the way forward.
    expect(await screen.findByRole("button", { name: "Start planning" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("This trip hasn't been planned yet.");
  });
});

describe("questionnaire — draft persistence", () => {
  it("restores values and step from sessionStorage", async () => {
    const { user, unmount } = renderWithProviders();
    await fillStepOne(user, { destination: "Lisbon" });
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "What do you love?" });

    // The debounced mirror lands in sessionStorage
    await waitFor(() => {
      const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
      expect(raw).not.toBeNull();
      const parsed = JSON.parse(raw!) as { state: { step: number; draft: { destination: string } } };
      expect(parsed.state.draft.destination).toBe("Lisbon");
      expect(parsed.state.step).toBe(1);
    });

    unmount();

    // Simulate a fresh session: wipe in-memory state, then rehydrate from the
    // "previous session's" storage. (setState writes THROUGH the persist
    // middleware, so snapshot the storage first and restore it after.)
    const saved = sessionStorage.getItem(DRAFT_STORAGE_KEY)!;
    useTripDraft.setState({ step: 0, draft: initialDraft });
    sessionStorage.setItem(DRAFT_STORAGE_KEY, saved);
    await useTripDraft.persist.rehydrate();
    const { user: user2 } = renderWithProviders();

    // Step restored…
    expect(await screen.findByRole("heading", { name: "What do you love?" })).toBeInTheDocument();
    // …and values restored (walk back to see the field)
    await user2.click(screen.getByRole("button", { name: "Where & when" }));
    expect(screen.getByLabelText("Destination")).toHaveValue("Lisbon");
  });
});
