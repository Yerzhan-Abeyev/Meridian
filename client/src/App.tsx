import { Component } from "react";
import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
// NOTE: RouterProvider comes from the CORE entry, not "react-router/dom" —
// mixing the two can load duplicate module copies (each with its own context),
// which breaks every <Link> under test. The core provider works fine for DOM.
import { createBrowserRouter, RouterProvider } from "react-router";
import { queryClient } from "./lib/queryClient.ts";
import { routes } from "./routes.tsx";
import { Button } from "./components/ui/Button.tsx";
import { Card } from "./components/ui/Card.tsx";

const router = createBrowserRouter(routes);

// Root error boundary — the designed last resort for render-time crashes.
class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center p-4">
          <Card className="max-w-md text-center">
            <p className="font-display text-2xl text-ink">Meridian</p>
            <p className="mt-3 text-ink">Something broke on our side.</p>
            <p className="mt-1 text-sm text-ink-muted">
              Your trips are safe — reloading usually fixes this.
            </p>
            <div className="mt-5">
              <Button onClick={() => window.location.reload()}>Reload</Button>
            </div>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
