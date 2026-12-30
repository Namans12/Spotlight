from lib_py.ratings import settled_score
from releasebot import normalize_movie, normalize_tv


def test_a_score_needs_enough_votes():
    assert settled_score({"vote_average": 10.0, "vote_count": 1}) is None
    assert settled_score({"vote_average": 7.4, "vote_count": 10}) == 7.4
    assert settled_score({"vote_average": 0.0, "vote_count": 0}) is None
    assert settled_score({"vote_average": 6.5}) == 6.5


def test_the_digest_stores_only_settled_scores():
    for normalize in (normalize_movie, normalize_tv):
        assert normalize({"id": 1, "vote_average": 4.0, "vote_count": 2}).rating is None
        assert normalize({"id": 1, "vote_average": 4.0, "vote_count": 200}).rating == 4.0
