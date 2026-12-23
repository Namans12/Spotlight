import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpError, shouldRetry } from './http';
import { fetchTitleDetail } from './tmdbDetail';
import { getCredits, getPerson, getTrending, getYouMayAlsoLike } from './tmdb';
import { fetchSeasonsBatch } from './seasons';
import { fetchRating, fetchRatingsBatch } from './ratings';
import { addWatchlistItem } from './watchlistApi';

const respond = (status: number, body: unknown = {}) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe('a refused request', () => {
  it.each([
    ['title detail', () => fetchTitleDetail('movie', 1)],
    ['credits', () => getCredits('movie', 1)],
    ['person', () => getPerson(1)],
    ['trending', () => getTrending()],
    ['recommendations', () => getYouMayAlsoLike('movie', 1)],
    ['ratings', () => fetchRatingsBatch([{ mediaType: 'movie', tmdbId: 1 }])],
    ['one rating', () => fetchRating('movie', 1)],
    ['seasons', () => fetchSeasonsBatch([1])],
  ])('is an error carrying its status, so a 429 is not retried: %s', async (_name, request) => {
    respond(429);
    const error = await request().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(429);
    expect(shouldRetry(0, error)).toBe(false);
  });

  it('keeps the server’s own message on a list write', async () => {
    respond(400, { error: 'That list is gone' });
    await expect(addWatchlistItem({} as never)).rejects.toMatchObject({ status: 400, message: 'That list is gone' });
  });
});

describe('batch reads', () => {
  it('asks for every title when there are more than one request can carry', async () => {
    const asked: string[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const ids = new URL(url, 'http://x').searchParams.get('ids')!.split(',');
      asked.push(ids);
      return new Response(JSON.stringify(Object.fromEntries(ids.map((id) => [id, { numberOfSeasons: 2 }]))));
    }));
    const ids = Array.from({ length: 230 }, (_, i) => i + 1);
    const seasons = await fetchSeasonsBatch(ids);
    expect(asked.map((chunk) => chunk.length)).toEqual([100, 100, 30]);
    expect(Object.keys(seasons)).toHaveLength(230);
    asked.length = 0;
    await fetchRatingsBatch(ids.map((tmdbId) => ({ mediaType: 'movie', tmdbId })));
    expect(asked.map((chunk) => chunk.length)).toEqual([100, 100, 30]);
  });

  it('asks for nothing when there is nothing to ask about', async () => {
    respond(200);
    await expect(fetchSeasonsBatch([])).resolves.toEqual({});
    expect(fetch).not.toHaveBeenCalled();
  });
});
