import { Link } from 'react-router-dom';
import { Tv } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { ScrollStrip } from '@/components/ui/scroll-strip';
import { PosterCard } from '@/components/release/PosterCard';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { showToReleaseItem } from '@/lib/upcomingShows';
import { toMovie } from '@/types/digest';
import { SectionHeading } from '@/components/ui/section-heading';
import { formatDayMonth } from '@/lib/utils';
import type { CalendarEntryDTO } from '../../../shared/types/calendar';

/** Series and seasons starting in the selected window. The digest only confirmed India
 *  streaming dates, which TMDB rarely has for shows. */
export function NewShowsStrip({ shows }: { shows: CalendarEntryDTO[] }) {
  const wl = useWatchlistContext();
  if (shows.length === 0) return null;
  return (
    <section>
      <SectionHeading
        icon={<Tv size={20} />}
        title="New shows & seasons"
        count={shows.length}
        note="First air dates worldwide"
        action={<Link to="/calendar?kind=global_premiere" className="shrink-0 text-xs font-semibold text-accent hover:underline">See all</Link>}
      />
      <ScrollStrip arrows label="New shows and seasons" className="flex gap-3 pb-2 -mx-1 px-1 pt-1">
        {shows.map((show) => {
          const item = showToReleaseItem(show);
          // A season's date is not the show's own release date, so it is not saved as one.
          const movie = { ...toMovie(item), ...(show.seasonPremiere && { releaseDate: '' }) };
          return (
            <PosterCard
              key={item.id}
              item={item}
              linkTo={`/title/tv/${item.id}`}
              className="w-[140px] flex-shrink-0 sm:w-[150px]"
              meta={`${show.seasonPremiere ? `Season ${show.seasonPremiere.season}` : 'New show'} · ${formatDayMonth(show.releaseDate)}`}
              onAddToWatchlist={() => wl.addToWatchlist(movie)}
              onAddToWatchLater={() => wl.addToWatchLater(movie)}
              onToggleWatched={() => wl.toggleWatched(movie)}
              watched={wl.isWatched('tv', item.id)}
            />
          );
        })}
      </ScrollStrip>
    </section>
  );
}

/** Keeps the strip's place while it loads, so the page below does not jump. */
export function NewShowsSkeleton() {
  return (
    <div role="status" aria-label="Loading new shows">
      <Skeleton className="mb-4 h-5 w-48" />
      <div className="flex gap-3 overflow-hidden pt-1 pb-2">
        {Array.from({ length: 8 }, (_, i) => (
          // The poster, then the title, two lines of facts and the buttons.
          <div key={i} className="w-[140px] shrink-0 pb-32 sm:w-[150px]">
            <Skeleton className="aspect-[2/3] rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}
