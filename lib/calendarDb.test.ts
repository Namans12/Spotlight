import { describe, expect, it, vi } from 'vitest';
import type postgres from 'postgres';
import { getCalendarMonth } from './calendarDb';
import { reviewedCalendarEntry } from './calendarReconciliation';

const release = (overrides: Record<string, unknown> = {}) => ({
  tmdb_id: 1, media_type: 'movie', title: 'Title', language: 'en', release_date: '2026-11-10',
  rating: null, poster_url: null, overview: null, providers: ['Netflix'],
  evidence: { source_url: 'https://www.themoviedb.org/movie/1', observed_at: '2026-11-09T00:00:00Z', provider_types: { Netflix: ['subscription'] } }, ...overrides,
});
const editorial = (overrides: Record<string, unknown> = {}) => ({
  id: 1, tmdb_id: 1, media_type: 'movie', title: 'Title', language: 'en', entry_type: 'Movie',
  release_date: '2026-11-10', platform_or_distributor: 'Netflix', details: null, poster_url: null,
  origin_region: null, origin_release_date: null, event_region: 'IN',
  evidence: { date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1' }, ...overrides,
});
function db(releases: unknown[], calendar: unknown[]) {
  return vi.fn().mockResolvedValueOnce(releases).mockResolvedValueOnce(calendar);
}

describe('calendar event identity', () => {
  it('hides the old Idupu kaayitham observation with a missing identity after the makers announce December', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: null, media_type: null, entry_type: 'Movie', title: 'Idupu kaayitham',
      language: 'te', release_date: '2026-11-20', platform_or_distributor: null, source_url: 'https://www.themoviedb.org/movie/1619638',
      event_region: null, evidence: null });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
    const reviewInput = { ...item, origin: 'tmdb_upcoming', tmdb_id: null, media_type: null, event_region: null, evidence: null,
      platform_or_distributor: null, source_url: 'https://www.themoviedb.org/movie/1619638' };
    expect(reviewedCalendarEntry(reviewInput)).toMatchObject({ type: 'conflict', suppressEvent: true });
    expect(reviewedCalendarEntry({ ...reviewInput, source_url: 'https://example.org' })).toBeNull();
  });
  it('keeps the disputed BBC Cunk observation hidden after a matching global-air refresh', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 335981, media_type: 'tv', entry_type: 'Show', title: 'Cunk on Cinema',
      language: 'en', release_date: '2026-11-30', platform_or_distributor: 'BBC Two', source_url: 'https://www.themoviedb.org/tv/335981',
      event_region: null, evidence: null });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
    const refreshed = { ...item, evidence: { region: null, date_source: 'tmdb_global_first_air', source_url: 'https://www.themoviedb.org/tv/335981' } };
    expect(await getCalendarMonth(db([], [refreshed]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
  });
  it.each([
    [1665741, 'Beparwah', 'pa', '2026-11-20', 'District'],
    [1003596, 'Avengers: Doomsday', 'en', '2026-12-17', 'Marvel India'],
    [1704200, 'Hail Mary', 'ml', '2026-11-26', 'Cinema Express / film makers'],
    [1179380, 'Cosmic Samson', 'ml', '2026-11-27', 'Cinema Express / Weekend Blockbusters'],
    [1441306, 'Sadhak Bamakhyapa', 'bn', '2026-11-20', 'The Telegraph / SVF'],
    [1808244, 'Pratap', 'hi', '2026-11-20', 'NDTV / UV Films'],
    [1318314, 'Irandu Vaanam', 'ta', '2026-12-11', 'Tamil Film Active Producers Association'],
    [1494621, 'Dada', 'te', '2026-12-24', 'Deccan Chronicle / film makers'],
    [1518104, 'Pocket Novel', 'ta', '2027-01-14', 'Cinema Express / film makers'],
    [1533928, "Bachelor Party D'eux", 'ml', '2026-11-19', 'Simply Mollywood / KRG Studios'],
    [1680033, 'Appa Kutty', 'ta', '2026-11-20', 'Likit Cinema / Vijay Antony'],
    [1384528, 'OM: Chapter 1', 'ta', '2026-11-20', 'Hindustan Times / film makers'],
    [1698932, 'Kaali Kheti', 'hi', '2026-11-20', 'NDTV / BlackCanvas Studio'],
    [1522938, 'Suryaa', 'hi', '2026-11-20', 'The Times of India / PTI'],
    [1436202, 'Legacy', 'te', '2026-12-04', 'The Times of India / film makers'],
    [1511403, 'King 100', 'te', '2026-12-24', 'The Indian Express / Annapurna Studios'],
    [1713187, 'Thagappan', 'ta', '2026-12-24', 'Cinema Express / film makers'],
    [1621270, 'Raawadi', 'ta', '2026-12-24', 'The New Indian Express / Seven Screen Studio'],
    [1504729, 'Athimanoharam', 'ml', '2026-12-24', 'The Indian Express / Mohanlal'],
    [1381071, 'Godzilla Minus Zero', 'ja', '2026-11-20', 'PVR INOX Pictures / Bollywood Hungama'],
    [1510775, 'Gunmaaster G9', 'hi', '2026-11-27', 'Soham Rockstar Entertainment'],
    [1504630, 'Mysaa', 'te', '2026-11-27', 'NDTV / Rashmika Mandanna'],
    [1555984, 'Prempaatta', 'ml', '2026-11-27', 'Cinema Express'],
    [1417808, 'Haindava', 'te', '2026-11-27', 'Cinema Express'],
    [1553480, 'Niram', 'ta', '2026-11-27', 'Tamil Film Active Producers Association'],
    [1728047, 'Delivery Boy', 'ta', '2026-11-27', 'Likit Cinema / Leo Sivakumar'],
    [1654912, 'Mayan - Chapter 1', 'ml', '2026-12-03', 'The New Indian Express'],
    [1489396, 'Eetha', 'hi', '2026-12-04', 'Hindustan Times / Maddock Films'],
    [1503283, 'Makkal Kaavalan', 'ta', '2026-12-04', 'The New Indian Express / Neelam Studios'],
    [1395627, 'Vrushakarma', 'te', '2026-12-04', 'Cinema Express / SVCC'],
    [718833, 'Bokshi', 'hi', '2026-12-04', 'Cinema Express / Lorien Motion Pictures'],
    [1213227, 'Train', 'ta', '2026-12-04', 'The Hollywood Reporter India / V Creations'],
    [1596658, 'Hello Kadhal', 'ta', '2026-12-04', 'Simply Mollywood / film teaser'],
    [1475768, 'Maatrubhumi:  May War Rest in Peace', 'hi', '2026-12-04', 'India Today / trailer launch'],
    [1713050, 'Alias Rukmini', 'te', '2026-12-04', 'Telangana Today / Unanimous Productions'],
    [1763356, 'Cousin Isha', 'hi', '2026-12-04', 'BookMyShow'],
    [1619638, 'Idupu Kayitham', 'te', '2026-12-11', 'Shreyas Media'],
    [1783023, 'Pocket rockkets', 'te', '2026-12-11', 'Cinema Express'],
  ])('limits independently confirmed theatrical date for %s to the matching observation and region', async (id, title, language, release_date, source) => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: id, title, language, release_date,
      source_url: `https://www.themoviedb.org/movie/${id}`, event_region: null, evidence: null, platform_or_distributor: null });
    const month = release_date.slice(0, 7);
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, month, 'IN');
    expect(entry).toMatchObject({ tmdbId: id, region: 'IN', kind: 'theatrical' });
    expect(entry.dateCorroboration?.source).toBe(source);
    const refreshed = { ...item, event_region: 'IN', evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${id}` } };
    const [refreshedEntry] = await getCalendarMonth(db([], [refreshed]) as unknown as postgres.Sql, month, 'IN');
    expect(refreshedEntry.dateCorroboration?.source).toBe(source);
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, month, 'US')).toEqual([]);
    expect(await getCalendarMonth(db([], [{ ...item, source_url: 'https://example.org' }]) as unknown as postgres.Sql, month, 'IN')).toEqual([]);
  });
  it.each([
    [1214368, 'Golmaal 5', 'hi', '2026-12-04'],
    [1257973, 'Fauzi', 'te', '2026-12-03'],
    [1525648, 'Inji Vellam', 'ta', '2027-01-08'],
    [1263040, 'The Pride of Bharat: Chhatrapati Shivaji Maharaj', 'kn', '2027-01-21'],
    [1590846, 'V. Shantaram', 'hi', '2026-11-18'],
    [1569625, 'Mauja Hi Mauja', 'hi', '2026-12-04'],
    [1569041, 'Padayaatra', 'ml', '2026-12-04'],
    [1733518, 'Bouma', 'ml', '2026-12-04'],
    [1376592, 'Nazarbandi', 'bn', '2026-11-19'],
    [1518104, 'Pocket Novel', 'ta', '2026-12-24'],
  ])('keeps the superseded %s observation hidden even after matching TMDB evidence', async (id, title, language, release_date) => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: id, title, language, release_date,
      source_url: `https://www.themoviedb.org/movie/${id}`, event_region: null, evidence: null, platform_or_distributor: null });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, release_date.slice(0, 7), 'IN')).toEqual([]);
    const refreshed = { ...item, event_region: 'IN', evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${id}` } };
    expect(await getCalendarMonth(db([], [refreshed]) as unknown as postgres.Sql, release_date.slice(0, 7), 'IN')).toEqual([]);
  });
  it('keeps the mismatched Student of the Year observation hidden', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 674527, media_type: 'movie', entry_type: 'Show', title: 'Student of the Year 3',
      language: 'hi', release_date: '2026-12-25', source_url: 'https://www.themoviedb.org/tv/334412', event_region: null, evidence: null, platform_or_distributor: null });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'IN')).toEqual([]);
  });
  it('does not link Chamunda to an unverified matching-name TMDB record', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 1411090, title: 'Chamunda', language: 'hi', release_date: '2026-12-04',
      source_url: 'https://www.district.in/movies/chamunda-movie-tickets-in-hyderabad-MV189193', event_region: null, evidence: null,
      platform_or_distributor: null, poster_url: 'https://example.org/unverified.jpg' });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entry).toMatchObject({ tmdbId: null, posterUrl: null, region: null, kind: 'unknown', evidenceStatus: 'unverified' });
    expect(entry.dateCorroboration?.message).toContain('identity');
  });
  it.each([
    [1384758, 'Ice Age: Boiling Point', 'ice-age-boiling-point', 'MV183060', 'Walt Disney Studios India'],
    [1425859, 'Remain', 'remain', 'MV207238', 'BookMyShow'],
  ])('scopes the reviewed February Indian cinema listing for %s', async (id, title, slug, key, source) => {
    const item = editorial({ origin: 'district_in', tmdb_id: id, title, language: 'en', release_date: '2027-02-05',
      source_url: `https://www.district.in/movies/${slug}-movie-tickets-in-hyderabad-${key}`, event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-02', 'IN');
    expect(entry).toMatchObject({ region: 'IN', tmdbId: id, kind: 'theatrical' });
    expect(entry.dateCorroboration?.source).toBe(source);
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-02', 'US')).toEqual([]);
    const [changed] = await getCalendarMonth(db([], [{ ...item, release_date: '2027-02-06' }]) as unknown as postgres.Sql, '2027-02', 'IN');
    expect(changed.region).toBeNull();
  });
  it('scopes the reviewed Tamma Sukhagamana Bayasuva cinema listing to India', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 1735225, title: 'Tamma Sukhagamana Bayasuva', language: 'kn', release_date: '2026-12-25',
      source_url: 'https://www.district.in/movies/tamma-sukhagamana-bayasuva-movie-tickets-in-hyderabad-MV226322', event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entry).toMatchObject({ region: 'IN', tmdbId: 1735225, kind: 'theatrical' });
    expect(entry.dateCorroboration?.source).toBe('BookMyShow');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'US')).toEqual([]);
    const [changed] = await getCalendarMonth(db([], [{ ...item, release_date: '2026-12-26' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(changed.region).toBeNull();
  });
  it('explains that Lilo & Scratch is a short without asserting an India date', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 1720486, title: 'Lilo & Scratch', language: 'en', release_date: '2026-11-25',
      source_url: 'https://www.district.in/movies/lilo-scratch-movie-tickets-in-hyderabad-MV231108', event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ region: null, kind: 'unknown', evidenceStatus: 'unverified' });
    expect(entry.dateCorroboration?.message).toContain('short playing with Hexed');
    const [changed] = await getCalendarMonth(db([], [{ ...item, release_date: '2026-11-26' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(changed.dateCorroboration).toBeNull();
  });
  it.each([
    ['wikipedia', '2026-11-21', 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026'],
    ['tmdb_upcoming', '2026-11-30', 'https://www.themoviedb.org/movie/1450342'],
  ])('hides an unconfirmed Bhogi date from %s after the postponement', async (origin, release_date, source_url) => {
    const item = editorial({ origin, tmdb_id: 1450342, title: 'Bhogi', language: 'te', release_date,
      source_url, event_region: null, evidence: null, platform_or_distributor: null });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
    const [changed] = await getCalendarMonth(db([], [{ ...item, origin: 'csv_seed' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(changed).toBeDefined();
  });
  it('keeps an unconfirmed Bhogi date hidden after a matching TMDB refresh', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1450342, title: 'Bhogi', language: 'te', release_date: '2026-11-30',
      source_url: 'https://www.themoviedb.org/movie/1450342', event_region: 'IN', platform_or_distributor: null,
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1450342' } });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
  });
  it('corrects a wrong Love & War identity without reusing its poster and merges matching evidence', async () => {
    const district = editorial({ origin: 'district_in', tmdb_id: 1555752, title: 'Love & War', language: 'en', release_date: '2027-01-21',
      source_url: 'https://www.district.in/movies/love-war-movie-tickets-in-hyderabad-MV169730', event_region: null, evidence: null,
      platform_or_distributor: null, poster_url: 'https://example.org/wrong-poster.jpg' });
    const tmdb = editorial({ id: 2, origin: 'tmdb_upcoming', tmdb_id: 1235057, title: 'Love & War', language: 'hi', release_date: '2027-01-21',
      source_url: 'https://www.themoviedb.org/movie/1235057', event_region: 'IN', platform_or_distributor: null, poster_url: null,
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1235057' } });
    for (const rows of [[district, tmdb], [tmdb, district]]) {
      const entries = await getCalendarMonth(db([], rows) as unknown as postgres.Sql, '2027-01', 'IN');
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ region: 'IN', tmdbId: 1235057, language: 'hi', kind: 'theatrical', posterUrl: null });
      expect(entries[0].dateCorroboration?.message).toContain('different film');
    }
    const [changed] = await getCalendarMonth(db([], [{ ...district, release_date: '2027-01-22' }]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(changed.tmdbId).toBe(1555752);
    expect(changed.region).toBeNull();
  });
  it('scopes the independently reported Children of Blood and Bone cinema date to India', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 621304, title: 'Children of Blood and Bone', language: 'en', release_date: '2027-01-15',
      source_url: 'https://www.district.in/movies/children-of-blood-and-bone-movie-tickets-in-hyderabad-MV227336', event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(entry).toMatchObject({ region: 'IN', tmdbId: 621304, kind: 'theatrical' });
    expect(entry.dateCorroboration?.source).toBe('Glamsham');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-01', 'US')).toEqual([]);
    const [changed] = await getCalendarMonth(db([], [{ ...item, release_date: '2027-01-14' }]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(changed.region).toBeNull();
  });
  it('shows the independently reviewed India release for Khashaba', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 1216701, title: 'Khashaba', language: 'mr', release_date: '2027-01-01',
      source_url: 'https://www.district.in/movies/khashaba-movie-tickets-in-hyderabad-MV227187', event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(entry).toMatchObject({ region: 'IN', tmdbId: 1216701, kind: 'theatrical' });
    expect(entry.dateCorroboration?.source).toBe('BookMyShow');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-01', 'US')).toEqual([]);
  });
  it.each([
    [1389589, 'Rakkayie', 'ta', 'rakkayie', 'MV183794'],
    [1411614, 'Raaka', 'te', 'raaka', 'MV218847'],
    [1389373, 'Rowdy Janardhana', 'te', 'rowdy-janardhana', 'MV212225'],
    [1562979, 'Dharman', 'ta', 'dharman', 'MV226468'],
    [1387155, 'Mahavatar', 'hi', 'mahavatar', 'MV183233'],
    [1475768, 'Maatrubhumi: May War Rest in Peace', 'hi', 'maatrubhumi-may-war-rest-in-peace', 'MV201390'],
    [1469537, 'Slumdog: 33 Temple Road', 'ta', 'slumdog-33-temple-road', 'MV213661'],
  ])('hides the reviewed unsupported year-end observation for %s', async (id, title, language, slug, key) => {
    const item = editorial({ origin: 'district_in', tmdb_id: id, title, language, release_date: '2026-12-31',
      source_url: `https://www.district.in/movies/${slug}-movie-tickets-in-hyderabad-${key}`, event_region: null, evidence: null, platform_or_distributor: null });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'IN')).toEqual([]);
    const [changed] = await getCalendarMonth(db([], [{ ...item, source_url: 'https://example.org' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(changed.kind).toBe('unknown');
  });
  it.each([
    ['Jhimma 3', 'mr', 'jhimma-3', 'MV218947', 'BookMyShow'],
    ['Super Kaand', 'gu', 'super-kaand', 'MV231030', 'Gujarati Jagran'],
  ])('scopes the reviewed January theatrical listing for %s without guessing its identity', async (title, language, slug, id, source) => {
    const item = editorial({ origin: 'district_in', tmdb_id: null, title, language, release_date: '2027-01-01',
      source_url: `https://www.district.in/movies/${slug}-movie-tickets-in-hyderabad-${id}`, event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(entry).toMatchObject({ region: 'IN', tmdbId: null, kind: 'theatrical' });
    expect(entry.dateCorroboration?.source).toBe(source);
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-01', 'US')).toEqual([]);
    const [changed] = await getCalendarMonth(db([], [{ ...item, release_date: '2027-01-02' }]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(changed.region).toBeNull();
  });
  it('merges the reviewed District and TMDB observations for Sambarala Yeti Gattu', async () => {
    const district = editorial({ origin: 'district_in', tmdb_id: null, title: 'SYG: Sambarala Yeti Gattu', language: 'te', release_date: '2027-01-12',
      source_url: 'https://www.district.in/movies/syg-sambarala-yeti-gattu-movie-tickets-in-hyderabad-MV185888', event_region: null, evidence: null, platform_or_distributor: null });
    const tmdb = editorial({ id: 2, origin: 'tmdb_upcoming', tmdb_id: 1424955, title: 'Sambarala Yetti Gattu', language: 'te', release_date: '2027-01-12',
      source_url: 'https://www.themoviedb.org/movie/1424955', event_region: 'IN', platform_or_distributor: null,
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1424955' } });
    for (const rows of [[district, tmdb], [tmdb, district]]) {
      const entries = await getCalendarMonth(db([], rows) as unknown as postgres.Sql, '2027-01', 'IN');
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ region: 'IN', tmdbId: 1424955, kind: 'theatrical' });
      expect(entries[0].dateCorroboration?.source).toBe('BookMyShow');
    }
    const [changed] = await getCalendarMonth(db([], [{ ...district, release_date: '2027-01-13' }]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(changed.tmdbId).toBeNull();
    expect(changed.region).toBeNull();
  });
  it.each([
    ['OM Chapter 1: Udhiram - The Blood Wood', 'ta', '2026-11-26', 1384528],
    ['OM Chapter 1: Udhiram - The Blood Wood', 'ta', '2026-11-27', 1384528],
    ['NBK111', 'te', '2026-12-11', 1494621],
  ])('keeps the old unverified %s observation hidden after conflict review', async (title, language, release_date, sourceId) => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: null, media_type: null, title, language, release_date,
      source_url: `https://www.themoviedb.org/movie/${sourceId}`, event_region: null, evidence: null, platform_or_distributor: null });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, release_date.slice(0, 7), 'IN')).toEqual([]);
  });
  it('keeps independent regional reporting after a matching TMDB refresh without changing its observation time', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1735403, title: 'Brindavihari', language: 'kn',
      release_date: '2026-11-20', source_url: 'https://www.themoviedb.org/movie/1735403', event_region: 'IN', platform_or_distributor: null,
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1735403', observed_at: '2026-11-12T01:00:00Z' } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.dateCorroboration?.source).toBe('BookMyShow');
    expect(entry.dateCorroboration?.checkedAt).toBe('2026-11-13T15:02:00Z');
    expect(entry.observedAt).toBe('2026-11-12T01:00:00Z');
    for (const evidence of [
      { ...item.evidence, region: 'US' },
      { ...item.evidence, date_source: 'tmdb_regional_digital' },
      { ...item.evidence, source_url: 'https://www.themoviedb.org/movie/999' },
    ]) {
      const [other] = await getCalendarMonth(db([], [{ ...item, evidence }]) as unknown as postgres.Sql, '2026-11', 'IN');
      expect(other.dateCorroboration).toBeNull();
    }
  });
  it('distinguishes the reviewed Mrigaya cinema listing from its earlier streaming date', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1636756, title: 'Mrigaya 1.5: The Hunt Continues', language: 'bn',
      release_date: '2026-11-20', source_url: 'https://www.themoviedb.org/movie/1636756', event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ region: 'IN', tmdbId: 1636756, kind: 'theatrical' });
    expect(entry.dateCorroboration?.message).toContain('streaming from 13 November');
    expect(await getCalendarMonth(db([], [{ ...item, release_date: '2026-11-13' }]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
  });
  it.each([
    [1733594, 'Shankarabharana', 'kn'],
    [1735403, 'Brindavihari', 'kn'],
    [1540824, 'Sathyavan Savithiri', 'ta'],
  ])('corroborates only the exact India theatrical observation for %s', async (id, title, language) => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: id, title, language, release_date: '2026-11-20',
      source_url: `https://www.themoviedb.org/movie/${id}`, event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ region: 'IN', tmdbId: id, kind: 'theatrical' });
    expect(entry.dateCorroboration?.source).toBe('BookMyShow');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
    expect(await getCalendarMonth(db([], [{ ...item, release_date: '2026-11-21' }]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
  });
  it.each([
    [310209, 'Nine to Six', 'tv', 'Show', 'ko', '2026-11-11', 'tmdb_global_first_air', null, 'SBS'],
    [1450342, 'Bhogi', 'movie', 'Movie', 'te', '2026-11-12', 'tmdb_regional_theatrical', 'IN', '123telugu'],
  ])('retains an independent conflict after a matching TMDB refresh for %s', async (id, title, media_type, entry_type, language, release_date, date_source, event_region, source) => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: id, media_type, entry_type, title, language, release_date, event_region,
      source_url: `https://www.themoviedb.org/${media_type}/${id}`,
      evidence: { region: event_region, date_source, source_url: `https://www.themoviedb.org/${media_type}/${id}` } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.dateConflict?.source).toBe(source);
    const [mismatch] = await getCalendarMonth(db([], [{ ...item, source_url: 'https://example.org' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(mismatch.dateConflict).toBeNull();
  });
  it.each([
    [1531050, 'Black Gold', 'ta', 'Cinema Express'],
    [1655020, 'John Doe', 'ta', 'Cinema Express'],
    [1805816, 'Lambodhara 2.0', 'kn', 'BookMyShow'],
  ])('scopes the exact regional theatrical announcement for %s', async (id, title, language, source) => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: id, title, language, release_date: '2026-11-13',
      source_url: `https://www.themoviedb.org/movie/${id}`, event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ tmdbId: id, region: 'IN', evidenceStatus: 'regional' });
    expect(entry.dateCorroboration?.source).toBe(source);
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
    expect(await getCalendarMonth(db([], [{ ...item, language: 'en' }]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
  });
  it.each([[1445172, 'Dark Chocolate', 'Dark Chocolate'], [1808841, 'Maya lady', 'Maya Lady']])('merges independently reviewed sources for %s without losing their explanations', async (id, title, wikiTitle) => {
    const tmdb = editorial({ origin: 'tmdb_upcoming', tmdb_id: id, title, language: 'te', release_date: '2026-11-13',
      source: 'TMDB', source_url: `https://www.themoviedb.org/movie/${id}`, event_region: null, evidence: null, platform_or_distributor: null });
    const wiki = editorial({ ...tmdb, id: 2, title: wikiTitle, origin: 'wikipedia', source: 'wikipedia', event_region: 'IN',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026',
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${id}` } });
    for (const rows of [[tmdb, wiki], [wiki, tmdb]]) {
      const entries = await getCalendarMonth(db([], rows) as unknown as postgres.Sql, '2026-11', 'IN');
      expect(entries).toHaveLength(1);
      const reviews = [entries[0].dateCorroboration, ...(entries[0].additionalCorroborations ?? [])];
      expect(reviews.map(x => x?.source)).toEqual(expect.arrayContaining(['BookMyShow', 'Cinema Express']));
      expect(reviews.map(x => x?.message).join(' ')).toContain('bookings were not yet open');
      expect(await getCalendarMonth(db([], [tmdb]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
    }
  });
  it('shows the reviewed November 13 Melcow announcement for India only', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1434462, title: 'Melcow Pondicherry', language: 'ml', release_date: '2026-11-13',
      source_url: 'https://www.themoviedb.org/movie/1434462', event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ tmdbId: 1434462, region: 'IN', evidenceStatus: 'regional', releaseDate: '2026-11-13' });
    expect(entry.dateCorroboration?.message).toContain('Kerala distributor');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
    expect(await getCalendarMonth(db([], [{ ...item, release_date: '2026-11-12' }]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
  });
  it('shows the dated broadcaster warning for the exact Nine to Six observation', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 310209, media_type: 'tv', entry_type: 'Show', title: 'Nine to Six',
      language: 'ko', release_date: '2026-11-11', source_url: 'https://www.themoviedb.org/tv/310209', event_region: null, evidence: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.dateConflict?.source).toBe('SBS');
    expect(entry.dateConflict?.message).toContain('25 November');
    expect(entry).toMatchObject({ releaseDate: '2026-11-11', region: null, evidenceStatus: 'unverified' });
    expect(await getCalendarMonth(db([], [{ ...item, tmdb_id: 310210 }]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
  });
  it('shows the reviewed Ghost Soldier US theatrical announcement only in the US', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1562642, title: 'Ghost Soldier', language: 'en', release_date: '2026-11-11',
      source_url: 'https://www.themoviedb.org/movie/1562642', event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US');
    expect(entry).toMatchObject({ tmdbId: 1562642, region: 'US', evidenceStatus: 'regional' });
    expect(entry.dateCorroboration?.source).toBe('Harkins Theatres');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
    expect(await getCalendarMonth(db([], [{ ...item, release_date: '2026-11-10' }]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
  });
  it('merges the two reviewed Bouma observations while retaining both explanations', async () => {
    const review = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1733518, title: 'Bouma', language: 'ml', release_date: '2026-11-12',
      source: 'TMDB', source_url: 'https://www.themoviedb.org/movie/1733518', event_region: null, evidence: null, platform_or_distributor: null });
    const wiki = editorial({ ...review, id: 2, origin: 'wikipedia', source: 'wikipedia', event_region: 'IN',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Malayalam_films_of_2026',
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1733518' } });
    for (const rows of [[review, wiki], [wiki, review]]) {
      const entries = await getCalendarMonth(db([], rows) as unknown as postgres.Sql, '2026-11', 'IN');
      expect(entries).toHaveLength(1);
      const messages = [entries[0].dateCorroboration, ...(entries[0].additionalCorroborations ?? [])].map(x => x?.message).join(' ');
      expect(messages).toContain('Kerala distributor');
      expect(messages).toContain('Rejin S Babu');
      expect(entries[0].additionalSources).toHaveLength(1);
    }
  });
  it('restores Anna from Mexico only for the reviewed regional ticketing observation', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 1739918, title: 'Anna from Mexico', language: 'kn', release_date: '2026-12-24',
      source_url: 'https://www.district.in/movies/anna-from-mexico-movie-tickets-in-hyderabad-MV220211', event_region: 'IN',
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1739918' } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entry).toMatchObject({ tmdbId: 1739918, region: 'IN', evidenceStatus: 'regional' });
    expect(entry.dateCorroboration?.message).toContain('showtimes are unconfirmed');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'US')).toEqual([]);
    const [changed] = await getCalendarMonth(db([], [{ ...item, source_url: 'https://example.org' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(changed.tmdbId).toBeNull();
  });
  it.each([
    [1170608, 'movie', 'Movie', 'Dune: Part Three', 'en', '2026-12-18', 'American', 'Warner Bros. Pictures / Legendary Pictures', 'Warner Bros.'],
    [1145110, 'movie', 'Movie', 'King', 'hi', '2026-12-24', 'Hindi', 'Red Chillies Entertainment, Marflix Pictures', 'Red Chillies Entertainment'],
    [1260649, 'movie', 'Movie', 'Jumanji: Open World', 'en', '2026-12-25', 'American', 'Columbia Pictures / Seven Bucks Productions', 'Sony Pictures'],
  ])('restores the seed title identity without transferring its regional event: %s', async (id, media_type, entry_type, title, language, release_date, list, platform_or_distributor, source) => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: id, media_type, entry_type, title, language, release_date, platform_or_distributor,
      source_url: `https://en.wikipedia.org/wiki/List_of_${list}_films_of_2026`, event_region: 'IN',
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${id}` } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entry).toMatchObject({ tmdbId: id, region: null, evidenceStatus: 'unverified' });
    expect(entry.dateCorroboration?.source).toBe(source);
    const [changed] = await getCalendarMonth(db([], [{ ...item, platform_or_distributor: 'Different' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(changed.tmdbId).toBeNull();
  });
  it('restores The Good Daughter identity without asserting local availability', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: 249565, media_type: 'tv', entry_type: 'Show', title: 'The Good Daughter', language: 'en',
      release_date: '2026-11-12', platform_or_distributor: 'Peacock', source_url: 'https://deadline.com/feature/2026-tv-premiere-dates-1236391902/',
      event_region: null, evidence: { region: null, date_source: 'tmdb_global_first_air', source_url: 'https://www.themoviedb.org/tv/249565' } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ tmdbId: 249565, region: null, evidenceStatus: 'unverified' });
    expect(entry.dateCorroboration?.source).toBe('Peacock');
  });
  it('warns about the Kaaka report while retaining the independently reviewed identity', async () => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: 1533741, title: 'Kaaka', language: 'te', release_date: '2027-01-13',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2027', event_region: 'IN',
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1533741' } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(entry.dateConflict?.source).toBe('Deccan Chronicle');
    expect(entry.dateConflict?.message).toContain('reportedly put on hold');
    expect(entry).toMatchObject({ tmdbId: 1533741, region: null, releaseDate: '2027-01-13' });
    expect(entry.dateCorroboration?.source).toBe('India Today');
    const [changed] = await getCalendarMonth(db([], [{ ...item, source_url: 'https://example.org' }]) as unknown as postgres.Sql, '2027-01', 'IN');
    expect(changed.dateConflict).toBeNull();
  });
  it.each([
    [1733518, 'Bouma', 'ml', '2026-11-12'],
    [1445172, 'Dark Chocolate', 'te', '2026-11-13'],
    [1808841, 'Maya Lady', 'te', '2026-11-13'],
  ])('restores only the independently reviewed regional identity for %s', async (id, title, language, release_date) => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: id, title, language, release_date,
      source_url: `https://en.wikipedia.org/wiki/List_of_${language === 'ml' ? 'Malayalam' : 'Telugu'}_films_of_2026`,
      event_region: 'IN', evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${id}` } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ tmdbId: id, region: 'IN', evidenceStatus: 'regional' });
    expect(entry.dateCorroboration?.source).toBe('Cinema Express');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
    const [changed] = await getCalendarMonth(db([], [{ ...item, release_date: '2026-11-14' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(changed.tmdbId).toBeNull();
    expect(changed.region).toBeNull();
  });
  it.each([
    [1417808, 'Haindava', 'te', '2026-11-27', 'Telangana Today'],
    [1179380, 'Cosmic Samson', 'ml', '2026-11-27', 'Cinema Express'],
    [1654912, 'Mayan: Chapter 1', 'ml', '2026-12-03', 'Simply Mollywood'],
    [1504630, 'Mysaa', 'te', '2026-11-27', 'Cinema Express'],
    [1713050, 'Alias Rukmini', 'te', '2026-12-04', 'Telangana Today'],
    [1436202, 'Legacy', 'te', '2026-12-04', 'The Times of India'],
    [1395627, 'Vrushakarma', 'te', '2026-12-04', 'Cinema Express'],
    [1505644, 'ENE Repeat', 'te', '2026-11-19', 'S Originals'],
    [1533928, "Bachelor Party D'eux", 'ml', '2026-11-19', 'Onmanorama'],
    [1704200, 'Hail Mary', 'ml', '2026-11-26', 'Cinema Express'],
    [1443139, 'Reality', 'te', '2026-12-25', 'The New Indian Express'],
    [1370456, 'Mahakāli', 'te', '2027-01-08', 'The Hollywood Reporter India'],
    [1703718, 'Harivarasanam', 'ml', '2027-01-15', 'Cinema Express'],
    [1783023, 'Pocket Rockkets', 'te', '2026-12-11', 'Cinema Express'],
    [1494621, 'Dada', 'te', '2026-12-24', 'The Times of India'],
    [1511403, 'King 100', 'te', '2026-12-24', 'Cinema Express'],
  ])('restores a credit-matched identity only for its exact observation: %s', async (id, title, language, release_date, source) => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: id, title, language, release_date,
      source_url: `https://en.wikipedia.org/wiki/List_of_${language === 'ml' ? 'Malayalam' : 'Telugu'}_films_of_${release_date.slice(0, 4)}`,
      event_region: 'IN', evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${id}` } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, release_date.slice(0, 7), 'IN');
    expect(entry).toMatchObject({ tmdbId: id, region: 'IN', evidenceStatus: 'regional' });
    expect(entry.dateCorroboration?.source).toBe(source);
    const [changed] = await getCalendarMonth(db([], [{ ...item, source_url: 'https://example.org' }]) as unknown as postgres.Sql, release_date.slice(0, 7), 'IN');
    expect(changed.tmdbId).toBeNull();
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, release_date.slice(0, 7), 'US')).toEqual([]);
  });
  it('does not present legacy editorial TMDB date evidence as proof of a title match', async () => {
    const item = editorial({ origin: 'wikipedia', title: 'Editorial title', source: 'wikipedia',
      source_url: 'https://example.org/list', poster_url: 'unverified-poster', event_region: 'IN',
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1' } });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ tmdbId: null, posterUrl: null, region: null, evidenceStatus: 'unverified' });
    expect(entry.source).toBe('wikipedia');
  });
  it('deduplicates the reviewed Telugu Romeo Juliet while hiding the wrong English-film identity', async () => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: 1635803, title: 'Romeo Juliet', language: 'en', release_date: '2026-11-13',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', event_region: null, evidence: null,
      poster_url: 'wrong-poster', observation_fingerprint: 'same' });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2 }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ tmdbId: null, posterUrl: null, region: 'IN', language: 'te' });
    expect(entries[0].dateCorroboration?.source).toBe('Telugu Film Producers Council');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
    const [unmatched] = await getCalendarMonth(db([], [{ ...item, language: 'te' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(unmatched.tmdbId).toBe(1635803);
  });
  it.each([
    [1733518, 'Bouma', 'ml', '2026-11-12', 'Cinema Express'],
    [1440539, 'Itllu Arjuna', 'te', '2026-11-13', 'BookMyShow'],
  ])('scopes the reviewed theatrical announcement for %s to India only', async (id, title, language, release_date, source) => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: id, title, language, release_date,
      source_url: `https://www.themoviedb.org/movie/${id}`, event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, language: 'en' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries.find(entry => entry.dateCorroboration?.source === source)?.region).toBe('IN');
    expect(entries.filter(entry => entry.dateCorroboration?.source === source)).toHaveLength(1);
    expect(entries).toHaveLength(1);
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
  });
  it('includes unverified TMDB rows for review but suppresses unmatched candidates', async () => {
    const sql = db([], [editorial({ origin: 'tmdb_upcoming', tmdb_id: 99, title: 'Unreviewed', language: 'en',
      source_url: 'https://www.themoviedb.org/movie/99', event_region: null, evidence: null })]);
    expect(await getCalendarMonth(sql as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
    const calendarQuery = sql.mock.calls[1][0] as TemplateStringsArray;
    expect(calendarQuery.join('?')).toContain("origin = 'tmdb_upcoming' AND evidence IS NULL");
  });
  it('scopes the exact Telugu High announcement to India while leaving its identity unresolved', async () => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: null, title: 'High', language: 'te', release_date: '2026-11-27',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, language: 'en' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries[0].region).toBe('IN');
    expect(entries[0].tmdbId).toBeNull();
    expect(entries[0].dateCorroboration?.source).toBe('Ticketnew');
    expect(entries[1].region).toBeNull();
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
  });
  it('scopes the reviewed Ebenezer announcement to India without asserting bookings', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 1567605, title: 'Ebenezer', language: 'en', release_date: '2026-11-20',
      source_url: 'https://www.district.in/movies/ebenezer-movie-tickets-in-hyderabad-MV213946', event_region: null, evidence: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.region).toBe('IN');
    expect(entry.dateCorroboration?.message).toContain('bookings were not yet open');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
  });
  it('keeps reviewed source evidence when merging the same verified event in either order', async () => {
    const reviewed = editorial({ origin: 'district_in', tmdb_id: 1567605, title: 'Ebenezer', language: 'en', release_date: '2026-11-20',
      source: 'District', source_url: 'https://www.district.in/movies/ebenezer-movie-tickets-in-hyderabad-MV213946', event_region: null, evidence: null });
    const tmdb = editorial({ id: 2, origin: 'tmdb_upcoming', tmdb_id: 1567605, title: 'Ebenezer', language: 'en', release_date: '2026-11-20',
      source: 'TMDB', source_url: 'https://www.themoviedb.org/movie/1567605', event_region: 'IN',
      evidence: { date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1567605', observed_at: '2026-11-09T00:00:00Z' } });
    for (const rows of [[tmdb, reviewed], [reviewed, tmdb]]) {
      const entries = await getCalendarMonth(db([], rows) as unknown as postgres.Sql, '2026-11', 'IN');
      expect(entries).toHaveLength(1);
      expect(entries[0].dateCorroboration?.source).toBe('BookMyShow');
      expect(entries[0].additionalSources).toHaveLength(1);
      expect([entries[0].source, entries[0].additionalSources?.[0].source].join(' ')).toContain('TMDB');
      expect([entries[0].source, entries[0].additionalSources?.[0].source].join(' ')).toContain('BookMyShow');
      expect(entries[0].reviewFreshness).toBeTruthy();
    }
  });
  it('flags the legacy Paper Tiger date without asserting that different regions share an event', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 1381273, title: 'Paper Tiger', language: 'en', release_date: '2026-11-20',
      source_url: 'https://www.district.in/movies/paper-tiger-movie-tickets-in-hyderabad-MV227340', event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, language: 'te' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries.filter(entry => entry.dateConflict)).toHaveLength(1);
    expect(entries.find(entry => entry.dateConflict)?.tmdbId).toBe(1381273);
    expect(entries.find(entry => entry.dateConflict)?.dateConflict?.message).toContain('27 November');
  });
  it('flags the exact legacy NBK111 date without creating a title link', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: null, media_type: null, title: 'NBK111', language: 'te', release_date: '2026-12-31',
      source_url: 'https://www.district.in/movies/nbk111-movie-tickets-in-hyderabad-MV224943', event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, language: 'en' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entries.filter(entry => entry.dateConflict)).toHaveLength(1);
    expect(entries.find(entry => entry.dateConflict)?.dateConflict?.message).toContain('24 December');
    expect(entries.find(entry => entry.dateConflict)?.tmdbId).toBeNull();
  });
  it('flags the legacy Vrushakarma date while retaining the reviewed title identity', async () => {
    const item = editorial({ origin: 'district_in', tmdb_id: 1395627, title: 'Vrushakarma', language: 'te', release_date: '2026-12-31',
      source_url: 'https://www.district.in/movies/vrushakarma-movie-tickets-in-hyderabad-MV210428', event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, release_date: '2026-12-30' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    const warning = entries.find(entry => entry.dateConflict);
    expect(warning?.dateConflict?.message).toContain('4 December');
    expect(warning?.tmdbId).toBe(1395627);
    expect(warning?.region).toBeNull();
    expect(entries.filter(entry => entry.dateConflict)).toHaveLength(1);
  });
  it('flags the exact TMDB Bhogi observation without transferring the warning to other records', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1450342, title: 'Bhogi', language: 'te', release_date: '2026-11-12',
      source_url: 'https://www.themoviedb.org/movie/1450342', event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, release_date: '2026-11-13' },
      { ...item, id: 3, language: 'en' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries.find(entry => entry.dateConflict)?.dateConflict?.source).toBe('123telugu');
    expect(entries.filter(entry => entry.dateConflict)).toHaveLength(1);
  });
  it('shows the reviewed ENE Repeat announcement only in India and only for the exact date', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1505644, title: 'ENE Repeat', language: 'te', release_date: '2026-11-19',
      source_url: 'https://www.themoviedb.org/movie/1505644', event_region: null, evidence: null });
    const rows = [item, { ...item, id: 2, release_date: '2026-11-20' }];
    const inEntries = await getCalendarMonth(db([], rows) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(inEntries).toHaveLength(1);
    expect(inEntries[0]).toMatchObject({ region: 'IN', tmdbId: 1505644, evidenceStatus: 'regional' });
    expect(inEntries[0].dateCorroboration?.sourceUrl).toContain('bookmyshow.com');
    expect(await getCalendarMonth(db([], rows) as unknown as postgres.Sql, '2026-11', 'US')).toHaveLength(0);
    const wikipedia = editorial({ origin: 'wikipedia', tmdb_id: 1505644, title: 'ENE Repeat', language: 'te', release_date: '2026-11-19',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', event_region: 'IN',
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1505644' } });
    expect(await getCalendarMonth(db([], [item, wikipedia]) as unknown as postgres.Sql, '2026-11', 'IN')).toHaveLength(1);
  });
  it('keeps the superseded Lambodhara date out of the public calendar', async () => {
    const item = editorial({ origin: 'tmdb_upcoming', tmdb_id: 1805816, title: 'Lambodhara 2.0', language: 'kn', release_date: '2026-11-20',
      source_url: 'https://www.themoviedb.org/movie/1805816', platform_or_distributor: null, event_region: null, evidence: null });
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
    const refreshed = { ...item, event_region: 'IN', evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1805816' } };
    expect(await getCalendarMonth(db([], [refreshed]) as unknown as postgres.Sql, '2026-11', 'IN')).toEqual([]);
  });
  it.each(['Talcum Powder', 'Itlu Arjuna', 'Chandrayan', 'Donga Naa Koduku'])('uses a scoped Indian ticketing announcement for %s only for the exact Telugu record and region', async (title) => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: null, media_type: title === 'Donga Naa Koduku' ? null : 'movie', title, language: 'te', release_date: '2026-11-13',
      source: 'wikipedia', source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', platform_or_distributor: title === 'Donga Naa Koduku' ? null : 'Netflix', event_region: null, evidence: null });
    const [entry, mismatch] = await getCalendarMonth(db([], [item, { ...item, id: 2, language: 'en' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.region).toBe('IN');
    expect(entry.evidenceStatus).toBe('regional');
    expect(entry.tmdbId).toBe(title === 'Donga Naa Koduku' ? 1641520 : null);
    expect(entry.source).toBe('wikipedia / BookMyShow');
    expect(entry.dateCorroboration?.message).toContain(title === 'Donga Naa Koduku' ? 'retitled DNK' : 'bookings were not yet open');
    expect(mismatch.region).toBeNull();
    expect(mismatch.evidenceStatus).toBe('unverified');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
  });
  it('merges the independently matched DNK and Donga Naa Koduku event without changing unrelated observations', async () => {
    const wiki = editorial({ id: 1, origin: 'wikipedia', tmdb_id: null, media_type: null, title: 'Donga Naa Koduku', language: 'te', release_date: '2026-11-13',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', platform_or_distributor: null, poster_url: 'https://example.invalid/old-poster.jpg', event_region: null, evidence: null });
    const tmdb = editorial({ id: 2, origin: 'tmdb_upcoming', tmdb_id: 1641520, title: 'DNK', language: 'te', release_date: '2026-11-13',
      source_url: 'https://www.themoviedb.org/movie/1641520', platform_or_distributor: null, event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [wiki, tmdb]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ region: 'IN', tmdbId: 1641520, kind: 'theatrical' });
    expect(entries[0].posterUrl).toBeNull();
    const unrelated = await getCalendarMonth(db([], [{ ...wiki, language: 'en' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(unrelated[0].tmdbId).toBeNull();
    expect(unrelated[0].region).toBeNull();
  });

  it.each([
    ['DNK: Donga Naa Koduku', 'DNK', 1641520, '2026-11-13'],
    ['ENE Repeat', 'ENE Repeat', 1505644, '2026-11-19'],
  ])('merges a newly imported %s observation only with the independently matched event', async (editorialTitle, tmdbTitle, id, date) => {
    const wiki = editorial({ id: 1, origin: 'wikipedia', tmdb_id: null, media_type: 'movie', title: editorialTitle, language: 'te', release_date: date,
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', platform_or_distributor: null, event_region: null, evidence: null });
    const tmdb = editorial({ id: 2, origin: 'tmdb_upcoming', tmdb_id: id, title: tmdbTitle, language: 'te', release_date: date,
      source_url: `https://www.themoviedb.org/movie/${id}`, platform_or_distributor: null, event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [wiki, tmdb]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ region: 'IN', tmdbId: id, kind: 'theatrical' });
    const [other] = await getCalendarMonth(db([], [{ ...wiki, release_date: '2026-11-21' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(other.tmdbId).toBeNull();
    expect(other.region).toBeNull();
  });

  it.each([
    ['Hail Mary', 'ml', 1704200, '2026-11-26'],
    ['Cosmic Samson', 'ml', 1179380, '2026-11-27'],
    ['Haindava', 'te', 1417808, '2026-11-27'],
    ['Mysaa', 'te', 1504630, '2026-11-27'],
    ['Alias Rukmini', 'te', 1713050, '2026-12-04'],
    ['Legacy', 'te', 1436202, '2026-12-04'],
    ['Pocket Rockkets', 'te', 1783023, '2026-12-11'],
    ['Mayan: Chapter 1', 'ml', 1654912, '2026-12-03'],
    ['Vrushakarma', 'te', 1395627, '2026-12-04'],
    ['Dada', 'te', 1494621, '2026-12-24'],
    ['King 100', 'te', 1511403, '2026-12-24'],
    ['Reality', 'te', 1443139, '2026-12-25'],
  ])('merges the reviewed unlinked %s observation without inferring changed rows', async (title, language, id, date) => {
    const source = `https://en.wikipedia.org/wiki/List_of_${language === 'ml' ? 'Malayalam' : 'Telugu'}_films_of_2026`;
    const base = editorial({ id: 1, origin: 'wikipedia', tmdb_id: null, media_type: 'movie', title, language, release_date: date,
      source_url: source, platform_or_distributor: null, event_region: null, evidence: null });
    const linked = { ...base, id: 2, tmdb_id: id, event_region: 'IN', evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${id}` } };
    const entries = await getCalendarMonth(db([], [base, linked]) as unknown as postgres.Sql, date.slice(0, 7), 'IN');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ region: 'IN', tmdbId: id, kind: 'theatrical' });
    const [changed] = await getCalendarMonth(db([], [{ ...base, release_date: `${date.slice(0, 7)}-28` }]) as unknown as postgres.Sql, date.slice(0, 7), 'IN');
    expect(changed.tmdbId).toBeNull();
    expect(changed.region).toBeNull();
  });

  it.each([
    ['Dear Astronaut', '2026-11-20', 'Cinema Express'],
  ])('adds reporting for the exact Telugu record without assigning a region', async (title, release_date, source) => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: null, title, language: 'te', release_date,
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', event_region: null, evidence: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.dateCorroboration?.source).toBe(source);
    expect(entry.region).toBeNull();
    expect(entry.evidenceStatus).toBe('unverified');
  });
  it('warns that reporting conflicts with the announced Jayannth release date', async () => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: null, title: 'Jayannth And The Jingo Pen', language: 'te', release_date: '2026-11-12',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', event_region: null, evidence: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.dateConflict?.source).toBe('The Hans India');
    expect(entry.dateConflict?.message).toContain('14 November');
    expect(entry.dateCorroboration).toBeNull();
    expect(entry.region).toBeNull();
  });
  it('recognizes the separately corroborated 14 November Jayannth listing without inventing a TMDB identity', async () => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: null, title: 'Jayannth And The Jingo Pen', language: 'te', release_date: '2026-11-14',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', platform_or_distributor: null, event_region: null, evidence: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ region: 'IN', tmdbId: null, kind: 'theatrical' });
    expect(entry.dateCorroboration?.source).toBe('BookMyShow');
  });
  it('collapses matching Wikipedia observations and preserves different evidence', async () => {
    const item = editorial({ origin: 'wikipedia', event_region: null, evidence: null, observation_fingerprint: 'same observation' });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2 },
      { ...item, id: 3, observation_fingerprint: 'different source or evidence' },
      { ...item, id: 4, origin: 'csv_seed' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries).toHaveLength(3);
  });
  it('does not classify an unverified Wikipedia film as a cinema release', async () => {
    const item = editorial({ origin: 'wikipedia', event_region: null, evidence: null, tmdb_id: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.kind).toBe('unknown');
    expect(entry.isTheatrical).toBe(false);
  });
  it('does not infer a cinema event from an unverified legacy ticketing movie', async () => {
    const item = editorial({ origin: 'district_in', title: 'Unverified film', tmdb_id: null, event_region: null, evidence: null,
      source_url: 'https://www.district.in/movies/example', platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ kind: 'unknown', isTheatrical: false, region: null, evidenceStatus: 'unverified' });
  });
  it('merges credit-matched Aakasamlo Oka Tara observations for India', async () => {
    const item = editorial({ origin: 'wikipedia', tmdb_id: null, title: 'Aakasamlo Oka Tara', language: 'te',
      release_date: '2026-11-20', source_url: 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', event_region: null, evidence: null, platform_or_distributor: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry).toMatchObject({ region: 'IN', kind: 'theatrical', tmdbId: 1322273, evidenceStatus: 'regional' });
    expect(entry.dateCorroboration?.sourceUrl).toContain('newindianexpress.com');
    expect(await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'US')).toEqual([]);
    const tmdb = editorial({ ...item, id: 2, origin: 'tmdb_upcoming', tmdb_id: 1322273, title: 'Aakasam Lo Oka Tara', source_url: 'https://www.themoviedb.org/movie/1322273' });
    expect(await getCalendarMonth(db([], [item, tmdb]) as unknown as postgres.Sql, '2026-11', 'IN')).toHaveLength(1);
    const [changed] = await getCalendarMonth(db([], [{ ...item, release_date: '2026-11-21' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(changed.tmdbId).toBeNull();
  });
  it.each([
    [1450342, 'Bhogi', '2026-11-12', 'https://en.wikipedia.org/wiki/List_of_Telugu_films_of_2026', 'conflict'],
    [1434462, 'Melcow Pondicherry', '2026-11-12', 'https://en.wikipedia.org/wiki/List_of_Malayalam_films_of_2026', 'conflict'],
  ])('attaches scoped regional reporting for the specific Wikipedia row', async (tmdb_id, title, release_date, source_url, kind) => {
    const item = editorial({ origin: 'wikipedia', tmdb_id, title, release_date, source_url, event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, source_url: 'https://example.com' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(kind === 'conflict' ? entries[0].dateConflict : entries[0].dateCorroboration).toBeTruthy();
    expect(entries[0].region).toBeNull();
    expect(entries[1].dateConflict ?? entries[1].dateCorroboration).toBeNull();
  });
  it('flags the specific untitled film without asserting a replacement date or transferring the warning', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: 1774728, media_type: 'movie', entry_type: 'Movie', title: 'Untitled film',
      release_date: '2026-12-04', platform_or_distributor: 'Sri Venkateswara Creations, Cape of Good Films',
      source_url: 'https://en.wikipedia.org/wiki/List_of_Hindi_films_of_2026', event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, platform_or_distributor: 'Other' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entries[0].dateConflict?.message).toContain('TMDB candidate 1569625');
    expect(entries[0].dateConflict?.message).toContain('cannot yet be linked confidently');
    expect(entries[0].releaseDate).toBe('2026-12-04');
    expect(entries[0].title).toBe('Untitled film');
    expect(entries[0].region).toBeNull();
    expect(entries[0].tmdbId).toBeNull();
    expect(entries[0].posterUrl).toBeNull();
    expect(entries[1].tmdbId).toBe(1774728);
    expect(entries[1].dateConflict).toBeNull();
  });
  it.each([
    [null, null, 'Show', 'Off the Scales', '2026-11-11', 'TLC', 'https://deadline.com/feature/2026-tv-premiere-dates-1236391902/', 'Boston.com'],
    [null, null, 'Show', 'Harry Potter and the Philosopher’s Stone', '2026-12-25', 'HBO Max', 'https://deadline.com/feature/2026-tv-premiere-dates-1236391902/', 'Warner Bros. Discovery'],
    [null, null, 'Movie', 'Ebenezer: A Christmas Carol', '2026-11-13', 'Paramount Pictures', 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026', 'Paramount'],
    [1372443, 'movie', 'Movie', 'Mr. Irrelevant', '2026-12-25', 'Paramount Pictures / Skydance Sports', 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026', 'Paramount'],
    [1421903, 'movie', 'Movie', 'Werwulf', '2026-12-25', 'Focus Features', 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026', 'Focus Features'],
    [1634124, 'movie', 'Movie', 'Nutmeg & Mistletoe', '2026-12-25', 'Abyssal Films', 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026', 'The Numbers'],
  ])('attaches scoped evidence to the exact reviewed entry %s %s %s %s', async (tmdb_id, media_type, entry_type, title, release_date, platform_or_distributor, source_url, source) => {
    const item = editorial({ origin: 'csv_seed', tmdb_id, media_type, entry_type, title, release_date, platform_or_distributor, source_url, event_region: null, evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, source_url: 'https://example.com' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entries[0].dateCorroboration?.source).toBe(source);
    expect(entries[0].region).toBeNull();
    expect(entries[0].evidenceStatus).toBe('unverified');
    expect(entries[1].dateCorroboration).toBeNull();
  });

  it('flags the conflicting A Place in Hell theatrical date without replacing it', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: 1437882, title: 'A Place in Hell', release_date: '2026-12-25',
      source_url: 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026', event_region: null, evidence: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entry.dateConflict?.message).toContain('23 April 2027');
    expect(entry.releaseDate).toBe('2026-12-25');
    expect(entry.region).toBeNull();
  });
  it.each([
    [1457866, 'THE FURTHER MIS-ADVENTURES OF CLIFF BOOTH', '2026-11-25', 'Netflix / Plan B Entertainment / Heyday Films', 'theatrical'],
    [1137888, 'The Man with the Bag', '2026-12-02', 'Amazon MGM Studios', 'streaming'],
  ])('corrects the event kind for a specifically reviewed announcement', async (tmdb_id, title, release_date, platform_or_distributor, expectedKind) => {
    const item = editorial({ origin: 'csv_seed', tmdb_id, title, release_date, platform_or_distributor, event_region: null, evidence: null,
      source_url: 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026' });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.kind).toBe(expectedKind);
    expect(entry.platforms).toEqual([]);
    expect(entry.region).toBeNull();
    expect(entry.dateCorroboration?.sourceUrl).toMatch(/^https:\/\//);
    expect(entry.evidenceStatus).toBe('unverified');
  });

  it.each([
    [1131943, 'Madden', '2026-11-26', 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026'],
    [1389146, 'Ranger', '2026-12-04', 'https://en.wikipedia.org/wiki/List_of_Hindi_films_of_2026'],
    [1411089, 'Shakti Shalini', '2026-12-24', 'https://en.wikipedia.org/wiki/List_of_Hindi_films_of_2026'],
  ])('flags additional conflicting reporting without changing the stored date', async (tmdb_id, title, release_date, source_url) => {
    const item = editorial({ origin: 'csv_seed', tmdb_id, title, release_date, source_url, event_region: null, evidence: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.dateConflict?.message).toContain('Date needs review');
    expect(entry.releaseDate).toBe(release_date);
    expect(entry.region).toBeNull();
    expect(entry.kind).toBe('unknown');
    expect(entry.isTheatrical).toBe(false);
  });

  it('shows both conflicting Shakti Shalini reports without asserting a confirmed local date', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: 1411089, media_type: 'movie', entry_type: 'Movie', title: 'Shakti Shalini',
      language: 'hi', release_date: '2026-12-24', source_url: 'https://en.wikipedia.org/wiki/List_of_Hindi_films_of_2026',
      platform_or_distributor: 'Maddock Films', event_region: null, evidence: null });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entry.region).toBeNull();
    expect(entry.evidenceStatus).toBe('unverified');
    expect(entry.dateConflict?.source).toBe('Mid-day');
    expect(entry.dateCorroboration?.source).toBe('The Free Press Journal');
    expect(entry.dateCorroboration?.message).toContain('does not confirm');
  });

  it('limits a warning for an unmatched title to the named distributor', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: null, media_type: null, title: 'Zero A. D.', release_date: '2026-12-25',
      platform_or_distributor: 'Angel Studios', event_region: null, evidence: null, source_url: 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026' });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, platform_or_distributor: 'Other' }]) as unknown as postgres.Sql, '2026-12', 'IN');
    expect(entries[0].dateConflict?.source).toBe('Angel Studios');
    expect(entries[1].dateConflict).toBeNull();
  });

  it('shows the distributor announcement without claiming a regional date', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: 1209723, title: 'Yeh Prem Mol Liya', release_date: '2026-11-27',
      event_region: null, evidence: null, source_url: 'https://en.wikipedia.org/wiki/List_of_Hindi_films_of_2026' });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.dateCorroboration?.source).toBe('Yash Raj Films');
    expect(entry.region).toBeNull();
  });
  it('attaches a season announcement only to the reviewed Chosen event', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: 85077, media_type: 'tv', entry_type: 'Show', title: 'The Chosen',
      release_date: '2026-11-15', event_region: null, evidence: null,
      source_url: 'https://deadline.com/feature/2026-tv-premiere-dates-1236391902/' });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, tmdb_id: 85078 }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries[0].seasonPremiere?.season).toBe(6);
    expect(entries[0].seasonPremiere?.coverage).toContain('selected international markets');
    expect(entries[0].region).toBeNull();
    expect(entries[1].seasonPremiere).toBeNull();
  });

  it.each([
    [1300968, 'The Hunger Games: Sunrise on the Reaping', '2026-11-20'],
    [1400336, 'Focker-in-Law', '2026-11-25'], [1538497, 'Hexed', '2026-11-25'],
    [1078446, 'Violent Night 2', '2026-12-04'], [1003596, 'Avengers: Doomsday', '2026-12-18'],
    [1300926, 'The Angry Birds Movie 3', '2026-12-23'],
  ])('corroborates the North American schedule for %s without asserting India', async (tmdb_id, title, release_date) => {
    const item = editorial({ origin: 'csv_seed', tmdb_id, title, release_date, event_region: null, evidence: null,
      source_url: 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026' });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, source_url: 'https://example.com' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries[0].dateCorroboration?.source).toBe('Cinema United');
    expect(entries[0].region).toBeNull();
    expect(entries[0].evidenceStatus).toBe('unverified');
    expect(entries[1].dateCorroboration).toBeNull();
  });

  it.each([
    [1288211, 'The Great Beyond', '2026-11-13'],
    [1280115, 'Way of the Warrior Kid', '2026-11-20'],
    [1461490, 'Hershey', '2026-11-26'],
  ])('flags a disputed date for %s without replacing it', async (tmdb_id, title, release_date) => {
    const item = editorial({ origin: 'csv_seed', tmdb_id, title, release_date, event_region: null, evidence: null,
      source_url: 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026' });
    const [entry] = await getCalendarMonth(db([], [item]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.dateConflict?.message).toContain('Date needs review');
    expect(entry.releaseDate).toBe(release_date);
    expect(entry.region).toBeNull();
  });
  it('attaches a studio season announcement without claiming a regional offer', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: 84773, media_type: 'tv', entry_type: 'Show',
      title: 'The Lord of the Rings: The Rings of Power', release_date: '2026-11-11', event_region: null,
      source_url: 'https://deadline.com/feature/2026-tv-premiere-dates-1236391902/', evidence: null });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, release_date: '2026-11-12' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries[0].seasonPremiere?.season).toBe(3);
    expect(entries[0].kind).toBe('global_premiere');
    expect(entries[0].region).toBeNull();
    expect(entries[0].platforms).toEqual([]);
    expect(entries[1].seasonPremiere).toBeNull();
  });

  it('flags a disputed editorial date without changing it or transferring the warning to a different source', async () => {
    const item = editorial({ origin: 'csv_seed', tmdb_id: 1286656, title: 'I Play Rocky', release_date: '2026-11-13',
      event_region: null, evidence: null, source_url: 'https://en.wikipedia.org/wiki/List_of_American_films_of_2026' });
    const entries = await getCalendarMonth(db([], [item, { ...item, id: 2, source_url: 'https://example.com/' }]) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries[0].dateConflict?.message).toContain('Date needs review');
    expect(entries[0].releaseDate).toBe('2026-11-13');
    expect(entries[0].region).toBeNull();
    expect(entries[1].dateConflict).toBeNull();
  });
  it('merges only the same region, type, title identity, date and event kind and preserves providers', async () => {
    const sql = db([
      release(), release({ providers: ['Amazon Prime'] }),
      release({ tmdb_id: 2 }), release({ media_type: 'tv' }),
      release({ release_date: '2026-11-11' }), release({ title: 'Title Season 2' }),
    ], [editorial({ platform_or_distributor: 'Studio / Netflix / ZEE5' }),
      editorial({ id: 2, platform_or_distributor: 'Studio' }),
      editorial({ id: 3, event_region: null }), editorial({ id: 4, event_region: null })]);
    const entries = await getCalendarMonth(sql as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries).toHaveLength(8);
    expect(entries.find(e => e.tmdbId === 1 && e.region === 'IN' && e.kind === 'streaming' && e.title === 'Title')?.platforms)
      .toEqual(['Netflix', 'Amazon Prime', 'ZEE5']);
    expect(entries.find(e => e.tmdbId === 1 && e.region === 'IN' && e.kind === 'streaming')?.availabilityTypes?.Netflix).toEqual(['subscription']);
    expect(entries.find(e => e.tmdbId === 1 && e.region === 'IN' && e.kind === 'streaming')?.source).toBe('TMDB / JustWatch');
    expect(entries.filter(e => e.region === null)).toHaveLength(2);
    expect(entries.some(e => e.kind === 'theatrical')).toBe(true);
    const firstSql = String(sql.mock.calls[0][0].join('?'));
    expect(firstSql).not.toContain('DISTINCT ON');
    expect(sql.mock.calls[0]).toContain('IN');
    expect(sql.mock.calls[1]).toContain('IN');
  });

  it('keeps unresolved titles separate even when their names and dates match', async () => {
    const sql = db([], [editorial({ tmdb_id: null, event_region: 'IN' }), editorial({ id: 2, tmdb_id: null, event_region: 'IN' })]);
    const entries = await getCalendarMonth(sql as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries).toHaveLength(2);
  });
  it('labels global first-air evidence without asserting local networks or availability', async () => {
    const sql = db([], [editorial({ entry_type: 'Show', media_type: 'tv', event_region: null,
      source: 'TMDB', platform_or_distributor: 'Netflix', evidence: { date_source: 'tmdb_global_first_air', source_url: 'https://www.themoviedb.org/tv/1', observed_at: '2026-11-09T00:00:00Z' } })]);
    const [entry] = await getCalendarMonth(sql as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.kind).toBe('global_premiere');
    expect(entry.evidenceStatus).toBe('global');
    expect(entry.region).toBeNull();
    expect(entry.platforms).toEqual([]);
  });

  it('merges verified observations of the same global first-air event', async () => {
    const item = editorial({ entry_type: 'Show', media_type: 'tv', event_region: null,
      source: 'TMDB', platform_or_distributor: 'Netflix', evidence: { date_source: 'tmdb_global_first_air', source_url: 'https://www.themoviedb.org/tv/1', observed_at: '2026-11-09T00:00:00Z' } });
    const sql = db([], [item, { ...item, id: 2 }, { ...item, id: 3, release_date: '2026-11-11' }]);
    const entries = await getCalendarMonth(sql as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries).toHaveLength(2);
    expect(entries.every(e => e.kind === 'global_premiere' && e.platforms.length === 0)).toBe(true);
  });

  it('attributes a corroborated editorial movie date to TMDB as well as its original source', async () => {
    const sql = db([], [editorial({ source: 'wikipedia', event_region: 'IN', platform_or_distributor: null,
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: 'https://www.themoviedb.org/movie/1' } })]);
    const [entry] = await getCalendarMonth(sql as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entry.source).toBe('wikipedia / TMDB');
    expect(entry.evidenceStatus).toBe('regional');
  });

  it('never treats evidence for a missing or different identity as regional', async () => {
    const sql = db([], [editorial({ tmdb_id: null }), editorial({ id: 2, tmdb_id: 12 })]);
    const entries = await getCalendarMonth(sql as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries.every(e => e.region === null && e.evidenceStatus === 'unverified' && e.observedAt === null)).toBe(true);
    expect(String(sql.mock.calls[1][0].join('?'))).toContain("evidence->>'source_url'");
  });
});

describe('what leads the month', () => {
  const film = (overrides: Record<string, unknown> = {}, signals: Record<string, unknown> | null = null, evidence: Record<string, unknown> = {}) =>
    editorial({ origin: 'tmdb_upcoming', platform_or_distributor: null, source: 'TMDB', source_url: `https://www.themoviedb.org/movie/${overrides.tmdb_id ?? 1}`,
      evidence: { region: 'IN', date_source: 'tmdb_regional_theatrical', source_url: `https://www.themoviedb.org/movie/${overrides.tmdb_id ?? 1}`,
        observed_at: '2026-11-09T00:00:00Z', ...(signals && { signals }), ...evidence }, ...overrides });
  const season = (id: number, number: number, date: string, evidence: Record<string, unknown> = {}) =>
    editorial({ id, origin: 'tmdb_upcoming', tmdb_id: 7, media_type: 'tv', entry_type: 'Show', title: 'Back Again', release_date: date,
      platform_or_distributor: null, event_region: null, source: 'TMDB', source_url: 'https://www.themoviedb.org/tv/7',
      evidence: { region: null, date_source: 'tmdb_global_season_air', source_url: 'https://www.themoviedb.org/tv/7', season_number: number,
        observed_at: '2026-11-09T00:00:00Z', signals: { notable: true, networks: ['Netflix'], listed_in_india: ['Netflix'], cast: [] }, ...evidence } });
  const month = (rows: unknown[]) => getCalendarMonth(db([], rows) as unknown as postgres.Sql, '2026-11', 'IN');

  it('passes on what the sync decided, with the cast', async () => {
    const entries = await month([film({ tmdb_id: 1 }, { notable: true, cast: ['Lead'] }), film({ id: 2, tmdb_id: 2, title: 'Other' }, { notable: false, cast: [] })]);
    expect(entries.map((e) => [e.prominence, e.cast])).toEqual([['minor', []], ['main', ['Lead']]]);
  });

  it('leaves a month alone until a sync has judged it', async () => {
    const [entry] = await month([film()]);
    expect(entry.prominence).toBeNull();
  });

  it('puts a TMDB listing the sync no longer returns with the smaller ones, but not an editorial one', async () => {
    const entries = await month([film({}, { notable: true }), film({ id: 2, tmdb_id: 2, title: 'Dropped' }),
      editorial({ id: 3, tmdb_id: 3, title: 'Seeded', origin: 'csv_seed', evidence: null, event_region: null })]);
    expect(Object.fromEntries(entries.map((e) => [e.title, e.prominence]))).toEqual({ Title: 'main', Dropped: 'minor', Seeded: 'main' });
  });

  it('hides a listing TMDB deleted, and one that is blocked', async () => {
    expect(await month([film({}, null, { tmdb_missing_since: '2026-11-08T00:00:00Z' })])).toEqual([]);
    expect(await month([film({ tmdb_id: 1721244 })])).toEqual([]);
    expect(await month([film({ title: 'Example Refund Support Number' })])).toEqual([]);
  });

  it('hides a date TMDB no longer gives, and spam among the streaming releases', async () => {
    expect(await month([film({}, null, { date_withdrawn_since: '2026-11-08T00:00:00Z' })])).toEqual([]);
    const streaming = [release(), release({ tmdb_id: 2, title: 'Example Refund Support Number' }), release({ tmdb_id: 1721244 })];
    const entries = await getCalendarMonth(db(streaming, []) as unknown as postgres.Sql, '2026-11', 'IN');
    expect(entries.map((e) => e.tmdbId)).toEqual([1]);
  });

  it('keeps the streaming date of a film whose cinema date is confirmed', async () => {
    const confirmed = { tmdbId: 1, releaseDate: '2026-10-02', observedAt: '2026-11-09T00:00:00Z', createdAt: '2026-08-01T00:00:00Z' };
    const entries = await month([editorial({ origin: 'csv_seed', evidence: null, event_region: null, confirmed })]);
    expect(entries).toMatchObject([{ kind: 'streaming', platforms: ['Netflix'], releaseDate: '2026-11-10' }]);
  });

  it('shows a new season as one, without claiming where it streams', async () => {
    const [entry] = await month([season(1, 4, '2026-11-20')]);
    expect(entry).toMatchObject({ kind: 'global_premiere', evidenceStatus: 'global', region: null, platforms: [], prominence: 'main',
      networks: ['Netflix'], listedIn: ['Netflix'], seasonPremiere: { season: 4, source: 'TMDB', checkedAt: '2026-11-09' } });
  });

  it('keeps two seasons of one show apart', async () => {
    const entries = await month([season(1, 4, '2026-11-02'), season(2, 5, '2026-11-27')]);
    expect(entries.map((e) => e.seasonPremiere?.season)).toEqual([4, 5]);
  });

  it('keeps the stronger verdict when two observations of one event merge', async () => {
    const entries = await month([film({ id: 1 }, { notable: false }), film({ id: 2 }, { notable: true, cast: ['Lead'] })]);
    expect(entries).toHaveLength(1);
    expect(entries[0].prominence).toBe('main');
  });
});
