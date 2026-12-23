// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callHandler } from './testHttp';

const db = vi.hoisted(() => ({
  addWatchlistItem: vi.fn(),
  moveWatchlistItem: vi.fn(),
  removeWatchlistItem: vi.fn(),
  reorderBucket: vi.fn(),
  createCustomList: vi.fn(),
  renameCustomList: vi.fn(),
  deleteCustomList: vi.fn(),
  getWatchlistState: vi.fn(),
}));
const progress = vi.hoisted(() => ({ setProgress: vi.fn(), clearProgress: vi.fn() }));
vi.mock('./db.js', () => ({ getDb: () => ({}) }));
vi.mock('./auth.js', () => ({ requireUserId: async () => 7 }));
vi.mock('./watchlistDb.js', () => db);
vi.mock('./progressDb.js', () => progress);

import flat from '../api/watchlist/[...path]';
import item from '../api/watchlist/items/[id]';
import list from '../api/watchlist/lists/[id]';

const post = (path: string, body: unknown) => callHandler(flat, `/api/watchlist/${path}`, { method: 'POST', body });
const FILM = {
  tmdbId: 603, mediaType: 'movie', title: 'The Matrix', posterPath: '/p.jpg', overview: 'x',
  releaseDate: '1999-03-31', voteAverage: 8.2, originalLanguage: 'en', bucket: 'watchlist',
};

beforeEach(() => {
  for (const fn of [...Object.values(db), ...Object.values(progress)]) fn.mockReset();
  db.addWatchlistItem.mockResolvedValue({ dbId: 1 });
  db.moveWatchlistItem.mockResolvedValue({ dbId: 1 });
  db.createCustomList.mockImplementation(async (_sql, _user, name) => ({ id: 1, name }));
  db.renameCustomList.mockImplementation(async (_sql, _user, id, name) => ({ id, name }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('watchlist request bodies', () => {
  it('keeps a Hindi list name intact when a character spans two network chunks', async () => {
    const name = 'हिन्दी फ़िल्में';
    const raw = Buffer.from(JSON.stringify({ name }));
    const cut = raw.indexOf(0xe0) + 1;
    const res = await post('lists', [raw.subarray(0, cut), raw.subarray(cut)]);
    expect(res.status).toBe(201);
    expect(res.json.name).toBe(name);
  });

  it('refuses an oversized body', async () => {
    const res = await post('items', { ...FILM, overview: 'x'.repeat(200_000) });
    expect(res.status).toBe(413);
    expect(db.addWatchlistItem).not.toHaveBeenCalled();
  });

  it.each(['{nope', 'null', '[]', '"text"'])('answers 400, not 500, for the body %s', async (body) => {
    expect((await post('items', body)).status).toBe(400);
    expect((await post('progress', body)).status).toBe(400);
    expect((await post('lists', body)).status).toBe(400);
  });

  it('accepts a reorder of several thousand titles', async () => {
    const orderedIds = Array.from({ length: 4000 }, (_, i) => 1_000_000 + i);
    expect((await post('reorder', { bucket: 'watchlist', listId: null, orderedIds })).status).toBe(200);
  });

  it('never lets a browser or proxy store a private response', async () => {
    const res = await callHandler(flat, '/api/watchlist/state');
    expect(res.headers['cache-control']).toBe('private, no-store');
  });
});

describe('adding a title', () => {
  it.each([
    ['a fractional id', { tmdbId: 1.5 }],
    ['an unknown media type', { mediaType: 'book' }],
    ['an unknown bucket', { bucket: 'nope' }],
    ['a custom bucket with no list', { bucket: 'custom' }],
    ['no title', { title: undefined }],
    ['a NUL in the title', { title: 'a\u0000b' }],
  ])('answers 400 for %s', async (_label, patch) => {
    expect((await post('items', { ...FILM, ...patch })).status).toBe(400);
    expect(db.addWatchlistItem).not.toHaveBeenCalled();
  });

  it('fills in optional fields and shortens an over-long overview', async () => {
    const { voteAverage: _vote, posterPath: _poster, ...rest } = FILM;
    expect((await post('items', { ...rest, overview: 'x'.repeat(9000) })).status).toBe(201);
    const saved = db.addWatchlistItem.mock.calls[0][2];
    expect(saved).toMatchObject({ tmdbId: 603, posterPath: null, voteAverage: 0 });
    expect(saved.overview).toHaveLength(5000);
  });

  it("answers 404 when the target list is not the caller's", async () => {
    db.addWatchlistItem.mockResolvedValue(null);
    expect((await post('items', { ...FILM, bucket: 'custom', listId: 9 })).status).toBe(404);
  });

  it('treats a session whose account was deleted as signed out', async () => {
    db.addWatchlistItem.mockRejectedValue({ code: '23503', constraint_name: 'watchlist_items_user_id_fkey' });
    expect((await post('items', FILM)).status).toBe(401);
  });
});

describe('other watchlist writes', () => {
  it('rejects a season beyond what the column can hold', async () => {
    expect((await post('progress', { tmdbId: 5, mediaType: 'tv', season: 1e10, episode: 1 })).status).toBe(400);
  });

  it('rejects a reorder carrying something other than ids', async () => {
    expect((await post('reorder', { bucket: 'watchlist', orderedIds: [1, 'x'] })).status).toBe(400);
  });

  it.each(['   ', 'a\u0000b', 'x'.repeat(201)])('rejects an unusable list name', async (name) => {
    expect((await post('lists', { name })).status).toBe(400);
    expect((await callHandler(list, '/api/watchlist/lists/4', { method: 'PATCH', body: { name } })).status).toBe(400);
  });

  it('needs a real bucket, and a list when that bucket is custom, to move an item', async () => {
    const move = (body: unknown) => callHandler(item, '/api/watchlist/items/4', { method: 'PATCH', body });
    expect((await move({ bucket: 'nope' })).status).toBe(400);
    expect((await move({ bucket: 'custom' })).status).toBe(400);
    expect((await move({ bucket: 'watched' })).status).toBe(200);
    expect((await callHandler(item, '/api/watchlist/items/1.5', { method: 'DELETE' })).status).toBe(400);
  });
});
