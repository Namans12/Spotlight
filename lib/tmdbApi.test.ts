// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callHandler } from './testHttp';
import handler from '../api/tmdb/[...path]';
import { __rateLimitInternals, __resetRateLimitForTests } from './rateLimit';

const SHORT = 'public, s-maxage=30, stale-while-revalidate=60';
const get = (path: string, headers = {}) => callHandler(handler, `/api/tmdb/${path}`, { headers });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  __resetRateLimitForTests();
  vi.stubEnv('TMDB_API_KEY', 'test-key');
  vi.stubGlobal('fetch', vi.fn(async () => reply({ results: [], cast: [], crew: [] })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('discover by person', () => {
  it('looks up only a handful of people however many ids it is given', async () => {
    const ids = Array.from({ length: 500 }, (_, i) => i + 1).join('|');
    await get(`discover?type=tv&cast=${encodeURIComponent(ids)}`);
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('ignores repeated and malformed ids', async () => {
    await get(`discover?type=tv&cast=${encodeURIComponent('7|7|abc|-1|1.5')}`);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('a TMDB failure', () => {
  it('is not cached as an empty filmography', async () => {
    vi.mocked(fetch).mockImplementation(async () => reply({}, 429));
    const res = await get('discover?type=tv&cast=5');
    expect(res.status).toBe(500);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('is only briefly cached when it emptied part of "you may also like"', async () => {
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).includes('/similar') ? reply({}, 429) : reply({ results: [] }),
    );
    expect((await get('you-may-also-like?type=movie&id=603')).headers['cache-control']).toBe(SHORT);
    vi.mocked(fetch).mockImplementation(async () => reply({ results: [] }));
    expect((await get('you-may-also-like?type=movie&id=603')).headers['cache-control']).toContain('s-maxage=3600');
  });

  it('answers before the platform timeout when TMDB hangs', async () => {
    vi.useFakeTimers();
    // AbortSignal.timeout is not covered by fake timers.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error('timeout')), ms);
      return controller.signal;
    });
    vi.mocked(fetch).mockImplementation(
      (_url, init) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))),
    );
    for (const path of ['search?q=x', 'you-may-also-like?type=movie&id=603']) {
      let done = false;
      const pending = get(path).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(13_000);
      expect(done, path).toBe(true);
      await pending;
    }
  });
});

describe('bad requests', () => {
  it.each(['detail?type=movie', 'credits?type=movie&id=1.5', 'you-may-also-like?type=tv&id=0', 'person?id=abc',
    'discover?type=movie&lane=bollywood', 'discover?type=movie&lane=', 'discover?type=tv&lane=indian&offers=buy'])(
    'answers 400 without calling TMDB for %s',
    async (path) => {
      expect((await get(path)).status).toBe(400);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('reports a title TMDB does not know as not found, not as an outage', async () => {
    vi.mocked(fetch).mockImplementation(async () => reply({}, 404));
    for (const path of ['detail?type=movie&id=9', 'credits?type=tv&id=9', 'person?id=9']) {
      expect((await get(path)).status).toBe(404);
    }
  });
});

describe('rate limiting', () => {
  const from = { 'x-forwarded-for': '203.0.113.5' };

  it('leaves room for quick browsing', async () => {
    for (let i = 0; i < 60; i += 1) expect((await get('trending', from)).status).toBe(200);
  });

  it('charges more for the requests that fan out, and says when to come back', async () => {
    let allowed = 0;
    let res = await get('you-may-also-like?type=movie&id=603', from);
    while (res.status === 200) {
      allowed += 1;
      res = await get('you-may-also-like?type=movie&id=603', from);
    }
    expect(allowed).toBeLessThan(__rateLimitInternals.MAX_REQUESTS_PER_WINDOW / 2);
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  const batch = (ids: number[]) => get(`providers-batch?ids=${ids.map((id) => `movie:${id}`).join(',')}`, from);
  const titles = (count: number, first = 1) => Array.from({ length: count }, (_, i) => first + i);

  it('holds one caller to about 1,200 title lookups a minute', async () => {
    for (let i = 0; i < 40; i += 1) await batch(titles(100, i * 100 + 1));
    expect(vi.mocked(fetch).mock.calls.length).toBeLessThanOrEqual(1200);
  });

  it('leaves room to change what to watch tonight several times a minute', async () => {
    // What a signed-in visit loads once: two seeds and the genres of twenty saved titles.
    for (const id of [603, 604]) expect((await get(`you-may-also-like?type=movie&id=${id}`, from)).status).toBe(200);
    expect((await batch(titles(20))).status).toBe(200);
    // Then for the first picks and each new filter: two pages of four lists, and sixty titles to look up.
    for (let change = 0; change < 7; change += 1) {
      for (const type of ['movie', 'tv']) for (const lane of ['indian', 'global']) for (const page of [1, 2]) {
        expect((await get(`discover?type=${type}&lane=${lane}&page=${page}`, from)).status).toBe(200);
      }
      expect((await batch(titles(60, change * 60 + 1))).status).toBe(200);
    }
  });

  it('charges a batch for the titles it looks up, not for repeats or malformed ids', async () => {
    const padded = `${'movie:7,'.repeat(300)}nonsense`;
    for (let i = 0; i < 60; i += 1) expect((await get(`providers-batch?ids=${padded}`, from)).status).toBe(200);
  });
});

describe('listings the calendar must never show', () => {
  const BLOCKED = 1721244;
  const row = (id: number, title: string, over = {}) => ({ id, title, media_type: 'movie', vote_count: 0, release_date: '2020-01-01', ...over });
  const rows = [
    row(BLOCKED, 'Any Title', { vote_count: 500 }),
    row(1, 'Example Wallet Customer Service Number'),
    row(2, 'Example Chutiya'),
    row(3, "Randi's Garden", { vote_count: 40 }),
    row(4, '【Real Anime】', { vote_count: 900 }),
    row(5, 'Ordinary Film'),
  ];
  const ids = (list: { id: number }[]) => list.map((item) => item.id).sort();

  it.each(['search?q=x', 'trending', 'popular-movies', 'recommendations?type=movie&id=9', 'similar?type=movie&id=9',
    'discover?type=movie'])('are left out of %s', async (path) => {
    vi.mocked(fetch).mockImplementation(async () => reply({ results: rows }));
    expect(ids((await get(path)).json)).toEqual([3, 4, 5]);
  });

  it('are never suggested beside another title', async () => {
    vi.mocked(fetch).mockImplementation(async () => reply({ results: rows }));
    // The ordinary film has too few votes to be suggested at all.
    expect(ids((await get('you-may-also-like?type=movie&id=9')).json)).toEqual([3, 4]);
  });

  it('are left out of a person’s page', async () => {
    vi.mocked(fetch).mockImplementation(async () => reply({ id: 8, name: 'P', combined_credits: { cast: rows, crew: [] } }));
    expect(ids((await get('person?id=8')).json.credits)).toEqual([3, 4, 5]);
  });

  it('have no page of their own, while a real film with an odd name does', async () => {
    const open = async (id: number, body: object) => {
      vi.mocked(fetch).mockImplementation(async () => reply(body));
      return (await get(`detail?type=movie&id=${id}`)).status;
    };
    expect(await open(BLOCKED, row(BLOCKED, 'Any Title', { imdb_id: 'tt1', production_companies: [{}], vote_count: 500 }))).toBe(404);
    expect(await open(1, rows[1])).toBe(404);
    expect(await open(2, rows[2])).toBe(404);
    expect(await open(6, row(6, "Randi's Garden", { imdb_id: 'tt2', production_companies: [{}] }))).toBe(200);
    expect(await open(5, rows[5])).toBe(200);
  });
});
