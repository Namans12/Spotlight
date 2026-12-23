"""The owner-run calendar cleanup SQL, against a disposable PostgreSQL database."""
import os
from pathlib import Path

import pytest

DSN = os.getenv('SPOTLIGHT_TEST_DATABASE_URL')
pytestmark = pytest.mark.skipif(not DSN, reason='requires disposable PostgreSQL')
SQL = Path(__file__).resolve().parents[1] / 'docs' / 'sql'


def test_cleanup_removes_only_surplus_copies_and_defaults_to_no_change():
    import psycopg

    with psycopg.connect(DSN, autocommit=True, client_encoding='UTF8') as conn:
        conn.execute('CREATE TEMP TABLE calendar_entries (LIKE public.calendar_entries INCLUDING DEFAULTS)')
        rows = [
            (1, '2027-01-08', 'Film', 'hi', 'wikipedia', None, 'old'),
            (2, '2027-01-08', 'Film[β]', 'hi', 'wikipedia', None, 'older'),
            (3, '2027-01-08', 'Film', 'hi', 'wikipedia', None, 'current'),
            (4, '2027-01-15', 'Film', 'hi', 'wikipedia', None, 'another date'),
            (5, '2027-01-08', 'Film', 'hi', 'wikipedia', 77, 'linked by hand'),
            (6, '2027-01-08', 'Film', 'hi', 'csv_seed', None, 'editorial'),
            (7, '2027-01-08', 'Film', 'hi', 'csv_seed', None, 'editorial twin'),
        ]
        for row in rows:
            conn.execute("""INSERT INTO calendar_entries (id, release_date, title, language, origin, tmdb_id, source_key, entry_type)
                            VALUES (%s,%s,%s,%s,%s,%s,%s,'Movie')""", row)

        def ids():
            return [r[0] for r in conn.execute('SELECT id FROM calendar_entries ORDER BY id').fetchall()]

        review = conn.execute((SQL / 'wikipedia-calendar-review.sql').read_text(encoding='utf-8'))
        results = []
        while True:
            if review.description:
                results.append(review.fetchall())
            if not review.nextset():
                break
        copies, dates, crowded = results
        assert [(r[0], r[-1]) for r in copies] == [(3, True), (1, False), (2, False)]
        assert {r[0] for r in dates} == {1, 2, 3, 4, 5}
        assert crowded == []

        cleanup = (SQL / 'wikipedia-calendar-cleanup.sql').read_text(encoding='utf-8')
        conn.execute(cleanup)
        assert ids() == [1, 2, 3, 4, 5, 6, 7]
        assert cleanup.rstrip().endswith('ROLLBACK;')
        conn.execute(cleanup.rstrip().removesuffix('ROLLBACK;').replace("'{}'", "'{4,6}'") + 'COMMIT;')
        assert ids() == [3, 5, 6, 7]
