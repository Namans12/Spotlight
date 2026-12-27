import sys
import os
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import sync_global_tv as sync
from lib_relations import TmdbUnavailable


def no_details(_tmdb_id):
    return {}


def test_global_discovery_never_claims_country_or_provider_and_deduplicates():
    calls = []
    def fetch(_session, _key, path, params, max_pages):
        calls.append((path, params, max_pages))
        return [{'id': 12, 'name': 'Example', 'first_air_date': '2026-11-10'},
                {'id': 12, 'name': 'Example', 'first_air_date': '2026-11-10'},
                {'id': 13, 'name': 'Outside', 'first_air_date': '2026-12-01'},
                {'id': 14, 'name': 'Invalid', 'first_air_date': 'invalid'}]
    rows = sync.collect(None, 'key', [('2026-11-01', '2026-11-30')], fetch=fetch, details=no_details)
    assert len(rows) == 1
    assert rows[0]['evidence']['region'] is None
    assert rows[0]['evidence']['event_kind'] == 'global_premiere'
    assert 'provider_source' not in rows[0]['evidence']
    assert calls[0][1]['with_origin_country'] == 'IN|US|GB|KR'


def test_discovery_failure_is_not_a_partial_result():
    def fail(*args, **kwargs): raise TmdbUnavailable('offline')
    with pytest.raises(TmdbUnavailable): sync.collect(None, 'key', [('2026-11-01', '2026-11-30')], fetch=fail)


WINDOW = [('2026-11-01', '2026-11-30'), ('2026-12-01', '2026-12-31')]


def returning(**over):
    return {'name': 'Back Again', 'original_language': 'en', 'poster_path': '/p.jpg', 'vote_count': 900, 'popularity': 30,
            'genres': [{'id': 18}], 'networks': [{'name': 'Netflix'}],
            'seasons': [{'season_number': 0, 'air_date': '2026-11-05'}, {'season_number': 1, 'air_date': '2024-01-01'},
                        {'season_number': 2, 'air_date': '2026-12-03'}], **over}


def seasons(detail, saved=()):
    return sync.collect_seasons(None, 'key', WINDOW, saved, fetch=lambda *a, **k: [{'id': 7}], details=lambda _id: detail)


def test_a_returning_show_gets_a_row_for_its_new_season_only():
    [row] = seasons(returning())
    assert (row['release_date'], row['title'], row['tmdb_id']) == ('2026-12-03', 'Back Again', 7)
    evidence = row['evidence']
    assert (evidence['date_source'], evidence['season_number'], evidence['region']) == ('tmdb_global_season_air', 2, None)
    assert evidence['signals']['notable'] is True
    assert evidence['signals']['networks'] == ['Netflix']


def test_a_network_keeps_its_own_name_while_still_counting_as_streaming():
    [row] = seasons(returning(networks=[{'name': 'Disney+'}]))
    assert row['evidence']['signals']['networks'] == ['Disney+']
    assert row['evidence']['signals']['notable'] is True


def test_a_season_is_dated_by_its_first_episode_never_a_later_one():
    undated = [{'season_number': 3, 'air_date': None}]
    first = {'season_number': 3, 'episode_number': 1, 'air_date': '2026-11-20'}
    assert [r['release_date'] for r in seasons(returning(seasons=undated, next_episode_to_air=first))] == ['2026-11-20']
    assert seasons(returning(seasons=undated, next_episode_to_air={**first, 'episode_number': 4})) == []


def test_a_season_outside_the_window_or_a_deleted_show_is_skipped():
    assert seasons(returning(seasons=[{'season_number': 2, 'air_date': '2027-06-01'}])) == []
    assert seasons({}) == []


def test_two_seasons_of_one_show_are_separate_events():
    rows = seasons(returning(seasons=[{'season_number': 2, 'air_date': '2026-11-03'}, {'season_number': 3, 'air_date': '2026-12-20'}]))
    assert len({row['source_key'] for row in rows}) == 2


def test_saved_shows_are_checked_first_and_each_show_once():
    found = sync.season_candidates(None, 'key', WINDOW, [99], fetch=lambda *a, **k: [{'id': 7}, {'id': 99}, {'id': True}, {'id': None}])
    assert found == [99, 7]


def test_season_lookups_are_capped(monkeypatch):
    monkeypatch.setattr(sync, 'MAX_SEASON_LOOKUPS', 2)
    looked_up = []
    sync.collect_seasons(None, 'key', WINDOW, (), fetch=lambda *a, **k: [{'id': i} for i in range(1, 9)],
                         details=lambda i: looked_up.append(i) or {})
    assert looked_up == [1, 2]


def test_spam_is_not_collected():
    rows = sync.collect(None, 'key', [('2026-11-01', '2026-11-30')], details=no_details,
                        fetch=lambda *a, **k: [{'id': 1, 'name': 'Example Wallet Support Number', 'first_air_date': '2026-11-10'}])
    assert rows == []


@pytest.mark.skipif(not os.getenv('SPOTLIGHT_TEST_DATABASE_URL'), reason='requires disposable PostgreSQL')
def test_global_event_upsert_is_idempotent():
    import psycopg
    from psycopg.types.json import Jsonb
    rows = sync.collect(None, 'key', [('2026-11-01', '2026-11-30')],
                        fetch=lambda *a, **k: [{'id': 12, 'name': 'Example', 'first_air_date': '2026-11-10'}], details=no_details)
    with psycopg.connect(os.environ['SPOTLIGHT_TEST_DATABASE_URL'], client_encoding='UTF8') as conn:
        with conn.cursor() as cur:
            cur.execute('''CREATE TEMP TABLE calendar_entries (release_date date,title text,language text,
              entry_type text,is_theatrical boolean,platform_or_distributor text,details text,source text,
              source_url text,origin text,tmdb_id bigint,media_type text,poster_url text,evidence jsonb,
              source_key text, UNIQUE(origin,source_key))''')
            row = {**rows[0], 'evidence': Jsonb(rows[0]['evidence'])}
            cur.execute(sync.UPSERT, row)
            cur.execute(sync.UPSERT, row)
            cur.execute('SELECT count(*), min(evidence->>\'date_source\') FROM calendar_entries')
            assert cur.fetchone() == (1, 'tmdb_global_first_air')


@pytest.mark.skipif(not os.getenv('SPOTLIGHT_TEST_DATABASE_URL'), reason='requires disposable PostgreSQL')
def test_saved_shows_leave_room_for_discovered_ones(monkeypatch):
    import psycopg
    monkeypatch.setattr(sync, 'MAX_SAVED_SHOWS', 2)
    with psycopg.connect(os.environ['SPOTLIGHT_TEST_DATABASE_URL'], client_encoding='UTF8') as conn, conn.cursor() as cur:
        cur.execute('CREATE TEMP TABLE watchlist_items (tmdb_id bigint, media_type text, bucket text, added_at timestamptz)')
        cur.execute("""INSERT INTO watchlist_items VALUES (1,'tv','watchlist','2026-01-01'), (2,'tv','watched','2026-03-01'),
            (3,'tv','watchlist','2026-02-01'), (2,'tv','custom','2026-01-01'), (4,'movie','watchlist','2026-04-01')""")
        assert sync.saved_shows(cur) == [2, 3]
    assert sync.MAX_SAVED_SHOWS < sync.MAX_SEASON_LOOKUPS
