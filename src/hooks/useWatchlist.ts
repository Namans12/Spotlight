import { useEffect, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Movie, WatchlistItem, WatchlistState } from '@/types/movie';
import type { WatchlistItemDTO, WatchlistStateDTO } from '../../shared/types/watchlist';
import * as api from '@/lib/watchlistApi';
import { findWatched, watchedKeys, titleKey } from '@/lib/watched';
import { nextEpisode, type SeasonSummary } from '@/lib/progress';
import { opinionKey } from '@/lib/taste';
import { useAuth } from '@/hooks/useAuth';

const QUERY_KEY = ['watchlist'];
/**
 * The optimistic writes share a key, so any of them can ask whether
 * another is still in flight (see `refresh` below), and each has its own
 * `scope`, so writes of one kind reach the server in the order they were made.
 * Without the scope, two quick taps could be saved in reverse.
 */
const OPTIMISTIC_KEY = ['watchlist', 'optimistic'];

function toWatchlistItem(dto: WatchlistItemDTO): WatchlistItem {
  return {
    dbId: dto.dbId,
    id: dto.tmdbId,
    title: dto.title,
    posterPath: dto.posterPath,
    backdropPath: dto.backdropPath,
    overview: dto.overview,
    releaseDate: dto.releaseDate,
    mediaType: dto.mediaType,
    voteAverage: dto.voteAverage,
    originalLanguage: dto.originalLanguage,
    addedAt: dto.addedAt,
    listId: dto.listId ?? undefined,
  };
}

function toState(dto: WatchlistStateDTO): WatchlistState {
  const customListItems: Record<number, WatchlistItem[]> = {};
  for (const [listId, items] of Object.entries(dto.customListItems)) {
    customListItems[Number(listId)] = items.map(toWatchlistItem);
  }
  return {
    watchlist: dto.watchlist.map(toWatchlistItem),
    watched: dto.watched.map(toWatchlistItem),
    watchLater: dto.watchLater.map(toWatchlistItem),
    customLists: dto.customLists,
    customListItems,
    progress: dto.progress ?? {},
    opinions: dto.opinions ?? {},
  };
}

function movieToAddBody(movie: Movie, bucket: 'watchlist' | 'watchLater' | 'watched' | 'custom', listId?: number) {
  return {
    tmdbId: movie.id,
    mediaType: movie.mediaType,
    title: movie.title,
    posterPath: movie.posterPath,
    backdropPath: movie.backdropPath,
    overview: movie.overview,
    releaseDate: movie.releaseDate,
    voteAverage: movie.voteAverage,
    originalLanguage: movie.originalLanguage,
    bucket,
    listId,
  };
}

const EMPTY_STATE: WatchlistState = {
  watchlist: [],
  watched: [],
  watchLater: [],
  customLists: [],
  customListItems: {},
  progress: {},
  opinions: {},
};

export function useWatchlist() {
  const queryClient = useQueryClient();
  const { isAuthenticated } = useAuth();

  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => toState(await api.fetchWatchlistState()),
    staleTime: 0, // private, small, mutable dataset — correctness over cache hits
    enabled: isAuthenticated, // avoid firing a doomed-to-401 request on public pages
  });

  // Gated on the session as well: a signed-out reader has no list, whatever
  // the cache still holds.
  const state = (isAuthenticated && query.data) || EMPTY_STATE;

  // The mutations report their failures, but a failing *read* fell back to
  // EMPTY_STATE and looked exactly like "you haven't saved anything yet" —
  // which is how a 404 on the load path stayed invisible while only the add
  // button complained.
  useEffect(() => {
    if (!query.isError) return;
    toast.error('Could not load your list', {
      description: query.error instanceof Error ? query.error.message : undefined,
    });
  }, [query.isError, query.error]);

  /**
   * Refetches, unless an optimistic write is still on its way.
   *
   * Watching four episodes is four taps in a row. Refetching after each one
   * meant the answer to tap 1 could land after tap 3 had already been applied
   * on screen — the server's honest answer at that moment, and two episodes
   * stale by the time it arrived. So whichever write finishes last refetches
   * for all of them. `pending` is 1 when called from an optimistic write's own
   * onSettled, because that write still counts as in flight while it runs.
   */
  function refresh(pending = 0) {
    if (queryClient.isMutating({ mutationKey: OPTIMISTIC_KEY }) > pending) return;
    // Not returned: a save is done when the server says so, not when the
    // refreshed list has arrived as well.
    void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  }
  const invalidate = () => refresh();

  /** Puts the cache back after a failed optimistic write. Skipped while a
   *  later one is pending, since that would erase it too; the refetch that
   *  follows the last write sorts both out. */
  function rollback(previous: WatchlistState | undefined) {
    if (!previous || !queryClient.getQueryData(QUERY_KEY)) return;
    if (queryClient.isMutating({ mutationKey: OPTIMISTIC_KEY }) > 1) return;
    queryClient.setQueryData(QUERY_KEY, previous);
  }

  // Every mutation used to fail silently — no onError anywhere — so a broken
  // endpoint looked identical to a no-op click. Surface it instead.
  function onError(action: string) {
    return (err: unknown) =>
      toast.error(`Could not ${action}`, {
        description: err instanceof Error ? err.message : undefined,
      });
  }

  /** Writes need the owner cookie; without it the request is doomed, so say so
   * rather than firing it and swallowing the 401. */
  function requireLogin(): boolean {
    if (isAuthenticated) return true;
    toast.error('Log in to use your list', { description: 'Sign in with Google to save titles.' });
    return false;
  }

  const addMutation = useMutation({
    mutationFn: (vars: { movie: Movie; bucket: 'watchlist' | 'watchLater' | 'watched' | 'custom'; listId?: number }) =>
      api.addWatchlistItem(movieToAddBody(vars.movie, vars.bucket, vars.listId)),
    onSuccess: invalidate,
    onError: onError('add that title'),
  });

  const moveMutation = useMutation({
    mutationFn: (vars: { dbId: number; bucket: 'watchlist' | 'watchLater' | 'watched' | 'custom'; listId?: number | null }) =>
      api.moveWatchlistItem(vars.dbId, vars.bucket, vars.listId),
    onSuccess: invalidate,
    onError: onError('move that title'),
  });

  const progressMutation = useMutation({
    mutationKey: OPTIMISTIC_KEY,
    scope: { id: 'watchlist-progress' },
    mutationFn: (vars: { tmdbId: number; season: number | null; episode?: number }) =>
      api.setTitleProgress(vars.tmdbId, vars.season, vars.episode),
    // Optimistic, unlike the other writes here. Ticking off an episode is the
    // one action someone does repeatedly in a row, and a control that waits a
    // round trip before moving reads as broken by the third tap.
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<WatchlistState>(QUERY_KEY);
      queryClient.setQueryData<WatchlistState>(QUERY_KEY, (old) => {
        if (!old) return old;
        const next = { ...old.progress };
        const key = titleKey('tv', vars.tmdbId);
        if (vars.season === null) delete next[key];
        else next[key] = { season: vars.season, episode: vars.episode ?? 1 };
        return { ...old, progress: next };
      });
      return { previous };
    },
    onError: (err, _vars, context) => {
      rollback(context?.previous);
      onError('save your place')(err);
    },
    onSettled: () => refresh(1),
  });

  const opinionMutation = useMutation({
    mutationKey: OPTIMISTIC_KEY,
    scope: { id: 'watchlist-opinion' },
    mutationFn: (vars: { tmdbId: number; mediaType: string; liked: boolean | null }) =>
      api.setTitleOpinion(vars.tmdbId, vars.mediaType, vars.liked),
    // Optimistic: a thumb is a one-tap judgement and a control that waits for
    // a round trip before filling in reads as ignored.
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<WatchlistState>(QUERY_KEY);
      queryClient.setQueryData<WatchlistState>(QUERY_KEY, (old) => {
        if (!old) return old;
        const next = { ...old.opinions };
        const key = opinionKey(vars.mediaType, vars.tmdbId);
        if (vars.liked === null) delete next[key];
        else next[key] = vars.liked;
        return { ...old, opinions: next };
      });
      return { previous };
    },
    onError: (err, _vars, context) => {
      rollback(context?.previous);
      onError('save that')(err);
    },
    onSettled: () => refresh(1),
  });

  // The row each title was last marked seen as, for un-marking it before the
  // refreshed list has arrived with that id.
  const seenRows = useRef(new Map<string, number>());
  const seenMutation = useMutation({
    mutationKey: OPTIMISTIC_KEY,
    scope: { id: 'watchlist-seen' },
    mutationFn: async (vars: { movie: Movie; row: number | null }) => {
      const key = titleKey(vars.movie.mediaType, vars.movie.id);
      if (vars.row === null) {
        const saved = await api.addWatchlistItem(movieToAddBody(vars.movie, 'watched'));
        seenRows.current.set(key, saved.dbId);
        return;
      }
      const row = vars.row > 0 ? vars.row : seenRows.current.get(key);
      // No row means the save it would undo never happened.
      if (row !== undefined) await api.removeWatchlistItem(row);
      seenRows.current.delete(key);
    },
    // Optimistic: read from the last loaded list instead, a second tap to undo
    // the first was taken for another "seen", and the title stayed marked.
    onMutate: async ({ movie, row }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<WatchlistState>(QUERY_KEY);
      queryClient.setQueryData<WatchlistState>(QUERY_KEY, (old) => {
        if (!old) return old;
        const others = (items: WatchlistItem[]) =>
          items.filter((item) => item.id !== movie.id || item.mediaType !== movie.mediaType);
        const watched = others(old.watched);
        if (row !== null) return { ...old, watched };
        return {
          ...old,
          watchlist: others(old.watchlist),
          watchLater: others(old.watchLater),
          customListItems: Object.fromEntries(
            Object.entries(old.customListItems).map(([id, items]) => [id, others(items)]),
          ),
          // Negative until the server has given it a real row.
          watched: [{ ...movie, dbId: -movie.id, addedAt: Date.now() }, ...watched],
        };
      });
      return { previous };
    },
    onError: (err, _vars, context) => {
      rollback(context?.previous);
      onError('save that')(err);
    },
    onSettled: () => refresh(1),
  });

  const removeMutation = useMutation({
    mutationFn: (dbId: number) => api.removeWatchlistItem(dbId),
    onSuccess: invalidate,
    onError: onError('remove that title'),
  });

  const reorderMutation = useMutation({
    mutationKey: OPTIMISTIC_KEY,
    scope: { id: 'watchlist-reorder' },
    mutationFn: (vars: { bucket: 'watchlist' | 'watchLater'; orderedIds: number[]; items: WatchlistItem[] }) =>
      api.reorderBucket(vars.bucket, null, vars.orderedIds),
    // Drag-and-drop needs the new order to land the instant you drop the
    // card — waiting for the round trip (previously N sequential UPDATEs,
    // now one, but still a network hop) made every reorder look like it had
    // snapped back before catching up. Writing the already-computed order
    // straight into the cache here means the list never has to wait.
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<WatchlistState>(QUERY_KEY);
      queryClient.setQueryData<WatchlistState>(QUERY_KEY, (old) =>
        old ? { ...old, [vars.bucket]: vars.items } : old,
      );
      return { previous };
    },
    onError: (err, _vars, context) => {
      rollback(context?.previous);
      onError('save the new order')(err);
    },
    // Reconcile with the server either way: confirms the optimistic write on
    // success, and re-syncs past the rollback on error in case something else
    // changed the list in the meantime.
    onSettled: () => refresh(1),
  });

  const createListMutation = useMutation({
    mutationFn: (name: string) => api.createCustomList(name),
    onSuccess: invalidate,
    onError: onError('create that list'),
  });

  const renameListMutation = useMutation({
    mutationFn: (vars: { listId: number; name: string }) => api.renameCustomList(vars.listId, vars.name),
    onSuccess: invalidate,
    onError: onError('rename that list'),
  });

  const deleteListMutation = useMutation({
    mutationFn: (listId: number) => api.deleteCustomList(listId),
    onSuccess: invalidate,
    onError: onError('delete that list'),
  });

  /** Did it work? The failure itself is already on screen as a toast, so a
   *  button only needs the answer, never a rejection to handle. */
  const succeeded = (write: Promise<unknown>) => write.then(() => true, () => false);

  const addTo = async (movie: Movie, bucket: 'watchlist' | 'watchLater') =>
    requireLogin() && succeeded(addMutation.mutateAsync({ movie, bucket }));

  const addToWatchlist = (movie: Movie) => addTo(movie, 'watchlist');
  const addToWatchlistAsync = async (movie: Movie) => {
    if (!requireLogin()) return false;
    await addMutation.mutateAsync({ movie, bucket: 'watchlist' });
    return true;
  };
  const addToWatchLater = (movie: Movie) => addTo(movie, 'watchLater');

  const markWatched = (dbId: number) => succeeded(moveMutation.mutateAsync({ dbId, bucket: 'watched' }));

  /**
   * "I've seen this" / "no I haven't", from anywhere.
   *
   * `markWatched` above takes a dbId, which means the title has to already be
   * saved before it can be marked — the reason the watched bucket has stayed
   * almost empty. This takes the title itself, so a poster on Home or a
   * recommendation on a detail page can be marked in one tap by someone who
   * never intended to add it to anything.
   *
   * The add path needs no special casing for a title already sitting in
   * another bucket: addWatchlistItem is purge-then-insert, so the server moves
   * it rather than duplicating it (lib/watchlistDb.ts). Un-marking is a delete
   * rather than a move back, because there is nowhere to move back to —
   * "not seen" is the absence of a row, not a bucket of its own.
   */
  const toggleWatched = (movie: Movie) => {
    if (!requireLogin()) return;
    // From the cache, not `state`: that is from the last render, so the second
    // of two quick taps would repeat the first.
    const live = queryClient.getQueryData<WatchlistState>(QUERY_KEY);
    const existing = findWatched(live?.watched ?? [], movie);
    seenMutation.mutate({ movie, row: existing?.dbId ?? null });
  };

  // Recomputed per render rather than memoised: the watched bucket is a
  // handful of rows, and a stale set here would leave an eye lit on a title
  // that was just un-marked.
  /** Where this account is up to in a series, or null for one not started. */
  const progressFor = (tmdbId: number) => state.progress[titleKey('tv', tmdbId)] ?? null;
  const setProgress = (tmdbId: number, season: number | null, episode?: number) => {
    if (!requireLogin()) return;
    progressMutation.mutate({ tmdbId, season, episode });
  };

  /**
   * "Watched the next one."
   *
   * Reads the pointer out of the query cache at click time rather than taking
   * it from `state`, which is a value captured when the component last
   * rendered. Two taps in quick succession — someone marking off a couple of
   * episodes — would otherwise both compute their "next" from the same stale
   * pointer and the second would be a no-op. The optimistic write in onMutate
   * has already landed in the cache by then, so this sees it.
   */
  const advanceProgress = (tmdbId: number, seasons: SeasonSummary[]) => {
    if (!requireLogin()) return;
    const live = queryClient.getQueryData<WatchlistState>(QUERY_KEY);
    // Without the list there is no knowing where they are, and guessing
    // "the start" would overwrite it.
    if (!live) return;
    const current = live.progress?.[titleKey('tv', tmdbId)] ?? null;
    const next = nextEpisode(seasons, current);
    if (!next) return; // Already finished.
    progressMutation.mutate({ tmdbId, season: next.season, episode: next.episode });
  };

  /** true, false, or null for "not said". */
  const opinionFor = (mediaType: string, tmdbId: number): boolean | null =>
    state.opinions[opinionKey(mediaType, tmdbId)] ?? null;

  /**
   * Taps the thumb. Tapping the one already lit withdraws the opinion, which
   * is the only way back to "not said" — and it has to exist, because a
   * mis-tap that cannot be undone is worse than no control at all.
   */
  const setOpinion = (mediaType: string, tmdbId: number, liked: boolean | null) => {
    if (!requireLogin()) return;
    const current = opinionFor(mediaType, tmdbId);
    opinionMutation.mutate({ tmdbId, mediaType, liked: current === liked ? null : liked });
  };

  // Memoised on the bucket it is built from. Building the Set is cheap, but
  // its *identity* changes on every render, and anything downstream that
  // memoises against it then recomputes every render too — which is how the
  // duel's pool ended up being re-dealt, and a fresh TMDB batch fired, several
  // times per screen.
  const watchedKeySet = useMemo(() => watchedKeys(state.watched), [state.watched]);
  const isWatched = (mediaType: string, tmdbId: number) =>
    watchedKeySet.has(titleKey(mediaType, tmdbId));

  const removeFromList = (dbId: number) => removeMutation.mutate(dbId);

  const moveToWatchlist = (dbId: number) => succeeded(moveMutation.mutateAsync({ dbId, bucket: 'watchlist' }));

  const reorderWatchlist = (oldIndex: number, newIndex: number) => {
    const items = [...state.watchlist];
    const [moved] = items.splice(oldIndex, 1);
    items.splice(newIndex, 0, moved);
    reorderMutation.mutate({ bucket: 'watchlist', orderedIds: items.map((i) => i.dbId), items });
  };

  const reorderWatchLater = (oldIndex: number, newIndex: number) => {
    const items = [...state.watchLater];
    const [moved] = items.splice(oldIndex, 1);
    items.splice(newIndex, 0, moved);
    reorderMutation.mutate({ bucket: 'watchLater', orderedIds: items.map((i) => i.dbId), items });
  };

  const createList = (name: string) => {
    if (!requireLogin()) return;
    createListMutation.mutate(name);
  };
  const renameList = (listId: number, name: string) => succeeded(renameListMutation.mutateAsync({ listId, name }));
  const deleteList = (listId: number) => deleteListMutation.mutate(listId);

  const addToCustomList = (listId: number, movie: Movie) => {
    if (!requireLogin()) return;
    addMutation.mutate({ movie, bucket: 'custom', listId });
  };
  const removeFromCustomList = (_listId: number, dbId: number) => removeMutation.mutate(dbId);

  return {
    ...state,
    isLoading: query.isLoading,
    /** Nothing to show and the last try failed. A failed background refresh
     *  does not count: the list from before it is still good to look at. */
    isError: isAuthenticated && query.isError && !query.data,
    refetch: query.refetch,
    addToWatchlist,
    addToWatchlistAsync,
    addToWatchLater,
    markWatched,
    toggleWatched,
    isWatched,
    progressFor,
    setProgress,
    advanceProgress,
    opinionFor,
    setOpinion,
    watchedKeys: watchedKeySet,
    removeFromList,
    reorderWatchlist,
    reorderWatchLater,
    createList,
    renameList,
    deleteList,
    addToCustomList,
    removeFromCustomList,
    moveToWatchlist,
  };
}
