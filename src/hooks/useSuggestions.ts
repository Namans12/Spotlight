import { useQuery } from '@tanstack/react-query';
import { Movie, WatchlistItem } from '@/types/movie';
import { getRecommendations, getCredits, discover, type MediaType } from '@/lib/tmdb';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { fetchJson } from '@/lib/http';
import { likedSeeds, opinionKey } from '@/lib/taste';

export interface SuggestionRow {
  key: string;
  title: string;
  subtitle?: string;
  items: Movie[];
}

/** How many watchlist titles seed the "Because you added…" rows. Each seed is
 * one proxied TMDB call, all edge-cached for an hour, so this stays cheap. */
const SEED_COUNT = 3;
const ROW_LENGTH = 20;

async function fetchGenres(type: MediaType, id: number): Promise<{ ids: number[]; names: string[] }> {
  const data = await fetchJson<{ genreIds?: number[]; genres?: string[] }>(`/api/tmdb/detail?type=${type}&id=${id}`);
  return { ids: data.genreIds ?? [], names: data.genres ?? [] };
}

/**
 * Builds the personalised rows from whatever is already in the watchlist.
 *
 * Deliberately derived on the fly rather than stored: the watchlist is small,
 * every call is edge-cached, and it means suggestions react immediately to an
 * add instead of waiting on a cron.
 */
export function useSuggestions() {
  const wl = useWatchlistContext();

  // Titles the reader actually said they liked come first, then the most
  // recently saved.
  //
  // Saving something is a guess about what you will enjoy; a thumbs-up is a
  // report of what you did. Seeding from the second where it exists is the
  // whole reason the thumb was worth building — before it, watch history
  // could only ever be used to *suppress* suggestions, never to shape them.
  //
  // Watched-but-unrated titles are still excluded from seeding: having seen
  // something says nothing about wanting more like it.
  const liked = likedSeeds(wl.watched, wl.opinions, SEED_COUNT);
  const saved = [...wl.watchlist, ...wl.watchLater].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
  const seeds: WatchlistItem[] = [...liked, ...saved].slice(0, SEED_COUNT);

  const seedKey = seeds.map((s) => opinionKey(s.mediaType, s.id)).join(',');
  const likedKeys = new Set(liked.map((s) => opinionKey(s.mediaType, s.id)));
  const owned = new Set([...wl.watchlist, ...wl.watchLater, ...wl.watched,
    ...Object.values(wl.customListItems).flat()].map((item) => opinionKey(item.mediaType, item.id)));
  const likedKey = [...likedKeys].sort().join(',');

  return useQuery({
    // Not keyed on what is owned: that is filtered below, so saving a title
    // takes it off the rows at once instead of fetching every row again.
    queryKey: ['suggestions', seedKey, likedKey],
    // A new save becomes a seed, which changes the key. The old rows stay up
    // while the new ones load, as long as they are still about this list.
    placeholderData: (previous: SuggestionRow[] | undefined, query) =>
      String(query?.queryKey[1] ?? '').split(',').some((key) => key && seedKey.split(',').includes(key)) ? previous : undefined,
    select: (rows) =>
      rows
        .map((row) => ({ ...row, items: row.items.filter((m) => !owned.has(opinionKey(m.mediaType, m.id))).slice(0, ROW_LENGTH) }))
        .filter((row) => row.items.length > 0),
    enabled: seeds.length > 0,
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<SuggestionRow[]> => {
      const rows: SuggestionRow[] = [];

      const becauseRows = await Promise.all(
        seeds.map(async (seed) => {
          const items = await getRecommendations(seed.mediaType as MediaType, seed.id).catch(() => [] as Movie[]);
          return {
            key: `because-${seed.mediaType}-${seed.id}`,
            title: likedKeys.has(opinionKey(seed.mediaType, seed.id)) ? `Because you liked ${seed.title}` : `Because you added ${seed.title}`,
            items,
          };
        }),
      );
      rows.push(...becauseRows);

      // People-driven rows come from the single most recent seed: one credits
      // call, then at most two discover calls.
      const top = seeds[0];
      if (top) {
        const type = top.mediaType as MediaType;
        const [credits, genres] = await Promise.all([
          getCredits(type, top.id).catch(() => null),
          fetchGenres(type, top.id).catch(() => ({ ids: [] as number[], names: [] as string[] })),
        ]);

        if (genres.ids.length) {
          // Two genres keeps it recognisable ("Action & Thriller") without
          // narrowing the result set to almost nothing.
          const ids = genres.ids.slice(0, 2);
          const names = genres.names.slice(0, 2);
          const items = await discover(type, { genres: ids.join(',') }).catch(() => [] as Movie[]);
          rows.push({
            key: `genre-${ids.join('-')}`,
            title: `More ${names.join(' & ')}`,
            items,
          });
        }

        if (credits?.directors?.length) {
          const director = credits.directors[0];
          const items = await discover(type, { crew: String(director.id) }).catch(() => [] as Movie[]);
          rows.push({
            key: `director-${director.id}`,
            title: `From ${director.name}`,
            subtitle: 'Director',
            items,
          });
        }

        if (credits?.cast?.length) {
          const actor = credits.cast[0];
          const items = await discover(type, { cast: String(actor.id) }).catch(() => [] as Movie[]);
          rows.push({
            key: `actor-${actor.id}`,
            title: `Starring ${actor.name}`,
            items,
          });
        }
      }

      return rows;
    },
  });
}
