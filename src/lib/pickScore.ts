import type { ProviderOffer } from '../../shared/types/availability';
import type { DuelCandidate } from '@/lib/duel';
import type { WatchlistItem } from '@/types/movie';
import { eligibleTitles, todayInIndia } from '@/lib/duelPool';
import { genreNames, isIndianLanguage } from '@/lib/genres';
import { opinionKey, type Opinions } from '@/lib/taste';

/**
 * How Tonight and Can't decide choose what to offer.
 *
 * score = 40 taste + 25 quality + 10 recency + 10 popularity + where it came
 * from + a little daily variety. Whether it can be watched in India is not
 * worth points: it sorts titles into tiers first (see availabilityTier).
 */

export interface PickLibrary {
  watchlist: WatchlistItem[];
  watchLater: WatchlistItem[];
  watched: WatchlistItem[];
  opinions: Opinions;
}

export interface PickTaste {
  /** Keyed "genre:Drama" and "lang:hi", each between -1 and 1. */
  weights: Record<string, number>;
  /** How many liked titles have each genre. */
  likedGenres: Record<string, number>;
  /** Total strength of what we know about languages. */
  languageEvidence: number;
}

/** Why a title is in the running, beyond being popular. */
export type PickOrigin =
  | { kind: 'watchlist' | 'watchLater' | 'picked' }
  | { kind: 'liked' | 'saved'; seedTitle: string };

export interface PickCandidate extends DuelCandidate {
  base: number;
  origin?: PickOrigin;
  /** Place in the popularity-ordered list it came from, 0 first. */
  rank?: number;
}

const ORIGIN_BONUS: Record<PickOrigin['kind'], number> = { liked: 12, picked: 12, watchlist: 10, watchLater: 10, saved: 8 };
const LANE_LENGTH = 40;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Pulls a weight toward zero until there is more than one title behind it. */
const DOUBT = 3;

const titleKey = (item: { mediaType: string; id: number }) => `${item.mediaType}:${item.id}`;

export function genresOf(item: DuelCandidate): string[] {
  return item.genres ?? genreNames(item.mediaType, item.genreIds) ?? [];
}

/** Titles that say most about taste, for looking up the genres we do not store. */
export function tasteTitles(library: PickLibrary, limit: number): WatchlistItem[] {
  const newest = (items: WatchlistItem[]) => [...items].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
  const all = [...library.watched, ...library.watchlist, ...library.watchLater];
  const rated = newest(all.filter((item) => library.opinions[opinionKey(item.mediaType, item.id)] !== undefined));
  const seen = new Set<string>();
  return [...rated, ...newest([...library.watchlist, ...library.watchLater])]
    .filter((item) => !seen.has(titleKey(item)) && seen.add(titleKey(item)))
    .slice(0, limit);
}

/** At most two titles to ask for more like: liked ones first, then the newest saves. */
export function pickSeeds(library: PickLibrary): { item: WatchlistItem; kind: 'liked' | 'saved' }[] {
  const liked = tasteTitles(library, Infinity).filter((item) => library.opinions[opinionKey(item.mediaType, item.id)] === true);
  const likedKeys = new Set(liked.map(titleKey));
  const saved = [...library.watchlist, ...library.watchLater]
    .filter((item) => !likedKeys.has(titleKey(item)) && library.opinions[opinionKey(item.mediaType, item.id)] !== false)
    .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
  return [...liked.map((item) => ({ item, kind: 'liked' as const })), ...saved.map((item) => ({ item, kind: 'saved' as const }))].slice(0, 2);
}

export function buildPickTaste(library: PickLibrary, genresFor: (item: WatchlistItem) => string[] | undefined): PickTaste {
  const net: Record<string, number> = {};
  const total: Record<string, number> = {};
  const likedGenres: Record<string, number> = {};
  let languageEvidence = 0;
  const add = (key: string, signal: number) => {
    net[key] = (net[key] ?? 0) + signal;
    total[key] = (total[key] ?? 0) + Math.abs(signal);
  };

  const seen = new Set<string>();
  for (const [items, saved] of [[library.watched, false], [library.watchlist, true], [library.watchLater, true]] as const) {
    for (const item of items) {
      if (seen.has(titleKey(item))) continue;
      seen.add(titleKey(item));
      const opinion = library.opinions[opinionKey(item.mediaType, item.id)];
      // Having seen something says which languages you watch, not that you want more like it.
      const signal = opinion === true ? 3 : opinion === false ? -3 : saved ? 1 : 0.25;
      if (item.originalLanguage) {
        add(`lang:${item.originalLanguage}`, signal);
        languageEvidence += Math.abs(signal);
      }
      if (opinion === undefined && !saved) continue;
      for (const genre of new Set(genresFor(item) ?? [])) {
        add(`genre:${genre}`, signal);
        if (opinion) likedGenres[genre] = (likedGenres[genre] ?? 0) + 1;
      }
    }
  }
  const weights = Object.fromEntries(Object.keys(net).map((key) => [key, net[key] / (total[key] + DOUBT)]));
  return { weights, likedGenres, languageEvidence };
}

function tasteFit(item: DuelCandidate, taste: PickTaste): number {
  const genres = genresOf(item);
  const genreFit = genres.length ? genres.reduce((sum, genre) => sum + (taste.weights[`genre:${genre}`] ?? 0), 0) / genres.length : 0;
  return 0.6 * genreFit + 0.4 * (taste.weights[`lang:${item.originalLanguage}`] ?? 0);
}

/** 0 to 1. A rating from a handful of votes counts as roughly average. */
function quality(item: DuelCandidate): number {
  const votes = item.voteCount ?? 0;
  const doubt = isIndianLanguage(item.originalLanguage) ? 50 : 500;
  const rating = (votes * item.voteAverage + doubt * 6.5) / (votes + doubt);
  return Math.min(1, Math.max(0, (rating - 5) / 3.5));
}

/** 0 to 1, the same all day for one title, so picks change daily but not mid-visit. */
function dailyDraw(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return ((hash ^ (hash >>> 15)) >>> 0) / 2 ** 32;
}

export function basePickScore(item: DuelCandidate & Pick<PickCandidate, 'origin' | 'rank'>, taste: PickTaste, today = todayInIndia()): number {
  const age = (Date.parse(today) - Date.parse(item.releaseDate)) / (365.25 * DAY_MS);
  // This is an app for India, so lead with Indian titles until someone's own
  // list says which languages they watch.
  const homeBonus = isIndianLanguage(item.originalLanguage) ? 8 * (DOUBT / (DOUBT + taste.languageEvidence)) : 0;
  return 40 * tasteFit(item, taste) +
    25 * quality(item) +
    10 * Math.max(0, 1 - (Number.isFinite(age) ? age : 10) / 10) +
    (item.rank === undefined ? 0 : 10 * Math.max(0, 1 - item.rank / LANE_LENGTH)) +
    (item.origin ? ORIGIN_BONUS[item.origin.kind] : 0) +
    homeBonus +
    3 * dailyDraw(`${titleKey(item)}@${today}`);
}

export interface PickSource {
  items: DuelCandidate[];
  origin?: PickOrigin;
  /** The items arrive in popularity order. */
  ranked?: boolean;
}

/** Everything worth offering from these sources, best first. */
export function rankPicks(sources: PickSource[], taste: PickTaste,
  { watchedKeys, limit, today = todayInIndia() }: { watchedKeys: Set<string>; limit: number; today?: string }): PickCandidate[] {
  // One entry per title that remembers everything its sources knew: a saved
  // title has no vote count, and the same title in a popular list does.
  const merged = new Map<string, DuelCandidate & Pick<PickCandidate, 'origin' | 'rank'>>();
  for (const source of sources) {
    source.items.forEach((item, index) => {
      const known = merged.get(titleKey(item));
      const rank = source.ranked ? Math.min(index, known?.rank ?? Infinity) : known?.rank;
      const origin = !known?.origin || (source.origin && ORIGIN_BONUS[source.origin.kind] > ORIGIN_BONUS[known.origin.kind])
        ? source.origin ?? known?.origin : known.origin;
      merged.set(titleKey(item), { ...item, ...known, genreIds: known?.genreIds ?? item.genreIds, voteCount: known?.voteCount ?? item.voteCount, rank, origin });
    });
  }
  const scored = eligibleTitles([...merged.values()], { watchedKeys, today })
    .map((item) => ({ ...item, genres: genresOf(item).length ? genresOf(item) : undefined, base: basePickScore(item, taste, today) }))
    .sort((a, b) => b.base - a.base);
  // A long watchlist would otherwise be all anyone is offered.
  let savedLeft = Math.ceil(limit / 3);
  return scored.filter((item) => !isSaved(item) || (savedLeft -= 1) >= 0).slice(0, limit);
}

export function isSaved(item: Pick<PickCandidate, 'origin'>): boolean {
  return item.origin?.kind === 'watchlist' || item.origin?.kind === 'watchLater';
}

/** 0 can be watched now, 1 not known or costs extra, 2 not listed in India. */
export function availabilityTier(offers: ProviderOffer[] | undefined, payingIsFine = false): 0 | 1 | 2 {
  if (!offers) return 1;
  if (offers.length === 0) return 2;
  return payingIsFine || offers.some((offer) => offer.type !== 'rent' && offer.type !== 'buy') ? 0 : 1;
}

/** Each service once: what it streams on, then what it can only be rented or bought on. */
function offersByService(offers: ProviderOffer[]): { streams: string[]; pays: string[] } {
  const types = new Map<string, Set<string>>();
  for (const { provider, type } of offers) types.set(provider, (types.get(provider) ?? new Set()).add(type));
  const streams: string[] = [];
  const pays: string[] = [];
  for (const [provider, kinds] of types) {
    if (kinds.has('subscription')) streams.push(provider);
    else if (kinds.has('free')) streams.push(`${provider} (free)`);
    else if (kinds.has('ads')) streams.push(`${provider} (free with ads)`);
    else pays.push(`${provider} (${['rent', 'buy'].filter((kind) => kinds.has(kind)).join(' or ')})`);
  }
  return { streams, pays };
}

/** Every service, streaming first: "Netflix · Apple TV (rent or buy)". */
export function listOffers(offers: ProviderOffer[]): string {
  const { streams, pays } = offersByService(offers);
  return [...streams, ...pays].join(' · ');
}

/** One line for a pick. What costs extra is only worth its room when nothing streams. */
export function describeOffers(offers: ProviderOffer[]): string {
  const { streams, pays } = offersByService(offers);
  return `In India on ${(streams.length ? streams : pays).join(', ')}`;
}

/** Facts only, strongest first: a reason that is not true costs the whole page its credibility. */
export function pickReasons(item: PickCandidate, taste: PickTaste): string[] {
  const reasons: string[] = [];
  if (item.origin?.kind === 'watchlist') reasons.push('On your watchlist');
  if (item.origin?.kind === 'watchLater') reasons.push('In your Watch Later list');
  if (item.origin?.kind === 'liked') reasons.push(`Because you liked ${item.origin.seedTitle}`);
  if (item.origin?.kind === 'saved') reasons.push(`Because you saved ${item.origin.seedTitle}`);

  const genre = genresOf(item)
    .filter((name) => (taste.likedGenres[name] ?? 0) > 0 && (taste.weights[`genre:${name}`] ?? 0) > 0)
    .sort((a, b) => taste.likedGenres[b] - taste.likedGenres[a])[0];
  if (genre) {
    const count = taste.likedGenres[genre];
    reasons.push(`${genre}, like ${count} ${count === 1 ? 'title' : 'titles'} you liked`);
  }
  if ((item.voteCount ?? 0) >= 50 && item.voteAverage >= 7) {
    reasons.push(`${item.voteAverage.toFixed(1)} on TMDB from ${item.voteCount!.toLocaleString('en-IN')} votes`);
  }
  if (!reasons.length && item.rank !== undefined) reasons.push('Popular on TMDB right now');
  return reasons;
}

/** How far down the list variety may reach for a better mix. */
const REACH = 20;

/**
 * Reorders so that each group of three is a real choice: not three of the same
 * genre or language, not a wall of your own saved titles, and a film beside a
 * show. Never lifts a title past one that is easier to watch.
 */
export function diversify<T>(ranked: T[], details: (entry: T) => { candidate: PickCandidate; tier: number },
  { mixLanguages, mixTypes }: { mixLanguages: boolean; mixTypes: boolean }): T[] {
  const left = [...ranked];
  const out: T[] = [];
  while (left.length) {
    const group = out.slice(out.length - (out.length % 3)).map((entry) => details(entry).candidate);
    const tier = details(left[0]).tier;
    const reachable = left.slice(0, REACH).filter((entry) => details(entry).tier === tier);
    const repeats = (entry: T, of: (item: PickCandidate) => unknown, allowed: number) => {
      const value = of(details(entry).candidate);
      return value !== undefined && group.filter((item) => of(item) === value).length >= allowed;
    };
    const rules: ((entry: T) => boolean)[] = [
      (entry) => !repeats(entry, (item) => isSaved(item) || undefined, 1),
      (entry) => !mixTypes || !repeats(entry, (item) => item.mediaType, 2),
      (entry) => !repeats(entry, (item) => genresOf(item)[0], 2),
      (entry) => !mixLanguages || !repeats(entry, (item) => item.originalLanguage, 2),
    ];
    // Rules give way from the last one back when nothing in reach meets them all.
    let next: T | undefined;
    for (let kept = rules.length; next === undefined && kept >= 0; kept -= 1) {
      next = reachable.find((entry) => rules.slice(0, kept).every((rule) => rule(entry)));
    }
    left.splice(left.indexOf(next!), 1);
    out.push(next!);
  }
  return out;
}
