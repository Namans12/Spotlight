import { describe, it, expect } from 'vitest';
import {
  attributeKeys,
  recordPick,
  scoreCandidate,
  nextPair,
  bestMatch,
  explainWinner,
  type DuelCandidate,
  type Weights,
} from './duel';
import type { PickCandidate } from './pickScore';
import type { ProviderOffer } from '../../shared/types/availability';

function candidate(id: number, over: Partial<DuelCandidate> = {}): DuelCandidate {
  return {
    id,
    title: `Title ${id}`,
    posterPath: null,
    overview: '',
    releaseDate: '2015-06-01',
    mediaType: 'movie',
    voteAverage: 7,
    originalLanguage: 'en',
    genres: ['Drama'],
    runtime: 100,
    ...over,
  };
}

describe('attributeKeys', () => {
  it('describes a title in terms a taste can be about', () => {
    const keys = attributeKeys(
      candidate(1, { genres: ['Thriller', 'Drama'], originalLanguage: 'hi', releaseDate: '2018-04-02', runtime: 150 }),
    );
    expect(keys).toEqual([
      'genre:Thriller',
      'genre:Drama',
      'lang:hi',
      'type:movie',
      'decade:2010s',
      'runtime:long',
    ]);
  });

  // An attribute nobody knows should cast no vote rather than vote for
  // "unknown", which would be a taste in missing data.
  it('omits what is not known rather than inventing a bucket for it', () => {
    const keys = attributeKeys({ ...candidate(1), genres: undefined, runtime: undefined, releaseDate: '' });
    expect(keys).toEqual(['lang:en', 'type:movie']);
  });

  it('bands runtimes at the boundaries the rest of the app uses', () => {
    expect(attributeKeys(candidate(1, { runtime: 44 }))).toContain('runtime:short');
    expect(attributeKeys(candidate(1, { runtime: 45 }))).toContain('runtime:medium');
    expect(attributeKeys(candidate(1, { runtime: 119 }))).toContain('runtime:medium');
    expect(attributeKeys(candidate(1, { runtime: 120 }))).toContain('runtime:long');
  });
});

describe('recordPick', () => {
  it('credits everything the winner is', () => {
    const weights = recordPick(
      {},
      { winner: candidate(1, { genres: ['Thriller'] }), loser: candidate(2, { genres: ['Comedy'] }) },
    );
    expect(weights['genre:Thriller']).toBe(1);
  });

  it('discredits what the loser had and the winner did not', () => {
    const weights = recordPick(
      {},
      { winner: candidate(1, { genres: ['Thriller'] }), loser: candidate(2, { genres: ['Comedy'] }) },
    );
    expect(weights['genre:Comedy']).toBe(-0.5);
  });

  // The central rule. If both posters are thrillers and you pick one,
  // "thriller" was held constant across the choice — docking it would be
  // reading a preference out of a coin flip.
  it('does not discredit an attribute both titles shared', () => {
    const weights = recordPick(
      {},
      {
        winner: candidate(1, { genres: ['Thriller', 'Drama'] }),
        loser: candidate(2, { genres: ['Thriller', 'Comedy'] }),
      },
    );
    expect(weights['genre:Thriller']).toBe(1);
    expect(weights['genre:Comedy']).toBe(-0.5);
    expect(weights['genre:Drama']).toBe(1);
  });

  it('accumulates across picks', () => {
    let weights: Weights = {};
    weights = recordPick(weights, { winner: candidate(1, { genres: ['Thriller'] }), loser: candidate(2, { genres: ['Comedy'] }) });
    weights = recordPick(weights, { winner: candidate(3, { genres: ['Thriller'] }), loser: candidate(4, { genres: ['Romance'] }) });
    expect(weights['genre:Thriller']).toBe(2);
  });

  it('does not mutate the weights it was given', () => {
    const before: Weights = { 'genre:Thriller': 3 };
    recordPick(before, { winner: candidate(1, { genres: ['Thriller'] }), loser: candidate(2) });
    expect(before['genre:Thriller']).toBe(3);
  });
});

describe('scoreCandidate', () => {
  // Averaged, not summed: a title TMDB happens to list under five genres
  // should not outrank a better match listed under two.
  it('averages over a title’s own attributes so breadth is not an advantage', () => {
    const weights: Weights = { 'genre:Thriller': 2 };
    const focused = candidate(1, { genres: ['Thriller'], runtime: undefined, releaseDate: '' });
    const sprawling = candidate(2, {
      genres: ['Thriller', 'Drama', 'Comedy', 'Romance', 'Action'],
      runtime: undefined,
      releaseDate: '',
    });
    expect(scoreCandidate(focused, weights)).toBeGreaterThan(scoreCandidate(sprawling, weights));
  });

  it('is zero for a title nothing is known about', () => {
    expect(scoreCandidate({ ...candidate(1), genres: [], originalLanguage: '', mediaType: '' as 'movie', releaseDate: '', runtime: undefined }, { 'genre:X': 5 })).toBe(0);
  });
});

describe('scoreCandidate against missing data', () => {
  // Everything in a duel is one type and usually one language, so those two
  // carry a full score. Averaging let a title with nothing else on record keep
  // that full score, and beat real matches for having no genre to be judged on.
  it('ranks a match above a title we know next to nothing about', () => {
    let weights: Weights = {};
    for (let i = 0; i < 5; i++) {
      weights = recordPick(weights, {
        winner: candidate(i, { genres: ['Thriller', 'Crime'] }),
        loser: candidate(100 + i, { genres: ['Comedy'], releaseDate: '1995-01-01' }),
      });
    }
    const match = candidate(50, { genres: ['Thriller', 'Mystery'] });
    const unknown = candidate(51, { genres: undefined, runtime: undefined });
    const disliked = candidate(52, { genres: ['Comedy'], releaseDate: '1995-01-01', runtime: 30 });
    expect(scoreCandidate(match, weights)).toBeGreaterThan(scoreCandidate(unknown, weights));
    expect(scoreCandidate(unknown, weights)).toBeGreaterThan(scoreCandidate(disliked, weights));
  });
});

describe('nextPair', () => {
  const pool = [
    candidate(1, { genres: ['Thriller'] }),
    candidate(2, { genres: ['Thriller'] }),
    candidate(3, { genres: ['Comedy'], originalLanguage: 'hi', runtime: 30, releaseDate: '1995-01-01' }),
    candidate(4, { genres: ['Drama'] }),
  ];

  it('offers two titles', () => {
    const pair = nextPair(pool, {}, new Set());
    expect(pair).not.toBeNull();
    expect(pair![0].id).not.toBe(pair![1].id);
  });

  // Pairing the top two asks the reader to separate titles the evidence
  // already says are alike, which teaches nothing.
  it('pits the front-runner against the most different plausible title', () => {
    const weights: Weights = { 'genre:Thriller': 3 };
    const [leader, challenger] = nextPair(pool, weights, new Set())!;
    expect(leader.genres).toEqual(['Thriller']);
    expect(challenger.id).toBe(3);
  });

  it('does not pick a challenger only because little is known about it', () => {
    const leader = candidate(1, { genres: ['Thriller'] });
    const bare = candidate(2, { genres: undefined, runtime: undefined, originalLanguage: 'fr', releaseDate: '1980-01-01' });
    const different = candidate(3, { genres: ['Comedy'], runtime: 30 });
    expect(nextPair([leader, bare, candidate(4, { genres: ['Thriller'] }), different], {}, new Set())![1].id).toBe(3);
  });

  it('compares the share of attributes, so a title listed under many genres is not penalised', () => {
    const leader = candidate(1, { genres: ['Thriller', 'Crime'] });
    // Four of eight shared beside three of four.
    const broad = candidate(2, { genres: ['Thriller', 'Comedy', 'Romance', 'Music', 'Family'] });
    const narrow = candidate(3, { genres: ['Drama'], runtime: undefined });
    expect(nextPair([leader, narrow, broad], {}, new Set())![1].id).toBe(2);
  });

  it('never offers a title already shown', () => {
    const seen = new Set(['movie:1', 'movie:2']);
    const pair = nextPair(pool, {}, seen)!;
    expect([pair[0].id, pair[1].id].sort()).toEqual([3, 4]);
  });

  it('stops when fewer than two remain', () => {
    expect(nextPair(pool, {}, new Set(['movie:1', 'movie:2', 'movie:3']))).toBeNull();
    expect(nextPair([], {}, new Set())).toBeNull();
  });
});

describe('bestMatch', () => {
  const pick = (id: number, base: number, over: Partial<DuelCandidate> = {}): PickCandidate => ({ ...candidate(id, over), base });
  const streams = [{ provider: 'Netflix', type: 'subscription' as const }];
  const none = () => undefined;

  it('lets the picks overturn a small difference in merit but not a large one', () => {
    const weights: Weights = { 'genre:Thriller': 3 };
    const thriller = pick(1, 30, { genres: ['Thriller'] });
    expect(bestMatch([pick(2, 40), thriller], weights, none)!.id).toBe(1);
    expect(bestMatch([pick(2, 60), thriller], weights, none)!.id).toBe(2);
  });

  it('prefers a title that streams in India to a better match that does not', () => {
    const items = [pick(1, 90), pick(2, 20), pick(3, 50)];
    const offers: Record<number, ProviderOffer[] | undefined> = { 1: [], 2: streams };
    expect(bestMatch(items, {}, (item) => offers[item.id])!.id).toBe(2);
    expect(bestMatch(items.filter((item) => item.id !== 2), {}, (item) => offers[item.id])!.id).toBe(3);
  });

  it('has no answer without any titles', () => {
    expect(bestMatch([], {}, none)).toBeNull();
  });
});

describe('explainWinner', () => {
  it('names what the choices had in common', () => {
    const weights: Weights = { 'genre:Thriller': 3, 'decade:2010s': 2 };
    const winner = candidate(1, { genres: ['Thriller'], releaseDate: '2015-01-01' });
    expect(explainWinner(winner, weights)).toBe('You kept choosing thriller, from the 2010s.');
  });

  // A justification citing something the winner does not have is the moment
  // someone stops believing the rest of the page. The winner here has one
  // attribute with real evidence behind it, so there IS an explanation to
  // give — it just must not reach for the heavily-weighted genre the winner
  // does not happen to be.
  it('never cites an attribute the winner does not have', () => {
    const weights: Weights = { 'genre:Horror': 10, 'genre:Comedy': 2 };
    const winner = candidate(1, { genres: ['Comedy'] });
    const explanation = explainWinner(winner, weights)!;
    expect(explanation).toContain('comedy');
    expect(explanation).not.toContain('horror');
  });

  it('cites nothing when the evidence is against everything the winner is', () => {
    const weights: Weights = { 'genre:Drama': -2, 'lang:en': -1, 'type:movie': -1, 'decade:2010s': -1, 'runtime:medium': -1 };
    expect(explainWinner(candidate(1), weights)).toBeNull();
  });

  // They chose Movies or Shows before the first pair, so it is no discovery.
  it('does not tell the reader they kept choosing films', () => {
    const weights: Weights = { 'type:movie': 5, 'genre:Drama': 2 };
    expect(explainWinner(candidate(1), weights)).toBe('You kept choosing drama.');
    expect(explainWinner(candidate(1), { 'type:movie': 5 })).toBeNull();
  });

  it('calls one pick a match, not a habit', () => {
    expect(explainWinner(candidate(1), { 'genre:Drama': 1 })).toBe('Matches your picks: drama.');
    expect(explainWinner(candidate(1), { 'genre:Drama': 2, 'decade:2010s': 1 })).toBe('You kept choosing drama.');
  });

  // The reader knows what language they watch in; saying it back is an
  // observation about them rather than about the films.
  it('does not tell the reader their own language', () => {
    const weights: Weights = { 'lang:hi': 10, 'genre:Drama': 1 };
    const winner = candidate(1, { originalLanguage: 'hi', genres: ['Drama'] });
    const explanation = explainWinner(winner, weights)!;
    expect(explanation).not.toContain('hi');
    expect(explanation).toContain('drama');
  });
});

describe('the whole run diverges on different answers', () => {
  // The requirement behind this feature: a fixed question tree lands everyone
  // on the same film. Two readers starting from the same pool and picking
  // differently must end up somewhere different.
  it('sends two readers who pick differently to different titles', () => {
    const pool = [
      candidate(1, { genres: ['Thriller'], runtime: 150, releaseDate: '2019-01-01' }),
      candidate(2, { genres: ['Comedy'], runtime: 95, releaseDate: '2003-01-01' }),
      candidate(3, { genres: ['Thriller'], runtime: 140, releaseDate: '2021-01-01' }),
      candidate(4, { genres: ['Comedy'], runtime: 90, releaseDate: '2001-01-01' }),
      candidate(5, { genres: ['Documentary'], runtime: 80, releaseDate: '2010-01-01' }),
      candidate(6, { genres: ['Action'], runtime: 130, releaseDate: '2016-01-01' }),
    ];

    function run(prefer: (a: DuelCandidate, b: DuelCandidate) => DuelCandidate) {
      let weights: Weights = {};
      const seen = new Set<string>();
      const picks = [];
      for (let round = 0; round < 3; round += 1) {
        const pair = nextPair(pool, weights, seen);
        if (!pair) break;
        const [a, b] = pair;
        seen.add(`${a.mediaType}:${a.id}`);
        seen.add(`${b.mediaType}:${b.id}`);
        const winner = prefer(a, b);
        const loser = winner === a ? b : a;
        picks.push({ winner, loser });
        weights = recordPick(weights, { winner, loser });
      }
      return bestMatch(picks.map((pick) => ({ ...pick.winner, base: 0 })), weights, () => undefined);
    }

    const thrillerFan = run((a, b) => (a.genres?.includes('Thriller') ? a : b));
    const comedyFan = run((a, b) => (a.genres?.includes('Comedy') ? a : b));

    expect(thrillerFan!.genres).toContain('Thriller');
    expect(comedyFan!.genres).toContain('Comedy');
    expect(thrillerFan!.id).not.toBe(comedyFan!.id);
  });
});
