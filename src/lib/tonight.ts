import type { ProviderOffer } from '../../shared/types/availability';
import { scoreCandidate, type DuelCandidate, type Weights } from '@/lib/duel';
import { languageName } from '@/lib/languages';
import { availabilityTier, diversify, pickReasons, type PickCandidate, type PickTaste } from '@/lib/pickScore';

export const MOODS = {
  light: { label: 'Light & funny', genres: ['Comedy', 'Family'] },
  suspense: { label: 'Suspenseful', genres: ['Thriller', 'Mystery', 'Crime'] },
  // Shows only have the paired genres; films only have the single ones.
  adventure: { label: 'Adventurous', genres: ['Adventure', 'Action', 'Fantasy', 'Action & Adventure', 'Sci-Fi & Fantasy'] },
  thoughtful: { label: 'Thoughtful', genres: ['Drama', 'Documentary'] },
} as const;
export type Mood = keyof typeof MOODS;
export interface TonightFilters {
  mood: Mood | '';
  maxMinutes: number | null;
  language: string;
  services: string[];
  includeRentBuy: boolean;
  mediaType: 'movie' | 'tv' | '';
}
export interface TonightChoice {
  candidate: DuelCandidate;
  /** One line each, all true of this title. */
  reasons: string[];
  offers: ProviderOffer[] | undefined;
  score: number;
}

/** Hard constraints require evidence; mood and optional Duel picks only rank. */
export function rankTonight(
  candidates: DuelCandidate[], filters: TonightFilters, weights: Weights,
  offersFor: (type: string, id: number) => ProviderOffer[] | undefined,
  feedback: Weights = {},
): TonightChoice[] {
  const moodGenres = filters.mood ? MOODS[filters.mood].genres as readonly string[] : [];
  const wanted = new Set(filters.services);
  const eligibleTypes = new Set(filters.includeRentBuy ? ['subscription', 'free', 'ads', 'rent', 'buy'] : ['subscription', 'free', 'ads']);
  const moodWeights: Weights = { ...weights };
  for (const [key, value] of Object.entries(feedback)) moodWeights[key] = (moodWeights[key] ?? 0) + value;
  for (const genre of moodGenres) moodWeights[`genre:${genre}`] = (moodWeights[`genre:${genre}`] ?? 0) + 2;
  return candidates.flatMap((candidate, index) => {
    const offers = offersFor(candidate.mediaType, candidate.id);
    if (filters.mediaType && candidate.mediaType !== filters.mediaType) return [];
    if (filters.language && candidate.originalLanguage?.toLowerCase() !== filters.language) return [];
    if (filters.maxMinutes && (!candidate.runtime || candidate.runtime > filters.maxMinutes)) return [];
    const matching = (offers ?? []).filter(offer => wanted.has(offer.provider) && eligibleTypes.has(offer.type));
    if (wanted.size && matching.length === 0) return [];
    const reasons: string[] = [];
    const genre = candidate.genres?.find(g => moodGenres.includes(g));
    if (genre) reasons.push(`${genre} genre fits your mood preference`);
    if (filters.maxMinutes && candidate.runtime) reasons.push(`${candidate.runtime} min${candidate.mediaType === 'tv' ? ' per episode' : ''}`);
    if (filters.language) reasons.push(`Original language: ${languageName(candidate.originalLanguage)}`);
    if (matching.length) reasons.push(`Reported on ${matching.map(o => `${o.provider} (${o.type === 'ads' ? 'with ads' : o.type})`).join(', ')}`);
    if (Object.keys(weights).length && scoreCandidate(candidate, weights) > 0) reasons.push('Shares attributes with your Duel choice');
    if (!reasons.length) reasons.push('From your list or current discovery');
    return [{ candidate, offers, reasons, score: scoreCandidate(candidate, moodWeights), index }];
  }).sort((a, b) => b.score - a.score || a.index - b.index);
}

const REASONS_SHOWN = 3;

/** The Tonight page's own order: what can be watched first, then the best fit, mixed in threes. */
export function tonightPicks(
  candidates: PickCandidate[], filters: TonightFilters, taste: PickTaste,
  offersFor: (type: string, id: number) => ProviderOffer[] | undefined,
  feedback: Weights = {},
): TonightChoice[] {
  const moodGenres = filters.mood ? MOODS[filters.mood].genres as readonly string[] : null;
  const fitting = candidates.filter((item) => !moodGenres || !item.genres?.length || item.genres.some((genre) => moodGenres.includes(genre)));
  const byKey = new Map(fitting.map((item) => [`${item.mediaType}:${item.id}`, item]));
  const ranked = rankTonight(fitting, filters, {}, offersFor, feedback).map((choice) => {
    const candidate = byKey.get(`${choice.candidate.mediaType}:${choice.candidate.id}`)!;
    const moodGenre = moodGenres && candidate.genres?.find((genre) => moodGenres.includes(genre));
    const specific = [
      moodGenre && `${moodGenre} fits your mood`,
      filters.maxMinutes && candidate.runtime && `${candidate.runtime} min${candidate.mediaType === 'tv' ? ' per episode' : ''}`,
    ].filter((reason): reason is string => Boolean(reason));
    return { choice: { ...choice, candidate, score: candidate.base + 10 * choice.score,
      reasons: [...specific, ...pickReasons(candidate, taste)].slice(0, REASONS_SHOWN) },
      tier: availabilityTier(choice.offers, filters.includeRentBuy) };
  }).sort((a, b) => a.tier - b.tier || b.choice.score - a.choice.score);
  return diversify(ranked, (entry) => ({ candidate: entry.choice.candidate, tier: entry.tier }),
    { mixLanguages: !filters.language, mixTypes: !filters.mediaType }).map((entry) => entry.choice);
}
