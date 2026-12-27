import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetWatchlistStub, watchlistStub } from '@/test/watchlistStub';
import { SidebarProvider } from './SidebarContext';
import { Topbar } from './Topbar';

vi.mock('@/contexts/watchlist-context', async () => {
  const stub = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => stub.watchlistStub };
});
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    user: { id: 1, email: 'a@example.test', displayName: 'Asha', avatarUrl: null, notifyWatchlistDrops: false },
    logout: { mutate: vi.fn() },
    setNotifyWatchlistDrops: { mutate: vi.fn(), isPending: false },
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.fn();
const renderTopbar = () => render(<MemoryRouter><SidebarProvider><Topbar /></SidebarProvider></MemoryRouter>);

beforeEach(() => {
  resetWatchlistStub();
  fetchMock.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => vi.unstubAllGlobals());

describe('Topbar', () => {
  it('says what each count is', () => {
    watchlistStub.watchlist = [{ id: 1 }] as never;
    renderTopbar();
    expect(screen.getByRole('link', { name: 'Watchlist, 1 title' })).toHaveAttribute('href', '/list/watchlist');
    expect(screen.getByRole('link', { name: 'Watched, 0 titles' })).toHaveAttribute('href', '/list/watched');
  });

  it('refreshes release data from the account menu, once at a time', async () => {
    const user = userEvent.setup();
    let respond!: (value: unknown) => void;
    fetchMock.mockReturnValue(new Promise((resolve) => { respond = resolve; }));
    renderTopbar();
    expect(screen.queryByRole('button', { name: /refresh release data/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    const refresh = screen.getByRole('button', { name: 'Refresh release data' });
    await user.click(refresh);
    expect(fetchMock).toHaveBeenCalledWith('/api/releases-refresh', { method: 'POST' });
    expect(refresh).toBeDisabled();
    respond({ ok: true, json: async () => ({ message: 'Queued it.' }) });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Queued it.'));
    expect(refresh).toBeEnabled();
  });

  it('reports a refused refresh', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue({ ok: false, status: 429, json: async () => ({ error: 'Try later.' }) });
    renderTopbar();
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await user.click(screen.getByRole('button', { name: 'Refresh release data' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Try later.'));
  });
});
