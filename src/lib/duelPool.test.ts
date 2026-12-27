import { describe, it, expect } from 'vitest';
import { eligibleTitles } from './duelPool';
import type { DuelCandidate } from '@/lib/duel';

function candidate(id: number, over: Partial<DuelCandidate> = {}): DuelCandidate {
  return {
    id,
    title: `Title ${id}`,
    posterPath: `/poster${id}.jpg`,
    overview: '',
    releaseDate: '2015-06-01',
    mediaType: 'movie',
    voteAverage: 7,
    originalLanguage: 'en',
    ...over,
  };
}

const NONE = new Set<string>();
const ids = (items: DuelCandidate[], watchedKeys = NONE, today?: string) => eligibleTitles(items, { watchedKeys, today }).map((c) => c.id);

describe('eligibleTitles', () => {
  // A decider offering something you have already seen is broken.
  it('never offers something already watched', () => {
    expect(ids([1, 2, 3, 4].map((id) => candidate(id)), new Set(['movie:2', 'movie:3']))).toEqual([1, 4]);
  });

  it('distinguishes a film from a series with the same id', () => {
    const left = eligibleTitles([candidate(5), candidate(5, { mediaType: 'tv' })], { watchedKeys: new Set(['tv:5']) });
    expect(left.map((c) => c.mediaType)).toEqual(['movie']);
  });

  it('shows a title once, in the order given', () => {
    expect(ids([candidate(2), candidate(1), candidate(2), candidate(3)])).toEqual([2, 1, 3]);
  });

  // A poster is the entire interface here.
  it('drops a title with no poster rather than offering a blank card', () => {
    expect(ids([candidate(1), candidate(2, { posterPath: null }), candidate(3)])).toEqual([1, 3]);
  });

  it('copes with nothing at all', () => {
    expect(ids([])).toEqual([]);
  });

  it('excludes future, missing and invalid dates', () => {
    const items = [
      candidate(1, { releaseDate: '2026-11-14' }),
      candidate(2, { releaseDate: '2026-12-18' }),
      candidate(3, { releaseDate: '' }),
      candidate(4, { releaseDate: '2026-02-30' }),
    ];
    expect(ids(items, NONE, '2026-11-14')).toEqual([1]);
  });
});
