import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToolbarOutlet, ToolbarProvider } from '@/components/layout/Toolbar';
import { resetWatchlistStub, watchlistStub } from '@/test/watchlistStub';
import type { WatchlistItem } from '@/types/movie';
import ListLayout from './ListLayout';
import Watchlist from './Watchlist';
import Watched from './Watched';
import CustomLists from './CustomLists';

vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => watchlistStub };
});
vi.mock('@/hooks/useSeasons', () => ({ useSeasons: () => () => null }));
vi.mock('@/hooks/useProviders', () => ({
  useProviders: () => () => [], useAvailability: () => () => undefined, useRuntimes: () => () => undefined,
}));

const item = (id: number, title: string) => ({
  dbId: id, id, title, mediaType: 'movie', posterPath: null, overview: '', releaseDate: '', voteAverage: 0, originalLanguage: 'en', addedAt: 0,
}) as WatchlistItem;

function renderList(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <ToolbarProvider>
          <ToolbarOutlet />
          <Routes>
            <Route path="/list" element={<ListLayout />}>
              <Route path="watchlist" element={<Watchlist />} />
              <Route path="watched" element={<Watched />} />
              <Route path="lists" element={<CustomLists />} />
            </Route>
          </Routes>
        </ToolbarProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(resetWatchlistStub);

describe('before the list has arrived', () => {
  const EMPTY = /Search and add movies|No watched titles yet|Create your first list/;

  it.each(['/list/watchlist', '/list/watched', '/list/lists'])('%s says it is loading, not that it is empty', (path) => {
    watchlistStub.isLoading = true;
    renderList(path);
    expect(screen.getByRole('status', { name: /loading your list/i })).toBeInTheDocument();
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
    // A count of 0 beside every tab is the same false claim in miniature.
    expect(screen.getByRole('link', { name: 'Watchlist' })).toBeInTheDocument();
  });

  it.each(['/list/watchlist', '/list/watched', '/list/lists'])('%s offers a retry when it could not load', async (path) => {
    watchlistStub.isError = true;
    renderList(path);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load your list');
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(watchlistStub.refetch).toHaveBeenCalledTimes(1);
  });

  it('still says a list is empty when it really is', () => {
    renderList('/list/watchlist');
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });
});

describe('custom lists', () => {
  beforeEach(() => {
    watchlistStub.customLists = [{ id: 7, name: 'Horror', createdAt: 0 }] as never;
    watchlistStub.customListItems = { 7: [item(1, 'Alien'), item(2, 'The Thing')] };
  });

  it('opens a list from the keyboard and says whether it is open', async () => {
    const user = userEvent.setup();
    renderList('/list/lists');
    const header = screen.getByRole('button', { name: /^Horror/ });
    expect(header).toHaveAttribute('aria-expanded', 'false');
    header.focus();
    await user.keyboard('{Enter}');
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Alien')).toBeInTheDocument();
  });

  it('renames a list, and keeps what was typed when that fails', async () => {
    const user = userEvent.setup();
    watchlistStub.renameList.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderList('/list/lists');
    await user.click(screen.getByRole('button', { name: 'Rename list Horror' }));
    const name = screen.getByRole('textbox', { name: 'New name' });
    expect(name).toHaveValue('Horror');
    await user.clear(name);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(name, '  Scary films {Enter}');
    expect(watchlistStub.renameList).toHaveBeenCalledWith(7, 'Scary films');
    expect(name).toHaveValue('  Scary films ');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(watchlistStub.renameList).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('saves nothing when the name is unchanged or the rename is cancelled', async () => {
    const user = userEvent.setup();
    renderList('/list/lists');
    await user.click(screen.getByRole('button', { name: 'Rename list Horror' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Rename list Horror' }));
    await user.type(screen.getByRole('textbox', { name: 'New name' }), 'x');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(watchlistStub.renameList).not.toHaveBeenCalled();
  });

  it('asks before deleting, saying which list and how much is in it', async () => {
    const user = userEvent.setup();
    renderList('/list/lists');
    await user.click(screen.getByRole('button', { name: 'Delete list Horror' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Horror');
    expect(dialog).toHaveTextContent('2 titles');
    expect(watchlistStub.deleteList).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(watchlistStub.deleteList).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete list Horror' }));
    await user.click(screen.getByRole('button', { name: 'Delete list' }));
    expect(watchlistStub.deleteList).toHaveBeenCalledWith(7);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('reordering without a pointer', () => {
  it('moves a title down with the keyboard', async () => {
    watchlistStub.watchlist = [item(1, 'First'), item(2, 'Second'), item(3, 'Third')];
    // jsdom has no layout; give each row its place so there is a "down".
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const index = ['First', 'Second', 'Third'].findIndex((title) => this.textContent?.includes(title));
      return new DOMRect(0, Math.max(index, 0) * 100, 300, 90);
    });
    const user = userEvent.setup();
    renderList('/list/watchlist');
    screen.getByRole('button', { name: 'Reorder First' }).focus();
    await user.keyboard('[Space]');
    await screen.findByText(/First is now 1 of 3/);
    await user.keyboard('{ArrowDown}');
    await screen.findByText(/First is now 2 of 3/);
    await user.keyboard('[Space]');
    await vi.waitFor(() => expect(watchlistStub.reorderWatchlist).toHaveBeenCalledWith(0, 1));
    rect.mockRestore();
  });
});
