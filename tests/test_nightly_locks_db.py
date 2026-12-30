"""The nightly jobs fetch for minutes. What they have written must not stay
locked meanwhile, because the site writes the same rows when a title is opened."""
import os
import sys
from pathlib import Path

import psycopg
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]

import backfill_ratings  # noqa: E402
import backfill_seasons  # noqa: E402
import seed_relations  # noqa: E402
import sync_relations_tmdb  # noqa: E402

DSN = os.getenv("SPOTLIGHT_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DSN, reason="requires disposable PostgreSQL")
IDS = (990001, 990002, 990003, 990004)


def query(sql, params=()):
    with psycopg.connect(DSN, autocommit=True) as conn:
        cur = conn.execute(sql, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture(autouse=True)
def job(monkeypatch):
    def clean():
        query("DELETE FROM title_ratings WHERE tmdb_id = ANY(%s)", (list(IDS),))
        query("DELETE FROM title_seasons WHERE tmdb_id = ANY(%s)", (list(IDS),))
        query("DELETE FROM title_relations WHERE from_tmdb_id = ANY(%s) OR to_tmdb_id = ANY(%s)", (list(IDS), list(IDS)))

    clean()
    for name in ("DATABASE_URL", "TMDB_API_KEY", "OMDB_API_KEY"):
        monkeypatch.setenv(name, DSN if name == "DATABASE_URL" else "fixture")
    monkeypatch.setattr(sys, "argv", ["job"])
    yield
    clean()


def test_scores_are_saved_one_by_one(monkeypatch):
    seen = []
    monkeypatch.setattr(backfill_ratings, "REQUEST_GAP_SECONDS", 0)
    monkeypatch.setattr(backfill_ratings, "CANDIDATE_SQL",
                        f"SELECT id, 'movie', 'Film', '2020', 'tt1', false FROM unnest(ARRAY[{IDS[0]}, {IDS[1]}]) id WHERE %s > 0 LIMIT %s")

    def fetch(*_):
        seen.append(len(query("SELECT 1 FROM title_ratings WHERE tmdb_id = ANY(%s)", (list(IDS),))))
        return {"imdb_id": "tt1", "imdb_rating": 7.0, "imdb_votes": 100, "rt_score": None, "metacritic": None, "not_found": False}

    monkeypatch.setattr(backfill_ratings, "fetch_omdb", fetch)
    assert backfill_ratings.main() == 0
    assert seen == [0, 1]


def test_season_counts_are_saved_one_by_one(monkeypatch):
    seen = []
    monkeypatch.setattr(backfill_seasons, "REQUEST_GAP_SECONDS", 0)
    monkeypatch.setattr(backfill_seasons, "CANDIDATE_SQL",
                        f"SELECT id, 'Show', false FROM unnest(ARRAY[{IDS[0]}, {IDS[1]}]) id WHERE %s > 0 LIMIT %s")

    def fetch(*_):
        seen.append(len(query("SELECT 1 FROM title_seasons WHERE tmdb_id = ANY(%s)", (list(IDS),))))
        return {"number_of_seasons": 2, "not_found": False}

    monkeypatch.setattr(backfill_seasons, "fetch_number_of_seasons", fetch)
    assert backfill_seasons.main() == 0
    assert seen == [0, 1]


def edges():
    return len(query("SELECT 1 FROM title_relations WHERE from_tmdb_id = ANY(%s)", (list(IDS),)))


def test_watch_orders_are_saved_before_the_next_lookup(monkeypatch):
    seen = []
    films = {1: IDS[:2], 2: IDS[2:]}
    monkeypatch.setattr(sync_relations_tmdb, "REQUEST_GAP_SECONDS", 0)
    monkeypatch.setattr(sync_relations_tmdb, "get_working_set", lambda *_: [(films[c][0], "movie", "Film") for c in films])
    monkeypatch.setattr(sync_relations_tmdb, "fetch_movie_detail",
                        lambda _s, _k, i: {"belongs_to_collection": {"id": next(c for c in films if i in films[c]), "name": "Set"}})

    def collection(_session, _key, collection_id):
        seen.append(edges())
        return {"parts": [{"id": i, "title": f"Film {i}", "release_date": f"200{n}-01-01"} for n, i in enumerate(films[collection_id])]}

    monkeypatch.setattr(sync_relations_tmdb, "fetch_collection", collection)
    assert sync_relations_tmdb.main() == 0
    assert seen[0] == 0 and seen[1] > 0


def test_curated_watch_orders_are_saved_entry_by_entry(monkeypatch, tmp_path):
    seen = []
    seed = tmp_path / "seed.json"
    seed.write_text("[1, 2]")
    monkeypatch.setattr(seed_relations, "ROOT", tmp_path)
    monkeypatch.setattr(seed_relations, "SEED_PATH", seed)

    def entry(cur, _session, _key, number, _stats, _dry_run):
        seen.append(len(query("SELECT 1 FROM title_seasons WHERE tmdb_id = ANY(%s)", (list(IDS),))))
        cur.execute("INSERT INTO title_seasons (tmdb_id, media_type, number_of_seasons) VALUES (%s, 'tv', 1)", (IDS[number],))

    monkeypatch.setattr(seed_relations, "process_entry", entry)
    assert seed_relations.main() == 0
    assert seen == [0, 1]
