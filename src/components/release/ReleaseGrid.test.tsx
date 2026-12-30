import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReleaseGrid } from './ReleaseGrid';
import type { ReleaseItem } from '@/types/digest';

vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => watchlistStub };
});

const film = { id: 1, title: 'Film', mediaType: 'movie', releaseDate: '1994-10-14', posterUrl: null } as ReleaseItem;

it('gives the day for one week’s releases and the year for a whole career', () => {
  const grid = (packed: boolean) => <MemoryRouter><ReleaseGrid items={[film]} ratingFor={() => null} packed={packed} /></MemoryRouter>;
  const view = render(grid(true));
  expect(screen.getByText(/14 Oct/)).toBeInTheDocument();
  view.rerender(grid(false));
  expect(screen.queryByText(/14 Oct/)).not.toBeInTheDocument();
  expect(screen.getByText(/1994/)).toBeInTheDocument();
});
