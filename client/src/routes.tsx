import type { RouteObject } from "react-router";
import { AppShell } from "./components/AppShell.tsx";
import { NewTripPage } from "./pages/NewTripPage.tsx";
import { TripPage } from "./pages/TripPage.tsx";
import { NotFoundPage } from "./pages/NotFoundPage.tsx";

// Shared between the browser router (App) and the memory router (tests).
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    children: [
      { index: true, element: <NewTripPage /> },
      { path: "trips/:id", element: <TripPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];
