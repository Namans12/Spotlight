"""Discover series premieres and new seasons by their first air date.

These are the dates a show first airs anywhere. TMDB cannot establish when, or
whether, it reaches an Indian service, so no region or launch platform is ever
recorded. What is recorded as `networks` is the original broadcaster, and as
`listed_in_india` where the show's existing episodes are listed today.
"""
import argparse
import json
import os
from datetime import date, datetime, timezone
from pathlib import Path

import psycopg
import requests
from psycopg.types.json import Jsonb

from lib_relations import TmdbUnavailable, load_local_env, rate_limit_gap, tmdb_get
from sync_calendar_tmdb import (MAX_PAGES_TV, MAX_RECHECKS, REGIONAL_LANGUAGES, REQUEST_GAP_SECONDS, discover, month_ranges,
                                stored_upcoming, with_former_ranks, withdraw)
from lib_py.calendar_guard import is_withheld
from lib_py.event_identity import source_record_key
from lib_py.notability import SEASON_VOTES, assign_ranks, new_show_is_notable, season_is_notable
from platform_names import normalize_platforms

# HBO and FX are television channels abroad, but their shows stream in India.
STREAMING_NETWORKS = {'HBO', 'FX', *json.loads(
    (Path(__file__).resolve().parents[1] / 'shared' / 'platforms.json').read_text(encoding='utf-8'))['streamingNetworks']}
DEFAULT_COUNTRIES = 'IN,US,GB,KR'
MAX_SEASON_LOOKUPS = 400
# Leaves most of the lookups for shows nobody here has saved yet.
MAX_SAVED_SHOWS = 150
RETURNING_SERIES = 0

UPSERT = """
INSERT INTO calendar_entries
  (release_date,title,language,entry_type,is_theatrical,platform_or_distributor,
   details,source,source_url,origin,tmdb_id,media_type,poster_url,evidence,source_key)
VALUES (%(release_date)s,%(title)s,%(language)s,'Show',false,NULL,
        %(details)s,'TMDB',%(source_url)s,'tmdb_upcoming',%(tmdb_id)s,'tv',%(poster_url)s,%(evidence)s,%(source_key)s)
ON CONFLICT (origin,source_key) DO UPDATE SET
  evidence=EXCLUDED.evidence,
  poster_url=COALESCE(calendar_entries.poster_url,EXCLUDED.poster_url)
WHERE calendar_entries.tmdb_id=EXCLUDED.tmdb_id AND calendar_entries.media_type='tv'
  AND calendar_entries.release_date=EXCLUDED.release_date
"""


def show_signals(show: dict, detail: dict) -> dict:
    listed = ((detail.get('watch/providers') or {}).get('results') or {}).get('IN') or {}
    providers = [entry.get('provider_name') or '' for bucket in ('flatrate', 'free', 'ads') for entry in listed.get(bucket) or []]
    return {
        'popularity': detail.get('popularity') or show.get('popularity') or 0,
        'vote_count': detail.get('vote_count') or 0,
        'language': detail.get('original_language') or show.get('original_language'),
        'genre_ids': [genre['id'] for genre in detail.get('genres') or [] if genre.get('id')] or show.get('genre_ids') or [],
        'poster': bool(detail.get('poster_path') or show.get('poster_path')),
        # The broadcaster's own name: normalizing turns Disney+ into its Indian service.
        'networks': [network['name'] for network in detail.get('networks') or [] if network.get('name')],
        'listed_in_india': normalize_platforms(providers),
        'cast': [person['name'] for person in ((detail.get('credits') or {}).get('cast') or [])[:3] if person.get('name')],
    }


class Details:
    """One /tv/{id} call per show, however many lists it turns up in."""

    def __init__(self, session, key, get=tmdb_get):
        self._session, self._key, self._get, self._seen = session, key, get, {}

    def __call__(self, tmdb_id: int) -> dict:
        if tmdb_id not in self._seen:
            self._seen[tmdb_id] = self._get(self._session, f'/tv/{tmdb_id}', self._key,
                                            {'append_to_response': 'watch/providers,credits'}) or {}
            rate_limit_gap(REQUEST_GAP_SECONDS)
        return self._seen[tmdb_id]


def _row(tmdb_id, air_date, title, language, overview, poster_path, key_parts, evidence):
    source_url = f'https://www.themoviedb.org/tv/{tmdb_id}'
    return {'release_date': air_date, 'title': title or 'Untitled', 'language': language, 'details': overview or None,
            'source_url': source_url, 'tmdb_id': tmdb_id,
            'poster_url': f'https://image.tmdb.org/t/p/w342{poster_path}' if poster_path else None,
            'source_key': source_record_key('global', 'tv', tmdb_id, *key_parts, air_date),
            'evidence': {'region': None, 'date_precision': 'day', 'source_url': source_url,
                         'observed_at': datetime.now(timezone.utc).isoformat(), **evidence}}


def _day(raw):
    try:
        return date.fromisoformat(raw)
    except (TypeError, ValueError):
        return None


def collect(session, key, ranges, countries='|'.join(DEFAULT_COUNTRIES.split(',')), fetch=discover, details=None):
    details = details or Details(session, key)
    rows = []
    seen = set()
    for start, end in ranges:
        params = {'first_air_date.gte': start, 'first_air_date.lte': end,
                  'sort_by': 'popularity.desc', 'include_adult': 'false'}
        if countries:
            params['with_origin_country'] = countries
        shows = fetch(session, key, '/discover/tv', params, max_pages=MAX_PAGES_TV)
        print(f'{start[:7]}: {len(shows)} global candidates' + (' (page cap reached)' if len(shows) >= MAX_PAGES_TV * 20 else ''))
        month = []
        for show in shows:
            tmdb_id, raw_date = show.get('id'), show.get('first_air_date')
            if not isinstance(tmdb_id, int) or isinstance(tmdb_id, bool) or tmdb_id <= 0:
                continue
            checked_date = _day(raw_date)
            if not checked_date or not date.fromisoformat(start) <= checked_date <= date.fromisoformat(end):
                continue
            if (tmdb_id, raw_date) in seen or is_withheld(show.get('name'), 'tv', tmdb_id):
                continue
            seen.add((tmdb_id, raw_date))
            month.append(_row(tmdb_id, raw_date, show.get('name'), show.get('original_language'), show.get('overview'),
                              show.get('poster_path'), ('first_air',),
                              {'date_source': 'tmdb_global_first_air', 'event_kind': 'global_premiere',
                               'signals': show_signals(show, details(tmdb_id))}))
        assign_ranks([row['evidence']['signals'] for row in month])
        for row in month:
            signals = row['evidence']['signals']
            signals['notable'] = new_show_is_notable(signals, STREAMING_NETWORKS)
        rows.extend(month)
    return rows


def season_candidates(session, key, ranges, saved=(), fetch=discover) -> list[int]:
    """Shows that might have a season starting in the window, likeliest first.

    `air_date` matches any episode, so it also finds shows that are mid-season;
    the detail call decides. The undated search catches a season whose date is
    announced before its episodes are listed.
    """
    listed = {'watch_region': 'IN', 'with_watch_monetization_types': 'flatrate',
              'vote_count.gte': SEASON_VOTES, 'sort_by': 'popularity.desc', 'include_adult': 'false'}
    found = list(saved)
    for start, end in ranges:
        shows = fetch(session, key, '/discover/tv', {**listed, 'air_date.gte': start, 'air_date.lte': end}, max_pages=3)
        found.extend(show.get('id') for show in shows)
    for language in REGIONAL_LANGUAGES:
        shows = fetch(session, key, '/discover/tv',
                      {'with_original_language': language, 'air_date.gte': ranges[0][0], 'air_date.lte': ranges[-1][1],
                       'sort_by': 'popularity.desc', 'include_adult': 'false'}, max_pages=2)
        found.extend(show.get('id') for show in shows)
    shows = fetch(session, key, '/discover/tv', {**listed, 'with_status': RETURNING_SERIES}, max_pages=10)
    found.extend(show.get('id') for show in shows)
    return [i for i in dict.fromkeys(found) if isinstance(i, int) and not isinstance(i, bool) and i > 0]


def new_seasons(detail: dict, start: date, end: date) -> dict[int, str]:
    """Season number to first air date, for returning seasons in the window."""
    found = {}
    upcoming = detail.get('next_episode_to_air') or {}
    if upcoming.get('episode_number') == 1:
        found[upcoming.get('season_number')] = upcoming.get('air_date')
    for season in detail.get('seasons') or []:
        if season.get('air_date'):
            found[season.get('season_number')] = season['air_date']
    return {number: raw for number, raw in found.items()
            if isinstance(number, int) and number >= 2 and _day(raw) and start <= _day(raw) <= end}


def collect_seasons(session, key, ranges, saved=(), fetch=discover, details=None):
    details = details or Details(session, key)
    start, end = date.fromisoformat(ranges[0][0]), date.fromisoformat(ranges[-1][1])
    candidates = season_candidates(session, key, ranges, saved, fetch)
    if len(candidates) > MAX_SEASON_LOOKUPS:
        print(f'{len(candidates)} returning shows found; checking the first {MAX_SEASON_LOOKUPS}')
    rows = []
    for tmdb_id in candidates[:MAX_SEASON_LOOKUPS]:
        detail = details(tmdb_id)
        if is_withheld(detail.get('name'), 'tv', tmdb_id):
            continue
        for number, air_date in new_seasons(detail, start, end).items():
            signals = show_signals({}, detail)
            signals['notable'] = season_is_notable(signals, STREAMING_NETWORKS)
            rows.append(_row(tmdb_id, air_date, detail.get('name'), detail.get('original_language'), detail.get('overview'),
                             detail.get('poster_path'), ('season', number),
                             {'date_source': 'tmdb_global_season_air', 'event_kind': 'season_premiere',
                              'season_number': number, 'signals': signals}))
    print(f'{len(candidates[:MAX_SEASON_LOOKUPS])} returning shows checked; {len(rows)} new seasons dated')
    return rows


def recheck_shows(stored, written, details):
    """(rows to write, ids whose date is gone) for stored dates this run did not
    come across, which is where a postponed show ends up."""
    rows, withdrawn = [], []
    for show in [s for s in stored if (s.tmdb_id, s.season_number) not in written][:MAX_RECHECKS]:
        detail = details(show.tmdb_id)
        if not detail:
            continue  # Not on TMDB at all: verify_calendar_tmdb_links.py deals with those.
        season = show.season_number
        if season is None:
            day = detail.get('first_air_date')
        else:
            day = new_seasons(detail, date.min, date.max).get(season)
        if not _day(day):
            withdrawn.append(show.id)
            continue
        if is_withheld(show.title, 'tv', show.tmdb_id):
            continue
        signals = with_former_ranks(show_signals({}, detail), show.signals)
        if season is None:
            signals['notable'] = new_show_is_notable(signals, STREAMING_NETWORKS)
            key, event = ('first_air',), {'date_source': 'tmdb_global_first_air', 'event_kind': 'global_premiere'}
        else:
            signals['notable'] = season_is_notable(signals, STREAMING_NETWORKS)
            key, event = ('season', season), {'date_source': 'tmdb_global_season_air', 'event_kind': 'season_premiere', 'season_number': season}
        rows.append(_row(show.tmdb_id, day, show.title, show.language, show.details, detail.get('poster_path'), key,
                         {**event, 'signals': signals}))
    return rows, withdrawn


def saved_shows(cur) -> list[int]:
    """The shows people saved most recently, watched ones included: those are the
    ones whose next season matters. Ids only: this runs in a public log."""
    cur.execute("""SELECT tmdb_id FROM watchlist_items WHERE media_type = 'tv'
                   GROUP BY tmdb_id ORDER BY max(added_at) DESC, tmdb_id LIMIT %s""", (MAX_SAVED_SHOWS,))
    return [row[0] for row in cur.fetchall()]


def main():
    load_local_env(Path(__file__).resolve().parent.parent)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--months', type=int, default=6)
    parser.add_argument('--countries', default=DEFAULT_COUNTRIES, help='Origin-country discovery filter, not release territory.')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    if not 1 <= args.months <= 12:
        parser.error('months must be 1–12')
    dsn, key = os.getenv('DATABASE_URL'), os.getenv('TMDB_API_KEY')
    if not dsn or not key:
        parser.error('DATABASE_URL and TMDB_API_KEY are required')
    countries = '|'.join(c.strip().upper() for c in args.countries.split(',') if c.strip())
    ranges = month_ranges(date.today(), args.months)
    session = requests.Session()
    details = Details(session, key)
    with psycopg.connect(dsn) as conn, conn.cursor() as cur:
        saved = saved_shows(cur)
        stored = stored_upcoming(cur, 'tv', ['tmdb_global_first_air', 'tmdb_global_season_air'], None, date.today().isoformat())
    try:
        rows = collect(session, key, ranges, countries, details=details)
        rows += collect_seasons(session, key, ranges, saved, details=details)
        written = {(row['tmdb_id'], row['evidence'].get('season_number')) for row in rows}
        rechecked, withdrawn = recheck_shows(stored, written, details)
    except TmdbUnavailable:
        print('TMDB unavailable; no rows written.')
        return 1
    print(f'{len(rechecked) + len(withdrawn)} other upcoming show dates rechecked; {len(withdrawn)} withdrawn')
    rows += rechecked
    if args.dry_run:
        for row in sorted(rows, key=lambda r: r['release_date']):
            facts = row['evidence']['signals']
            season = f" S{row['evidence']['season_number']}" if 'season_number' in row['evidence'] else ''
            where = facts['networks'] or facts['listed_in_india'] or ['no network listed']
            # A saved show that would not otherwise lead is somebody's private choice.
            if season and not facts['notable']:
                continue
            print(f"  {'LEADS  ' if facts['notable'] else 'smaller'} {row['release_date']} {row['language'] or '--'} "
                  f"pop {facts['popularity']:<7.1f} votes {facts['vote_count']:<6} {row['title'][:40]}{season} — {', '.join(where[:2])}")
        print(f'{len(rows)} global air dates; no rows written')
        return 0
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            for row in rows:
                cur.execute(UPSERT, {**row, 'evidence': Jsonb(row['evidence'])})
            hidden = withdraw(cur, withdrawn, len(stored))
        conn.commit()
    print(f'{len(rows)} global air dates processed, {hidden} withdrawn ones hidden')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
