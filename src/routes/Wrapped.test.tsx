import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { resetWatchlistStub, watchlistStub } from '@/test/watchlistStub';
import type { WatchlistItem } from '@/types/movie';
import Wrapped from './Wrapped';

vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => watchlistStub };
});
vi.mock('@/hooks/useProviders', () => ({
  useProviders: () => () => [], useRuntimes: () => () => undefined, useGenres: () => () => [],
}));

const item = (id: number, addedAt = Date.now()) => ({
  dbId: id, id, title: `T${id}`, mediaType: 'movie', posterPath: null, overview: '', releaseDate: '', voteAverage: 0, originalLanguage: 'en', addedAt,
}) as WatchlistItem;
const renderPage = () => render(<MemoryRouter><Wrapped /></MemoryRouter>);

beforeEach(resetWatchlistStub);

describe('Wrapped', () => {
  it('does not say "Nothing here yet" while the list is loading', () => {
    watchlistStub.isLoading = true;
    renderPage();
    expect(screen.getByRole('status', { name: /loading your year/i })).toBeInTheDocument();
    expect(screen.queryByText('Nothing here yet.')).not.toBeInTheDocument();
  });

  it('offers a retry when the list could not load', () => {
    watchlistStub.isError = true;
    renderPage();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load your list');
  });

  it('counts titles kept in custom lists', () => {
    watchlistStub.customListItems = { 1: [1, 2, 3, 4, 5].map((id) => item(id)) };
    renderPage();
    expect(screen.getByText('Saved').previousSibling).toHaveTextContent('5');
  });

  it('counts what is still needed from this year, not from every year', () => {
    const longAgo = Date.parse('2020-06-01');
    watchlistStub.watched = [1, 2, 3, 4, 5, 6].map((id) => item(id, longAgo));
    watchlistStub.watchlist = [item(7), item(8)];
    renderPage();
    expect(screen.getByText(/^2 titles so far this year - 3 more/)).toBeInTheDocument();
  });
});
