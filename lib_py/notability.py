"""Which calendar listings lead the page.

Everything else is still stored, and the calendar keeps it one tap away. Before
release a title has next to no votes, so films and new series are judged on
whether they look like a real production and where they rank among the same
month's releases. A returning series has an audience already, so votes count.
"""
from platform_names import normalize_platform

INDIAN_LANGUAGES = {'hi', 'te', 'ta', 'ml', 'kn', 'bn', 'pa', 'mr', 'gu'}

FILMS_PER_MONTH = 20
FILMS_PER_INDIAN_LANGUAGE = 3
# TMDB popularity below these is a page almost nobody has opened.
INDIAN_FILM_POPULARITY = 2
INDIAN_SHOW_POPULARITY = 3
NEW_SHOWS_PER_MONTH = 15

SEASON_VOTES = 200
INDIAN_SEASON_VOTES = 10

NEWS, REALITY, SOAP, TALK, KIDS = 10763, 10764, 10766, 10767, 10762
NEVER_LEADS = {NEWS, SOAP, TALK}


def assign_ranks(items: list[dict]) -> None:
    """Rank one month's signals by popularity, overall and within a language."""
    by_language: dict = {}
    for rank, signals in enumerate(sorted(items, key=lambda s: -(s.get('popularity') or 0)), 1):
        signals['month_rank'] = rank
        language = signals.get('language')
        by_language[language] = signals['language_rank'] = by_language.get(language, 0) + 1


def _has_some_interest(signals: dict, popularity: float) -> bool:
    return signals.get('language') in INDIAN_LANGUAGES and (signals.get('popularity') or 0) >= popularity


def film_is_notable(signals: dict) -> bool:
    if not signals.get('poster') or not signals.get('cast'):
        return False
    if not (signals.get('company') or signals.get('imdb') or signals.get('trailer')):
        return False
    return signals['month_rank'] <= FILMS_PER_MONTH or (
        _has_some_interest(signals, INDIAN_FILM_POPULARITY) and signals['language_rank'] <= FILMS_PER_INDIAN_LANGUAGE)


def _reaches_viewers(signals: dict, streaming_networks: set[str]) -> bool:
    networks = {normalize_platform(name) for name in signals.get('networks') or []}
    return bool(networks & streaming_networks or signals.get('listed_in_india'))


def new_show_is_notable(signals: dict, streaming_networks: set[str]) -> bool:
    if not signals.get('poster') or set(signals.get('genre_ids') or []) & (NEVER_LEADS | {REALITY, KIDS}):
        return False
    if not _reaches_viewers(signals, streaming_networks):
        return False
    return _has_some_interest(signals, INDIAN_SHOW_POPULARITY) or signals['month_rank'] <= NEW_SHOWS_PER_MONTH


def season_is_notable(signals: dict, streaming_networks: set[str]) -> bool:
    if not signals.get('poster') or set(signals.get('genre_ids') or []) & NEVER_LEADS:
        return False
    votes = signals.get('vote_count') or 0
    reaches = _reaches_viewers(signals, streaming_networks)
    if signals.get('language') in INDIAN_LANGUAGES:
        return votes >= INDIAN_SEASON_VOTES or (reaches and _has_some_interest(signals, INDIAN_SHOW_POPULARITY))
    return reaches and votes >= SEASON_VOTES
