import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOmdbRatings, parseOmdbPayload, resolveOmdbLookup } from './omdb';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('OMDb response boundaries', () => {
  it('ignores malformed rating entries while preserving valid scores', () => {
    expect(parseOmdbPayload({ imdbID: 'tt1234567', Ratings: [null, 'bad', { Source: 'Rotten Tomatoes', Value: '86%' }] }))
      .toMatchObject({ imdbId: 'tt1234567', rtScore: 86, notFound: false });
  });

  it('does not cache a malformed upstream response as a missing title', async () => {
    vi.stubEnv('OMDB_API_KEY', 'test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ['unexpected'] }));
    expect(await fetchOmdbRatings({ imdbId: 'tt1234567', title: null, year: null })).toBeNull();
  });

  it('tolerates malformed TV external IDs', async () => {
    vi.stubEnv('TMDB_API_KEY', 'test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: 'Example', external_ids: 'unexpected' }) }));
    expect(await resolveOmdbLookup('tv', 1)).toEqual({ imdbId: null, title: 'Example', year: null, mediaType: 'tv' });
  });

  it('takes a score only from the title it asked for', async () => {
    vi.stubEnv('OMDB_API_KEY', 'test');
    const answer = (payload: object) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));
    answer({ Response: 'True', Title: 'Cancel the Wedding, Queen Moves On', imdbID: 'tt1', imdbRating: '8.1' });
    expect(await fetchOmdbRatings({ title: 'Cancel', year: '2026', mediaType: 'tv' })).toMatchObject({ notFound: true, imdbRating: null, imdbId: null });
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('type=series');
    answer({ Response: 'True', Title: 'WALL-E', imdbID: 'tt2', imdbRating: '8.4' });
    expect(await fetchOmdbRatings({ title: 'WALL·E', mediaType: 'movie' })).toMatchObject({ notFound: false, imdbRating: 8.4 });
    // An IMDb id is exact, whatever the title is called there.
    answer({ Response: 'True', Title: 'Another Name', imdbID: 'tt3', imdbRating: '7' });
    expect(await fetchOmdbRatings({ imdbId: 'tt3', title: 'Name' })).toMatchObject({ imdbRating: 7 });
  });
});
