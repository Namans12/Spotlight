"""When a TMDB score has enough people behind it to show."""

# Twin of MIN_VOTES in lib/tmdbProxy.ts.
MIN_VOTES = 10


def settled_score(raw: dict) -> float | None:
    """The score, or None from a handful of votes: one friend's 10.0 is not a rating."""
    votes = raw.get("vote_count")
    if isinstance(votes, int) and votes < MIN_VOTES:
        return None
    return raw.get("vote_average") or None
