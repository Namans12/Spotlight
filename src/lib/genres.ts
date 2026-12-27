import type { MediaType } from '@/lib/tmdb';

const SHARED = {
  16: 'Animation', 18: 'Drama', 35: 'Comedy', 37: 'Western', 80: 'Crime', 99: 'Documentary', 9648: 'Mystery', 10751: 'Family',
};
/** TMDB's genre ids. Films and shows have separate lists: a show is never
 *  "Action" or "Fantasy", only "Action & Adventure" or "Sci-Fi & Fantasy". */
const GENRES: Record<MediaType, Record<number, string>> = {
  movie: { ...SHARED, 12: 'Adventure', 14: 'Fantasy', 27: 'Horror', 28: 'Action', 36: 'History', 53: 'Thriller', 878: 'Science Fiction',
    10402: 'Music', 10749: 'Romance', 10752: 'War', 10770: 'TV Movie' },
  tv: { ...SHARED, 10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News', 10764: 'Reality', 10765: 'Sci-Fi & Fantasy', 10766: 'Soap',
    10767: 'Talk', 10768: 'War & Politics' },
};

export function genreNames(mediaType: MediaType, ids: number[] | undefined): string[] | undefined {
  const names = ids?.map((id) => GENRES[mediaType][id]).filter(Boolean);
  return names?.length ? names : undefined;
}

/** The ids for these names, for the names that exist for this media type. */
export function genreIds(mediaType: MediaType, names: readonly string[]): number[] {
  return Object.entries(GENRES[mediaType]).filter(([, name]) => names.includes(name)).map(([id]) => Number(id));
}

const INDIAN_LANGUAGES = new Set(['hi', 'ta', 'te', 'ml', 'kn', 'bn', 'mr', 'pa', 'gu']);

export function isIndianLanguage(code: string | null | undefined): boolean {
  return INDIAN_LANGUAGES.has(code?.toLowerCase() ?? '');
}
