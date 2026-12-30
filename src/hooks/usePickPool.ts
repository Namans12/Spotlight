import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { discover, getYouMayAlsoLike, type MediaType } from '@/lib/tmdb';
import { fetchProvidersBatch, providerKey, providerStaleTime } from '@/lib/providers';
import { genreIds, isIndianLanguage } from '@/lib/genres';
import { buildPickTaste, pickSeeds, rankPicks, tasteTitles, type PickCandidate, type PickLibrary, type PickSource } from '@/lib/pickScore';
import { watchedKeys } from '@/lib/watched';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { useAuth } from '@/hooks/useAuth';
import type { Movie } from '@/types/movie';

const HOUR = 60 * 60_000;
/** Titles whose availability is looked up; each is a TMDB call on the server. */
const CANDIDATES = 60;
const TASTE_TITLES = 20;

interface PickPoolOptions {
  mediaType: MediaType | '';
  /** Genre names a mood stands for. */
  genres?: readonly string[];
  language?: string;
  /** Asked of TMDB too: few popular Indian films are short, so filtering afterwards leaves almost none. */
  maxMinutes?: number | null;
  includeRentBuy?: boolean;
  enabled?: boolean;
}

interface Lists {
  lists: Movie[][];
  failed: boolean;
}
const NO_LIBRARY: PickLibrary = { watchlist: [], watchLater: [], watched: [], opinions: {} };
const retryFailuresSoon = (query: { state: { data?: Lists } }) => (query.state.data?.failed ? 60_000 : HOUR);

/** Titles worth offering this person tonight, best first, for Tonight and Can't decide. */
export function usePickPool({ mediaType, genres, language = '', maxMinutes = null, includeRentBuy = false, enabled = true }: PickPoolOptions) {
  const wl = useWatchlistContext();
  const { isLoading: checkingSession, user } = useAuth();
  const owner = user?.id ?? null;
  // The library as it was when the page opened, held for the visit. Read live,
  // saving one of the picks would change the taste and reload all the others.
  // Held for one account: signing out must not leave its titles on screen.
  const [held, setHeld] = useState<{ owner: number | null; library: PickLibrary } | null>(null);
  const known = held?.owner === owner ? held.library : null;
  if (known === null && !checkingSession && !wl.isLoading && !wl.isError) {
    setHeld({ owner, library: { watchlist: wl.watchlist, watchLater: wl.watchLater, watched: wl.watched, opinions: wl.opinions } });
  }
  // A list that failed to load is not an empty one. Popular titles stand in
  // for it, and it is taken up as soon as it does load.
  const library = known ?? (wl.isError ? NO_LIBRARY : null);
  const seeds = useMemo(() => (library ? pickSeeds(library) : []), [library]);
  // A title someone gave a thumb to is one they have seen, marked or not.
  const seenKeys = useMemo(() => new Set([...watchedKeys(library?.watched ?? []), ...Object.keys(library?.opinions ?? {})]), [library]);
  const rated = useMemo(() => (library ? tasteTitles(library, TASTE_TITLES) : []), [library]);

  const types: MediaType[] = mediaType ? [mediaType] : ['movie', 'tv'];
  // One language is one list; without one, Indian and worldwide titles each get their own.
  const lanes = language ? [isIndianLanguage(language) ? 'indian' : 'global'] as const : ['indian', 'global'] as const;
  const offers = includeRentBuy ? 'any' : 'stream';
  const popular = useQuery<Lists>({
    queryKey: ['pick-lanes', types.join(), lanes.join(), language, genres?.join() ?? '', offers, maxMinutes],
    queryFn: async () => {
      const lists = types.flatMap((type) => lanes.map((lane) => ({ type, lane })));
      const results = await Promise.all(lists.map(({ type, lane }) => Promise.allSettled([1, 2].map((page) =>
        discover(type, { lane, offers, page, language: language || undefined, maxRuntime: maxMinutes ?? undefined, genres: genreIds(type, genres ?? []).join('|') || undefined })))));
      const pages = results.flat();
      if (pages.every((page) => page.status === 'rejected')) throw new Error('Discovery unavailable');
      return {
        lists: results.map((list) => list.flatMap((page): Movie[] => (page.status === 'fulfilled' ? page.value : []))),
        failed: pages.some((page) => page.status === 'rejected'),
      };
    },
    enabled, staleTime: retryFailuresSoon, retry: false,
  });

  const similar = useQuery<Lists>({
    queryKey: ['pick-similar', seeds.map(({ item }) => providerKey(item.mediaType, item.id)).join()],
    queryFn: async () => {
      const results = await Promise.allSettled(seeds.map(({ item }) => getYouMayAlsoLike(item.mediaType, item.id)));
      return {
        lists: results.map((result): Movie[] => (result.status === 'fulfilled' ? result.value : [])),
        failed: results.some((result) => result.status === 'rejected'),
      };
    },
    enabled: enabled && seeds.length > 0, staleTime: retryFailuresSoon, retry: false,
  });

  const tasteDetails = useQuery({
    queryKey: ['providers', rated.map((item) => providerKey(item.mediaType, item.id)).sort().join(',')],
    queryFn: () => fetchProvidersBatch(rated),
    enabled: enabled && rated.length > 0, staleTime: providerStaleTime, retry: false,
  });

  const taste = useMemo(
    () => buildPickTaste(library ?? NO_LIBRARY,
      (item) => tasteDetails.data?.genres[providerKey(item.mediaType, item.id)]),
    [library, tasteDetails.data],
  );

  const sourcesReady = enabled && library !== null && !popular.isLoading && !similar.isLoading && !tasteDetails.isLoading;
  const ranked = useMemo(() => {
    if (!sourcesReady || !library) return [];
    const withGenres = (items: Movie[]) => items.map((item) => ({ ...item, genres: tasteDetails.data?.genres[providerKey(item.mediaType, item.id)] }));
    const sources: PickSource[] = [
      ...(popular.data?.lists ?? []).map((items) => ({ items, ranked: true })),
      { items: withGenres(library.watchlist), origin: { kind: 'watchlist' } },
      { items: withGenres(library.watchLater), origin: { kind: 'watchLater' } },
      ...seeds.map(({ item, kind }, index) => ({ items: similar.data?.lists[index] ?? [], origin: { kind, seedTitle: item.title } })),
    ];
    return rankPicks(sources.map((source) => ({ ...source, items: source.items.filter((item) =>
      (!mediaType || item.mediaType === mediaType) && (!language || item.originalLanguage === language)) })),
    taste, { watchedKeys: seenKeys, limit: CANDIDATES });
  }, [sourcesReady, library, popular.data, similar.data, tasteDetails.data, seeds, taste, seenKeys, mediaType, language]);

  const details = useQuery({
    queryKey: ['providers', ranked.map((item) => providerKey(item.mediaType, item.id)).sort().join(',')],
    queryFn: () => fetchProvidersBatch(ranked),
    enabled: ranked.length > 0, staleTime: providerStaleTime, retry: false,
  });
  const candidates = useMemo(() => ranked.map((item): PickCandidate => {
    const key = providerKey(item.mediaType, item.id);
    return { ...item, genres: details.data?.genres[key] ?? item.genres, runtime: details.data?.runtimes[key] };
  }), [ranked, details.data]);
  const availability = details.data?.availability;
  const offersFor = useCallback((type: string, id: number) => availability?.[providerKey(type, id)], [availability]);

  return {
    /** False until everything has loaded, or has failed to. */
    ready: sourcesReady && !details.isLoading,
    /** The account these picks belong to; null when signed out. */
    owner,
    candidates,
    offersFor,
    availability,
    taste,
    seenKeys,
    /** Some titles could not be fetched; the rest are still offered. */
    sourcesFailed: popular.isError || similar.isError || Boolean(popular.data?.failed || similar.data?.failed),
    retrySources: () => {
      if (popular.isError || popular.data?.failed) void popular.refetch();
      if (similar.isError || similar.data?.failed) void similar.refetch();
    },
    detailsFailed: details.isError,
    detailsPartial: Boolean(details.data?.hadFailures),
    retryDetails: () => void details.refetch(),
  };
}
