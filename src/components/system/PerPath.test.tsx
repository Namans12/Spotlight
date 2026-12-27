import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { resetWatchlistStub } from '@/test/watchlistStub';
import PersonDetail from '@/routes/PersonDetail';
import { PerPath } from './PerPath';

vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => watchlistStub };
});
const biography = 'A long life in film. '.repeat(60);
vi.mock('@/lib/tmdb', () => ({
  getPerson: vi.fn(async (id: number) => ({
    id, name: `Person ${id}`, profilePath: null, biography, knownFor: 'Acting', birthday: null, deathday: null, placeOfBirth: null,
    credits: [
      { id: id * 10, title: `Film ${id}`, mediaType: 'movie', posterPath: null, overview: '', releaseDate: '2020-01-01', voteAverage: 0, originalLanguage: 'en', role: 'X', popularity: 1 },
      { id: id * 10 + 1, title: `Series ${id}`, mediaType: 'tv', posterPath: null, overview: '', releaseDate: '2020-01-01', voteAverage: 0, originalLanguage: 'en', role: 'X', popularity: 1 },
    ],
  })),
}));
vi.mock('@/hooks/useSeasons', () => ({ useSeasons: () => () => null }));
vi.mock('@/hooks/useProviders', () => ({ useProviders: () => () => [] }));
vi.mock('@/hooks/useRatings', () => ({ useRatings: () => () => null }));

beforeEach(() => {
  resetWatchlistStub();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('PerPath', () => {
  it('opens the next person without the last one’s filter or opened biography', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/person/1']}>
          <Link to="/person/2">next person</Link>
          <Routes>
            <Route path="/person/:id" element={<PerPath><PersonDetail /></PerPath>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole('heading', { name: 'Person 1' });
    await user.click(screen.getByRole('button', { name: /^Movies/ }));
    expect(screen.getByRole('button', { name: /^Movies/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Read more' }));

    await user.click(screen.getByText('next person'));
    await screen.findByRole('heading', { name: 'Person 2' });
    expect(screen.getByRole('button', { name: /^Movies/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Read more' })).toHaveAttribute('aria-expanded', 'false');
  });
});
