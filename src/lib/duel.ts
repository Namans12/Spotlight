import { RUNTIME_BANDS } from '@/lib/watchNow';
import { attributeKeys, type Attributed } from '@/lib/titleAttributes';
import { availabilityTier, type PickCandidate } from '@/lib/pickScore';
import type { ProviderOffer } from '../../shared/types/availability';

export { attributeKeys };

/**
 * "I don't know what to watch."
 *
 * Two posters, pick one, repeat. The output is a single title and a sentence
 * saying why it won.
 *
 * The brief for this was explicit: not hard coded. A fixed set of questions —
 * "action or comedy? old or new?" — is a decision tree with a few dozen
 * leaves, so everyone who answers the same way lands on the same film, and
 * the film is always whatever was popular the week the list was written. So
 * there is no list here and no questions: the candidates are fetched live
 * (src/hooks/usePickPool.ts) and the picks reorder them.
 *
 * What makes it diverge rather than converge on the same few titles is that
 * the picks reweight the pool as you go. Two people who start from the same
 * eight posters and pick differently are looking at different candidates by
 * round three.
 */

/** A title plus the two fields the providers batch carries for free. Absent
 *  is fine — an attribute nobody knows simply casts no vote. */
export type DuelCandidate = Attributed;

/** Accumulated evidence, keyed "genre:Thriller", "lang:hi", "decade:2010s". */
export type Weights = Record<string, number>;

export interface DuelPick {
  winner: DuelCandidate;
  loser: DuelCandidate;
}

/** Enough picks to have said something, few enough not to be a chore. Five
 *  binary choices distinguish 32 outcomes, which is far more resolution than
 *  a pool of two dozen needs. */
export const DUEL_ROUNDS = 5;

/**
 * Updates the evidence from one choice.
 *
 * The important part is what is *not* penalised. If both posters are thrillers
 * and you pick one, "thriller" was not the deciding factor — it was held
 * constant across the choice, and docking it would be reading a preference out
 * of a coin flip. Only the attributes the loser had and the winner did not are
 * evidence against.
 *
 * The penalty is half the reward because a rejection is weaker evidence than a
 * choice: you picked the winner for some reason, but you rejected the loser
 * for one of several, and this cannot tell which.
 */
export function recordPick(weights: Weights, pick: DuelPick): Weights {
  const next = { ...weights };
  const winnerKeys = new Set(attributeKeys(pick.winner));

  for (const key of winnerKeys) next[key] = (next[key] ?? 0) + 1;
  for (const key of attributeKeys(pick.loser)) {
    if (winnerKeys.has(key)) continue;
    next[key] = (next[key] ?? 0) - 0.5;
  }
  return next;
}

/**
 * How well a candidate matches the evidence so far.
 *
 * One vote each for genre, language, type, decade and length. Genres are
 * averaged into theirs, so a title TMDB happens to list under five genres does
 * not outrank a better match listed under two. The votes are then added, not
 * averaged: something unknown counts as nothing either way, where an average
 * would let a title with little on record be judged only on what it happens
 * to match.
 */
export function scoreCandidate(candidate: DuelCandidate, weights: Weights): number {
  const total = (keys: string[]) => keys.reduce((sum, key) => sum + (weights[key] ?? 0), 0);
  const keys = attributeKeys(candidate);
  const genres = keys.filter((key) => key.startsWith('genre:'));
  const rest = keys.filter((key) => !key.startsWith('genre:'));
  return (genres.length ? total(genres) / genres.length : 0) + total(rest);
}

function candidateKey(candidate: DuelCandidate): string {
  return `${candidate.mediaType}:${candidate.id}`;
}

/**
 * The next two posters.
 *
 * One is the current front-runner; the other is the most *different* title
 * among the next few. Pairing the top two would ask the reader to separate
 * two titles the evidence already says are alike, which teaches nothing —
 * a choice is only worth making if the answer changes something.
 *
 * Returns null when there is nothing left to ask.
 */
export function nextPair(
  pool: DuelCandidate[],
  weights: Weights,
  seen: Set<string>,
): [DuelCandidate, DuelCandidate] | null {
  const remaining = pool.filter((c) => !seen.has(candidateKey(c)));
  if (remaining.length < 2) return null;

  const ranked = [...remaining].sort((a, b) => scoreCandidate(b, weights) - scoreCandidate(a, weights));
  const leader = ranked[0];
  const leaderKeys = new Set(attributeKeys(leader));

  // Among a shortlist of plausible titles, not the whole tail. The floor of
  // four matters more than the half: "top half" is one title once the pool is
  // down to four, and a shortlist of one is not a choice.
  const near = ranked.slice(1, Math.max(4, Math.ceil(ranked.length / 2)));
  // A title with no genres differs from everything only by being unknown.
  const described = near.filter((candidate) => candidate.genres?.length);
  const shortlist = described.length ? described : near;
  let challenger = shortlist[0];
  let leastShared = Infinity;

  for (const candidate of shortlist) {
    const keys = attributeKeys(candidate);
    // A share of what is known, or the title with the least on record wins.
    const shared = keys.filter((key) => leaderKeys.has(key)).length / keys.length;
    if (shared < leastShared) {
      leastShared = shared;
      challenger = candidate;
    }
  }

  return [leader, challenger];
}

/** Points one unit of pick evidence is worth beside a title's base score. */
const PICK_POINTS = 6;

/** The best answer to a finished duel: watchable in India first, then the picks and the title's own merit together. */
export function bestMatch(items: PickCandidate[], weights: Weights, offersFor: (item: PickCandidate) => ProviderOffer[] | undefined): PickCandidate | null {
  const score = (item: PickCandidate) => item.base + PICK_POINTS * scoreCandidate(item, weights);
  return [...items].sort((a, b) => availabilityTier(offersFor(a)) - availabilityTier(offersFor(b)) || score(b) - score(a))[0] ?? null;
}

const ATTRIBUTE_PHRASES: Record<string, (value: string) => string> = {
  genre: (value) => value.toLowerCase(),
  decade: (value) => `from the ${value}`,
  runtime: (value) => RUNTIME_BANDS.find((b) => b.id === value)?.label.toLowerCase() ?? value,
};

/**
 * Why this one won, in the reader's own terms.
 *
 * Only attributes with real positive evidence behind them are named, and only
 * ones the winner actually has. A justification that cites something the
 * winner does not have is worse than no justification: it is the moment
 * someone stops believing the rest of the page.
 *
 * Language is deliberately left out — the reader knows what language they
 * watch in, and "you kept choosing Hindi" reads as an observation about them
 * rather than about the films. So is film or series, which they chose before
 * the first pair.
 */
export function explainWinner(winner: DuelCandidate, weights: Weights): string | null {
  const reasons = attributeKeys(winner)
    .filter((key) => !key.startsWith('lang:') && !key.startsWith('type:'))
    .map((key) => ({ key, weight: weights[key] ?? 0 }))
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 2);
  if (reasons.length === 0) return null;

  const phrases = (entries: typeof reasons) => entries.map(({ key }) => {
    const [kind, ...rest] = key.split(':');
    const value = rest.join(':');
    return ATTRIBUTE_PHRASES[kind]?.(value) ?? value;
  }).join(', ');
  // One pick is a match, not a habit.
  const repeated = reasons.filter((entry) => entry.weight >= 2);
  return repeated.length ? `You kept choosing ${phrases(repeated)}.` : `Matches your picks: ${phrases(reasons)}.`;
}
