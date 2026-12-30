"""Distinct event dates and seasons survive digest deduplication."""

from __future__ import annotations

from datetime import date

import releasebot as rb

OUT = (date(2026, 8, 19), date(2026, 8, 20))
UP = (date(2026, 8, 21), date(2026, 8, 27))


def item(title, tmdb_id, release_date, *, providers=(), media_type="movie", poster="/p.jpg", popularity=1.0):
    return rb.ReleaseItem(
        tmdb_id=tmdb_id,
        title=title,
        media_type=media_type,
        language="ta",
        release_date=release_date,
        rating=5.0,
        popularity=popularity,
        overview="",
        tmdb_url="https://example.invalid",
        poster_url=poster,
        providers=providers,
    )


def total(*section_dicts):
    return sum(len(v) for d in section_dicts for v in d.values())


def test_different_dates_remain_distinct_events():
    """The exact live bug: Jana Nayagan in July (cinema) and August (OTT)."""
    cinema = item("Jana Nayagan", 1235877, "2026-07-23")
    ott = item("Jana Nayagan", 1235877, "2026-08-21", providers=("ZEE5",))
    out = {"popular": [cinema], "hindi": [], "english": []}
    up = {"popular": [ott], "hindi": [], "english": []}

    rb.drop_cross_window_duplicates(out, up, OUT, UP)

    assert out["popular"] == [cinema]
    assert up["popular"] == [ott]


def test_distinct_titles_are_untouched():
    a, b = item("A", 1, "2026-08-19"), item("B", 2, "2026-08-22")
    out, up = {"popular": [a]}, {"popular": [b]}
    rb.drop_cross_window_duplicates(out, up, OUT, UP)
    assert out["popular"] == [a] and up["popular"] == [b]


def test_value_identical_copies_collapse_to_one():
    """ReleaseItem is a frozen dataclass, so two copies compare equal.

    An equality-based filter kept both; the dedupe must compare identity.
    """
    a = item("X", 7, "2026-08-19")
    b = item("X", 7, "2026-08-19")
    assert a == b and a is not b
    out, up = {"popular": [a]}, {"popular": [b]}
    rb.drop_cross_window_duplicates(out, up, OUT, UP)
    assert total(out, up) == 1


def test_distinct_dates_are_not_discarded_even_outside_windows():
    bare = item("Y", 3, "2026-07-01")
    rich = item("Y", 3, "2026-07-02", providers=("Netflix",))
    out, up = {"popular": [bare]}, {"popular": [rich]}
    rb.drop_cross_window_duplicates(out, up, OUT, UP)
    assert out["popular"] == [bare] and up["popular"] == [rich]


def test_same_tmdb_id_with_different_media_type_is_not_a_duplicate():
    movie = item("Dup", 9, "2026-08-19", media_type="movie")
    show = item("Dup", 9, "2026-08-22", media_type="tv")
    out, up = {"popular": [movie]}, {"popular": [show]}
    rb.drop_cross_window_duplicates(out, up, OUT, UP)
    assert out["popular"] == [movie] and up["popular"] == [show]


def test_unparseable_date_remains_separate_from_a_real_date():
    tba = item("Z", 4, "TBA")
    dated = item("Z", 4, "2026-08-21", providers=("Netflix",))
    out, up = {"popular": [tba]}, {"popular": [dated]}
    rb.drop_cross_window_duplicates(out, up, OUT, UP)
    assert out["popular"] == [tba] and up["popular"] == [dated]


def test_three_distinct_dates_of_one_title_remain_separate():
    a = item("Y", 8, "2026-07-01")
    b = item("Y", 8, "2026-08-19", providers=("Netflix",))
    c = item("Y", 8, "2026-08-25")
    out = {"popular": [a], "english": [b]}
    up = {"popular": [c]}
    rb.drop_cross_window_duplicates(out, up, OUT, UP)
    assert total(out, up) == 3
    assert out["english"] == [b]


def test_a_single_placement_is_left_alone():
    only = item("Solo", 11, "2026-08-19")
    out, up = {"popular": [only]}, {"popular": []}
    rb.drop_cross_window_duplicates(out, up, OUT, UP)
    assert out["popular"] == [only]


def test_distinct_same_name_titles_and_dates_are_not_collapsed():
    items = [item('Same', 1, '2026-08-19'), item('Same', 2, '2026-08-19'),
             item('Same', 1, '2026-08-20')]
    assert len(rb.dedupe(items)) == 3
    merged = rb.merge_sections({'english': items[:1]}, {'english': items[1:]})
    assert len(merged['english']) == 3


def test_seasons_remain_distinct_and_same_event_combines_verified_providers():
    from dataclasses import replace
    evidence = rb.ReleaseEvidence('IN', 'tmdb_regional_digital', 'tmdb_regional_availability', event_kind='digital')
    first = replace(item('Show', 9, '2026-08-19', providers=('Netflix',), media_type='tv'), season_number=1, evidence=evidence)
    second = replace(first, season_number=2)
    another_observation = replace(first, providers=('ZEE5',))
    merged = rb.merge_sections({'english': [first, second]}, {'english': [another_observation]})['english']
    assert len(merged) == 2
    assert set(next(i for i in merged if i.season_number == 1).providers) == {'Netflix', 'ZEE5'}


def test_section_limit_keeps_the_most_popular_not_the_earliest():
    """The cap used to cut a date-sorted list, so a busy week lost the titles
    released that day, however popular."""
    older = [item(f"Old {i}", i, "2026-08-19", popularity=1.0) for i in range(1, 21)]
    today = [item(f"New {i}", 100 + i, "2026-08-20", popularity=50.0) for i in range(5)]
    kept = rb.limit_by_popularity(older + today, 20)
    assert len(kept) == 20
    assert {i.tmdb_id for i in today} <= {i.tmdb_id for i in kept}
    assert [i.release_date for i in kept] == sorted(i.release_date for i in kept)


def test_language_section_applies_the_popularity_limit(monkeypatch):
    items = [item(f"Old {i}", i, "2026-08-19") for i in range(1, 31)] + [item("New", 99, "2026-08-20", popularity=50.0)]
    monkeypatch.setattr(rb, "fetch_ott_movies", lambda *_a, **_k: items)
    assert 99 in {i.tmdb_id for i in rb.fetch_language_ott(None, "ta", "2026-08-14", "2026-08-20")}
    assert 99 in {i.tmdb_id for i in rb.fetch_popular_ott(None, ["hi"], "2026-08-14", "2026-08-20", 0.5)}


class Discover:
    """Answers both pools with the same list; every film is out on Netflix."""
    region = "IN"

    def __init__(self, raws): self.raws = raws
    def discover(self, *_args, **_kwargs): return self.raws

    def details_or_empty(self, *_args):
        return {"release_dates": {"results": [{"iso_3166_1": "IN", "release_dates": [{"type": 4, "release_date": "2026-08-15T00:00:00Z"}]}]},
                "watch/providers": {"results": {"IN": {"flatrate": [{"provider_name": "Netflix"}]}}}}


def film(movie_id, language, popularity, title=None):
    return {"id": movie_id, "title": title or f"Film {movie_id}", "original_language": language, "popularity": popularity}


def popular(raws):
    return {item.tmdb_id for item in rb.fetch_popular_ott(Discover(raws), ["hi", "en"], "2026-08-14", "2026-08-20", 25)}


def test_other_languages_are_not_crowded_out_by_hindi_and_english():
    crowd = [film(i, "en", 500 - i) for i in range(30)]
    assert popular(crowd + [film(100, "ta", 9)]) == {100}


def test_indian_films_have_their_own_popularity_bar():
    indian = [film(i, "ta", 3 + i / 10) for i in range(8)]
    foreign = [film(20 + i, "ko", 10 + i / 10) for i in range(8)]
    assert popular(indian + foreign) == set(range(8))


def test_blocked_and_spam_titles_never_reach_the_digest():
    assert popular([film(1, "ta", 9), film(2, "ta", 9, "Example Refund Support Number")]) == {1}
