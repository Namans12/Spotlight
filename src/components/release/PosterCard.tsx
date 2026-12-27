import { Link } from 'react-router-dom';
import type { ReleaseItem } from '@/types/digest';
import { ActionButton, type SaveHandler } from '@/components/watchlist/ActionButton';
import { RatingBadges } from '@/components/release/RatingBadges';
import { hasAnyScore, type TitleRating } from '@/lib/ratings';
import { WatchedToggle, WatchedBadge } from '@/components/watchlist/WatchedToggle';
import { ImageOff, Star, Plus, Clock, ThumbsDown } from 'lucide-react';
import { ReleaseEvidence } from './ReleaseEvidence';
import { tmdbPosterFluid } from '@/lib/tmdbImage';
import { FallbackImage } from '@/components/ui/fallback-image';

interface PosterCardProps {
  item: ReleaseItem;
  linkTo?: string;
  onAddToWatchlist?: SaveHandler;
  onAddToWatchLater?: SaveHandler;
  className?: string;
  /** IMDb/RT scores when the cache has them; falls back to the TMDB score. */
  rating?: TitleRating | null;
  /** TV only, from the seasons cache; null while loading or unknown. */
  seasons?: number | null;
  /** Live-fetched platform names ("Netflix", "HBO"), when the item itself
   * doesn't already carry them (release-calendar items do; search/browse/
   * watchlist items don't). Falls back to `item.providers` when omitted. */
  providers?: string[];
  /** One-line, user-facing explanation shown under the title — used by
   * Can Watch cards ("a running thread of jokes calls back to..."). */
  reason?: string | null;
  /** Thumbs-down, owner-only. Present only on relation cards. */
  onSuppress?: () => void;
  /** "Seen it", from anywhere — the title need not be saved first. Omit on
   * surfaces where the control would be meaningless. */
  onToggleWatched?: () => void;
  watched?: boolean;
}

/** Poster-forward vertical tile for grid contexts (Home, Calendar, Browse,
 * Search) — as opposed to ReleaseCard's horizontal row, used in list contexts
 * (My List) where a drag handle and dense rows make more sense. */
export function PosterCard({
  item,
  linkTo,
  onAddToWatchlist,
  onAddToWatchLater,
  className = '',
  rating,
  seasons,
  providers,
  reason,
  onSuppress,
  onToggleWatched,
  watched = false,
}: PosterCardProps) {
  const year = item.releaseDate?.slice(0, 4);
  const hasActions = onAddToWatchlist || onAddToWatchLater || onToggleWatched;
  const provider = (providers ?? item.providers)?.[0];
  // This card renders both fixed-width (PosterRow, 130-150px) and fluid-grid
  // (ReleaseGrid, 3-7 responsive columns) — sizes covers both rather than
  // picking one true width.
  const posterImg = tmdbPosterFluid(item.posterUrl);

  // The title is the link and stretches over the card; the controls sit above
  // it. Wrapping the whole card in the <a> put buttons inside a link, which is
  // invalid and made screen readers announce every label as one link name.
  return (
    // flex-col + h-full so a card with no provider/reason line doesn't leave
    // its action row sitting higher than a neighbour's in the same grid row —
    // both PosterRow and ReleaseGrid stretch every card to the row's tallest,
    // and mt-auto below pins the actions to that shared bottom edge instead
    // of wherever the optional text above happens to end.
    <div className={`group @container relative flex flex-col h-full rounded-xl ${className}`}>
      <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-secondary">
        <FallbackImage
            image={posterImg}
            sizes="(min-width: 1280px) 180px, (min-width: 640px) 150px, 130px"
            loading="lazy"
            className={`w-full h-full object-cover transition-all duration-300 group-hover:scale-105 ${
              watched ? 'opacity-50 saturate-50' : ''
            }`}
            fallback={
          <div className="no-poster-stripes w-full h-full rounded-xl border border-dashed border-muted-foreground/40 flex flex-col items-center justify-center gap-1.5 text-muted-foreground px-2">
            <ImageOff size={40} strokeWidth={1.5} className="shrink-0" />
            <span className="text-[10px] text-center leading-tight">No poster available</span>
          </div>
            }
          />

        {onSuppress && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSuppress();
            }}
            aria-label="Not interested in this suggestion"
            className="absolute top-2 left-2 z-10 inline-flex items-center justify-center size-8 rounded-md bg-background/70 text-muted-foreground backdrop-blur-sm hover:bg-background/90 hover:text-foreground transition-all"
          >
            <ThumbsDown size={16} />
          </button>
        )}

        {hasAnyScore(rating) ? (
          <div className="absolute top-2 right-2">
            <RatingBadges rating={rating} className="rounded-md bg-background/80 px-1 py-0.5 backdrop-blur-sm" />
          </div>
        ) : (
          item.rating != null &&
          item.rating > 0 && (
            <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-background/80 text-[10px] font-semibold text-gold inline-flex items-center gap-0.5 leading-none backdrop-blur-sm">
              <Star size={12} fill="currentColor" /> {item.rating.toFixed(1)}
            </div>
          )
        )}

        {watched && <WatchedBadge />}
      </div>

      {/* The hard height + overflow-hidden live on this plain block wrapper,
          separate from the line-clamp element inside it — combining a fixed
          height with -webkit-line-clamp on the same node is unreliable on
          WebKit/Safari (the -webkit-box display it requires doesn't always
          respect a height set alongside it, letting a 3rd line paint straight
          through into the metadata row below). Splitting them means the
          overflow clip holds regardless of whether line-clamp itself
          renders correctly on a given engine. */}
      <div className="mt-2 h-9 overflow-hidden">
        <h4 className="text-[13px] font-medium text-foreground line-clamp-2 leading-tight break-words">
          {linkTo ? (
            <Link to={linkTo} className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring">
              {item.title}
            </Link>
          ) : item.title}
        </h4>
      </div>
      <div className="flex items-center gap-1.5 mt-0.5 leading-none">
        {year && <span className="text-[11px] text-muted-foreground">{year}</span>}
        <span className="text-[10px] uppercase font-semibold text-muted-foreground">
          {item.mediaType === 'tv' ? 'TV' : 'Film'}
        </span>
        {item.mediaType === 'tv' && seasons != null && (
          <span className="text-[11px] text-muted-foreground truncate">
            {seasons} {seasons === 1 ? 'Season' : 'Seasons'}
          </span>
        )}
        {/* The 44px target overflows a box the size of its icon, so it takes no
            height and no more width than it shows. */}
        {item.evidence && (
          <span className="ml-auto flex h-0 w-4 shrink-0 items-center justify-center">
            <ReleaseEvidence title={item.title} evidence={item.evidence} providers={item.providers ?? []} />
          </span>
        )}
      </div>
      {/* Its own line, always — folded into the row above it used to wrap in
          only when the combined text happened to overflow, so one card in a
          row would grow a second line while its neighbours didn't. */}
      {provider && <p className="mt-1 text-[11px] text-accent font-medium truncate">{provider}</p>}

      {reason && <p className="mt-1 text-[11px] text-muted-foreground leading-snug line-clamp-2">{reason}</p>}

      {/* Always rendered, never hover-gated: as a hover overlay these were
          completely unreachable on touch devices and undiscoverable on desktop,
          which read as "there's no way to add anything". */}
      {hasActions && (
        <div className="relative z-10 flex items-center gap-1.5 pt-2 mt-auto">
          {onAddToWatchlist && (
            <ActionButton
              onClick={onAddToWatchlist}
              icon={<Plus size={16} />}
              label="Add"
              ariaLabel="Add to Watchlist"
              labelClassName="hidden @[8.5rem]:inline"
              className="flex-1 @[8.5rem]:flex-[1.6] min-w-0 h-9 inline-flex items-center justify-center gap-1 rounded-lg bg-accent text-accent-foreground text-[11px] font-semibold leading-none hover:brightness-110"
              successClassName="flex-1 @[8.5rem]:flex-[1.6] min-w-0 h-9 inline-flex items-center justify-center gap-1 rounded-lg bg-watched/20 text-watched text-[11px] font-semibold leading-none"
            />
          )}
          {onAddToWatchLater && (
            <ActionButton
              onClick={onAddToWatchLater}
              icon={<Clock size={16} />}
              label=""
              ariaLabel="Add to Watch Later"
              className="flex-1 min-w-0 h-9 inline-flex items-center justify-center rounded-lg bg-secondary text-secondary-foreground hover:bg-card-hover"
              successClassName="flex-1 min-w-0 h-9 inline-flex items-center justify-center rounded-lg bg-watched/20 text-watched"
            />
          )}
          {onToggleWatched && <WatchedToggle watched={watched} onToggle={onToggleWatched} />}
        </div>
      )}
    </div>
  );
}
