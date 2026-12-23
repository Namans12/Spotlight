// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addWatchlistItem, moveWatchlistItem } from './watchlistDb';
import { claimRefreshDispatch, markRefreshDispatched, PER_USER_DAILY_QUOTA } from './refreshDispatchDb';
import type { AddWatchlistItemBody } from '../shared/types/watchlist';

// Opt-in, like tests/test_alert_concurrency_db.py: needs a disposable
// PostgreSQL. Separate clients stand in for separate serverless instances.
const DSN = process.env.SPOTLIGHT_TEST_DATABASE_URL;

describe.skipIf(!DSN)('writes racing across instances', () => {
  const schema = `server_test_${randomUUID().replaceAll('-', '')}`;
  const connect = () => postgres(DSN!, { max: 1, onnotice: () => {}, connection: { search_path: schema } });
  const clients: ReturnType<typeof connect>[] = [];
  let alice = 0;
  let bob = 0;
  let bobsList = 0;

  const film = (tmdbId: number, extra: Partial<AddWatchlistItemBody> = {}): AddWatchlistItemBody => ({
    tmdbId, mediaType: 'movie', title: 't', posterPath: null, overview: '', releaseDate: '', voteAverage: 0,
    originalLanguage: 'en', bucket: 'watchlist', ...extra,
  });

  beforeAll(async () => {
    const admin = postgres(DSN!, { max: 1 });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    await admin.end();
    for (let i = 0; i < 6; i += 1) clients.push(connect());
    const [sql] = clients;
    const dir = path.resolve(__dirname, '../migrations');
    for (const file of fs.readdirSync(dir).sort()) await sql.unsafe(fs.readFileSync(path.join(dir, file), 'utf8'));
    const users = await sql`
      INSERT INTO users (google_id, email, display_name) VALUES ('a', 'a@x', 'A'), ('b', 'b@x', 'B') RETURNING id`;
    [alice, bob] = users.map((row) => Number(row.id));
    const [row] = await sql`INSERT INTO custom_lists (user_id, name) VALUES (${bob}, 'private') RETURNING id`;
    bobsList = Number(row.id);
  });

  afterAll(async () => {
    await clients[0]?.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await Promise.all(clients.map((sql) => sql.end()));
  });

  it('keeps one placement when the same title is added twice at once', async () => {
    const [sql, other] = clients;
    const [list] = await sql`INSERT INTO custom_lists (user_id, name) VALUES (${alice}, 'mine') RETURNING id`;
    for (let id = 1; id <= 15; id += 1) {
      await Promise.all([
        addWatchlistItem(sql, alice, film(id)),
        addWatchlistItem(other, alice, id % 2 ? film(id) : film(id, { bucket: 'custom', listId: Number(list.id) })),
      ]);
      expect(await sql`SELECT 1 FROM watchlist_items WHERE user_id = ${alice} AND tmdb_id = ${id}`).toHaveLength(1);
    }
  });

  it("refuses to file a title under someone else's list, and keeps the original", async () => {
    const [sql] = clients;
    const saved = await addWatchlistItem(sql, alice, film(500));
    expect(await addWatchlistItem(sql, alice, film(500, { bucket: 'custom', listId: bobsList }))).toBeNull();
    expect(await moveWatchlistItem(sql, alice, saved!.dbId, 'custom', bobsList)).toBeNull();
    const rows = await sql`SELECT bucket FROM watchlist_items WHERE user_id = ${alice} AND tmdb_id = 500`;
    expect(rows.map((row) => row.bucket)).toEqual(['watchlist']);
  });

  it('lets exactly one of several simultaneous refreshes through', async () => {
    const claims = await Promise.all(clients.map((sql) => claimRefreshDispatch(sql, alice)));
    expect(claims.filter((claim) => claim.allowed)).toHaveLength(1);
  });

  it('charges the daily quota for accepted refreshes only', async () => {
    const [sql] = clients;
    const past = (ok: boolean) => sql`
      INSERT INTO refresh_dispatches (user_id, ok, dispatched_at)
      SELECT ${bob}, ${ok}, now() - interval '1 hour' * n FROM generate_series(1, ${PER_USER_DAILY_QUOTA}) AS n`;
    await sql`DELETE FROM refresh_dispatches`;
    await past(false);
    const claim = await claimRefreshDispatch(sql, bob);
    expect(claim.allowed).toBe(true);
    if (claim.allowed) await markRefreshDispatched(sql, claim.dispatchId);
    expect(await sql`SELECT 1 FROM refresh_dispatches WHERE ok`).toHaveLength(1);

    await sql`DELETE FROM refresh_dispatches`;
    await past(true);
    expect((await claimRefreshDispatch(sql, bob)).allowed).toBe(false);
  });
});
