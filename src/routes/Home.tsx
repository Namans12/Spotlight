import { useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { fetchCalendarMonth, fetchDigest } from '@/lib/api';
import { fromDigestDTO } from '@/types/digest';
import { SECTION_ORDER, allProviders, isListed, matchesFilters } from '@/lib/digest';
import { FiltersBar, type SectionFilter } from '@/components/release/FiltersBar';
import { PosterGridSkeleton } from '@/components/release/PosterGridSkeleton';
import { LoadError } from '@/components/system/LoadError';
import { NewShowsSkeleton, NewShowsStrip } from '@/components/release/NewShowsStrip';
import { SectionBlock } from '@/components/release/SectionBlock';
import { Toolbar } from '@/components/layout/Toolbar';
import { Segmented } from '@/components/ui/segmented';
import { useMediaScope } from '@/hooks/useMediaScope';
import { useRatings } from '@/hooks/useRatings';
import { monthsBetween, showsInWindow } from '@/lib/upcomingShows';
import { formatDayMonth, formatDayMonthYear } from '@/lib/utils';
import { PlayCircle, CalendarClock } from 'lucide-react';

type WindowKey = 'out_now' | 'coming_up';

const WINDOW_OPTIONS: { id: WindowKey; label: string; icon: React.ReactNode }[] = [
  { id: 'out_now', label: 'Out Now', icon: <PlayCircle size={16} /> },
  { id: 'coming_up', label: 'Coming Up', icon: <CalendarClock size={16} /> },
];

export default function Home() {
  const [params, setParams] = useSearchParams();
  const [mediaType] = useMediaScope();
  const [showUnlisted, setShowUnlisted] = useState(false);

  const windowKey: WindowKey = params.get('window') === 'coming_up' ? 'coming_up' : 'out_now';
  const section: SectionFilter = SECTION_ORDER.find((s) => s === params.get('section')) ?? 'all';
  // Comma-joined in the URL so a deep link can carry more than one platform
  // (e.g. ?platform=Netflix,Hulu) the same way the Calendar language filter does.
  const selectedPlatforms = useMemo(() => {
    const raw = params.get('platform');
    return raw ? raw.split(',').filter(Boolean) : [];
  }, [params]);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['digest', 'current'],
    queryFn: fetchDigest,
    staleTime: 10 * 60_000,
  });

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value === 'all' || value === '') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  }

  function updatePlatforms(next: string[]) {
    const updated = new URLSearchParams(params);
    if (next.length === 0) updated.delete('platform');
    else updated.set('platform', next.join(','));
    setParams(updated, { replace: true });
  }

  const win = data?.[windowKey];

  // Every DTO in the current window, mapped exactly once per fetch.
  //
  // This used to run as four separate full traversals on *every* render — one
  // for the ratings batch, one for the platform list (over both windows), one
  // for the empty-state check, and one more inside the section map below — so
  // each filter click or URL change re-mapped ~80 items four times over before
  // React even began diffing.
  const sectionItems = useMemo(() => {
    if (!win) return null;
    const bySection = new Map<string, ReturnType<typeof fromDigestDTO>[]>();
    for (const [key, dtos] of Object.entries(win.sections)) {
      bySection.set(key, dtos.map(fromDigestDTO).filter((item) => showUnlisted || isListed(item)));
    }
    return bySection;
  }, [win, showUnlisted]);

  // One batch ratings request for the whole window, not one per provider
  // group — see useRatings' own comment. Every section/provider grid below
  // shares this single lookup instead of each fetching its own subset.
  const allWindowItems = useMemo(
    () => (sectionItems ? [...sectionItems.values()].flat() : []),
    [sectionItems],
  );
  const ratingFor = useRatings(allWindowItems);

  // Shares the calendar page's cache. The section and platform filters describe
  // India streaming listings, which these are not, so either one hides the strip.
  const showStrip = mediaType !== 'movie' && section === 'all' && selectedPlatforms.length === 0;
  const calendarMonths = useQueries({
    queries: (win && showStrip ? monthsBetween(win.start, win.end) : []).map((month) => ({
      queryKey: ['calendar', month],
      queryFn: () => fetchCalendarMonth(month),
      staleTime: 30 * 60_000,
    })),
  });
  const newShows = win && showStrip
    ? showsInWindow(calendarMonths.flatMap((query) => query.data?.entries ?? []), win.start, win.end)
    : [];
  const showsLoading = calendarMonths.some((query) => query.isLoading);
  const showsFailed = calendarMonths.filter((query) => query.isError);
  const filtering = section !== 'all' || selectedPlatforms.length > 0 || mediaType !== 'all';

  // Stable identity so SectionBlock's props don't change on unrelated renders.
  const filters = useMemo(
    () => ({ mediaType, platform: selectedPlatforms }),
    [mediaType, selectedPlatforms],
  );

  // Spans both windows, so it depends on `data` rather than the selected
  // window — the platform dropdown shouldn't gain and lose options as you
  // toggle Out Now / Coming Up.
  const platforms = useMemo(
    () =>
      data
        ? allProviders([
            ...Object.values(data.out_now.sections).flat().map(fromDigestDTO),
            ...Object.values(data.coming_up.sections).flat().map(fromDigestDTO),
          ])
        : [],
    [data],
  );

  const visibleSections = useMemo(
    () => (section === 'all' ? SECTION_ORDER : SECTION_ORDER.filter((s) => s === section)),
    [section],
  );

  const anyResults = useMemo(
    () =>
      !!sectionItems &&
      visibleSections.some((s) =>
        (sectionItems.get(s) ?? []).some((item) => matchesFilters(item, filters)),
      ),
    [sectionItems, visibleSections, filters],
  );

  const unlisted = useMemo(
    () => (win ? visibleSections.flatMap((s) => win.sections[s] ?? []).map(fromDigestDTO)
      .filter((item) => !isListed(item) && matchesFilters(item, filters)).length : 0),
    [win, visibleSections, filters],
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 rounded-2xl bg-gradient-to-br from-accent/10 to-transparent p-4 sm:p-7">
        <div className="space-y-2"><p className="text-xs uppercase tracking-widest text-accent">Your next watch starts here</p>
        <h1 className="font-display text-2xl sm:text-3xl font-bold">Fresh releases. Great nights.</h1>
        <p className="text-sm text-muted-foreground">Explore this week, or find something that fits your mood.</p></div>
        <Link to="/tonight" className="rounded-xl bg-accent px-5 py-3 text-sm font-semibold text-accent-foreground transition-all hover:brightness-110">Find my next watch</Link>
      </header>
      {/* Filters stay mounted through loading and error states, so the strip
          under the topbar never appears and disappears between fetches. */}
      <Toolbar>
        <FiltersBar
          section={section}
          onSectionChange={(s) => updateParam('section', s)}
          platform={selectedPlatforms}
          onPlatformChange={updatePlatforms}
          platforms={platforms}
          leading={
            <Segmented
              options={WINDOW_OPTIONS}
              value={windowKey}
              onChange={(w) => updateParam('window', w === 'out_now' ? '' : w)}
              aria-label="Release window"
            />
          }
        />
      </Toolbar>

      {isLoading && (
        <PosterGridSkeleton />
      )}

      {(error || (!isLoading && !data)) && (
        <LoadError
          message="Could not load this week’s releases. Check your connection and try again."
          onRetry={refetch}
          retrying={isFetching}
        />
      )}

      {data && win && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <span className="tabular-nums">
              {formatDayMonthYear(win.start) && formatDayMonthYear(win.end)
                ? `${formatDayMonth(win.start)} to ${formatDayMonthYear(win.end)}`
                : 'Release window dates unavailable'}
            </span>
          </div>

          <div className="space-y-8">
            {showsLoading ? <NewShowsSkeleton /> : <NewShowsStrip shows={newShows} />}
            {visibleSections.map((s) => (
              <SectionBlock
                key={s}
                section={s}
                items={sectionItems?.get(s) ?? []}
                filters={filters}
                linkBase="/title"
                ratingFor={ratingFor}
              />
            ))}
            {!anyResults && !showsLoading && newShows.length === 0 && (
              showsFailed.length > 0 ? (
                <LoadError
                  message="Could not load the new shows. Check your connection and try again."
                  onRetry={() => showsFailed.forEach((query) => void query.refetch())}
                  retrying={showsFailed.some((query) => query.isFetching)}
                />
              ) : (
                <p className="py-16 text-center text-sm text-muted-foreground">
                  {filtering ? 'Nothing matches these filters.' : 'Nothing found for this window yet.'}
                </p>
              )
            )}
            {unlisted > 0 && (
              <button
                type="button"
                onClick={() => setShowUnlisted((open) => !open)}
                aria-expanded={showUnlisted}
                className="h-control rounded-lg bg-secondary px-3 text-xs font-semibold text-secondary-foreground hover:bg-card-hover"
              >
                {showUnlisted ? 'Hide' : 'Show'} {unlisted} with no platform announced
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
