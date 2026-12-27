import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/tmdb', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/tmdb')>(),
  getTrending: vi.fn().mockRejectedValue(new Error('Network unavailable')),
  discover: vi.fn().mockRejectedValue(new Error('Network unavailable')),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/contexts/watchlist-context', () => ({ useWatchlistContext: () => ({ isWatched: () => false }) }));
vi.mock('@/hooks/useSuggestions', () => ({ useSuggestions: () => ({ data: [] }) }));
vi.mock('@/hooks/useSeasons', () => ({ useSeasons: () => () => undefined }));
vi.mock('@/hooks/useProviders', () => ({ useProviders: vi.fn(() => () => undefined) }));

import Browse from './Browse';
import { toast } from 'sonner';
import { discover, getTrending } from '@/lib/tmdb';
import { useProviders } from '@/hooks/useProviders';
import type { Movie } from '@/types/movie';

describe('Browse catalogue failures', () => {
  it('shows a retryable error rather than claiming the catalogue is empty', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><Browse /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Some catalogue titles could not be loaded');
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
    expect(screen.queryByText(/Nothing here for this media type/)).not.toBeInTheDocument();
    client.clear();
  });

  it('does not claim a refresh worked when nothing was refreshed', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><Browse /></MemoryRouter></QueryClientProvider>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not refresh everything. Try again in a moment.'), { timeout: 2000 });
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
    client.clear();
  });
});

describe('Browse rows', () => {
  const title = (id: number, name: string, over: Partial<Movie> = {}): Movie => ({ id, title: name, mediaType: 'movie', posterPath: '/p.jpg', overview: '',
    releaseDate: '2024-01-01', voteAverage: 7, originalLanguage: 'en', voteCount: 900, ...over });
  afterEach(() => {
    vi.mocked(getTrending).mockRejectedValue(new Error('Network unavailable'));
    vi.mocked(discover).mockRejectedValue(new Error('Network unavailable'));
  });

  it('shows what is popular and available in India, and drops trending titles hardly anyone has rated', async () => {
    vi.mocked(getTrending).mockResolvedValue([title(1, 'Known hit'), title(2, 'Stray spike', { voteCount: 4 }), title(3, 'New Hindi film', { voteCount: 4, originalLanguage: 'hi' })]);
    vi.mocked(discover).mockImplementation(async (type, { lane }) => [title(type === 'tv' ? 20 : 10, `${lane} ${type}`, { mediaType: type })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><Browse /></MemoryRouter></QueryClientProvider>);
    for (const name of ['Popular Indian films', 'Popular Indian shows', 'Popular films worldwide', 'Popular shows worldwide']) {
      expect(await screen.findByRole('heading', { name })).toBeInTheDocument();
    }
    expect(vi.mocked(discover).mock.calls.slice(-4).map(([type, options]) => `${type} ${options.lane}`)).toEqual(['movie indian', 'tv indian', 'movie global', 'tv global']);
    expect(screen.getAllByText('Known hit').length).toBeGreaterThan(0);
    expect(screen.getAllByText('New Hindi film').length).toBeGreaterThan(0);
    expect(screen.queryByText('Stray spike')).not.toBeInTheDocument();
    // One availability lookup covers every row.
    const requested = vi.mocked(useProviders).mock.calls.at(-1)![0];
    expect(requested.map((item) => item.id)).toEqual(expect.arrayContaining([1, 3, 10, 20]));
    client.clear();
  });
});
