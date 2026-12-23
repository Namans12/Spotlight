import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/tmdb', () => ({
  getTrending: vi.fn().mockRejectedValue(new Error('Network unavailable')),
  getPopularMovies: vi.fn().mockRejectedValue(new Error('Network unavailable')),
  getPopularTV: vi.fn().mockRejectedValue(new Error('Network unavailable')),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/contexts/watchlist-context', () => ({ useWatchlistContext: () => ({}) }));
vi.mock('@/hooks/useSuggestions', () => ({ useSuggestions: () => ({ data: [] }) }));
vi.mock('@/hooks/useSeasons', () => ({ useSeasons: () => () => undefined }));
vi.mock('@/hooks/useProviders', () => ({ useProviders: () => () => undefined }));

import Browse from './Browse';
import { toast } from 'sonner';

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
