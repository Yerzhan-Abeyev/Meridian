import { Link } from "react-router";
import { Card } from "../components/ui/Card.tsx";

export function NotFoundPage() {
  return (
    <Card className="mx-auto max-w-md text-center">
      <h1 className="font-display text-2xl text-ink">This path isn't on the map.</h1>
      <p className="mt-2 text-ink-muted">The page you're looking for doesn't exist.</p>
      <p className="mt-4">
        <Link to="/" className="font-medium text-brand underline underline-offset-4">
          Plan a new trip
        </Link>
      </p>
    </Card>
  );
}
