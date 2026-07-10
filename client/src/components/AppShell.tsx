import { Link, Outlet } from "react-router";

export function AppShell() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-edge">
        <div className="mx-auto flex w-full max-w-3xl items-baseline gap-3 px-4 py-4 sm:px-6">
          <Link to="/" className="font-display text-xl text-ink">
            Meridian
          </Link>
          <span className="text-sm text-ink-muted">your self-hosted travel guide</span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <Outlet />
      </main>
      <footer className="border-t border-edge">
        <p className="mx-auto w-full max-w-3xl px-4 py-4 text-sm text-ink-muted sm:px-6">
          Runs entirely on your hardware — no clouds were harmed.
        </p>
      </footer>
    </div>
  );
}
