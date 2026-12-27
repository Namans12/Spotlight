import { Link } from 'react-router-dom';
import { Clapperboard } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center py-20 text-center">
      <Clapperboard size={40} strokeWidth={1.5} className="mb-4 text-accent" aria-hidden />
      <h1 className="font-display text-2xl font-bold">Page not found</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        That link may be old or mistyped. Search for the title, or start from this week&rsquo;s releases.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link to="/search" className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground hover:brightness-110">
          Search titles
        </Link>
        <Link to="/" className="rounded-lg bg-secondary px-4 py-2.5 text-sm font-semibold text-secondary-foreground hover:bg-card-hover">
          See new releases
        </Link>
      </div>
    </div>
  );
}
