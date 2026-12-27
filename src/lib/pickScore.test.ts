import { describe, expect, it } from 'vitest';
import {
  availabilityTier, basePickScore, buildPickTaste, diversify, pickReasons, pickSeeds, rankPicks, tasteTitles,
  type PickCandidate, type PickLibrary,
} from './pickScore';
import type { DuelCandidate } from './duel';
import type { WatchlistItem } from '@/types/movie';

const TODAY = '2026-12-27';
const NONE = new Set<string>();
const title = (id: number, over: Partial<DuelCandidate> = {}): DuelCandidate => ({
  id, title: `Title ${id}`, mediaType: 'movie', posterPath: '/p.jpg', overview: '', releaseDate: '2020-01-01',
  voteAverage: 7, voteCount: 1000, originalLanguage: 'en', genres: ['Drama'], ...over,
});
const item = (id: number, over: Partial<WatchlistItem> = {}): WatchlistItem => ({
  id, title: `Title ${id}`, mediaType: 'movie', posterPath: '/p.jpg', overview: '', releaseDate: '2020-01-01',
  voteAverage: 7, originalLanguage: 'en', dbId: id, addedAt: id, ...over,
});
const library = (over: Partial<PickLibrary> = {}): PickLibrary => ({ watchlist: [], watchLater: [], watched: [], opinions: {}, ...over });
const noTaste = buildPickTaste(library(), () => undefined);

describe('buildPickTaste', () => {
  it('does not let one save dominate', () => {
    const one = buildPickTaste(library({ watchlist: [item(1)] }), () => ['Horror']);
    const many = buildPickTaste(library({ watchlist: [1, 2, 3, 4, 5, 6].map((id) => item(id)) }), () => ['Horror']);
    expect(one.weights['genre:Horror']).toBe(0.25);
    expect(many.weights['genre:Horror']).toBeGreaterThan(0.6);
    // A far better title still beats the only genre someone once saved.
    const good = basePickScore(title(1, { genres: ['Crime'], voteAverage: 8.4, voteCount: 20000 }), one, TODAY);
    expect(good).toBeGreaterThan(basePickScore(title(1, { genres: ['Horror'], voteAverage: 6.5 }), one, TODAY));
  });

  it('counts a like above a save and a dislike against', () => {
    const genres: Record<number, string[]> = { 1: ['Comedy'], 2: ['Horror'], 3: ['Drama'] };
    const taste = buildPickTaste(
      library({ watched: [item(1), item(2)], watchlist: [item(3)], opinions: { 'movie:1': true, 'movie:2': false } }),
      (entry) => genres[entry.id],
    );
    expect(taste.weights['genre:Comedy']).toBeGreaterThan(taste.weights['genre:Drama']);
    expect(taste.weights['genre:Horror']).toBeLessThan(0);
    expect(taste.likedGenres).toEqual({ Comedy: 1 });
    const score = (genre: string) => basePickScore(title(9, { genres: [genre] }), taste, TODAY);
    expect(score('Horror')).toBeLessThan(score('Western'));
    expect(score('Western')).toBeLessThan(score('Comedy'));
  });

  it('takes only a language from something watched and never rated', () => {
    const taste = buildPickTaste(library({ watched: [item(1, { originalLanguage: 'ta' })] }), () => ['Horror']);
    expect(taste.weights['genre:Horror']).toBeUndefined();
    expect(taste.weights['lang:ta']).toBeGreaterThan(0);
  });
});

describe('basePickScore', () => {
  it('leads with Indian titles for a new viewer, and stops as their languages become known', () => {
    const lead = (taste: typeof noTaste) =>
      basePickScore(title(1, { originalLanguage: 'hi', voteCount: 0 }), taste, TODAY) - basePickScore(title(1, { voteCount: 0 }), taste, TODAY);
    expect(lead(noTaste)).toBeCloseTo(8);
    expect(lead(buildPickTaste(library({ watchlist: [1, 2, 3, 4, 5, 6].map((id) => item(id)) }), () => undefined))).toBeLessThan(0);
  });

  it('does not trust a high rating from a handful of votes', () => {
    const few = basePickScore(title(1, { voteAverage: 9.8, voteCount: 6 }), noTaste, TODAY);
    expect(basePickScore(title(1, { voteAverage: 8, voteCount: 9000 }), noTaste, TODAY)).toBeGreaterThan(few);
  });

  it('holds still during a day and moves by a few points at most between days', () => {
    expect(basePickScore(title(1), noTaste, TODAY)).toBe(basePickScore(title(1), noTaste, TODAY));
    const next = basePickScore(title(1), noTaste, '2026-12-28');
    expect(next).not.toBe(basePickScore(title(1), noTaste, TODAY));
    expect(Math.abs(next - basePickScore(title(1), noTaste, TODAY))).toBeLessThan(3.1);
  });
});

describe('rankPicks', () => {
  it('drops watched titles and merges what each source knows', () => {
    const picks = rankPicks([
      { items: [title(1, { genres: undefined, genreIds: [35] }), title(2)], ranked: true },
      { items: [title(1, { genres: undefined, genreIds: undefined, voteCount: undefined })], origin: { kind: 'watchlist' } },
    ], noTaste, { watchedKeys: new Set(['movie:2']), limit: 10, today: TODAY });
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({ id: 1, genres: ['Comedy'], voteCount: 1000, rank: 0, origin: { kind: 'watchlist' } });
  });

  it('leaves room for new titles beside a long watchlist', () => {
    const saved = Array.from({ length: 50 }, (_, i) => title(i + 1));
    const popular = Array.from({ length: 30 }, (_, i) => title(i + 101, { voteAverage: 6 }));
    const picks = rankPicks([{ items: saved, origin: { kind: 'watchlist' } }, { items: popular, ranked: true }], noTaste, { watchedKeys: NONE, limit: 30, today: TODAY });
    expect(picks.filter((pick) => pick.origin)).toHaveLength(10);
    expect(picks).toHaveLength(30);
  });
});

describe('seeds', () => {
  const opinions = { 'movie:1': true, 'movie:5': false };
  it('asks for more like the liked titles first, then the newest saves, never a disliked one', () => {
    const lib = library({ watched: [item(1)], watchlist: [item(5), item(3), item(4)], opinions });
    expect(pickSeeds(lib).map(({ item: seed, kind }) => [seed.id, kind])).toEqual([[1, 'liked'], [4, 'saved']]);
  });
  it('looks up rated titles before unrated saves', () => {
    expect(tasteTitles(library({ watched: [item(1)], watchlist: [item(8), item(9)], opinions }), 2).map((x) => x.id)).toEqual([1, 9]);
  });
});

it('sorts availability into tiers', () => {
  const rent = [{ provider: 'Apple TV', type: 'rent' as const }];
  expect(availabilityTier([{ provider: 'ZEE5', type: 'ads' }, ...rent])).toBe(0);
  expect(availabilityTier(undefined)).toBe(1);
  expect(availabilityTier(rent)).toBe(1);
  expect(availabilityTier(rent, true)).toBe(0);
  expect(availabilityTier([])).toBe(2);
});

describe('pickReasons', () => {
  const pick = (over: Partial<PickCandidate> = {}): PickCandidate => ({ ...title(1), base: 0, ...over });
  const taste = buildPickTaste(library({ watched: [item(7), item(8)], opinions: { 'movie:7': true, 'movie:8': true } }), () => ['Drama']);

  it('says where a title came from', () => {
    expect(pickReasons(pick({ origin: { kind: 'liked', seedTitle: 'Queen' } }), noTaste)[0]).toBe('Because you liked Queen');
    expect(pickReasons(pick({ origin: { kind: 'saved', seedTitle: 'Queen' } }), noTaste)[0]).toBe('Because you saved Queen');
    expect(pickReasons(pick({ origin: { kind: 'watchlist' } }), noTaste)[0]).toBe('On your watchlist');
  });
  it('names a genre only when the title has it and the viewer liked it', () => {
    expect(pickReasons(pick(), taste)).toContain('Drama, like 2 titles you liked');
    expect(pickReasons(pick({ genres: ['Comedy'] }), taste).join()).not.toMatch(/you liked/);
    const savedOnly = buildPickTaste(library({ watchlist: [item(7)] }), () => ['Drama']);
    expect(pickReasons(pick(), savedOnly).join()).not.toMatch(/you liked/);
  });
  it('quotes a rating only when enough people voted, and popularity only for a popular list', () => {
    expect(pickReasons(pick({ voteAverage: 7.8, voteCount: 1240 }), noTaste)).toEqual(['7.8 on TMDB from 1,240 votes']);
    expect(pickReasons(pick({ voteAverage: 9, voteCount: 12, rank: 3 }), noTaste)).toEqual(['Popular on TMDB right now']);
    expect(pickReasons(pick({ voteAverage: 6 }), noTaste)).toEqual([]);
  });
});

describe('diversify', () => {
  const pick = (id: number, over: Partial<PickCandidate> = {}): PickCandidate => ({ ...title(id), base: 100 - id, ...over });
  const mix = (items: PickCandidate[], tier: (candidate: PickCandidate) => number = () => 0) =>
    diversify(items, (candidate) => ({ candidate, tier: tier(candidate) }), { mixLanguages: true, mixTypes: true }).map((x) => x.id);

  it('mixes genre, language, format and saved titles within three', () => {
    expect(mix([pick(1), pick(2), pick(3), pick(4, { genres: ['Comedy'], originalLanguage: 'hi', mediaType: 'tv' })])).toEqual([1, 2, 4, 3]);
    const saved = { origin: { kind: 'watchlist' as const } };
    expect(mix([pick(1, saved), pick(2, saved), pick(3), pick(4, { mediaType: 'tv', genres: ['Crime'], originalLanguage: 'hi' })])).toEqual([1, 3, 4, 2]);
  });
  it('gives way when nothing else is left', () => {
    expect(mix([pick(1), pick(2), pick(3)])).toEqual([1, 2, 3]);
  });
  it('never lifts a title that is harder to watch for the sake of variety', () => {
    expect(mix([pick(1), pick(2), pick(3), pick(4, { mediaType: 'tv' })], (x) => (x.id === 4 ? 1 : 0))).toEqual([1, 2, 3, 4]);
  });
});
