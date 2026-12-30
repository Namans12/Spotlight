"""Stored upcoming dates that a nightly run did not come across again."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import sync_calendar_tmdb as films  # noqa: E402
import sync_global_tv as shows  # noqa: E402

TODAY = '2026-12-30'


def stored(row_id=1, tmdb_id=7, day='2027-02-12', season=None, **over):
    return films.Stored(**{'id': row_id, 'tmdb_id': tmdb_id, 'media_type': 'movie', 'title': 'Film', 'language': 'hi', 'details': 'Plot',
                           'poster_url': 'https://image/p.jpg', 'release_date': day, 'signals': {'month_rank': 4, 'language_rank': 2},
                           'date_source': 'x', 'season_number': season, **over})


def recheck(monkeypatch, rows, dates, written=()):
    def answer(_session, path, _key, _params):
        days = dates[int(path.rsplit('/', 1)[1])]
        if days is None:
            return None
        return {'poster_path': '/p.jpg', 'imdb_id': 'tt1', 'credits': {'cast': [{'name': 'Lead'}]}, 'popularity': 3,
                'release_dates': {'results': [{'iso_3166_1': 'IN', 'release_dates': [{'type': 3, 'release_date': f'{d}T00:00:00Z'} for d in days]}]}}
    monkeypatch.setattr(films, 'tmdb_get', answer)
    monkeypatch.setattr(films, 'rate_limit_gap', lambda _s: None)
    return films.recheck_films(None, 'key', rows, set(written), 'IN', TODAY)


def test_a_film_postponed_past_the_window_gets_its_new_date(monkeypatch):
    rows, withdrawn = recheck(monkeypatch, [stored()], {7: ['2027-10-02']})
    assert withdrawn == []
    assert [(r['release_date'], r['title'], r['signals']['month_rank'], r['signals']['notable']) for r in rows] == [('2027-10-02', 'Film', 4, True)]


def test_a_film_with_no_date_here_any_more_is_withdrawn_but_a_missing_one_is_not(monkeypatch):
    rows, withdrawn = recheck(monkeypatch, [stored(1, 7), stored(2, 8)], {7: [], 8: None})
    assert (rows, withdrawn) == ([], [1])


def test_a_standing_date_is_confirmed_and_a_film_already_written_is_not_asked_about(monkeypatch):
    rows, withdrawn = recheck(monkeypatch, [stored(1, 7), stored(2, 9)], {7: ['2019-01-01', '2027-02-12']}, written=[9])
    assert withdrawn == []
    assert [r['release_date'] for r in rows] == ['2027-02-12']


def test_shows_and_seasons_follow_the_same_rules():
    details = {1: {'name': 'New', 'first_air_date': '2027-09-01'},
               2: {'name': 'Back', 'first_air_date': '2020-01-01', 'seasons': [{'season_number': 3, 'air_date': '2027-08-01'}]},
               3: {'name': 'Undated', 'first_air_date': '2020-01-01', 'seasons': [{'season_number': 2, 'air_date': None}]}, 4: {}}
    rows, withdrawn = shows.recheck_shows(
        [stored(11, 1), stored(12, 2, season=3), stored(13, 3, season=2), stored(14, 4), stored(15, 5)], {(5, None)}, details.__getitem__)
    assert withdrawn == [13]
    assert [(r['tmdb_id'], r['release_date'], r['evidence'].get('season_number')) for r in rows] == [(1, '2027-09-01', None), (2, '2027-08-01', 3)]


class Cursor:
    rowcount = 0

    def execute(self, _sql, params): self.rowcount = len(params[0])


def test_losing_many_dates_at_once_is_not_believed():
    assert films.withdraw(Cursor(), [1, 2], 10) == 2
    assert films.withdraw(Cursor(), list(range(30)), 100) == 0
