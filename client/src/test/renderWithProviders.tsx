import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router";
import { PollMsContext } from "../features/planning/pollMs.ts";
import { routes } from "../routes.tsx";

// Fresh QueryClient per test (retry: false) + the REAL route objects in a
// memory router. pollMs is tiny by default so poll tests run on real timers —
// no fake-timer/MSW flakiness.
export function renderWithProviders({
  route = "/",
  pollMs = 20,
}: { route?: string; pollMs?: number } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(routes, { initialEntries: [route] });
  const user = userEvent.setup();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <PollMsContext.Provider value={pollMs}>
        <RouterProvider router={router} />
      </PollMsContext.Provider>
    </QueryClientProvider>,
  );
  return { ...utils, user, router, queryClient };
}
