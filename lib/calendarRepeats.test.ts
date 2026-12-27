// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getCalendarMonth } from './calendarDb';

const WIKI = 'https://en.wikipedia.org/wiki/List_of_Hindi_films_of_2027';

const tmdbFilm = (over: Record<string, unknown> = {}) => ({
  id: 1, origin: 'tmdb_upcoming', tmdb_id: 77, media_type: 'movie', entry_type: 'Movie', title: 'Night Ferry', language: 'hi',
  release_date: '2027-03-05', platform_or_distributor: null, details: null, poster_url: null, origin_region: null,
  origin_release_date: null, source: 'TMDB', source_url: 'https://www.themoviedb.org/movie/77', event_region: 'IN',
  evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/77', observed_at: '2026-12-25T00:37:00Z' },
  ...over,
});
const wikiFilm = (over: Record<string, unknown> = {}) => ({
  ...tmdbFilm(), id: 2, origin: 'wikipedia', tmdb_id: null, source: 'wikipedia', source_url: WIKI, event_region: null, evidence: null, ...over,
});
const month = (rows: unknown[]) =>
  getCalendarMonth(vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(rows) as unknown as postgres.Sql, '2027-03', 'IN');

describe('a film listed both in cinemas and as unconfirmed', () => {
  it('is shown once, keeping the second source', async () => {
    const entries = await month([tmdbFilm(), wikiFilm({ title: 'Night  Ferry!' })]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'theatrical', tmdbId: 77 });
    expect(entries[0].additionalSources).toEqual([{ source: 'wikipedia', sourceUrl: WIKI, observedAt: null }]);
  });

  it('is shown once when the unconfirmed listing comes first or is stored twice', async () => {
    const entries = await month([wikiFilm(), wikiFilm({ id: 3, observation_fingerprint: 'other' }), tmdbFilm({ id: 9 })]);
    expect(entries).toHaveLength(1);
    expect(entries[0].additionalSources).toHaveLength(1);
  });

  it('keeps the confirmed date when the listing is a few days off, without citing it for that date', async () => {
    const entries = await month([tmdbFilm({ release_date: '2027-03-14' }), wikiFilm({ release_date: '2027-03-12' })]);
    expect(entries.map((entry) => entry.releaseDate)).toEqual(['2027-03-14']);
    expect(entries[0].additionalSources).toBeUndefined();
  });

  it.each([
    ['another language', { language: 'ta' }],
    ['no known language', { language: null }],
    ['another title', { title: 'Night Ferry 2' }],
    ['a date weeks away', { release_date: '2027-03-25' }],
  ])('stays when it has %s', async (_reason, over) => {
    expect(await month([tmdbFilm(), wikiFilm(over)])).toHaveLength(2);
  });

  it('stays when nothing confirms the cinema release', async () => {
    expect(await month([wikiFilm(), wikiFilm({ id: 3, observation_fingerprint: 'other' })])).toHaveLength(2);
  });

  it('stays when it carries a reviewed warning', async () => {
    const kaaka = { title: 'Kaaka', language: 'te', release_date: '2027-01-13' };
    const evidence = { ...tmdbFilm().evidence, source_url: 'https://www.themoviedb.org/movie/1533741' };
    const reviewed = wikiFilm({ ...kaaka, tmdb_id: 1533741, event_region: 'IN', evidence,
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2027' });
    const entries = await month([tmdbFilm({ ...kaaka, tmdb_id: 1533741, source_url: evidence.source_url, evidence }), reviewed]);
    expect(entries.filter((entry) => entry.dateConflict)).toHaveLength(1);
    expect(entries).toHaveLength(2);
  });
});

describe('a film whose date has moved', () => {
  const seen = (releaseDate: string, observedAt: string | null, createdAt: string) => ({ releaseDate, observedAt, createdAt });
  const old = (dates: unknown) => tmdbFilm({ release_date: '2027-03-12', recorded_dates: dates,
    evidence: { ...tmdbFilm().evidence, observed_at: '2026-12-14T09:00:00Z' } });
  const newer = seen('2027-03-05', '2026-12-25T00:37:00Z', '2026-12-15T00:37:00Z');

  it('leaves its old date', async () => {
    expect(await month([old([seen('2027-03-12', '2026-12-14T09:00:00Z', '2026-12-01T00:00:00Z'), newer])])).toEqual([]);
  });

  it('takes the unconfirmed listings for that date with it, and no others', async () => {
    const entries = await month([old([newer]), wikiFilm({ release_date: '2027-03-12' }), wikiFilm({ id: 3, release_date: '2027-03-26' })]);
    expect(entries.map((entry) => entry.releaseDate)).toEqual(['2027-03-26']);
  });

  it.each([
    ['both dates came from the same run', [seen('2027-03-05', '2026-12-14T09:05:00Z', '2026-12-14T09:05:00Z')]],
    ['the other date is the older report', [seen('2027-03-05', '2026-12-01T00:00:00Z', '2026-11-01T00:00:00Z')]],
    ['the other date was first recorded after this one had passed', [seen('2027-04-16', '2027-04-01T00:00:00Z', '2027-03-20T00:00:00Z')]],
    ['the other report has no usable time', [seen('2027-03-05', null, '2026-12-15T00:00:00Z'), seen('2027-03-06', 'soon', 'soon')]],
    ['there is no other date', null],
  ])('keeps it when %s', async (_reason, dates) => {
    expect(await month([old(dates)])).toHaveLength(1);
  });
});

const DSN = process.env.SPOTLIGHT_TEST_DATABASE_URL;

describe.skipIf(!DSN)('against PostgreSQL', () => {
  const schema = `calendar_test_${randomUUID().replaceAll('-', '')}`;
  let sql: postgres.Sql;

  beforeAll(async () => {
    const admin = postgres(DSN!, { max: 1 });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    await admin.end();
    sql = postgres(DSN!, { max: 1, onnotice: () => {}, connection: { search_path: schema } });
    const dir = path.resolve(__dirname, '../migrations');
    for (const file of fs.readdirSync(dir).sort()) await sql.unsafe(fs.readFileSync(path.join(dir, file), 'utf8'));
  });
  afterAll(async () => {
    await sql.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await sql.end();
  });

  const store = (id: number, date: string, observed: string, region = 'IN') => sql`
    INSERT INTO calendar_entries (release_date, title, language, entry_type, source, source_url, origin, tmdb_id, media_type, evidence, source_key, created_at)
    VALUES (${date}, ${`Film ${id}`}, 'hi', 'Movie', 'TMDB', ${`https://www.themoviedb.org/movie/${id}`}, 'tmdb_upcoming', ${id}, 'movie',
      ${sql.json({ region, date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${id}`, observed_at: observed })},
      ${`${id}:${region}:${date}`}, ${observed})`;

  const storeSeason = (season: number, date: string, observed: string) => sql`
    INSERT INTO calendar_entries (release_date, title, language, entry_type, source, source_url, origin, tmdb_id, media_type, evidence, source_key, created_at)
    VALUES (${date}, 'Back Again', 'en', 'Show', 'TMDB', 'https://www.themoviedb.org/tv/70', 'tmdb_upcoming', 70, 'tv',
      ${sql.json({ region: null, date_source: 'tmdb_global_season_air', season_number: season, source_url: 'https://www.themoviedb.org/tv/70', observed_at: observed })},
      ${`tv:70:${season}:${date}`}, ${observed})`;

  it('does not read a later season as the earlier one moving, but does follow a postponed season', async () => {
    await storeSeason(2, '2027-08-03', '2026-12-23T00:40:00Z');
    await storeSeason(3, '2027-09-20', '2026-12-25T00:37:00Z');
    expect((await getCalendarMonth(sql, '2027-08', 'IN')).map((entry) => entry.seasonPremiere?.season)).toEqual([2]);
    await storeSeason(2, '2027-10-01', '2026-12-26T00:37:00Z');
    expect(await getCalendarMonth(sql, '2027-08', 'IN')).toEqual([]);
    expect((await getCalendarMonth(sql, '2027-10', 'IN')).map((entry) => entry.seasonPremiere?.season)).toEqual([2]);
  });

  it('finds a date that moved to another month, and only within the same region', async () => {
    await store(1, '2027-01-14', '2026-12-23T00:40:00Z');
    await store(1, '2027-04-14', '2026-12-25T00:37:00Z');
    await store(2, '2027-01-14', '2026-12-23T00:40:00Z');
    await store(2, '2027-01-20', '2026-12-25T00:37:00Z', 'US');
    expect((await getCalendarMonth(sql, '2027-01', 'IN')).map((entry) => entry.tmdbId)).toEqual([2]);
    expect((await getCalendarMonth(sql, '2027-04', 'IN')).map((entry) => entry.tmdbId)).toEqual([1]);
  });
});
