import { fetchBatch, fetchJson } from '@/lib/http';

export interface TitleSeasons {
  tmdbId: number;
  mediaType: 'tv';
  numberOfSeasons: number;
  fetchedAt: string;
  stale: boolean;
}

export function seasonsKey(tmdbId: number): string {
  return `tv:${tmdbId}`;
}

/** Single title — the only path allowed to spend a live TMDB call, and only
 * on a genuine cache miss. Used by the title detail page. */
export async function fetchSeasons(tmdbId: number): Promise<TitleSeasons | null> {
  return fetchJson<TitleSeasons | null>(`/api/seasons?type=tv&id=${tmdbId}`);
}

/** Batch read for grids — one request per hundred ids, regardless of
 * whether the server answers from cache or has to top up a miss live (see
 * api/seasons.ts's handleBatch). */
export async function fetchSeasonsBatch(tmdbIds: number[]): Promise<Record<string, TitleSeasons | null>> {
  return fetchBatch<TitleSeasons | null>(tmdbIds.map(seasonsKey), (ids) => `/api/seasons?ids=${ids}`);
}
