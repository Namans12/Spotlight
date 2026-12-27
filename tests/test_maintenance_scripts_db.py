"""Maintenance scripts against the migrated schema in a disposable PostgreSQL."""
import os
import sys
from pathlib import Path

import pytest
from psycopg.types.json import Jsonb

DSN = os.getenv('SPOTLIGHT_TEST_DATABASE_URL')
pytestmark = pytest.mark.skipif(not DSN, reason='requires disposable PostgreSQL')
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))


class Borrowed:
    """Hands a script the test's connection, so its writes stay in temp tables."""

    def __init__(self, conn): self.conn = conn
    def __enter__(self): return self
    def __exit__(self, *_args): return False
    def cursor(self): return self.conn.cursor()
    def commit(self): self.conn.commit()
    def close(self): pass


@pytest.fixture
def conn():
    import psycopg
    with psycopg.connect(DSN, client_encoding='UTF8') as connection:
        for table in ('calendar_entries', 'release_items'):
            connection.execute(f'CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL)')
        connection.commit()
        yield connection


def test_editorial_csv_loads_under_the_language_constraint(conn, monkeypatch):
    import seed_calendar_csv as seed
    monkeypatch.setattr(seed, 'get_connection', lambda: Borrowed(conn))
    seed.main()
    languages = dict(conn.execute('SELECT language, count(*) FROM calendar_entries GROUP BY language').fetchall())
    assert languages == {'en': 427, 'hi': 83}
    seed.main()
    assert conn.execute('SELECT count(*) FROM calendar_entries').fetchone()[0] == 510


def test_moved_films_are_reported_and_left_alone(conn):
    import sync_calendar_tmdb as sync

    def row(tmdb_id, day):
        return dict(release_date=day, title='Film', language='hi', entry_type='Movie', is_theatrical=True, platform=None,
                    details=None, source_url=f'https://www.themoviedb.org/movie/{tmdb_id}', tmdb_id=tmdb_id,
                    media_type='movie', poster_url=None, origin_region=None, origin_release_date=None,
                    event_region='IN', source_key=f'{tmdb_id}-{day}', signals=Jsonb({'notable': True}))

    with conn.cursor() as cur:
        for tmdb_id, day in ((1, '2026-12-25'), (1, '2027-01-14'), (2, '2026-12-25'), (3, '2026-12-01')):
            cur.execute(sync.UPSERT_SQL, row(tmdb_id, day))
        found = sync.superseded_rows(cur, {1: {'2027-01-14'}, 2: {'2026-12-25'}, 3: {'2027-02-01'}}, 'IN', '2026-12-24')
        assert [(r[2], r[3]) for r in found] == [(1, '2026-12-25')]
        cur.execute('SELECT count(*) FROM calendar_entries')
        assert cur.fetchone()[0] == 4


def test_a_deleted_listing_is_marked_and_restored(conn):
    import verify_calendar_tmdb_links as verify

    def add(source_key, origin='tmdb_upcoming'):
        return conn.execute("""INSERT INTO calendar_entries (release_date, title, entry_type, origin, source_key, evidence)
            VALUES ('2027-01-01', 'Film', 'Movie', %s, %s, '{"observed_at": "2026-12-01"}') RETURNING id""",
                            (origin, source_key)).fetchone()[0]

    def marked():
        return {row[0] for row in conn.execute("SELECT id FROM calendar_entries WHERE evidence ? 'tmdb_missing_since'").fetchall()}

    rows = [add(f'k{n}') for n in range(20)]
    editorial = add('wiki', 'wikipedia')
    gone = rows[0]
    assert verify.mark_missing(conn, [gone, editorial], [], 19) == (1, 0)
    assert marked() == {gone}
    assert conn.execute('SELECT evidence->>%s FROM calendar_entries WHERE id = %s', ('observed_at', gone)).fetchone()[0] == '2026-12-01'
    assert verify.mark_missing(conn, [gone], [], 19) == (0, 0)
    assert verify.mark_missing(conn, [], [gone], 20) == (0, 1)
    assert verify.mark_missing(conn, rows[:10], [], 10) == (0, 0)
    assert marked() == set()


def test_the_nightly_sync_refreshes_a_films_signals(conn):
    import sync_calendar_tmdb as sync
    row = dict(release_date='2027-01-14', title='Film', language='hi', entry_type='Movie', is_theatrical=True, platform=None,
               details=None, source_url='https://www.themoviedb.org/movie/1', tmdb_id=1, media_type='movie', poster_url=None,
               origin_region=None, origin_release_date=None, event_region='IN', source_key='one')
    with conn.cursor() as cur:
        for notable in (False, True):
            cur.execute(sync.UPSERT_SQL, {**row, 'signals': Jsonb({'notable': notable})})
        cur.execute("SELECT evidence->'signals'->'notable' FROM calendar_entries")
        assert cur.fetchall() == [(True,)]


def test_platform_backfill_keeps_each_events_own_providers(conn, monkeypatch):
    import normalize_existing_platforms as normalize
    for event_key, providers in (('a', ['Amazon Prime Video']), ('b', ['Netflix'])):
        conn.execute("""INSERT INTO release_items (tmdb_id, media_type, title, language, tmdb_url, providers, section,
                            window_kind, window_start, window_end, generated_at, event_key)
                        VALUES (1,'movie','Film','hi','',%s,'hindi','out_now','2026-12-18','2026-12-24',now(),%s)""",
                     (providers, event_key))
    monkeypatch.setenv('DATABASE_URL', 'fixture')
    monkeypatch.setattr(normalize.psycopg, 'connect', lambda _dsn: Borrowed(conn))
    assert normalize.main() == 0
    assert dict(conn.execute('SELECT event_key, providers FROM release_items').fetchall()) == {
        'a': ['Amazon Prime'], 'b': ['Netflix']}


def test_staging_copy_cannot_alert_real_accounts():
    """Staging holds real addresses. It must know what was already sent, and
    start with every account opted out."""
    import uuid

    import psycopg
    from psycopg import sql

    import make_staging
    name = 'staging_test_' + uuid.uuid4().hex[:12]
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))
        try:
            with psycopg.connect(DSN, dbname=name, client_encoding='UTF8') as conn:
                for path in sorted((ROOT / 'migrations').glob('*.sql')):
                    conn.execute(path.read_text(encoding='utf-8-sig'))
                    conn.commit()
                conn.execute("INSERT INTO users (google_id,email,display_name,notify_watchlist_drops) VALUES ('g','a@example.com','Ada',true)")
                conn.execute("INSERT INTO sent_notifications (tmdb_id,media_type,notification_kind,channel) VALUES (1,'movie','watchlist_drop','telegram')")
                conn.commit()
                make_staging.reset(conn)
                assert conn.execute('SELECT notify_watchlist_drops FROM staging.users').fetchall() == [(False,)]
                assert conn.execute('SELECT count(*) FROM staging.sent_notifications').fetchone()[0] == 1
                assert conn.execute('SELECT notify_watchlist_drops FROM public.users').fetchall() == [(True,)]
        finally:
            admin.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(name)))
