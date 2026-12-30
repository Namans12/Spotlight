import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import Tonight from './Tonight';
import type { Movie, WatchlistItem } from '@/types/movie';

const movie = (id: number, title: string, language = 'en'): Movie => ({ id, title, mediaType: 'movie',
  posterPath: '/poster.jpg', overview: '', releaseDate: '2020-01-01', voteAverage: 7, originalLanguage: language });
const listed = (item: Movie): WatchlistItem => ({ ...item, dbId: item.id, addedAt: 5 });
const fixtures = [movie(1, 'Comedy choice'), movie(2, 'Mystery choice'), movie(3, 'No listing', 'hi'), movie(4, 'Unchecked')];
const state = vi.hoisted(() => ({ watched: [] as unknown[], opinions: {}, watchlist: [] as unknown[], watchLater: [], customListItems: {},
  isLoading: false, isError: false, refetch: vi.fn(), isAuthenticated: false, addToWatchlistAsync: vi.fn() }));
vi.mock('@/contexts/watchlist-context', () => ({ useWatchlistContext: () => state }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: state.isAuthenticated, isLoading: false, user: state.isAuthenticated ? { id: 1 } : null }) }));
vi.mock('@/lib/tmdb', () => ({ discover: vi.fn(), getYouMayAlsoLike: vi.fn() }));
vi.mock('@/lib/providers', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/providers')>(), fetchProvidersBatch: vi.fn() }));
import { discover, getYouMayAlsoLike } from '@/lib/tmdb';
import { fetchProvidersBatch } from '@/lib/providers';

function openPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = () => <QueryClientProvider client={client}><MemoryRouter><Tonight /></MemoryRouter></QueryClientProvider>;
  const view = render(app());
  return { rerender: () => view.rerender(app()), unmount: view.unmount };
}
const results = () => screen.getByRole('region', { name: 'Your options' });
const card = async (title: string) => (await within(results()).findByText(title)).closest('article') as HTMLElement;
const titles = () => screen.queryAllByRole('article').map((article) => article.querySelector('h3')!.textContent);

beforeEach(() => {
  window.localStorage.clear();
  Object.assign(state, { watched: [], opinions: {}, watchlist: [], isLoading: false, isError: false, isAuthenticated: false });
  state.addToWatchlistAsync.mockReset();
  vi.mocked(discover).mockReset().mockImplementation(async (type, { lane, page }) => (type === 'movie' && lane === 'indian' && page === 1 ? fixtures : []));
  vi.mocked(getYouMayAlsoLike).mockReset().mockResolvedValue([]);
  vi.mocked(fetchProvidersBatch).mockReset().mockResolvedValue({ providers: {},
    availability: { 'movie:1': [{ provider: 'Netflix', type: 'subscription' }], 'movie:2': [{ provider: 'Netflix', type: 'rent' }], 'movie:3': [] },
    runtimes: { 'movie:1': 90, 'movie:2': 120, 'movie:3': 80 },
    genres: { 'movie:1': ['Comedy'], 'movie:2': ['Mystery'], 'movie:3': ['Drama'] } });
});

describe('Tonight picks', () => {
  it('shows three at once, what streams first, and says what is known about each', async () => {
    openPage();
    expect(within(await card('Comedy choice')).getByText('In India on Netflix')).toBeInTheDocument();
    expect(titles()).toHaveLength(3);
    expect(titles()[0]).toBe('Comedy choice');
    expect(within(await card('Mystery choice')).getByText('In India on Netflix (rent)')).toBeInTheDocument();
    expect(within(await card('Unchecked')).getByText('Availability unknown in India')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Show 3 more' }));
    expect(within(await card('No listing')).getByText('No India streaming listing found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the first picks' }));
    expect(titles()[0]).toBe('Comedy choice');
  });

  it('asks only for lanes of titles available in India', async () => {
    openPage();
    await card('Comedy choice');
    expect(discover).toHaveBeenCalledTimes(8);
    for (const [, options] of vi.mocked(discover).mock.calls) expect(options).toMatchObject({ lane: expect.stringMatching(/indian|global/), offers: 'stream' });
  });

  it('works signed out and explains a mood, time and service match', async () => {
    const user = userEvent.setup(); openPage();
    await user.click(screen.getByRole('button', { name: 'Light & funny' }));
    expect(screen.getByRole('button', { name: 'Light & funny' })).toHaveAttribute('aria-pressed', 'true');
    await user.selectOptions(screen.getByLabelText(/Time available/), '90');
    await waitFor(() => expect(discover).toHaveBeenLastCalledWith('tv', expect.objectContaining({ maxRuntime: 90 })));
    await user.click(screen.getByLabelText('Netflix'));
    const match = await card('Comedy choice');
    expect(within(match).getByText('• Comedy fits your mood')).toBeInTheDocument();
    expect(within(match).getByText('• 90 min')).toBeInTheDocument();
    expect(titles()).toEqual(['Comedy choice']);
    expect(within(match).getByRole('link', { name: 'Sign in to save' })).toHaveAttribute('href', '/login');
  });

  it('remembers the services someone pays for, but not the mood', async () => {
    const user = userEvent.setup();
    const { unmount } = openPage();
    await user.click(screen.getByLabelText('Netflix'));
    await user.click(screen.getByRole('button', { name: 'Light & funny' }));
    unmount();
    openPage();
    expect(screen.getByLabelText('Netflix')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Any mood' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('asks for one format when only shows are wanted', async () => {
    const user = userEvent.setup(); openPage();
    await card('Comedy choice');
    vi.mocked(discover).mockClear();
    await user.click(screen.getByRole('button', { name: 'Shows' }));
    await waitFor(() => expect(discover).toHaveBeenCalledTimes(4));
    expect(vi.mocked(discover).mock.calls.every(([type]) => type === 'tv')).toBe(true);
    expect(await within(results()).findByText(/Nothing matches all of that/)).toBeInTheDocument();
  });

  it('reports no matches instead of treating unknown availability as a match', async () => {
    const user = userEvent.setup(); openPage();
    await card('Comedy choice');
    await user.click(screen.getByLabelText('SonyLIV'));
    expect(within(results()).getByText(/Nothing matches all of that/)).toBeInTheDocument();
  });

  it('never offers a title that was watched or rated', async () => {
    Object.assign(state, { isAuthenticated: true, watched: [listed(fixtures[0])], opinions: { 'movie:2': false } });
    openPage();
    await card('Unchecked');
    expect(titles()).not.toContain('Comedy choice');
    expect(titles()).not.toContain('Mystery choice');
  });

  it('says which liked title a pick came from', async () => {
    Object.assign(state, { isAuthenticated: true, watched: [listed(movie(9, 'Loved one'))], opinions: { 'movie:9': true } });
    vi.mocked(getYouMayAlsoLike).mockResolvedValue([{ ...movie(1, 'Comedy choice'), score: 1, reasons: [] }]);
    openPage();
    expect(within(await card('Comedy choice')).getByText('• Because you liked Loved one')).toBeInTheDocument();
    expect(getYouMayAlsoLike).toHaveBeenCalledExactlyOnceWith('movie', 9);
  });
});

describe('Tonight saving and feedback', () => {
  it('prevents repeated saves in flight and lets the user retry a failed save', async () => {
    state.isAuthenticated = true;
    let rejectSave!: (reason: Error) => void;
    state.addToWatchlistAsync.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectSave = reject; })).mockResolvedValueOnce(true);
    const user = userEvent.setup(); openPage();
    const option = await card('Comedy choice');
    await user.click(within(option).getByRole('button', { name: 'Save' }));
    expect(within(option).getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(state.addToWatchlistAsync).toHaveBeenCalledTimes(1);
    rejectSave(new Error('unavailable'));
    expect(await within(option).findByRole('alert')).toHaveTextContent('Could not save this title');
    await user.click(within(option).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.addToWatchlistAsync).toHaveBeenCalledTimes(2));
    expect(within(option).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides feedback items for the visit and allows the user to restore them', async () => {
    const user = userEvent.setup(); openPage();
    await user.click(within(await card('Comedy choice')).getByRole('button', { name: 'Not for me' }));
    expect(titles()).not.toContain('Comedy choice');
    expect(within(results()).getByText(/Your feedback counts until you leave/)).toBeInTheDocument();
    await user.click(within(results()).getByRole('button', { name: 'Clear feedback' }));
    expect(titles()).toContain('Comedy choice');
  });

  it('keeps the options on screen when one of them is saved', async () => {
    state.isAuthenticated = true;
    const { rerender } = openPage();
    await card('Comedy choice');
    const before = titles();
    state.watchlist = [listed(movie(1, 'Comedy choice'))];
    rerender();
    expect(titles()).toEqual(before);
    expect(screen.getByRole('button', { name: 'Saved' })).toBeDisabled();
    expect(getYouMayAlsoLike).not.toHaveBeenCalled();
  });
});

describe('Tonight while loading or failing', () => {
  it('waits for the saved list before offering anything', async () => {
    Object.assign(state, { isAuthenticated: true, isLoading: true });
    const { rerender } = openPage();
    await waitFor(() => expect(discover).toHaveBeenCalledTimes(8));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(titles()).toEqual([]);
    expect(within(results()).getByRole('status')).toHaveTextContent('Finding options…');
    Object.assign(state, { isLoading: false, watched: [listed(fixtures[0])], watchlist: [listed(movie(7, 'Saved one'))] });
    rerender();
    await card('Mystery choice');
    expect(getYouMayAlsoLike).toHaveBeenCalledWith('movie', 7);
    expect(titles()).not.toContain('Comedy choice');
  });

  it('says it is looking while a changed filter loads, not that there are no matches', async () => {
    const user = userEvent.setup(); openPage();
    await card('Comedy choice');
    const waiting: ((movies: Movie[]) => void)[] = [];
    vi.mocked(discover).mockImplementation(() => new Promise((resolve) => { waiting.push(resolve); }));
    await user.click(screen.getByRole('button', { name: 'Light & funny' }));
    expect(within(results()).getByRole('status')).toHaveTextContent('Finding options…');
    expect(within(results()).queryByText(/Nothing matches/)).not.toBeInTheDocument();
    waiting.forEach((answer) => answer(fixtures));
    expect(await card('Comedy choice')).toBeInTheDocument();
  });

  it('keeps partial results usable when a list fails, and loads the rest on request', async () => {
    vi.mocked(discover).mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce([movie(5, 'From page two')]);
    const user = userEvent.setup(); openPage();
    expect(await card('From page two')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load them again' }));
    expect(await card('Comedy choice')).toBeInTheDocument();
    expect(screen.queryByText(/Some titles could not be loaded/)).not.toBeInTheDocument();
  });

  it('recovers when every list failed', async () => {
    vi.mocked(discover).mockRejectedValue(new Error('unavailable'));
    const user = userEvent.setup(); openPage();
    const retry = await screen.findByRole('button', { name: 'Load them again' });
    vi.mocked(discover).mockResolvedValue(fixtures);
    await user.click(retry);
    expect(await card('Comedy choice')).toBeInTheDocument();
  });

  it('reports unknown availability on failure and recovers after a retry', async () => {
    vi.mocked(fetchProvidersBatch).mockRejectedValueOnce(new Error('unavailable'));
    const user = userEvent.setup(); openPage();
    expect(await screen.findByText(/Availability and runtime could not be checked/)).toBeInTheDocument();
    expect(titles()).toHaveLength(3);
    await user.click(screen.getByLabelText('Netflix'));
    expect(within(results()).getByText(/Nothing matches all of that/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'try again' }));
    expect(await card('Comedy choice')).toBeInTheDocument();
  });

  it('warns about partial checks, keeps verified options and retries', async () => {
    vi.mocked(fetchProvidersBatch).mockResolvedValueOnce({ providers: {}, availability: { 'movie:1': [{ provider: 'Netflix', type: 'subscription' }] },
      runtimes: { 'movie:1': 90 }, genres: { 'movie:1': ['Comedy'] }, hadFailures: true });
    const user = userEvent.setup(); openPage();
    expect(await screen.findByText(/Some availability and runtime checks failed/)).toBeInTheDocument();
    await user.click(screen.getByLabelText('Netflix'));
    expect(await card('Comedy choice')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try those checks again' }));
    await waitFor(() => expect(screen.queryByText(/Some availability and runtime checks failed/)).not.toBeInTheDocument());
  });
});

describe('whose list it is', () => {
  it('forgets the saved titles of someone who signs out on the page', async () => {
    Object.assign(state, { isAuthenticated: true, watchlist: [listed(movie(9, 'Saved by them'))] });
    const page = openPage();
    expect(await within(results()).findByText('Saved by them')).toBeInTheDocument();
    Object.assign(state, { isAuthenticated: false, watchlist: [] });
    page.rerender();
    await waitFor(() => expect(titles()).toContain('Comedy choice'));
    expect(screen.queryByText('Saved by them')).not.toBeInTheDocument();
  });

  it('says so when the list did not load, and leaves out what was seen once it does', async () => {
    Object.assign(state, { isAuthenticated: true, isError: true });
    const page = openPage();
    expect(await screen.findByText(/Your list could not be loaded/)).toBeInTheDocument();
    expect(await within(results()).findByText('Comedy choice')).toBeInTheDocument();
    Object.assign(state, { isError: false, watched: [listed(fixtures[0])] });
    page.rerender();
    await waitFor(() => expect(titles()).toContain('Mystery choice'));
    expect(titles()).not.toContain('Comedy choice');
  });
});
