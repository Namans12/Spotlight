import { Link } from 'react-router-dom';
import { Tv } from 'lucide-react';
import { ScrollStrip } from '@/components/ui/scroll-strip';
import { PosterCard } from '@/components/release/PosterCard';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { showToReleaseItem } from '@/lib/upcomingShows';
import { toMovie } from '@/types/digest';
import { shortOrdinalDate } from '@/lib/utils';
import type { CalendarEntryDTO } from '../../../shared/types/calendar';

/** Series and seasons starting in the selected window. The digest only confirmed India
 *  streaming dates, which TMDB rarely has for shows. */
export function NewShowsStrip({ shows }: { shows: CalendarEntryDTO[] }) {
  const wl = useWatchlistContext();
  if (shows.length === 0) return null;
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Tv size={20} className="shrink-0 text-accent" aria-hidden />
        <h2 className="font-display text-base font-bold text-foreground">New shows & seasons</h2>
        <span className="text-xs text-muted-foreground">Worldwide air dates; India availability not confirmed</span>
        <Link to="/calendar?kind=global_premiere" className="ml-auto text-xs font-semibold text-accent hover:underline">See all</Link>
      </div>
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
              reason={`${show.seasonPremiere ? `Season ${show.seasonPremiere.season}` : 'New series'}, first airs ${shortOrdinalDate(show.releaseDate)}`}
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
