import { type ReleaseItem, toMovie } from "@/types/digest";
import { PosterCard } from "./PosterCard";
import type { RatingLookup } from "@/hooks/useRatings";
import { useWatchlistContext } from "@/contexts/watchlist-context";
import { mediaLabel } from "@/lib/format";
import { formatDayMonth } from "@/lib/utils";

interface ReleaseGridProps {
  items: ReleaseItem[];
  linkBase?: string; // e.g. "/title" -> links to `${linkBase}/${mediaType}/${id}`
  // Passed down from the page rather than fetched here: a page can render
  // many grids (one per provider group), and calling useRatings per grid
  // turns one page load into 10-20 separate ratings requests instead of one.
  ratingFor: RatingLookup;
  /** Size the grid to its item count so short groups can share a line. */
  packed?: boolean;
}

export function ReleaseGrid({ items, linkBase, ratingFor, packed = false }: ReleaseGridProps) {
  const wl = useWatchlistContext();

  return (
    <div
      className={packed ? 'poster-group' : 'poster-flow'}
      style={packed ? ({ '--n': items.length } as React.CSSProperties) : undefined}
    >
      {items.map((item) => (
        <PosterCard
          key={`${item.mediaType}-${item.id}-${item.releaseDate}-${item.title}`}
          item={item}
          rating={ratingFor(item.mediaType, item.id)}
          // A packed group is one week's releases, so the day says more than the
          // year. Anywhere else the year is the part that matters.
          meta={packed ? [mediaLabel(item.mediaType), formatDayMonth(item.releaseDate)].filter(Boolean).join(' · ') : undefined}
          linkTo={linkBase ? `${linkBase}/${item.mediaType}/${item.id}` : undefined}
          // The home digest previously rendered no add controls at all, so the
          // main page offered no way to save anything.
          onAddToWatchlist={() => wl.addToWatchlist(toMovie(item))}
          onAddToWatchLater={() => wl.addToWatchLater(toMovie(item))}
          onToggleWatched={() => wl.toggleWatched(toMovie(item))}
          watched={wl.isWatched(item.mediaType, item.id)}
        />
      ))}
    </div>
  );
}
