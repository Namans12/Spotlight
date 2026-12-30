import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Clapperboard, Loader2, Plus, RotateCcw, Sparkles, Tv } from 'lucide-react';
import { getYouMayAlsoLike } from '@/lib/tmdb';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { useAuth } from '@/hooks/useAuth';
import { useSignInState } from '@/hooks/useSignInState';
import { usePickPool } from '@/hooks/usePickPool';
import { fetchProvidersBatch, providerKey, providerStaleTime } from '@/lib/providers';
import { describeOffers, rankPicks, type PickCandidate } from '@/lib/pickScore';
import {
  bestMatch,
  nextPair,
  recordPick,
  explainWinner,
  DUEL_ROUNDS,
  type DuelCandidate,
  type DuelPick,
  type Weights,
} from '@/lib/duel';
import type { ProviderOffer } from '../../shared/types/availability';
import { PickTabs } from '@/components/layout/PickTabs';
import { mediaLabel } from '@/lib/format';
import { tmdbPosterFluid } from '@/lib/tmdbImage';
import { useDocumentMeta, siteUrl } from '@/hooks/useDocumentMeta';
import { staticRouteMeta } from '../../shared/seo';

const POOL_SIZE = 40;
/** Points of luck in each deal, so playing again is not the same quiz. */
const DEAL_LUCK = 12;
/** Titles like the last few picks, looked up for the answer. */
const FRESH_SEEDS = 2;
const FRESH_TITLES = 20;

/** null means "hasn't chosen yet": the picker screen renders instead of any duel. */
type MediaFilter = 'movie' | 'tv' | null;

const keyOf = (item: { mediaType: string; id: number }) => providerKey(item.mediaType, item.id);

/** A hand of posters, leaning toward the best fits and away from ones already shown. */
function deal(candidates: PickCandidate[], shown: Set<string>): PickCandidate[] {
  const fresh = candidates.filter((item) => !shown.has(keyOf(item)));
  return (fresh.length >= DUEL_ROUNDS * 2 ? fresh : candidates)
    .map((item) => ({ item, order: item.base + Math.random() * DEAL_LUCK }))
    .sort((a, b) => b.order - a.order)
    .slice(0, POOL_SIZE)
    .map(({ item }) => item);
}

/**
 * "I don't know what to watch."
 *
 * Two posters, pick one, five times. No questions, no genre checkboxes, no
 * curated list: a fixed question tree lands everyone on the same film.
 */
export default function Duel() {
  useDocumentMeta(staticRouteMeta('/duel', siteUrl()));
  const wl = useWatchlistContext();
  const { isAuthenticated } = useAuth();
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>(null);
  const [weights, setWeights] = useState<Weights>({});
  const [picks, setPicks] = useState<DuelPick[]>([]);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const shownBefore = useRef(new Set<string>());
  const lastChoice = useRef<string | null>(null);
  const source = usePickPool({ mediaType: mediaFilter ?? '', enabled: mediaFilter !== null });

  // Dealt once per run, into state. Derived instead, every refetch behind it
  // would swap the posters someone is choosing between.
  // Dealt again for a different account, whose list it was dealt from.
  const [dealt, setDealt] = useState<{ owner: number | null; items: PickCandidate[] } | null>(null);
  const pool = dealt?.owner === source.owner ? dealt.items : null;
  useEffect(() => {
    if (pool === null && source.ready) setDealt({ owner: source.owner, items: deal(source.candidates, shownBefore.current) });
  }, [pool, source.ready, source.candidates, source.owner]);

  const completed = picks.length >= DUEL_ROUNDS;
  const expansion = useQuery({ queryKey: ['duel-expand', picks.map((pick) => keyOf(pick.winner)).join(',')],
    queryFn: async () => {
      const results = await Promise.allSettled(picks.slice(-FRESH_SEEDS).map((pick) => getYouMayAlsoLike(pick.winner.mediaType, pick.winner.id)));
      return results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
    }, enabled: completed, retry: false });
  const expanded = useMemo(
    () => rankPicks([{ items: (expansion.data ?? []).filter((item) => item.mediaType === mediaFilter), origin: { kind: 'picked' } }],
      source.taste, { watchedKeys: source.seenKeys, limit: FRESH_TITLES }),
    [expansion.data, source.taste, source.seenKeys, mediaFilter],
  );
  const expandedDetails = useQuery({ queryKey: ['providers', expanded.map(keyOf).sort().join(',')],
    queryFn: () => fetchProvidersBatch(expanded), enabled: expanded.length > 0, retry: false, staleTime: providerStaleTime });
  const offersFor = (item: DuelCandidate): ProviderOffer[] | undefined =>
    expandedDetails.data?.availability?.[keyOf(item)] ?? source.offersFor(item.mediaType, item.id);

  // Checked again here: the list may have failed to load when these were dealt.
  const unseen = pool?.filter((item) => !source.seenKeys.has(keyOf(item)));
  const pair = unseen && picks.length < DUEL_ROUNDS ? nextPair(unseen, weights, seen) : null;
  const finished = picks.length > 0 && !pair;
  const winner = finished ? bestMatch(
    [...expanded.map((item) => ({ ...item, genres: expandedDetails.data?.genres[keyOf(item)] ?? item.genres, runtime: expandedDetails.data?.runtimes[keyOf(item)] })), ...(pool ?? [])]
      .filter((item) => !seen.has(keyOf(item)) && !wl.watchedKeys.has(keyOf(item))),
    weights, offersFor) : null;

  function choose(winnerCandidate: DuelCandidate, loserCandidate: DuelCandidate) {
    const choiceKey = [winnerCandidate, loserCandidate].map(c => `${c.mediaType}:${c.id}`).sort().join(',');
    if (lastChoice.current === choiceKey) return;
    lastChoice.current = choiceKey;
    const pick = { winner: winnerCandidate, loser: loserCandidate };
    setWeights((current) => recordPick(current, pick));
    setPicks((current) => [...current, pick]);
    setSeen((current) => {
      const next = new Set(current);
      next.add(`${winnerCandidate.mediaType}:${winnerCandidate.id}`);
      next.add(`${loserCandidate.mediaType}:${loserCandidate.id}`);
      return next;
    });
  }

  function restart() {
    lastChoice.current = null;
    seen.forEach((key) => shownBefore.current.add(key));
    setWeights({});
    setPicks([]);
    setSeen(new Set());
    setDealt(null);
  }

  function retry() {
    source.retrySources();
    restart();
  }

  /** Back to the picker screen entirely -- a real change of mind, not a
   *  replay of the same kind of duel. */
  function changeType() {
    setMediaFilter(null);
    restart();
  }

  if (mediaFilter === null) {
    return (
      <div className="space-y-6 max-w-3xl">
        <Header />
        <MediaPicker onChoose={setMediaFilter} />
      </div>
    );
  }

  if (pool === null) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="animate-spin text-accent" size={28} aria-hidden />
        <span role="status" className="sr-only">Finding titles to choose between</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <Header />

      <div className="flex items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary text-secondary-foreground font-medium">
          {mediaFilter === 'tv' ? <Tv size={16} /> : <Clapperboard size={16} />}
          {mediaFilter === 'tv' ? 'Shows' : 'Movies'}
        </span>
        <button type="button" onClick={changeType} className="text-muted-foreground hover:text-foreground underline">
          Change
        </button>
      </div>

      {pair ? (
        <>
          <div className="flex items-center gap-3">
            <div className="h-1 flex-1 rounded-full bg-secondary overflow-hidden">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${(picks.length / DUEL_ROUNDS) * 100}%` }}
              />
            </div>
            <span className="text-[11px] text-muted-foreground shrink-0">
              {picks.length + 1} of {DUEL_ROUNDS}
            </span>
          </div>

          <div className="grid grid-cols-2 max-w-xl gap-3 sm:gap-4">
            <PosterChoice candidate={pair[0]} onChoose={() => choose(pair[0], pair[1])} />
            <PosterChoice candidate={pair[1]} onChoose={() => choose(pair[1], pair[0])} />
          </div>
        </>
      ) : completed && (expansion.isFetching || (expanded.length > 0 && expandedDetails.isLoading)) ? (
        <p role="status">Finding a fresh match for your taste…</p>
      ) : winner ? (
        <Result
          winner={winner}
          weights={weights}
          offers={offersFor(winner)}
          signedIn={isAuthenticated}
          saved={wl.watchlist.some((item) => keyOf(item) === keyOf(winner))}
          onAgain={restart}
          onAdd={() => wl.addToWatchlist(winner)}
        />
      ) : (
        <NothingToOffer signedIn={isAuthenticated} onRetry={source.sourcesFailed ? retry : undefined} />
      )}
    </div>
  );
}

function Header() {
  return (
    <header className="space-y-1">
      <PickTabs />
      <h1 className="font-display text-3xl sm:text-4xl font-bold text-foreground">This or that?</h1>
      <p className="text-sm text-muted-foreground">
        Choose between five pairs. We use your picks to find a different title you might love.
      </p>
    </header>
  );
}

/**
 * Movie or show, decided before a single poster is dealt.
 *
 * Not a third duel round -- a reader who wants a two-hour film and one who
 * wants a ten-season commitment are answering different questions, and
 * mixing them into the same five rounds means half the choices are between
 * things that were never comparable in the first place.
 */
function MediaPicker({ onChoose }: { onChoose: (type: 'movie' | 'tv') => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 max-w-md">
      <button
        type="button"
        onClick={() => onChoose('movie')}
        className="flex flex-col items-center gap-2 rounded-2xl bg-card p-6 ring-1 ring-border hover:ring-accent active:scale-[0.98] transition-all"
      >
        <Clapperboard size={28} className="text-accent" />
        <span className="text-sm font-semibold text-foreground">Movies</span>
        <span className="text-[11px] text-muted-foreground">One sitting, tonight</span>
      </button>
      <button
        type="button"
        onClick={() => onChoose('tv')}
        className="flex flex-col items-center gap-2 rounded-2xl bg-card p-6 ring-1 ring-border hover:ring-accent active:scale-[0.98] transition-all"
      >
        <Tv size={28} className="text-accent" />
        <span className="text-sm font-semibold text-foreground">Shows</span>
        <span className="text-[11px] text-muted-foreground">Something to get into</span>
      </button>
    </div>
  );
}

function PosterChoice({ candidate, onChoose }: { candidate: DuelCandidate; onChoose: () => void }) {
  const poster = tmdbPosterFluid(
    candidate.posterPath ? `https://image.tmdb.org/t/p/w500${candidate.posterPath}` : null,
    [342, 500],
  );

  return (
    <button
      type="button"
      // The next pair is already here for a double-click's second click.
      onClick={(event) => {
        if (event.detail <= 1) onChoose();
      }}
      className="group text-left rounded-2xl overflow-hidden bg-secondary ring-1 ring-border hover:ring-accent focus-visible:ring-accent focus-visible:ring-2 active:scale-[0.98] transition-all"
    >
      <div className="relative aspect-[2/3] bg-secondary overflow-hidden">
        {poster && (
          <img
            // A new element per title, or the last poster stays up over the
            // new name until the next one has loaded.
            key={poster.src}
            src={poster.src}
            srcSet={poster.srcSet}
            sizes="(min-width: 640px) 320px, 45vw"
            alt=""
            decoding="async"
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        )}
      </div>
      <div className="p-3">
        <p className="text-sm font-semibold text-foreground leading-tight line-clamp-2">{candidate.title}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {[mediaLabel(candidate.mediaType), candidate.releaseDate?.slice(0, 4)].filter(Boolean).join(' · ')}
        </p>
      </div>
    </button>
  );
}

function Result({
  winner,
  weights,
  offers,
  signedIn,
  saved,
  onAgain,
  onAdd,
}: {
  winner: DuelCandidate;
  weights: Weights;
  offers: ProviderOffer[] | undefined;
  signedIn: boolean;
  saved: boolean;
  onAgain: () => void;
  onAdd: () => void;
}) {
  const poster = tmdbPosterFluid(
    winner.posterPath ? `https://image.tmdb.org/t/p/w500${winner.posterPath}` : null,
    [342, 500],
  );
  const why = explainWinner(winner, weights);
  const signInState = useSignInState();
  // The poster that was just chosen is gone, and keyboard focus with it.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <div className="rounded-2xl bg-card p-4 sm:p-5">
      <div className="flex gap-4">
        <div className="aspect-[2/3] w-28 sm:w-36 shrink-0 self-start rounded-xl overflow-hidden bg-secondary">
          {poster && <img src={poster.src} srcSet={poster.srcSet} sizes="144px" alt="" className="size-full object-cover" />}
        </div>
        <div className="min-w-0 flex flex-col">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-accent">
            <Sparkles size={14} /> Your discovery
          </p>
          <h2 ref={heading} tabIndex={-1} className="mt-1 font-display text-xl outline-none sm:text-2xl font-bold text-foreground leading-tight">
            {winner.title}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {[mediaLabel(winner.mediaType), winner.releaseDate?.slice(0, 4)].filter(Boolean).join(' · ')}
          </p>
          {/* Only when there is something true to say. A made-up reason is
              worse than none — it is the moment someone stops believing the
              rest of the page. */}
          {why && <p className="mt-2 text-sm text-foreground/90 leading-relaxed">{why}</p>}
          <p className="mt-2 text-xs text-muted-foreground">
            {offers?.length ? describeOffers(offers) : offers ? 'No India streaming listing found' : 'Availability unknown in India'}
          </p>

          <div className="mt-auto pt-3 flex flex-wrap gap-2">
            <Link
              to={`/title/${winner.mediaType}/${winner.id}`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-foreground text-xs font-semibold hover:brightness-110 active:scale-95 transition-all"
            >
              Where to watch
            </Link>
            {!signedIn ? (
              <Link to="/login" state={signInState} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-secondary text-secondary-foreground text-xs font-medium hover:bg-card-hover active:scale-95 transition-all">
                Sign in to save
              </Link>
            ) : (
              <button
                type="button"
                onClick={onAdd}
                disabled={saved}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-secondary text-secondary-foreground text-xs font-medium transition-all enabled:hover:bg-card-hover enabled:active:scale-95 disabled:opacity-70"
              >
                {saved ? <Check size={16} /> : <Plus size={16} />}
                {saved ? 'On your watchlist' : 'Watchlist'}
              </button>
            )}
            <button
              type="button"
              onClick={onAgain}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-secondary text-secondary-foreground text-xs font-medium hover:bg-card-hover active:scale-95 transition-all"
            >
              <RotateCcw size={16} /> Again
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Reached when there are not two things left to offer: TMDB could not be
 *  reached, or the reader has marked almost everything seen. */
function NothingToOffer({ signedIn, onRetry }: { signedIn: boolean; onRetry?: () => void }) {
  if (onRetry) {
    return (
      <div role="alert" className="rounded-xl bg-card p-6 space-y-3">
        <p className="text-sm text-foreground">Titles could not be loaded.</p>
        <button type="button" onClick={onRetry} className="px-4 py-2 rounded-lg bg-accent text-accent-foreground text-xs font-semibold hover:brightness-110 active:scale-95 transition-all">
          Try again
        </button>
      </div>
    );
  }
  return (
    <div className="rounded-xl bg-card p-6 space-y-3">
      <p className="text-sm text-foreground">Not enough to choose between right now.</p>
      <p className="text-sm text-muted-foreground leading-relaxed">
        {signedIn
          ? 'Almost everything on offer is already marked seen. Browse a little and this fills back up.'
          : 'We could not find enough released titles. Try again shortly or browse for a title.'}
      </p>
      <Link
        to="/browse"
        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-foreground text-xs font-semibold hover:brightness-110 active:scale-95 transition-all"
      >
        Browse titles
      </Link>
    </div>
  );
}
