// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callHandler } from './testHttp';
import { __resetRateLimitForTests } from './rateLimit';

const seasons = vi.hoisted(() => ({ getCachedSeasons: vi.fn(), upsertSeasons: vi.fn() }));
const ratings = vi.hoisted(() => ({ getCachedRatings: vi.fn(), upsertRatings: vi.fn() }));
const relations = vi.hoisted(() => ({
  getRelations: vi.fn(), hasFreshCollectionLookup: vi.fn(), recordCollectionLookup: vi.fn(),
  writeCollectionChain: vi.fn(), suppressRelation: vi.fn(),
}));
const session = vi.hoisted(() => ({ userId: null as number | null }));
const sql = vi.hoisted(() => Object.assign(vi.fn(), { begin: vi.fn() }));
vi.mock('./db.js', () => ({ getDb: () => sql }));
vi.mock('./auth.js', () => ({ getSessionUserId: async () => session.userId, requireUserId: async () => 7 }));
vi.mock('./titleSeasonsDb.js', async (original) => ({ ...(await original<typeof import('./titleSeasonsDb')>()), ...seasons }));
vi.mock('./ratingsDb.js', async (original) => ({ ...(await original<typeof import('./ratingsDb')>()), ...ratings }));
vi.mock('./relationsDb.js', async (original) => ({ ...(await original<typeof import('./relationsDb')>()), ...relations }));

import seasonsApi from '../api/seasons';
import ratingsApi from '../api/ratings';
import relationsApi from '../api/relations';
import calendarApi from '../api/calendar';
import releasesApi from '../api/releases';

const SHORT = 'public, s-maxage=30, stale-while-revalidate=60';
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const EMPTY = { mustWatch: { before: [], after: [] }, canWatch: [], origin: null, depth: 1, hasMore: false };

beforeEach(() => {
  __resetRateLimitForTests();
  vi.stubEnv('TMDB_API_KEY', 'test-key');
  vi.stubEnv('OMDB_API_KEY', 'test-key');
  vi.stubGlobal('fetch', vi.fn(async () => reply({ number_of_seasons: 3 })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  for (const fn of [...Object.values(seasons), ...Object.values(ratings), ...Object.values(relations)]) fn.mockReset();
  session.userId = null;
  sql.mockReset().mockResolvedValue([]);
  sql.begin.mockReset().mockImplementation((fn: (tx: unknown) => unknown) => fn(sql));
  seasons.getCachedSeasons.mockResolvedValue(new Map());
  seasons.upsertSeasons.mockImplementation(async (_sql, key, numberOfSeasons, notFound) => ({
    ...key, numberOfSeasons, notFound, fetchedAt: new Date().toISOString(),
  }));
  ratings.getCachedRatings.mockResolvedValue(new Map());
  relations.getRelations.mockResolvedValue(EMPTY);
  relations.hasFreshCollectionLookup.mockResolvedValue(false);
  relations.writeCollectionChain.mockResolvedValue({ written: 2, classification: 'chain', warnings: [] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('season batches', () => {
  const batch = (count: number) =>
    callHandler(seasonsApi, `/api/seasons?ids=${Array.from({ length: count }, (_, i) => `tv:${i + 1}`).join(',')}`);

  it('is cached for a day only when every show was answered', async () => {
    expect((await batch(3)).headers['cache-control']).toContain('s-maxage=86400');
    // More misses than one request will look up.
    expect((await batch(40)).headers['cache-control']).toBe(SHORT);
    vi.mocked(fetch).mockRejectedValue(new Error('ECONNRESET'));
    expect((await batch(3)).headers['cache-control']).toBe(SHORT);
  });

  it('drops a malformed id instead of losing the whole batch', async () => {
    await callHandler(seasonsApi, '/api/seasons?ids=tv:1,tv:1.5,tv:x');
    expect(seasons.getCachedSeasons.mock.calls[0][1]).toEqual([{ tmdbId: 1, mediaType: 'tv' }]);
    await callHandler(ratingsApi, '/api/ratings?ids=movie:603,movie:1.5');
    expect(ratings.getCachedRatings.mock.calls[0][1]).toEqual([{ tmdbId: 603, mediaType: 'movie' }]);
  });
});

describe('query validation', () => {
  it('rejects a month that does not exist', async () => {
    expect((await callHandler(calendarApi, '/api/calendar?month=2026-13')).status).toBe(400);
    expect((await callHandler(calendarApi, '/api/calendar?month=0000-01')).status).toBe(400);
  });

  it('accepts a region in either case and rejects anything else', async () => {
    const res = await callHandler(releasesApi, '/api/releases?region=in');
    expect(res.json.region).toBe('IN');
    expect((await callHandler(releasesApi, '/api/releases?region=zzz1')).status).toBe(400);
  });
});

describe('ratings', () => {
  it('shares one time budget between TMDB and OMDb', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    vi.mocked(fetch).mockImplementationOnce(async () => {
      clock.mockReturnValue(start + 7_500); // a slow TMDB leg
      return reply({ imdb_id: 'tt1' });
    });
    await callHandler(ratingsApi, '/api/ratings?type=movie&id=603');
    clock.mockRestore();
    expect(timeout.mock.calls.at(-1)![0]).toBeLessThanOrEqual(5_000);
  });
});

describe('relations', () => {
  const read = (query = '') => callHandler(relationsApi, `/api/relations?type=movie&id=10${query}`);
  const collection = () =>
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).includes('/collection/')
        ? reply({ name: 'C', parts: [{ id: 10, title: 'One' }, { id: 11, title: 'Two' }] })
        : reply({ belongs_to_collection: { id: 9 } }),
    );

  it('never caches the signed-in URL, even if the session turns out to be over', async () => {
    relations.hasFreshCollectionLookup.mockResolvedValue(true);
    expect((await read()).headers['cache-control']).toContain('s-maxage=86400');
    expect((await read('&viewer=me')).headers['cache-control']).toBe('no-store');
  });

  it('remembers the lookup only after its edges are saved', async () => {
    collection();
    relations.writeCollectionChain.mockRejectedValue(new Error('connection lost'));
    const failed = await read();
    expect(relations.recordCollectionLookup).not.toHaveBeenCalled();
    expect(failed.status).toBe(200);
    expect(failed.headers['cache-control']).toBe('no-store');

    relations.writeCollectionChain.mockResolvedValue({ written: 2, classification: 'chain', warnings: [] });
    await read();
    expect(relations.recordCollectionLookup).toHaveBeenCalledTimes(1);
  });

  it('does not cache an answer given while TMDB was unreachable', async () => {
    vi.mocked(fetch).mockImplementation(async () => reply({}, 401));
    expect((await read()).headers['cache-control']).toBe('no-store');
  });

  it('answers 400 for a suppression body that is not an object', async () => {
    const res = await callHandler(relationsApi, '/api/relations', { method: 'POST', body: 'null' });
    expect(res.status).toBe(400);
  });
});
