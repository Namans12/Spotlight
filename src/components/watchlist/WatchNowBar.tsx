import { ScrollStrip } from '@/components/ui/scroll-strip';
import { Clock, Filter, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  EMPTY_FILTERS,
  hasActiveFilters,
  type RuntimeBandSpec,
  type WatchNowFilters,
} from '@/lib/watchNow';

interface WatchNowBarProps {
  filters: WatchNowFilters;
  onChange: (next: WatchNowFilters) => void;
  /** Only the platforms this list actually has something on — see
   * availablePlatforms. A chip that empties the page is worse than no chip. */
  platforms: string[];
  /** Likewise: only bands that would match something. */
  runtimeBands: RuntimeBandSpec[];
  /** Shown after the controls: "6 of 23". */
  shownCount: number;
  totalCount: number;
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex min-h-10 shrink-0 items-center rounded-full border px-3 text-xs sm:min-h-chip font-medium transition-colors',
        active
          ? 'border-accent bg-accent text-accent-foreground'
          : 'border-border text-muted-foreground hover:border-accent/40 hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

/**
 * "What can I watch right now" — the control that turns a saved list into a
 * decision.
 *
 * A watchlist answers "what did I mean to watch". The question someone
 * actually has is narrower: *I have forty minutes and I have Netflix.* Both
 * halves of that come from data the page already loaded — the providers batch
 * fetched for the poster cards, which now carries runtime too.
 *
 * Unknown availability remains selectable even when no provider data exists.
 */
export function WatchNowBar({
  filters,
  onChange,
  platforms,
  runtimeBands,
  shownCount,
  totalCount,
}: WatchNowBarProps) {
  const active = hasActiveFilters(filters);


  const togglePlatform = (name: string) =>
    onChange({
      ...filters,
      platforms: filters.platforms.includes(name)
        ? filters.platforms.filter((p) => p !== name)
        : [...filters.platforms, name],
    });

  return (
    <div className="mb-4 space-y-2">
      <div className="flex items-center gap-2">
        <Filter size={14} className="shrink-0 text-accent" />
        <span className="text-xs font-semibold text-foreground">What can I watch right now?</span>
        {active && (
          <>
            <span className="text-xs text-muted-foreground">
              {shownCount} of {totalCount}
            </span>
            <button
              type="button"
              onClick={() => onChange(EMPTY_FILTERS)}
              className="-my-3 ml-auto inline-flex min-h-10 shrink-0 items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <X size={16} /> Clear
            </button>
          </>
        )}
      </div>

      <p className="text-xs text-muted-foreground">Offers in India: JustWatch via TMDB; availability may change.</p>
      {(filters.platforms.length > 0 || (filters.availabilityTypes?.length ?? 0) > 0) && (
        <p className="text-xs text-muted-foreground">Unknown availability appears only when selected without a service filter.</p>
      )}
      {/* One swipeable line on a phone, where wrapping took five rows and pushed
          the list itself below the fold. */}
      <ScrollStrip className="flex gap-1.5 -mx-4 px-4 py-0.5 *:shrink-0 sm:mx-0 sm:flex-wrap sm:px-0">
        {/* Films vs series first: it is the coarsest cut and the one people
            reach for most ("I want a film tonight, not three more episodes"). */}
        <Chip active={filters.mediaType === 'movie'} onClick={() => onChange({ ...filters, mediaType: filters.mediaType === 'movie' ? null : 'movie' })}>
          Movies
        </Chip>
        <Chip active={filters.mediaType === 'tv'} onClick={() => onChange({ ...filters, mediaType: filters.mediaType === 'tv' ? null : 'tv' })}>
          Shows
        </Chip>

        {runtimeBands.map((band) => (
          <Chip
            key={band.id}
            active={filters.runtime === band.id}
            onClick={() => onChange({ ...filters, runtime: filters.runtime === band.id ? null : band.id })}
          >
            <span className="inline-flex items-center gap-1">
              <Clock size={14} className="shrink-0" />
              {band.label}
            </span>
          </Chip>
        ))}

        {([['subscription', 'Subscription'], ['free', 'Free'], ['ads', 'With ads'], ['rent', 'Rent'], ['buy', 'Buy'], ['unknown', 'Availability unknown']] as const).map(([type, label]) => (
          <Chip key={type} active={(filters.availabilityTypes ?? []).includes(type)} onClick={() => onChange({
            ...filters,
            availabilityTypes: (filters.availabilityTypes ?? []).includes(type)
              ? (filters.availabilityTypes ?? []).filter(value => value !== type)
              : [...(filters.availabilityTypes ?? []), type],
          })}>{label}</Chip>
        ))}

        {platforms.map((name) => (
          <Chip key={name} active={filters.platforms.includes(name)} onClick={() => togglePlatform(name)}>
            {name}
          </Chip>
        ))}
      </ScrollStrip>
    </div>
  );
}
