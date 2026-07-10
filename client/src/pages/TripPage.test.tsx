import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw/server.ts";
import { renderWithProviders } from "../test/renderWithProviders.tsx";
import {
  ERROR_DETAIL,
  errorStatus,
  errorTrip,
  planningStatus,
  planningTrip,
  readyStatus,
  readyTrip,
  TRIP_ID,
} from "../test/fixtures.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("trip page — poll transition", () => {
  it("swaps from the progress view to the ready teaser and stops polling", async () => {
    let statusCalls = 0;
    server.use(
      http.get("/api/trips/:id", () =>
        HttpResponse.json(statusCalls >= 3 ? readyTrip : planningTrip),
      ),
      http.get("/api/trips/:id/plan/status", () => {
        statusCalls++;
        return HttpResponse.json(statusCalls >= 3 ? readyStatus : planningStatus);
      }),
    );

    renderWithProviders({ route: `/trips/${TRIP_ID}` });

    // Progress view first…
    expect(
      await screen.findByText(
        "This runs a local language model — first plans can take a minute or two.",
      ),
    ).toBeInTheDocument();

    // …then the poll observes ready and the teaser takes over with the snapshot.
    expect(await screen.findByText(readyTrip.itinerary!.summary)).toBeInTheDocument();
    expect(screen.getByText("2 days · 3 stops")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Your trip is ready.");

    // Polling stops on a terminal status: the request count freezes.
    const after = statusCalls;
    await sleep(150);
    expect(statusCalls).toBe(after);
  });
});

describe("trip page — error + retry", () => {
  it("shows the raw errorDetail verbatim; Try again re-POSTs the plan and returns to progress", async () => {
    let planPosts = 0;
    let failed = true;
    server.use(
      http.get("/api/trips/:id", () => HttpResponse.json(errorTrip)),
      http.get("/api/trips/:id/plan/status", () =>
        HttpResponse.json(failed ? errorStatus : planningStatus),
      ),
      http.post("/api/trips/:id/plan", () => {
        planPosts++;
        failed = false;
        return HttpResponse.json(planningStatus, { status: 202 });
      }),
    );

    const { user } = renderWithProviders({ route: `/trips/${TRIP_ID}` });

    expect(await screen.findByText("Planning hit a snag.")).toBeInTheDocument();
    // Developer-honest: the detail renders verbatim.
    expect(screen.getByText(ERROR_DETAIL)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(planPosts).toBe(1);

    // Back to the progress view.
    expect(
      await screen.findByText(
        "This runs a local language model — first plans can take a minute or two.",
      ),
    ).toBeInTheDocument();
  });
});

describe("trip page — boundary validation", () => {
  it("renders the designed error state (not a crash) when the API returns a malformed trip", async () => {
    server.use(http.get("/api/trips/:id", () => HttpResponse.json({ nonsense: true })));

    renderWithProviders({ route: `/trips/${TRIP_ID}` });

    expect(
      await screen.findByText("Something went wrong loading this trip."),
    ).toBeInTheDocument();
  });

  it("renders the designed not-found card on a 404", async () => {
    server.use(
      http.get("/api/trips/:id", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Trip not found" } },
          { status: 404 },
        ),
      ),
    );

    renderWithProviders({ route: `/trips/${TRIP_ID}` });

    expect(await screen.findByText("This trip isn't on the map.")).toBeInTheDocument();
  });
});

describe("trip page — poll keeps refetching while planning", () => {
  it("issues more than one status request when the trip stays planning", async () => {
    let statusCalls = 0;
    server.use(
      http.get("/api/trips/:id/plan/status", () => {
        statusCalls++;
        return HttpResponse.json(planningStatus);
      }),
    );

    renderWithProviders({ route: `/trips/${TRIP_ID}` });
    await screen.findByText(
      "This runs a local language model — first plans can take a minute or two.",
    );
    await waitFor(() => expect(statusCalls).toBeGreaterThan(1));
  });
});
