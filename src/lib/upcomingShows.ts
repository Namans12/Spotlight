import type { CalendarEntryDTO } from '../../shared/types/calendar';
import type { ReleaseItem } from '@/types/digest';

/** The YYYY-MM months a window touches. Two when it crosses a month end. */
export function monthsBetween(start: string, end: string): string[] {
  return [...new Set([start.slice(0, 7), end.slice(0, 7)])];
}

/** Well-known series and seasons first airing in the window, soonest first. A
 *  show the nightly job has not scored yet is left out rather than guessed at. */
export function showsInWindow(entries: CalendarEntryDTO[], start: string, end: string, limit = 12): CalendarEntryDTO[] {
  const seen = new Set<number>();
  return entries
    .filter((entry) => entry.kind === 'global_premiere' && entry.tmdbId != null && entry.prominence === 'main' &&
      !entry.dateConflict && entry.releaseDate >= start && entry.releaseDate <= end)
    .sort((a, b) => a.releaseDate.localeCompare(b.releaseDate))
    .filter((entry) => !seen.has(entry.tmdbId!) && Boolean(seen.add(entry.tmdbId!)))
    .slice(0, limit);
}

export function showToReleaseItem(entry: CalendarEntryDTO): ReleaseItem {
  return {
    id: entry.tmdbId!,
    title: entry.title,
    mediaType: 'tv',
    releaseDate: entry.releaseDate,
    posterUrl: entry.posterUrl ?? undefined,
    overview: entry.overview ?? undefined,
    rating: entry.rating ?? undefined,
    tmdbUrl: `https://www.themoviedb.org/tv/${entry.tmdbId}`,
    originalLanguage: entry.language ?? '',
    providers: entry.networks,
  };
}
