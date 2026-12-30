import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { resetWatchlistStub, watchlistStub } from '@/test/watchlistStub';
import type { Movie, WatchlistItem } from '@/types/movie';

// What a title page does with the reader's own list.

const detail = (mediaType: string) => ({
  id: 1, mediaType, title: 'The Title', overview: '', posterUrl: null, backdropUrl: null, releaseDate: '2011-01-01', rating: null,
  runtime: null, genres: [], providers: [], tmdbUrl: 'https://example.com', originalLanguage: 'en', numberOfSeasons: null,
  numberOfEpisodes: null, seasons: [], tagline: null, status: null, certification: null, budget: null, revenue: null, logoPath: null, trailer: null,
});
vi.mock('@/lib/tmdbDetail', async (original) => ({ ...await original<typeof import('@/lib/tmdbDetail')>(),
  fetchTitleDetail: vi.fn(async (mediaType: string) => detail(mediaType)) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub: stub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => stub };
});
vi.mock('@/hooks/useRelations', () => ({ useRelations: () => ({ data: null }) }));
vi.mock('@/hooks/useRatings', () => ({ useRating: () => ({ data: null }), useRatings: () => () => null }));
vi.mock('@/lib/tmdb', () => ({ getYouMayAlsoLike: vi.fn(), getCredits: vi.fn().mockResolvedValue(null) }));
vi.mock('@/lib/providers', async (original) => ({ ...await original<typeof import('@/lib/providers')>(), fetchProvidersBatch: vi.fn() }));
vi.mock('@/lib/seasons', async (original) => ({ ...await original<typeof import('@/lib/seasons')>(), fetchSeasonsBatch: vi.fn().mockResolvedValue({}) }));
vi.mock('@/components/title/SeasonProgress', () => ({ SeasonProgress: () => <p>Your place</p> }));

import TitleDetail from './TitleDetail';
import { getYouMayAlsoLike } from '@/lib/tmdb';
import { fetchProvidersBatch } from '@/lib/providers';

function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = () => <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/title/:type/:id" element={<TitleDetail />} /></Routes></MemoryRouter></QueryClientProvider>;
  const view = render(app());
  return { rerender: () => view.rerender(app()) };
}

beforeEach(() => {
  resetWatchlistStub();
  vi.mocked(getYouMayAlsoLike).mockReset().mockResolvedValue([]);
  vi.mocked(fetchProvidersBatch).mockReset().mockResolvedValue({ providers: {}, runtimes: {}, genres: {} });
});

describe('your place in a series', () => {
  // Shown early it says "Start", and one tap saves episode 1 over season 4.
  it.each([['isLoading'], ['isError']] as const)('is not offered while the list %s', async (flag) => {
    watchlistStub[flag] = true;
    const page = open('/title/tv/1');
    expect(await screen.findByRole('heading', { name: 'The Title' })).toBeInTheDocument();
    expect(screen.queryByText('Your place')).not.toBeInTheDocument();
    watchlistStub[flag] = false;
    page.rerender();
    expect(screen.getByText('Your place')).toBeInTheDocument();
  });
});

describe('suggestions', () => {
  it('lean toward the genres someone liked', async () => {
    const film = (id: number, title: string, genreId: number): Movie => ({ id, title, mediaType: 'movie', posterPath: null, overview: '',
      releaseDate: '2015-01-01', voteAverage: 7, originalLanguage: 'en', genreIds: [genreId] });
    vi.mocked(getYouMayAlsoLike).mockResolvedValue([film(1, 'A horror', 27), film(2, 'A comedy', 35)]
      .map((item) => ({ ...item, score: 1, reasons: [] })));
    // Saved titles come back from the server without genres.
    watchlistStub.watched = [11, 12, 13, 21, 22, 23].map((id): WatchlistItem => ({ ...film(id, `Seen ${id}`, 0), genreIds: undefined, dbId: id, addedAt: 1 }));
    watchlistStub.opinions = Object.fromEntries(watchlistStub.watched.map(({ id }) => [`movie:${id}`, id < 20]));
    watchlistStub.opinionFor.mockImplementation((type, id) => watchlistStub.opinions[`${type}:${id}`] ?? null);
    vi.mocked(fetchProvidersBatch).mockResolvedValue({ providers: {}, runtimes: {},
      genres: Object.fromEntries(watchlistStub.watched.map(({ id }) => [`movie:${id}`, [id < 20 ? 'Comedy' : 'Horror']])) });
    open('/title/movie/1');
    await screen.findByText('A comedy');
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^A (horror|comedy)$/ }).map((link) => link.textContent)).toEqual(['A comedy', 'A horror']));
  });
});
