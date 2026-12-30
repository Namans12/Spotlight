import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams, Link } from 'react-router-dom';
import { fetchCalendarMonth } from '@/lib/api';
import { RowListSkeleton } from '@/components/release/PosterGridSkeleton';
import { FallbackImage } from '@/components/ui/fallback-image';
import { ScrollStrip } from '@/components/ui/scroll-strip';
import { LoadError } from '@/components/system/LoadError';
import { Toolbar } from '@/components/layout/Toolbar';
import { DetailsPopover } from '@/components/release/DetailsPopover';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { formatDayMonth } from '@/lib/utils';
import { MetaLine } from '@/components/ui/meta-line';
import { SectionHeading } from '@/components/ui/section-heading';
import { isStringArray, useStoredState } from '@/hooks/useStoredState';
import { isIndianLanguage } from '@/lib/genres';
import { Segmented } from '@/components/ui/segmented';
import { FilterSelect } from '@/components/ui/filter-select';
import { useMediaScope } from '@/hooks/useMediaScope';
import { useSeasons, type SeasonsLookup } from '@/hooks/useSeasons';
import { languageName, compareByLanguageName } from '@/lib/languages';
import { evidenceDate, providerDetails } from '@/components/release/evidence-format';
import { tmdbPoster } from '@/lib/tmdbImage';
import { fetchProvidersBatch, providerKey } from '@/lib/providers';
import type { CalendarEntryDTO, CalendarKind } from '../../shared/types/calendar';
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Tv,
  Clapperboard,
  Star,
  Popcorn,
  MonitorPlay,
  Globe, CircleHelp } from 'lucide-react';

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Local calendar date, to compare with a row's YYYY-MM-DD. */
function today(): string {
  const now = new Date();
  return `${currentMonth()}-${String(now.getDate()).padStart(2, '0')}`;
}

function httpsSource(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function weekday(dateStr: string): string {
  return new Date(`${dateStr}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short' });
}

/** What came out this recently still counts as news, so it is not folded away. */
const RECENT_DAYS = 7;

function daysBefore(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

const FOLD_BUTTON = 'h-10 rounded-lg bg-secondary px-3 text-xs font-semibold text-secondary-foreground hover:bg-card-hover sm:h-control';

type KindFilter = 'all' | CalendarKind;

const SECTIONS: { kind: CalendarKind; label: string; icon: React.ReactNode }[] = [
  { kind: 'theatrical', label: 'In cinemas', icon: <Popcorn size={20} /> },
  { kind: 'streaming', label: 'Streaming', icon: <MonitorPlay size={20} /> },
  { kind: 'tv_network', label: 'On TV', icon: <Tv size={20} /> },
  { kind: 'global_premiere', label: 'New shows & seasons', icon: <Tv size={20} /> },
];

/** Tabs, not filter chips: theatrical and OTT are two different questions
 * ("what's in cinemas" vs "what lands on my subscriptions"), so each gets its
 * own view rather than a toggle on one list. */
const TABS: { id: KindFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'theatrical', label: 'In cinemas' },
  { id: 'streaming', label: 'Streaming' },
  { id: 'tv_network', label: 'On TV' },
  { id: 'global_premiere', label: 'New shows & seasons' },
];

/**
 * Whether a date is known to apply in India. Foreign films taken from a list of
 * American releases carry the American date, which is often not the Indian one,
 * so they are kept apart from what is opening here.
 */
function isConfirmedHere(entry: CalendarEntryDTO): boolean {
  if (entry.kind === 'unknown') return false;
  return !((entry.kind === 'theatrical' || entry.kind === 'streaming') && entry.evidenceStatus === 'unverified' && !isIndianLanguage(entry.language ?? ''));
}

/** Where to find it, said only as strongly as the source allows. */
function placeText(entry: CalendarEntryDTO): string {
  if (entry.platforms?.length) return entry.platforms.join(', ');
  if (entry.platform) return entry.platform;
  if (entry.listedIn?.length && entry.seasonPremiere) return `Earlier seasons on ${entry.listedIn.join(', ')}`;
  return entry.networks?.join(', ') ?? '';
}

function EntryRow({ entry, seasons }: { entry: CalendarEntryDTO; seasons: number | null }) {
  const [checkAvailability, setCheckAvailability] = useState(false);
  const query = useQuery({
    queryKey: ['calendar-current-availability', entry.mediaType, entry.tmdbId],
    queryFn: () => fetchProvidersBatch([{ mediaType: entry.mediaType!, id: entry.tmdbId! }]),
    enabled: checkAvailability && entry.mediaType === 'tv' && entry.tmdbId != null,
    staleTime: 0, retry: false,
  });
  const poster = tmdbPoster(entry.posterUrl, 40);
  // For a cinema release this is the distributor, which says less than the cast.
  const place = entry.kind === 'theatrical' && entry.cast?.length ? '' : placeText(entry);
  const facts = [
    entry.seasonPremiere ? `Season ${entry.seasonPremiere.season}` : entry.mediaType === 'tv' && seasons != null && `${seasons} ${seasons === 1 ? 'season' : 'seasons'}`,
    entry.language && languageName(entry.language),
    entry.originRegion && entry.originReleaseDate && `${entry.originRegion} ${formatDayMonth(entry.originReleaseDate)}`,
    (entry.dateConflict || entry.kind === 'unknown') && 'Date not confirmed',
  ];
  const offers = entry.tmdbId && entry.mediaType ? query.data?.availability?.[providerKey(entry.mediaType, entry.tmdbId)] : undefined;
  const offerNames = [...new Set((offers ?? []).map(offer => offer.provider))];
  const offerTypes: Record<string, string[]> = {};
  for (const offer of offers ?? []) offerTypes[offer.provider] = [...new Set([...(offerTypes[offer.provider] ?? []), offer.type])];

  return (
    <div className="relative flex items-start gap-3 rounded-xl border border-border bg-card p-2 pr-1 transition-colors duration-200 hover:border-accent/30 hover:bg-card-hover">
      <FallbackImage
        image={poster}
        loading="lazy"
        className="h-[60px] w-10 shrink-0 rounded-lg bg-secondary object-cover"
        fallback={
          <div className="no-poster-stripes grid h-[60px] w-10 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground">
            {entry.kind === 'theatrical' ? <Popcorn size={20} /> : entry.mediaType === 'tv' ? <Tv size={20} /> : <Film size={20} />}
          </div>
        }
      />
      <div className="min-w-0 flex-1 py-0.5">
        <p className="line-clamp-2 text-sm font-medium leading-5 text-foreground">
          {entry.tmdbId && entry.mediaType ? (
            // Stretched over the card, so all of it opens the title except the details button.
            <Link
              to={`/title/${entry.mediaType}/${entry.tmdbId}`}
              className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring"
            >
              {entry.title}
            </Link>
          ) : entry.title}
        </p>
        <MetaLine parts={facts} className="truncate" />
        {place
          ? <p className={`truncate text-[11px] leading-4 ${entry.kind === 'theatrical' ? 'text-muted-foreground' : 'text-accent'}`}>{place}</p>
          : Boolean(entry.cast?.length) && <p className="truncate text-[11px] leading-4 text-muted-foreground">{entry.cast!.join(', ')}</p>}
      </div>
      {entry.rating != null && entry.rating > 0 && (
        <span className="inline-flex h-6 shrink-0 items-center gap-0.5 text-xs font-semibold text-gold">
          <Star size={12} fill="currentColor" /> {entry.rating.toFixed(1)}
        </span>
      )}
      <DetailsPopover label={`Release details for ${entry.title}`}>
        <p>{entry.seasonPremiere ? `${entry.seasonPremiere.coverage} · Local date and availability unknown` : entry.kind === 'unknown' ? 'Release type unknown' : entry.kind === 'theatrical' ? 'Theatrical' : entry.kind === 'streaming' ? providerDetails(entry.platforms ?? [], entry.availabilityTypes) : 'TV premiere'}</p>
        {Boolean(entry.networks?.length) && <p>Original network: {entry.networks!.join(', ')}</p>}
        {Boolean(entry.listedIn?.length) && <p>Listed in India on {entry.listedIn!.join(', ')} (JustWatch via TMDB). This may not cover the new episodes.</p>}
        {Boolean(entry.cast?.length) && <p>With {entry.cast!.join(', ')}</p>}
        {entry.originRegion && entry.originReleaseDate && <p>Opens in India on {formatDayMonth(entry.releaseDate)}. The {entry.originRegion} date is {formatDayMonth(entry.originReleaseDate)}.</p>}
        <p>Source: {entry.source || 'unknown'} · Region: {entry.region || 'unknown'} · {evidenceDate(entry.observedAt)}</p>
        {entry.additionalSources?.map((item, index) => {
          const url = httpsSource(item.sourceUrl);
          return <p key={`${item.source ?? ''}:${item.sourceUrl ?? ''}:${index}`}>Additional source: {url ? <a className="underline" href={url} target="_blank" rel="noopener noreferrer">{item.source || 'source'}</a> : item.source || 'unknown'} · {evidenceDate(item.observedAt)}</p>;
        })}
        {(entry.reviewFreshness === 'stale' || entry.reviewFreshness === 'unknown') && <p>{entry.reviewFreshness === 'stale' ? 'Source review may be stale; check the linked source.' : 'Source review age is unknown; check the linked source.'}</p>}
        {entry.seasonPremiere && <p>{evidenceDate(entry.seasonPremiere.checkedAt)}: <a className="underline" href={entry.seasonPremiere.sourceUrl} target="_blank" rel="noopener noreferrer">{entry.seasonPremiere.source}</a></p>}
        {entry.dateCorroboration && <p>{entry.dateCorroboration.message} <a className="underline" href={entry.dateCorroboration.sourceUrl} target="_blank" rel="noopener noreferrer">{entry.dateCorroboration.source}</a> · {evidenceDate(entry.dateCorroboration.checkedAt)}</p>}
        {entry.additionalCorroborations?.map((review, index) => {
          const url = httpsSource(review.sourceUrl);
          return <p key={`${review.sourceUrl}:${review.checkedAt}:${index}`}>{review.message} {url ? <a className="underline" href={url} target="_blank" rel="noopener noreferrer">{review.source}</a> : review.source} · {evidenceDate(review.checkedAt)}</p>;
        })}
        {entry.dateConflict && <p>{entry.dateConflict.message} <a className="underline" href={entry.dateConflict.sourceUrl} target="_blank" rel="noopener noreferrer">{entry.dateConflict.source}</a> · {evidenceDate(entry.dateConflict.checkedAt)}</p>}
        {entry.mediaType === 'tv' && entry.tmdbId != null && <div>
          <button type="button" className="underline" onClick={() => { if (checkAvailability) void query.refetch(); else setCheckAvailability(true); }}>
            {checkAvailability ? 'Check India availability again' : 'Check current India availability'}
          </button>
          {checkAvailability && <p role="status" className="mt-1">
            {query.isFetching ? 'Checking current listings…' : query.isError || offers === undefined ? 'Could not check listings; availability is unknown.' :
              offers.length ? `Currently reported in India: ${providerDetails(offerNames, offerTypes)}.` : 'No India listings reported; availability is unknown.'}
            {' '}Source: TMDB / JustWatch; results may be cached and do not confirm this date or a specific season.
          </p>}
          {checkAvailability && Boolean(offers?.length) && entry.tmdbId && query.data?.watchLinks?.[providerKey('tv', entry.tmdbId)] && <a
            href={query.data.watchLinks[providerKey('tv', entry.tmdbId)]} target="_blank" rel="noopener noreferrer" className="underline">
            Open TMDB watch options
          </a>}
        </div>}
      </DetailsPopover>
    </div>
  );
}

function DayGroups({ entries, seasonsFor }: { entries: CalendarEntryDTO[]; seasonsFor: SeasonsLookup }) {
  const groups = new Map<string, CalendarEntryDTO[]>();
  for (const entry of entries) {
    if (!groups.has(entry.releaseDate)) groups.set(entry.releaseDate, []);
    groups.get(entry.releaseDate)!.push(entry);
  }
  const days = [...groups.keys()].sort();

  // Opening December on the 24th used to mean scrolling past three weeks of
  // releases that are already out. They stay one tap away, and the last few
  // days stay in view. A month with nothing left to skip to is shown whole.
  const now = today();
  const recent = daysBefore(now, RECENT_DAYS);
  const upcoming = days.filter((day) => day >= recent);
  const earlier = upcoming.length > 0 ? days.filter((day) => day < recent) : [];
  const earlierCount = earlier.reduce((n, day) => n + groups.get(day)!.length, 0);
  const [showEarlier, setShowEarlier] = useState(false);
  const visibleDays = earlier.length > 0 && !showEarlier ? upcoming : days;

  return (
    <div className="space-y-4">
      {earlier.length > 0 && (
        <button
          type="button"
          onClick={() => setShowEarlier((open) => !open)}
          aria-expanded={showEarlier}
          className={FOLD_BUTTON}
        >
          {showEarlier ? 'Hide' : 'Show'} {earlierCount} from earlier this month
        </button>
      )}
      {visibleDays.map((day) => (
        <div key={day} className="space-y-2 lg:grid lg:grid-cols-[5rem_1fr] lg:items-start lg:space-y-0">
          <h3 className={`flex items-baseline gap-1.5 lg:block lg:pt-2.5 ${day === now ? 'text-accent' : 'text-foreground'}`}>
            <span className="text-sm font-semibold leading-5 tabular-nums lg:block">{formatDayMonth(day)}</span>{' '}
            <span className="text-[11px] leading-4 text-muted-foreground lg:block">{day === now ? 'Today' : weekday(day)}</span>
          </h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-2">
            {groups.get(day)!.map((entry, i) => (
              <EntryRow
                key={`${entry.title}-${i}`}
                entry={entry}
                seasons={entry.mediaType && entry.tmdbId ? seasonsFor(entry.mediaType, entry.tmdbId) : null}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** One kind of release, led by the ones most people would know. */
function ReleaseSection({ entries, seasonsFor, showAll }: { entries: CalendarEntryDTO[]; seasonsFor: SeasonsLookup; showAll: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const leading = entries.filter((entry) => entry.prominence !== 'minor');
  const smaller = entries.length - leading.length;
  const open = expanded || (showAll && leading.length === 0);
  const visible = open ? entries : leading;
  return (
    <div className="space-y-4">
      {visible.length > 0 && <DayGroups entries={visible} seasonsFor={seasonsFor} />}
      {smaller > 0 && (expanded || !open) && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className={FOLD_BUTTON}
        >
          {expanded ? 'Hide' : 'Show'} {smaller} smaller {smaller === 1 ? 'release' : 'releases'}
        </button>
      )}
    </div>
  );
}

/** Dates from lists that say nothing about India. Kept, but out of the way. */
function UnconfirmedSection({ entries, seasonsFor }: { entries: CalendarEntryDTO[]; seasonsFor: SeasonsLookup }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <SectionHeading icon={<CircleHelp size={20} />} title="Not confirmed for India" count={entries.length} note="Mostly US dates" />
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className={FOLD_BUTTON}>
        {open ? 'Hide' : 'Show'} {entries.length} {entries.length === 1 ? 'title' : 'titles'}
      </button>
      {open && <div className="mt-4"><DayGroups entries={entries} seasonsFor={seasonsFor} /></div>}
    </section>
  );
}

export default function Calendar() {
  const [params, setParams] = useSearchParams();
  const [mediaType] = useMediaScope();
  // The address can be typed or mangled; read it as the default if it makes no sense.
  const requestedMonth = params.get('month') ?? '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : currentMonth();
  const kind: KindFilter = TABS.find((tab) => tab.id === params.get('kind'))?.id ?? 'all';
  // Comma-joined in the URL so a deep link can carry more than one language
  // (e.g. ?language=hi,ta) the same way `kind` and `month` are single values.
  // Without one in the address, the languages chosen last time still apply.
  const [usualLanguages, setUsualLanguages] = useStoredState<string[]>('spotlight:calendar-languages', [], isStringArray);
  const languages = useMemo(() => {
    const raw = params.get('language');
    return raw ? raw.split(',').filter(Boolean) : usualLanguages;
  }, [params, usualLanguages]);

  function updateLanguages(next: string[]) {
    setUsualLanguages(next);
    const updated = new URLSearchParams(params);
    if (next.length === 0) updated.delete('language');
    else updated.set('language', next.join(','));
    setParams(updated, { replace: true });
  }

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['calendar', month],
    queryFn: () => fetchCalendarMonth(month),
    staleTime: 60 * 60_000,
  });

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === 'all' || (key === 'month' && value === currentMonth())) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  }

  // The topbar's Movies/Shows scope narrows the calendar too. Rows whose media
  // type was never resolved stay visible under "All" only, rather than being
  // silently dropped from both halves of the split.
  // A title someone saved is never a "smaller release" to them.
  const wl = useWatchlistContext();
  const saved = new Set([...wl.watchlist, ...wl.watchLater].map((item) => providerKey(item.mediaType, item.id)));
  const allEntries = (data?.entries ?? []).map((entry): CalendarEntryDTO =>
    entry.prominence === 'minor' && entry.tmdbId && entry.mediaType && saved.has(providerKey(entry.mediaType, entry.tmdbId))
      ? { ...entry, prominence: 'main' } : entry);
  const scopedEntries = mediaType === 'all' ? allEntries : allEntries.filter((e) => e.mediaType === mediaType);

  // Options come from the media-scoped list (not yet language-filtered) so
  // picking a language never makes other options disappear from the menu.
  // Deduped by DISPLAY name, not raw code: a data-quality artifact stores some
  // rows as 'cn' instead of the correct 'zh', and both mean "Chinese" — one
  // representative code per distinct name, or the filter shows two
  // identical-looking "Chinese" options that quietly do different things.
  const languageOptions = useMemo(() => {
    const byName = new Map<string, string>();
    for (const e of scopedEntries) {
      if (!e.language) continue;
      const name = languageName(e.language);
      if (!byName.has(name)) byName.set(name, e.language);
    }
    return [...byName.values()].sort(compareByLanguageName);
  }, [scopedEntries]);

  // Matched by display name (see above), so selecting either "cn" or "zh"
  // catches every row that means Chinese, not just the one exact code chosen.
  const selectedLanguageNames = useMemo(() => new Set(languages.map(languageName)), [languages]);
  const entries =
    selectedLanguageNames.size > 0
      ? scopedEntries.filter((e) => e.language && selectedLanguageNames.has(languageName(e.language)))
      : scopedEntries;
  const counts: Record<CalendarKind, number> = { theatrical: 0, streaming: 0, tv_network: 0, global_premiere: 0, unknown: 0 };
  const confirmed = entries.filter(isConfirmedHere);
  const unconfirmed = entries.filter((entry) => !isConfirmedHere(entry));
  for (const entry of confirmed) counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;

  // CalendarEntryDTO carries tmdbId/mediaType rather than Movie's id/mediaType
  // shape, and either can be null for a not-yet-linked row — filtered out here
  // rather than asking useSeasons to understand this DTO's nullability.
  const seasonsFor = useSeasons(
    entries
      .filter((e): e is CalendarEntryDTO & { tmdbId: number; mediaType: 'movie' | 'tv' } => e.tmdbId != null && e.mediaType != null)
      .map((e) => ({ id: e.tmdbId, mediaType: e.mediaType })),
  );

  const visibleSections = kind === 'all' ? SECTIONS : SECTIONS.filter((s) => s.kind === kind);
  const hasAny = visibleSections.some((s) => counts[s.kind] > 0) || (kind === 'all' && unconfirmed.length > 0);

  // Why there is nothing to see: the filters, the tab, or the month itself.
  const unfiltered = allEntries.filter((e) => kind === 'all' || (e.kind === kind && isConfirmedHere(e))).length;
  const filterNames = [
    mediaType !== 'all' && (mediaType === 'movie' ? 'movies' : 'shows'),
    selectedLanguageNames.size > 0 && `in ${[...selectedLanguageNames].join(' or ')}`,
  ].filter(Boolean).join(' ');

  function clearFilters() {
    const next = new URLSearchParams(params);
    next.delete('type');
    next.delete('language');
    setUsualLanguages([]);
    setParams(next, { replace: true });
  }

  const tabOptions = TABS.map((tab) => ({
    id: tab.id,
    label: tab.label,
  }));

  return (
    <div className="space-y-8">
      <Toolbar>
        <ScrollStrip className="flex h-toolbar items-center gap-2 px-4 sm:px-gutter">
          {/* Month stepper reads as one unit: two arrows either side of a fixed
              label width, so the month name doesn't shift the arrows around. */}
          <div className="inline-flex h-control shrink-0 items-center rounded-lg border border-border bg-secondary">
            <button
              onClick={() => updateParam('month', shiftMonth(month, -1))}
              aria-label="Previous month"
              className="grid h-full w-8 place-items-center rounded-l-lg text-muted-foreground hover:text-foreground active:!scale-100"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="min-w-[8.5rem] px-1 text-center font-display text-xs font-semibold text-foreground">
              {monthLabel(month)}
            </span>
            <button
              onClick={() => updateParam('month', shiftMonth(month, 1))}
              aria-label="Next month"
              className="grid h-full w-8 place-items-center rounded-r-lg text-muted-foreground hover:text-foreground active:!scale-100"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          {month !== currentMonth() && (
            <button
              type="button"
              onClick={() => updateParam('month', currentMonth())}
              className="h-control shrink-0 rounded-lg bg-secondary px-3 text-xs font-semibold text-secondary-foreground hover:bg-card-hover"
            >
              This month
            </button>
          )}

          <span aria-hidden className="h-5 w-px shrink-0 bg-border" />

          <Segmented
            options={tabOptions}
            value={kind}
            onChange={(id) => updateParam('kind', id)}
            aria-label="Release kind"
          />

          {languageOptions.length > 0 && (
            <FilterSelect
              multiple
              label="Language"
              allLabel="All languages"
              icon={<Globe size={16} />}
              value={languages}
              onChange={updateLanguages}
              options={languageOptions}
              getLabel={languageName}
            />
          )}
        </ScrollStrip>
      </Toolbar>

      <h1 className="sr-only">
        {monthLabel(month)}: {kind === 'all' ? 'all releases' : TABS.find((t) => t.id === kind)?.label}
      </h1>

      {isLoading && (
        <RowListSkeleton label="Loading calendar" />
      )}

      {error && !data && (
        <LoadError message="Could not load the calendar for this month. Check your connection and try again." onRetry={refetch} retrying={isFetching} />
      )}

      {data && !hasAny && (
        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
          <Clapperboard size={40} className="mb-3 opacity-30" />
          <p className="text-center text-sm font-medium">
            {unfiltered > 0
              ? `${unfiltered} ${unfiltered === 1 ? 'release' : 'releases'} in ${monthLabel(month)}, but none are ${filterNames}`
              : allEntries.length > 0
                ? `Nothing under ${TABS.find((t) => t.id === kind)?.label} for ${monthLabel(month)} yet`
                : `No known releases for ${monthLabel(month)} yet`}
          </p>
          {unfiltered > 0 && (
            <button type="button" onClick={clearFilters} className="mt-2 text-sm text-accent hover:underline">
              Clear filters
            </button>
          )}
        </div>
      )}

      {data &&
        visibleSections.map((section) => {
          const sectionEntries = confirmed.filter((e) => e.kind === section.kind);
          if (sectionEntries.length === 0) return null;
          const leading = sectionEntries.filter((e) => e.prominence !== 'minor').length;
          return (
            <section key={section.kind}>
              <SectionHeading icon={section.icon} title={section.label} count={leading || sectionEntries.length} />
              <ReleaseSection entries={sectionEntries} seasonsFor={seasonsFor} showAll={kind !== 'all'} />
            </section>
          );
        })}
      {data && kind === 'all' && unconfirmed.length > 0 && <UnconfirmedSection entries={unconfirmed} seasonsFor={seasonsFor} />}
    </div>
  );
}
