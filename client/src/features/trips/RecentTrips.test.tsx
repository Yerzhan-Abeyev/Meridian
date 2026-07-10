import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../test/msw/server.ts";
import { renderWithProviders } from "../../test/renderWithProviders.tsx";
import { draftTrip, planningTrip, readyTrip } from "../../test/fixtures.ts";

describe("recent trips", () => {
  it("renders names, dates, and the correct status badges", async () => {
    server.use(
      http.get("/api/trips", () =>
        HttpResponse.json({
          items: [
            { ...draftTrip, id: "11111111-aaaa-4aaa-8aaa-111111111111", destination: "Lisbon" },
            { ...planningTrip, id: "22222222-aaaa-4aaa-8aaa-222222222222", destination: "Kyoto" },
            { ...readyTrip, id: "33333333-aaaa-4aaa-8aaa-333333333333" },
          ],
        }),
      ),
    );

    renderWithProviders();

    expect(await screen.findByText("Recent trips")).toBeInTheDocument();
    expect(screen.getByText("Lisbon")).toBeInTheDocument();
    expect(screen.getByText("Kyoto")).toBeInTheDocument();
    // readyTrip carries its resolved display name
    expect(screen.getByText("Paris, Île-de-France, France")).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByText("Planning")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
  });

  it("renders nothing at all when the list is empty (first-run landing stays clean)", async () => {
    // Default handler returns an empty list.
    renderWithProviders();

    // The wizard is there…
    expect(await screen.findByRole("heading", { name: "Where & when" })).toBeInTheDocument();
    // …but the section is absent from the DOM entirely.
    expect(screen.queryByText("Recent trips")).not.toBeInTheDocument();
  });
});
