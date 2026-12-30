"""theatrical_window: choosing a displayed date and, when relevant, an origin
date to show alongside it. Uses a fake session so no TMDB call happens."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import sync_calendar_tmdb as sync  # noqa: E402
import lib_relations  # noqa: E402
import pytest  # noqa: E402
import requests  # noqa: E402


class FakeResponse:
    def __init__(self, payload):
        self.status_code = 200
        self._payload = payload

    def json(self):
        return self._payload


class FakeSession:
    """Stands in for requests.Session: tmdb_get calls session.get(...)."""

    def __init__(self, payload):
        self._payload = payload

    def get(self, url, params=None, timeout=None):
        return FakeResponse(self._payload)


def test_tmdb_failure_does_not_expose_credentials_in_exception():
    class FailedSession:
        def get(self, *args, **kwargs):
            raise requests.ConnectionError('request failed: https://example.invalid/?api_key=secret-value')
    with pytest.raises(lib_relations.TmdbUnavailable) as caught:
        lib_relations.tmdb_get(FailedSession(), '/movie/1', 'secret-value', attempts=1)
    assert 'secret-value' not in str(caught.value)
    assert 'ConnectionError' in str(caught.value)
    assert caught.value.__cause__ is None


def release_dates(production_country=None, **by_country):
    """by_country: {"IN": ["2026-08-21"], "US": ["2026-07-23"]} -> TMDB shape.
    Each date is recorded as a type-3 (theatrical) release. production_country
    defaults to the first key passed, matching the common case where the
    production country is also the one with a recorded date."""
    countries = list(by_country)
    prod = production_country if production_country is not None else (countries[0] if countries else None)
    return {
        "release_dates": {
            "results": [
                {
                    "iso_3166_1": cc,
                    "release_dates": [{"type": 3, "release_date": f"{d}T00:00:00.000Z"} for d in dates],
                }
                for cc, dates in by_country.items()
            ]
        },
        "production_countries": [{"iso_3166_1": prod}] if prod else [],
    }


def window(payload, region="IN", fallback=None):
    return sync.theatrical_window(FakeSession(payload), "key", 1, region, fallback)


def test_india_date_used_when_it_matches_the_production_countrys_date():
    """A same-day worldwide release — nothing to put in parentheses."""
    got = window(release_dates(production_country="US", IN=["2026-08-21"], US=["2026-08-21"]))
    assert got == ("2026-08-21", None, None)


def test_foreign_origin_shown_when_india_lags_behind():
    """A US film that opens weeks before its India release."""
    got = window(release_dates(production_country="US", US=["2026-07-23"], IN=["2026-08-21"]))
    assert got == ("2026-08-21", "US", "2026-07-23")


def test_india_is_itself_the_origin_no_bracket():
    """A regional Indian film — India IS the production country."""
    got = window(release_dates(production_country="IN", IN=["2026-08-21"]))
    assert got == ("2026-08-21", None, None)


def test_a_faster_foreign_rollout_is_not_mistaken_for_the_origin():
    """The exact bug this design avoids: a US film's distributor opens France
    a day early, but the origin is still the US, not France."""
    got = window(release_dates(production_country="US", FR=["2026-08-19"], US=["2026-08-21"], IN=["2026-08-25"]))
    assert got == ("2026-08-25", "US", "2026-08-21"), "France must never appear as the origin"


def test_foreign_origin_is_not_an_india_date():
    """Nothing to show in parentheses when the shown date IS the origin date."""
    got = window(release_dates(production_country="US", US=["2026-07-23"], GB=["2026-07-30"]))
    assert got == (None, None, None)


def test_other_foreign_date_is_not_an_india_date():
    """The production country itself has nothing recorded, but another
    territory does — showing that beats showing nothing."""
    got = window(release_dates(production_country="US", GB=["2026-07-30"]))
    assert got == (None, None, None)


def test_missing_release_dates_do_not_use_discover_fallback():
    """A detail-call data gap must not drop a movie discover already found."""
    got = window({"release_dates": {"results": []}, "production_countries": []}, fallback="2026-08-21")
    assert got == (None, None, None)


def test_no_data_and_no_fallback_yields_nothing():
    got = window({"release_dates": {"results": []}, "production_countries": []})
    assert got == (None, None, None)


def test_multiple_dates_in_one_country_the_earliest_is_used():
    got = window(release_dates(production_country="IN", IN=["2026-08-25", "2026-08-21"]))
    assert got == ("2026-08-21", None, None)


def test_type_1_premiere_dates_are_ignored():
    """A festival premiere (type 1) is not a theatrical release."""
    payload = {
        "release_dates": {
            "results": [
                {"iso_3166_1": "US", "release_dates": [{"type": 1, "release_date": "2026-01-01T00:00:00.000Z"}]},
                {"iso_3166_1": "IN", "release_dates": [{"type": 3, "release_date": "2026-08-21T00:00:00.000Z"}]},
            ]
        },
        "production_countries": [{"iso_3166_1": "US"}],
    }
    got = window(payload)
    assert got == ("2026-08-21", None, None), "the type-1 US date must not become the origin"


def test_missing_production_countries_field_never_crashes():
    got = window(release_dates(production_country=None, IN=["2026-08-21"]))
    assert got == ("2026-08-21", None, None)


def test_regional_language_discovery_expands_without_changing_regional_filters(monkeypatch):
    calls = []
    def fake(_s, _key, path, params, max_pages=sync.MAX_PAGES):
        calls.append((path, params, max_pages))
        return [{'id': 1}] if 'with_original_language' not in params else [{'id': 1}, {'id': 2}]
    monkeypatch.setattr(sync, 'discover', fake)
    base = {'region': 'IN', 'with_release_type': '2|3', 'release_date.gte': '2026-11-01'}
    assert [row['id'] for row in sync.discover_theatrical_candidates(None, 'key', base, ['te', 'te'])] == [1, 2]
    assert len(calls) == 2
    assert calls[1][1] == {**base, 'with_original_language': 'te'}
    assert calls[1][2] == 1


def test_every_regional_theatrical_date_is_collected():
    """A limited release and a later wide one are separate events, so neither
    may be reported as having replaced the other."""
    dates = {}
    payload = release_dates(IN=["2026-12-25", "2027-01-14"], US=["2026-12-18"])
    sync.theatrical_window(FakeSession(payload), "key", 1, "IN", None, dates)
    assert dates == {1: {"2026-12-25", "2027-01-14"}}


def test_a_film_missing_from_tmdb_is_not_evidence_that_its_dates_moved():
    dates = {}
    sync.theatrical_window(FakeSession(None), "key", 1, "IN", None, dates)
    assert dates == {}


def test_only_dates_tmdb_no_longer_lists_are_reported():
    class Cursor:
        def execute(self, sql, params):
            assert sql.lstrip().startswith("SELECT")
            self.params = params

        def fetchall(self):
            return [(10, "Moved", 1, "2026-12-25"), (11, "Moved", 1, "2027-01-14"), (12, "Same", 2, "2026-12-31")]

    cur = Cursor()
    rows = sync.superseded_rows(cur, {1: {"2027-01-14"}, 2: {"2026-12-31"}}, "IN", "2026-12-24")
    assert rows == [(10, "Moved", 1, "2026-12-25")]
    assert cur.params == ([1, 2], "2026-12-24", "IN")


def run_months(monkeypatch, dates):
    """The rows one film ends up as, for a run covering January to March 2027."""
    payload = {**release_dates(IN=dates), "imdb_id": "tt1", "poster_path": "/p.jpg"}
    monkeypatch.setattr(sync, "tmdb_get", lambda *_: payload)
    monkeypatch.setattr(sync, "rate_limit_gap", lambda _s: None)
    monkeypatch.setattr(sync, "month_ranges", lambda *_: [("2027-01-01", "2027-01-31"), ("2027-02-01", "2027-02-28")])
    monkeypatch.setattr(sync, "stored_upcoming", lambda *_: [])
    monkeypatch.setattr(sync, "superseded_rows", lambda *_: [])
    monkeypatch.setattr(sync, "discover_theatrical_candidates", lambda _s, _k, params, _l: [
        {"id": 1, "title": "Film", "original_language": "hi"}] if any(params["release_date.gte"] <= d <= params["release_date.lte"] for d in dates) else [])
    monkeypatch.setenv("DATABASE_URL", "fixture")
    monkeypatch.setenv("TMDB_API_KEY", "fixture")
    monkeypatch.setattr(sys, "argv", ["sync"])
    written = []

    class Conn:
        def __enter__(self): return self
        def __exit__(self, *_exc): return False
        def cursor(self): return self
        def commit(self): pass
        def execute(self, _sql, row): written.append(row["release_date"])
        def fetchone(self): return (True,)

    monkeypatch.setattr(sync.psycopg, "connect", lambda *_a, **_k: Conn())
    assert sync.main() == 0
    return written


def test_a_film_with_an_early_premiere_is_listed_on_the_day_it_opens(monkeypatch):
    assert run_months(monkeypatch, ["2026-11-20", "2027-01-15"]) == ["2027-01-15"]


def test_an_old_film_back_in_cinemas_is_not_a_new_release(monkeypatch):
    assert run_months(monkeypatch, ["2010-07-16", "2027-01-15"]) == []


def test_a_film_with_two_dates_ahead_is_listed_once(monkeypatch):
    assert run_months(monkeypatch, ["2027-01-08", "2027-02-12"]) == ["2027-01-08"]
