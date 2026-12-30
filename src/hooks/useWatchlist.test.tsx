import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useWatchlist } from './useWatchlist';
import { useAuth } from './useAuth';
import type { Movie, WatchlistState } from '@/types/movie';

// The two hooks against a small in-memory server: whose list is on screen, and
// what happens when several writes are in flight at once. Both are about the
// shared query cache, so nothing below the hooks is mocked except fetch.

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const account = (id: number) => ({ id, email: `${id}@example.test`, displayName: `U${id}`, avatarUrl: null, notifyWatchlistDrops: false });
const row = (id: number, title = `T${id}`) => ({
  dbId: id, tmdbId: id, title, posterPath: null, backdropPath: null, overview: '', releaseDate: '2020-01-01',
  mediaType: 'movie', voteAverage: 7, originalLanguage: 'en', addedAt: 1, bucket: 'watchlist', listId: null,
});
const emptyState = (over = {}) => ({ watchlist: [], watched: [], watchLater: [], customLists: [], customListItems: {}, progress: {}, opinions: {}, ...over });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const film: Movie = { id: 5, title: 'Film', posterPath: null, overview: '', releaseDate: '2020-01-01', mediaType: 'movie', voteAverage: 7, originalLanguage: 'en' };

type Handler = (method: string, body: Record<string, unknown> | undefined) => Response | Promise<Response>;

/** Routes by path; anything a test did not declare is a failure, not a 200. */
function serve(routes: Record<string, Handler>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const handler = routes[url];
    if (!handler) throw new Error(`Unexpected request: ${url}`);
    return handler(init?.method ?? 'GET', init?.body ? JSON.parse(init.body as string) : undefined);
  }));
}

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderHook(() => ({ wl: useWatchlist(), auth: useAuth() }), {
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
  return { queryClient, ...view };
}

const signedIn: Handler = () => json({ authenticated: true, user: account(1) });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('whose list is on screen', () => {
  it('drops one account’s data at sign-out and never shows it to the next', async () => {
    let user = 1;
    serve({
      '/api/auth': (method) => {
        if (method === 'DELETE') return json({ ok: true });
        if (method === 'POST') { user = 2; return json({ user: account(2) }); }
        return json({ authenticated: true, user: account(1) });
      },
      '/api/watchlist/state': () => (user === 1 ? json(emptyState({ watchlist: [row(1)] })) : json({ error: 'boom' }, 500)),
    });
    const { result, queryClient } = setup();
    await waitFor(() => expect(result.current.wl.watchlist).toHaveLength(1));
    queryClient.setQueryData(['relations', 'movie', 1, 12], { hidden: 'by user 1' });
    queryClient.setQueryData(['suggestions', 'movie:1', ''], []);

    await act(async () => { await result.current.auth.logout.mutateAsync(); });
    await waitFor(() => expect(result.current.auth.isAuthenticated).toBe(false));
    expect(result.current.wl.watchlist).toEqual([]);
    expect(queryClient.getQueryData(['relations', 'movie', 1, 12])).toBeUndefined();
    expect(queryClient.getQueryData(['suggestions', 'movie:1', ''])).toBeUndefined();

    await act(async () => { await result.current.auth.login.mutateAsync('token'); });
    await waitFor(() => expect(result.current.wl.isError).toBe(true));
    expect(result.current.auth.user?.id).toBe(2);
    expect(result.current.wl.watchlist).toEqual([]);
  });

  it('reloads the list when the account changes without a sign-out in between', async () => {
    let user = 1;
    serve({
      '/api/auth': (method) => {
        if (method === 'POST') { user = 2; return json({ user: account(2) }); }
        return json({ authenticated: true, user: account(user) });
      },
      '/api/watchlist/state': () => json(emptyState({ watchlist: [row(user, `Saved by ${user}`)] })),
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.wl.watchlist[0]?.title).toBe('Saved by 1'));
    await act(async () => { await result.current.auth.login.mutateAsync('token'); });
    await waitFor(() => expect(result.current.wl.watchlist[0]?.title).toBe('Saved by 2'));
  });

  it('notices a different account coming back from a session refresh', async () => {
    let user = 1;
    serve({
      '/api/auth': () => json({ authenticated: true, user: account(user) }),
      '/api/watchlist/state': () => json(emptyState({ watchlist: [row(user, `Saved by ${user}`)] })),
    });
    const { result, queryClient } = setup();
    await waitFor(() => expect(result.current.wl.watchlist[0]?.title).toBe('Saved by 1'));
    user = 2; // Signed in as someone else in another tab.
    await act(async () => { await queryClient.refetchQueries({ queryKey: ['auth', 'session'] }); });
    await waitFor(() => expect(result.current.wl.watchlist[0]?.title).toBe('Saved by 2'));
  });
});

describe('session requests that fail', () => {
  it('stays signed in, and says so, when sign-out does not go through', async () => {
    serve({
      '/api/auth': (method) => (method === 'DELETE' ? json({}, 500) : json({ authenticated: true, user: account(1) })),
      '/api/watchlist/state': () => json(emptyState({ watchlist: [row(1)] })),
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.wl.watchlist).toHaveLength(1));
    await act(async () => { await result.current.auth.logout.mutateAsync().catch(() => {}); });
    expect(result.current.auth.isAuthenticated).toBe(true);
    expect(result.current.wl.watchlist).toHaveLength(1);
    expect(toast.error).toHaveBeenCalledWith('Could not sign you out', expect.anything());
  });

  it('reports a failed session check as an error, not as signed out', async () => {
    serve({ '/api/auth': () => json({}, 500) });
    const { result } = setup();
    await waitFor(() => expect(result.current.auth.isError).toBe(true));
    expect(result.current.auth.isAuthenticated).toBe(false);
  });

  it('says why the email switch flipped back', async () => {
    serve({
      '/api/auth': (method) => (method === 'PATCH' ? json({ error: 'Not right now' }, 500) : json({ authenticated: true, user: account(1) })),
      '/api/watchlist/state': () => json(emptyState()),
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.auth.isAuthenticated).toBe(true));
    await act(async () => { await result.current.auth.setNotifyWatchlistDrops.mutateAsync(true).catch(() => {}); });
    await waitFor(() => expect(result.current.auth.user?.notifyWatchlistDrops).toBe(false));
    expect(toast.error).toHaveBeenCalledWith('Could not save that setting', { description: 'Not right now' });
  });
});

describe('several writes at once', () => {
  it('keeps the last episode tapped even when the first save is slower', async () => {
    let saved: unknown = null;
    let calls = 0;
    serve({
      '/api/auth': signedIn,
      '/api/watchlist/state': () => json(emptyState({ progress: saved ? { 'tv:9': saved } : {} })),
      '/api/watchlist/progress': async (_method, body) => {
        await pause(calls++ === 0 ? 40 : 1);
        saved = { season: body!.season, episode: body!.episode };
        return json({ ok: true });
      },
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.auth.isAuthenticated).toBe(true));
    await waitFor(() => expect(result.current.wl.isLoading).toBe(false));
    const seasons = [{ seasonNumber: 1, episodeCount: 10, airDate: null, name: '' }];
    await act(async () => {
      result.current.wl.advanceProgress(9, seasons);
      await pause(5);
      result.current.wl.advanceProgress(9, seasons);
      await pause(120);
    });
    expect(saved).toEqual({ season: 1, episode: 2 });
    expect(result.current.wl.progressFor(9)).toEqual({ season: 1, episode: 2 });
  });

  it('does not flick a second thumb off while the first one is refetched', async () => {
    const saved: Record<string, boolean> = {};
    const seen: (boolean | null)[] = [];
    serve({
      '/api/auth': signedIn,
      '/api/watchlist/state': () => json(emptyState({ opinions: { ...saved } })),
      '/api/watchlist/opinion': async (_method, body) => {
        // The second save outlasts the refetch the first one used to trigger.
        await pause(body!.tmdbId === 1 ? 10 : 60);
        saved[`movie:${body!.tmdbId}`] = body!.liked as boolean;
        return json({ ok: true });
      },
    });
    const { result, queryClient } = setup();
    await waitFor(() => expect(result.current.auth.isAuthenticated).toBe(true));
    await waitFor(() => expect(result.current.wl.isLoading).toBe(false));
    await act(async () => {
      result.current.wl.setOpinion('movie', 1, true);
      await pause(5);
      result.current.wl.setOpinion('movie', 2, true);
      await pause(5);
      // Read from the cache: renders wait for the end of act().
      for (let i = 0; i < 25; i++) {
        seen.push(queryClient.getQueryData<WatchlistState>(['watchlist'])!.opinions['movie:2'] ?? null);
        await pause(4);
      }
    });
    expect(new Set(seen)).toEqual(new Set([true]));
    expect(result.current.wl.opinionFor('movie', 1)).toBe(true);
  });

  it('sends reorders in the order they were made', async () => {
    let order = [1, 2, 3];
    let calls = 0;
    serve({
      '/api/auth': signedIn,
      '/api/watchlist/state': () => json(emptyState({ watchlist: order.map((id) => row(id)) })),
      '/api/watchlist/reorder': async (_method, body) => {
        await pause(calls++ === 0 ? 40 : 1);
        order = body!.orderedIds as number[];
        return json({ ok: true });
      },
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.wl.watchlist).toHaveLength(3));
    await act(async () => { result.current.wl.reorderWatchlist(0, 2); await pause(5); });
    await act(async () => { result.current.wl.reorderWatchlist(0, 1); await pause(120); });
    expect(order).toEqual([3, 2, 1]);
    expect(result.current.wl.watchlist.map((i) => i.id)).toEqual([3, 2, 1]);
  });
});

describe('whether a save happened', () => {
  it('answers true only when the server took it', async () => {
    let status = 200;
    serve({
      '/api/auth': signedIn,
      '/api/watchlist/state': () => json(emptyState()),
      '/api/watchlist/items': () => json(status === 200 ? { ok: true } : { error: 'List is full' }, status),
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.auth.isAuthenticated).toBe(true));
    let answer: boolean | undefined;
    await act(async () => { answer = await result.current.wl.addToWatchlist(film); });
    expect(answer).toBe(true);
    status = 500;
    await act(async () => { answer = await result.current.wl.addToWatchLater(film); });
    expect(answer).toBe(false);
    expect(toast.error).toHaveBeenCalledWith('Could not add that title', { description: 'List is full' });
  });

  it('answers false when signed out, without asking the server', async () => {
    serve({ '/api/auth': () => json({ authenticated: false, user: null }) });
    const { result } = setup();
    await waitFor(() => expect(result.current.auth.isLoading).toBe(false));
    await expect(result.current.wl.addToWatchlist(film)).resolves.toBe(false);
  });
});

describe('marking something seen', () => {
  const START = { watchlist: [row(5, 'Film')] };

  /** A server slow enough for a second tap to land before the first answer. */
  function slowServer() {
    const saved = { watched: [] as unknown[], watchlist: START.watchlist as unknown[] };
    const calls: string[] = [];
    serve({
      '/api/auth': signedIn,
      '/api/watchlist/state': () => json(emptyState(saved)),
      '/api/watchlist/items': async () => {
        calls.push('POST');
        await pause(30);
        Object.assign(saved, { watched: [{ ...row(5, 'Film'), dbId: 77 }], watchlist: [] });
        return json({ ...row(5, 'Film'), dbId: 77 }, 201);
      },
      '/api/watchlist/items/77': (method) => {
        calls.push(`${method} 77`);
        saved.watched = [];
        return json({ ok: true });
      },
    });
    return { saved, calls };
  }

  it('shows at once, and leaves the list it was on', async () => {
    slowServer();
    const { result } = setup();
    await waitFor(() => expect(result.current.wl.watchlist).toHaveLength(1));
    await act(async () => { result.current.wl.toggleWatched(film); await pause(5); });
    expect(result.current.wl.watched[0]?.dbId).toBeLessThan(0); // Not saved yet.
    expect(result.current.wl.isWatched('movie', 5)).toBe(true);
    expect(result.current.wl.watchlist).toEqual([]);
    await waitFor(() => expect(result.current.wl.watched[0]?.dbId).toBe(77));
  });

  it('is undone by a second tap, even before the first has been saved', async () => {
    const { saved, calls } = slowServer();
    const { result } = setup();
    await waitFor(() => expect(result.current.wl.watchlist).toHaveLength(1));
    await act(async () => { result.current.wl.toggleWatched(film); await pause(5); });
    await act(async () => { result.current.wl.toggleWatched(film); await pause(5); });
    await waitFor(() => expect(calls).toEqual(['POST', 'DELETE 77']));
    await waitFor(() => expect(result.current.wl.isWatched('movie', 5)).toBe(false));
    expect(saved.watched).toEqual([]);
  });

  it('puts the title back where it was when it cannot be saved', async () => {
    serve({
      '/api/auth': signedIn,
      '/api/watchlist/state': () => json(emptyState(START)),
      '/api/watchlist/items': () => json({ error: 'no' }, 500),
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.wl.watchlist).toHaveLength(1));
    act(() => result.current.wl.toggleWatched(film));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(result.current.wl.isWatched('movie', 5)).toBe(false));
    expect(result.current.wl.watchlist).toHaveLength(1);
  });
});

describe('a place in a series', () => {
  it('is never overwritten while the list is unknown', async () => {
    const progress = vi.fn(() => json({ ok: true }));
    serve({ '/api/auth': signedIn, '/api/watchlist/state': () => json({ error: 'boom' }, 500), '/api/watchlist/progress': progress });
    const { result } = setup();
    await waitFor(() => expect(result.current.wl.isError).toBe(true));
    act(() => result.current.wl.advanceProgress(1399, [{ season: 1, episodes: 10 }] as never));
    await pause(20);
    expect(progress).not.toHaveBeenCalled();
  });
});

describe('the email switch', () => {
  it('does not sign someone back in when its answer comes after they left', async () => {
    let answer!: (response: Response) => void;
    serve({
      '/api/auth': (method) => {
        if (method === 'PATCH') return new Promise<Response>((resolve) => { answer = resolve; });
        if (method === 'DELETE') return json({ ok: true });
        return json({ authenticated: true, user: account(1) });
      },
      '/api/watchlist/state': () => json(emptyState()),
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.auth.isAuthenticated).toBe(true));
    act(() => result.current.auth.setNotifyWatchlistDrops.mutate(true));
    await waitFor(() => expect(answer).toBeDefined());
    await act(async () => { await result.current.auth.logout.mutateAsync(); });
    await act(async () => { answer(json({ user: account(1) })); await pause(5); });
    expect(result.current.auth.isAuthenticated).toBe(false);
  });
});

describe('renaming a list', () => {
  it('shows the new name, and says whether it was saved', async () => {
    let name = 'Horror';
    let broken = false;
    serve({
      '/api/auth': signedIn,
      '/api/watchlist/state': () => json(emptyState({ customLists: [{ id: 7, name, createdAt: 0 }] })),
      '/api/watchlist/lists/7': (method, body) => {
        if (broken || method !== 'PATCH') return json({ error: 'boom' }, 500);
        name = String(body?.name);
        return json({ id: 7, name, createdAt: 0 });
      },
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.wl.customLists).toHaveLength(1));
    await act(async () => expect(await result.current.wl.renameList(7, 'Scary')).toBe(true));
    await waitFor(() => expect(result.current.wl.customLists[0].name).toBe('Scary'));
    broken = true;
    await act(async () => expect(await result.current.wl.renameList(7, 'Other')).toBe(false));
    expect(toast.error).toHaveBeenCalledWith('Could not rename that list', expect.anything());
    expect(result.current.wl.customLists[0].name).toBe('Scary');
  });
});
