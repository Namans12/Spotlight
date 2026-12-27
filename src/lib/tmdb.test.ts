import { afterEach, expect, it, vi } from 'vitest';
import { discover } from './tmdb';

afterEach(() => vi.unstubAllGlobals());

it('asks for a lane and keeps the genres and vote count that ranking needs', async () => {
  const result = { mediaType: 'movie', id: 7, title: 'Seven', overview: '', posterPath: null, backdropPath: null, releaseDate: '2020-01-01',
    voteAverage: 7, originalLanguage: 'hi', genreIds: [35], voteCount: 210 };
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify([result])));
  vi.stubGlobal('fetch', fetchMock);
  const [movie] = await discover('movie', { lane: 'indian', offers: 'any', page: 2 });
  const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ type: 'movie', lane: 'indian', offers: 'any', page: '2' });
  expect(movie).toMatchObject({ id: 7, genreIds: [35], voteCount: 210 });
});
