import { describe, expect, it } from 'vitest';
import { rankTonight, tonightPicks, type TonightFilters } from './tonight';
import { buildPickTaste, type PickCandidate } from './pickScore';
import type { DuelCandidate } from './duel';
import type { ProviderOffer } from '../../shared/types/availability';
const candidate = (id: number, over: Partial<DuelCandidate> = {}): DuelCandidate => ({ id, title: `Title ${id}`,
  mediaType: 'movie', posterPath: '/poster.jpg', overview: '', releaseDate: '2020-01-01', voteAverage: 7,
  originalLanguage: 'en', genres: ['Comedy'], runtime: 90, ...over });
const filters: TonightFilters = { mood: '', maxMinutes: null, language: '', services: [], includeRentBuy: false, mediaType: '' };
const offers: Record<number, ProviderOffer[]> = {
  1: [{ provider: 'Netflix', type: 'rent' }, { provider: 'ZEE5', type: 'subscription' }],
  2: [{ provider: 'Netflix', type: 'subscription' }], 3: [],
};
const lookup = (_type: string, id: number) => offers[id];

describe('Tonight ranking', () => {
  it('uses genres as an explainable mood preference, not a hard claim', () => {
    const result = rankTonight([candidate(1, { genres: ['Drama'] }), candidate(2)], { ...filters, mood: 'light' }, {}, lookup);
    expect(result[0].candidate.id).toBe(2);
    expect(result[0].reasons).toContain('Comedy genre fits your mood preference');
    expect(result).toHaveLength(2);
  });
  it('requires time and original language evidence when selected', () => {
    const items = [candidate(1), candidate(2, { runtime: undefined }), candidate(3, { originalLanguage: 'hi' })];
    expect(rankTonight(items, { ...filters, maxMinutes: 90, language: 'en' }, {}, lookup).map(x => x.candidate.id)).toEqual([1]);
  });
  it('matches the selected service and allowed payment on the same offer', () => {
    const items = [candidate(1), candidate(2), candidate(3)];
    expect(rankTonight(items, { ...filters, services: ['Netflix'] }, {}, lookup).map(x => x.candidate.id)).toEqual([2]);
    expect(rankTonight(items, { ...filters, services: ['Netflix'], includeRentBuy: true }, {}, lookup).map(x => x.candidate.id)).toEqual([1, 2]);
  });
  it('does not match a standalone service to its separately listed channel add-on', () => {
    const channel = () => [{ provider: 'MUBI Amazon Channel', type: 'subscription' as const }];
    expect(rankTonight([candidate(1)], { ...filters, services: ['MUBI'] }, {}, channel)).toEqual([]);
    expect(rankTonight([candidate(1)], { ...filters, services: ['MUBI Amazon Channel'] }, {}, channel)).toHaveLength(1);
  });
  it('does not imply that empty or missing provider data is unavailable', () => {
    const result = rankTonight([candidate(3), candidate(4)], filters, {}, lookup);
    expect(result).toHaveLength(2);
    expect(result.map(x => x.offers)).toEqual([[], undefined]);
  });
  it('uses Duel weights and explains only supported matching attributes', () => {
    const result = rankTonight([candidate(1, { genres: ['Drama'] }), candidate(2)], filters, { 'genre:Comedy': 1 }, lookup);
    expect(result[0].candidate.id).toBe(2);
    expect(result[0].reasons).toContain('Shares attributes with your Duel choice');
  });
  it('applies feedback without relaxing availability filters', () => {
    const items = [candidate(1, { genres: ['Drama'] }), candidate(2), candidate(3, { genres: ['Drama'] })];
    const selected = { ...filters, services: ['Netflix'] };
    const baseline = rankTonight(items, selected, {}, lookup);
    expect(rankTonight(items, selected, {}, lookup, {})).toEqual(baseline);
    const result = rankTonight(items, selected, {}, lookup, { 'genre:Comedy': -1 });
    expect(result.map(x => x.candidate.id)).toEqual([2]);
    expect(rankTonight(items, filters, {}, lookup, { 'genre:Comedy': -1 })[0].candidate.genres).toEqual(['Drama']);
  });
});

describe('Tonight picks', () => {
  const taste = buildPickTaste({ watchlist: [], watchLater: [], watched: [], opinions: {} }, () => undefined);
  const pick = (id: number, base: number, over: Partial<PickCandidate> = {}): PickCandidate => ({ ...candidate(id), base, rank: id, ...over });
  const ids = (items: PickCandidate[], over: Partial<TonightFilters> = {}, offersFor: typeof lookup | (() => undefined) = lookup) =>
    tonightPicks(items, { ...filters, ...over }, taste, offersFor).map((choice) => choice.candidate.id);

  it('puts what streams first, then unknown or paid, then what is not listed, whatever they score', () => {
    const paid = pick(5, 60);
    const offersFor = (_type: string, id: number) => (id === 5 ? [{ provider: 'Apple TV', type: 'rent' as const }] : offers[id]);
    expect(tonightPicks([pick(3, 90), pick(4, 50), paid, pick(2, 10)], filters, taste, offersFor).map((x) => x.candidate.id)).toEqual([2, 5, 4, 3]);
  });
  it('ranks on fit alone when no availability could be checked', () => {
    expect(ids([pick(2, 10), pick(3, 90), pick(4, 50)], {}, () => undefined)).toEqual([3, 4, 2]);
  });
  it('treats a mood as a filter, but not against a title whose genres are unknown', () => {
    const items = [pick(1, 90, { genres: ['Drama'] }), pick(2, 10), pick(4, 5, { genres: undefined })];
    expect(ids(items, { mood: 'light' })).toEqual([2, 4]);
  });
  it('finds adventurous shows, which TMDB files under paired genres, and thriller films', () => {
    const show = pick(1, 10, { mediaType: 'tv', genres: ['Action & Adventure'] });
    const fantasy = pick(2, 5, { mediaType: 'tv', genres: ['Sci-Fi & Fantasy'] });
    expect(ids([show, fantasy, pick(4, 50)], { mood: 'adventure' })).toEqual([1, 2]);
    expect(ids([pick(2, 5, { genres: ['Thriller'] }), pick(4, 50)], { mood: 'suspense' })).toEqual([2]);
  });
  it('gives at most three reasons, each true of the title', () => {
    const [choice] = tonightPicks([pick(2, 10, { origin: { kind: 'saved', seedTitle: 'Queen' }, voteAverage: 7.8, voteCount: 1240 })],
      { ...filters, mood: 'light', maxMinutes: 120 }, taste, lookup);
    expect(choice.reasons).toEqual(['Comedy fits your mood', '90 min', 'Because you saved Queen']);
  });
  it('lets feedback push similar titles down', () => {
    const items = [pick(1, 20), pick(2, 15, { genres: ['Drama'] })];
    expect(tonightPicks(items, filters, taste, lookup, { 'genre:Comedy': -1 }).map((x) => x.candidate.id)).toEqual([2, 1]);
  });
});
