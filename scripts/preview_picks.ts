/**
 * Prints what Tonight would offer a few made-up viewers, from live TMDB data.
 *
 * Runs the page's own code against the real API handler, so a bad pick here is
 * a bad pick on the page. The viewers are invented: nothing about a real
 * account is read, because workflow logs are public.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import handler from '../api/tmdb/[...path]';
import { discover, getYouMayAlsoLike, type MediaType } from '../src/lib/tmdb';
import { fetchProvidersBatch, providerKey } from '../src/lib/providers';
import { genreIds, isIndianLanguage } from '../src/lib/genres';
import { buildPickTaste, pickSeeds, rankPicks, type PickCandidate, type PickLibrary } from '../src/lib/pickScore';
import { MOODS, tonightPicks, type TonightFilters } from '../src/lib/tonight';
import type { WatchlistItem } from '../src/types/movie';

const SHOWN = 9;
const NO_FILTERS: TonightFilters = { mood: '', maxMinutes: null, language: '', services: [], includeRentBuy: false, mediaType: '' };

// The page's code asks for /api/tmdb/…; answer it with the handler itself.
const server = http.createServer((req, res) => void handler(req, res)).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
let viewer = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => (typeof input === 'string' && input.startsWith('/api/')
  // Each made-up viewer is a visitor of their own to the rate limiter.
  ? realFetch(local + input, { ...init, headers: { ...(init?.headers as Record<string, string>), 'x-forwarded-for': `10.0.0.${viewer}` } })
  : realFetch(input, init));

const liked = (id: number, title: string, originalLanguage: string, mediaType: MediaType = 'movie'): WatchlistItem => ({
  id, title, mediaType, originalLanguage, posterPath: '/x.jpg', overview: '', releaseDate: '2010-01-01', voteAverage: 8, dbId: id, addedAt: id });

async function preview(name: string, likes: WatchlistItem[], change: Partial<TonightFilters> = {}) {
  viewer += 1;
  const filters = { ...NO_FILTERS, ...change };
  const library: PickLibrary = { watchlist: [], watchLater: [], watched: likes, opinions: Object.fromEntries(likes.map((item) => [providerKey(item.mediaType, item.id), true])) };
  const genres = filters.mood ? MOODS[filters.mood].genres : [];
  const lanes = filters.language ? [isIndianLanguage(filters.language) ? 'indian' : 'global'] as const : ['indian', 'global'] as const;
  const types: MediaType[] = filters.mediaType ? [filters.mediaType] : ['movie', 'tv'];
  const popular = await Promise.all(types.flatMap((type) => lanes.map(async (lane) => ({ ranked: true, items: (await Promise.all([1, 2].map((page) =>
    discover(type, { lane, offers: 'stream', page, language: filters.language || undefined, maxRuntime: filters.maxMinutes ?? undefined, genres: genreIds(type, genres).join('|') || undefined })))).flat() }))));
  const known = likes.length ? (await fetchProvidersBatch(likes)).genres : {};
  const taste = buildPickTaste(library, (item) => known[providerKey(item.mediaType, item.id)]);
  const similar = await Promise.all(pickSeeds(library).map(async ({ item, kind }) => ({ items: await getYouMayAlsoLike(item.mediaType, item.id), origin: { kind, seedTitle: item.title } })));
  const ranked = rankPicks([...popular, ...similar].map((source) => ({ ...source, items: source.items.filter((item) =>
    (!filters.mediaType || item.mediaType === filters.mediaType) && (!filters.language || item.originalLanguage === filters.language)) })),
  taste, { watchedKeys: new Set(Object.keys(library.opinions)), limit: 60 });
  const details = await fetchProvidersBatch(ranked);
  const candidates = ranked.map((item): PickCandidate => ({ ...item, genres: details.genres[providerKey(item.mediaType, item.id)] ?? item.genres, runtime: details.runtimes[providerKey(item.mediaType, item.id)] }));
  const picks = tonightPicks(candidates, filters, taste, (type, id) => details.availability?.[providerKey(type, id)]);
  console.log(`\n${name} (${picks.length} to choose from)`);
  for (const { candidate, reasons, offers } of picks.slice(0, SHOWN)) {
    console.log(`  ${candidate.title} · ${candidate.mediaType} ${candidate.releaseDate.slice(0, 4)} ${candidate.originalLanguage} · ${candidate.voteAverage.toFixed(1)} (${candidate.voteCount ?? 0}) · ${candidate.genres?.join('/')} · ${offers?.map((offer) => offer.provider)[0] ?? 'no listing'} · ${reasons.join('; ')}`);
  }
}

const hindi = [liked(20453, '3 Idiots', 'hi'), liked(360814, 'Dangal', 'hi')];
const thriller = [liked(27205, 'Inception', 'en'), liked(1396, 'Breaking Bad', 'en', 'tv')];
await preview('New visitor', []);
await preview('New visitor, light and funny', [], { mood: 'light' });
await preview('New visitor, suspenseful shows', [], { mood: 'suspense', mediaType: 'tv' });
await preview('New visitor, Tamil, up to 2 hours', [], { language: 'ta', maxMinutes: 120, mediaType: 'movie' });
await preview('Likes 3 Idiots and Dangal', hindi);
await preview('Likes Inception and Breaking Bad', thriller);
await preview('Likes Inception and Breaking Bad, thoughtful', thriller, { mood: 'thoughtful' });
server.close();
