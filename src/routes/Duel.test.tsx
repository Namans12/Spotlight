import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Duel from './Duel';
import { discover, getYouMayAlsoLike } from '@/lib/tmdb';
import { fetchProvidersBatch } from '@/lib/providers';
import type { Movie } from '@/types/movie';

const state = vi.hoisted(() => ({ watchlist: [] as unknown[], watchLater: [], watched: [] as unknown[], opinions: {}, watchedKeys: new Set<string>(),
  isLoading: false, isError: false, refetch: vi.fn(), isAuthenticated: true, addToWatchlist: vi.fn() }));
vi.mock('@/contexts/watchlist-context', () => ({ useWatchlistContext: () => state }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: state.isAuthenticated, isLoading: false, user: state.isAuthenticated ? { id: 1 } : null }) }));
vi.mock('@/lib/tmdb', () => ({ discover: vi.fn(), getYouMayAlsoLike: vi.fn() }));
vi.mock('@/lib/providers', async (original) => ({ ...await original<typeof import('@/lib/providers')>(), fetchProvidersBatch: vi.fn() }));

const movie = (id: number, releaseDate = '2020-01-01'): Movie => ({ id, title: `Title ${id}`, mediaType: 'movie', releaseDate, originalLanguage: 'en',
  overview: '', posterPath: '/poster.jpg', voteAverage: 7 });
const catalogue = (count: number) => vi.mocked(discover).mockImplementation(async (_type, { lane, page }) =>
  (lane === 'indian' && page === 1 ? Array.from({ length: count }, (_, i) => movie(i + 1)) : []));

function openPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = () => <QueryClientProvider client={client}><MemoryRouter><Duel /></MemoryRouter></QueryClientProvider>;
  const view = render(app());
  return { rerender: () => view.rerender(app()) };
}
const posters = () => screen.findAllByRole('button', { name: /^Title/ });

/** Plays five rounds, always taking the first poster, and returns every title shown. */
async function play(user: ReturnType<typeof userEvent.setup>): Promise<string[]> {
  const shown: string[] = [];
  for (let round = 1; round <= 5; round += 1) {
    await screen.findByText(`${round} of 5`);
    const options = await posters();
    shown.push(...options.map((option) => option.querySelector('p')!.textContent!));
    await user.click(options[0]);
  }
  return shown;
}

beforeEach(() => {
  Object.assign(state, { watchlist: [], watched: [], opinions: {}, watchedKeys: new Set(), isLoading: false, isError: false, isAuthenticated: true });
  vi.mocked(discover).mockReset();
  catalogue(20);
  vi.mocked(getYouMayAlsoLike).mockReset().mockResolvedValue([movie(100), movie(101, '2099-12-18')].map((item) => ({ ...item, score: 1, reasons: [] })));
  vi.mocked(fetchProvidersBatch).mockReset().mockImplementation(async (items) => ({ providers: {}, runtimes: {},
    availability: Object.fromEntries(items.map((item) => [`movie:${item.id}`, item.id === 100 ? [{ provider: 'ZEE5', type: 'free' as const }] : []])),
    genres: Object.fromEntries(items.map((item) => [`movie:${item.id}`, ['Comedy']])) }));
});

describe('Duel discovery', () => {
  it('learns from five pairs and recommends an unseen title outside those pairs that can be streamed', async () => {
    const user = userEvent.setup(); openPage();
    await user.click(screen.getByRole('button', { name: /Movies/ }));
    await play(user);
    expect(await screen.findByRole('heading', { name: 'Title 100' })).toBeInTheDocument();
    expect(screen.getByText('In India on ZEE5 (free)')).toBeInTheDocument();
    expect(screen.getByText(/You kept choosing comedy/)).toBeInTheDocument();
    expect(screen.queryByText('Title 101')).not.toBeInTheDocument();
    expect(getYouMayAlsoLike).toHaveBeenCalledTimes(2);
  });

  it('does not deal future releases and waits for attributes before showing a pair', async () => {
    vi.mocked(discover).mockResolvedValue([movie(1), movie(2), movie(99, '2099-12-18')]);
    let complete!: (data: Awaited<ReturnType<typeof fetchProvidersBatch>>) => void;
    vi.mocked(fetchProvidersBatch).mockReturnValue(new Promise((resolve) => { complete = resolve; }));
    openPage(); fireEvent.click(screen.getByRole('button', { name: /Movies/ }));
    await waitFor(() => expect(fetchProvidersBatch).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /^Title/ })).not.toBeInTheDocument();
    complete({ providers: {}, genres: {}, runtimes: {} });
    expect(await posters()).toHaveLength(2);
    expect(screen.queryByText('Title 99')).not.toBeInTheDocument();
  });

  it('never deals a watched title, however slowly the list loads', async () => {
    catalogue(3);
    state.isLoading = true;
    const { rerender } = openPage();
    fireEvent.click(screen.getByRole('button', { name: /Movies/ }));
    await waitFor(() => expect(discover).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('button', { name: /^Title/ })).not.toBeInTheDocument();
    Object.assign(state, { isLoading: false, watched: [{ ...movie(1), dbId: 1, addedAt: 1 }], watchedKeys: new Set(['movie:1']) });
    rerender();
    expect((await posters()).map((option) => option.querySelector('p')!.textContent).sort()).toEqual(['Title 2', 'Title 3']);
  });

  it('shows other titles when played again, while there are enough', async () => {
    const user = userEvent.setup(); openPage();
    await user.click(screen.getByRole('button', { name: /Movies/ }));
    const first = await play(user);
    await user.click(await screen.findByRole('button', { name: 'Again' }));
    const second = await play(user);
    expect(second.filter((title) => first.includes(title))).toEqual([]);
    expect(await screen.findByRole('heading', { name: 'Title 100' })).toBeInTheDocument();
  });

  it('offers a retry when nothing could be loaded', async () => {
    vi.mocked(discover).mockRejectedValue(new Error('unavailable'));
    const user = userEvent.setup(); openPage();
    await user.click(screen.getByRole('button', { name: /Movies/ }));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    catalogue(20);
    await user.click(retry);
    expect(await posters()).toHaveLength(2);
  });
});

describe('Duel result', () => {
  it('stays on screen and says so after it is added to the watchlist', async () => {
    const user = userEvent.setup(); const { rerender } = openPage();
    await user.click(screen.getByRole('button', { name: /Movies/ }));
    await play(user);
    await screen.findByRole('heading', { name: 'Title 100' });
    await user.click(screen.getByRole('button', { name: 'Watchlist' }));
    expect(state.addToWatchlist).toHaveBeenCalledWith(expect.objectContaining({ id: 100 }));
    // A new save must not become a seed that reloads everything.
    vi.mocked(getYouMayAlsoLike).mockReturnValue(new Promise(() => {}));
    state.watchlist = [{ ...movie(100), dbId: 1, addedAt: 5 }];
    rerender();
    expect(screen.getByRole('heading', { name: 'Title 100' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'On your watchlist' })).toBeDisabled();
  });

  it('gives a signed-out visitor a way to sign in instead of a button that cannot work', async () => {
    state.isAuthenticated = false;
    const user = userEvent.setup(); openPage();
    await user.click(screen.getByRole('button', { name: /Movies/ }));
    await play(user);
    expect(await screen.findByRole('link', { name: 'Sign in to save' })).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('button', { name: 'Watchlist' })).not.toBeInTheDocument();
  });
});

describe('Duel choices', () => {
  it('counts a double-click once, not as a vote on the next pair too', async () => {
    const user = userEvent.setup(); openPage();
    await user.click(screen.getByRole('button', { name: /Movies/ }));
    await user.dblClick((await posters())[0]);
    expect(await screen.findByText('2 of 5')).toBeInTheDocument();
    expect(screen.queryByText('3 of 5')).not.toBeInTheDocument();
  });

  it('never leaves the last poster above a new title', async () => {
    vi.mocked(discover).mockImplementation(async (_type, { lane, page }) => (lane === 'indian' && page === 1
      ? Array.from({ length: 20 }, (_, i) => ({ ...movie(i + 1), posterPath: `/poster${i + 1}.jpg` })) : []));
    const user = userEvent.setup(); openPage();
    await user.click(screen.getByRole('button', { name: /Movies/ }));
    const before = (await posters())[0].querySelector('img');
    await user.click((await posters())[0]);
    await screen.findByText('2 of 5');
    expect((await posters())[0].querySelector('img')).not.toBe(before);
  });

  it('moves the keyboard to the answer', async () => {
    const user = userEvent.setup(); openPage();
    await user.click(screen.getByRole('button', { name: /Movies/ }));
    await play(user);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Title 100' })).toHaveFocus());
  });

  it('drops titles already seen once a list that failed to load arrives', async () => {
    Object.assign(state, { isError: true });
    const page = openPage();
    fireEvent.click(screen.getByRole('button', { name: /Movies/ }));
    await posters();
    Object.assign(state, { isError: false, watched: Array.from({ length: 18 }, (_, i) => ({ ...movie(i + 1), dbId: i, addedAt: 1 })) });
    page.rerender();
    await waitFor(async () => expect((await posters()).map((option) => option.querySelector('p')!.textContent).sort()).toEqual(['Title 19', 'Title 20']));
  });
});
