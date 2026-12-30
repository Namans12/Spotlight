"""Fill the release calendar from TMDB, so future months aren't stuck on the CSV.

calendar_entries was seeded once from an editorial CSV covering May-Dec 2026.
Past that window the calendar simply empties out. This keeps it populated from
TMDB, region-aware, and re-runnable:

  Theatrical  /discover/movie with `region` + `with_release_type=2|3` finds the
              candidates; one detail call per film then reads its real
              per-country `release_dates`, because discover's own `release_date`
              field is documented as a filter, not a reliable per-region value.
              India's date is what gets stored; a foreign film's home-market
              date is kept alongside (origin_region/origin_release_date) when
              it differs, for the "India date (US: 13 Aug)" display. This is
              the licensed answer to "where do theatrical listings come from"
              — no ticketing-site scraping. It still cannot see India's own
              small regional-language cinema, which usually has no typed
              release on TMDB at all — see scripts/sync_theatrical_district.py.

  Television  TMDB first-air dates are global; the sync does not write them as
              regional premieres without region-specific evidence.

Movies arriving on OTT are deliberately NOT covered here: TMDB has no reliable
future streaming date for a film, and inventing one would put wrong dates on the
tab people trust most. That gap stays with the editorial CSV and the news
augmentation (NEWS_ENABLED / NEWS_URLS), which is what they are for.

Existing rows are enriched, never overwritten: every updated column is a
COALESCE that keeps whatever is already there, so a hand-curated CSV row only
gains a poster and a tmdb_id and never loses its details.

    python scripts/sync_calendar_tmdb.py --dry-run
    python scripts/sync_calendar_tmdb.py --months 6
    python scripts/sync_calendar_tmdb.py --region US
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import NamedTuple

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import psycopg  # noqa: E402
import requests  # noqa: E402

from psycopg.types.json import Jsonb  # noqa: E402

from lib_py.calendar_guard import is_withheld
from lib_py.event_identity import source_record_key
from lib_py.notability import assign_ranks, film_is_notable
from lib_relations import TmdbUnavailable, load_local_env, rate_limit_gap, tmdb_get  # noqa: E402

REQUEST_GAP_SECONDS = 0.15
IMG_BASE = "https://image.tmdb.org/t/p/w342"
# 2 = theatrical (limited), 3 = theatrical. Together these are "showing in a
# cinema", as opposed to 4 (digital) / 5 (physical) / 6 (TV).
THEATRICAL_RELEASE_TYPES = "2|3"
MAX_PAGES = 3
REGIONAL_LANGUAGES = ('hi', 'te', 'ta', 'ml', 'kn', 'bn', 'pa', 'mr')
MAX_PAGES_PER_REGIONAL_LANGUAGE = 1
# TV gets a higher cap than movies: even scoped to --tv-countries, a busy month
# ran to 88 real matches (measured directly) — comfortably inside 5 pages, with
# room to spare, without paying for the ~19 pages an unscoped month needs.
MAX_PAGES_TV = 5
DEFAULT_TV_COUNTRIES = "IN,US,GB"
# Behind every title that has a rank.
UNRANKED = 10_000

UPSERT_SQL = """
INSERT INTO calendar_entries
    (release_date, title, language, entry_type, is_theatrical,
     platform_or_distributor, details, source, source_url, origin,
     tmdb_id, media_type, poster_url, origin_region, origin_release_date, evidence, source_key)
VALUES (%(release_date)s, %(title)s, %(language)s, %(entry_type)s, %(is_theatrical)s,
        %(platform)s, %(details)s, 'TMDB', %(source_url)s, 'tmdb_upcoming',
        %(tmdb_id)s, %(media_type)s, %(poster_url)s, %(origin_region)s, %(origin_release_date)s,
        jsonb_build_object('region', %(event_region)s::text, 'date_source', 'tmdb_regional_theatrical',
                           'observed_at', now(), 'date_precision', 'day', 'event_kind', 'theatrical',
                           'source_url', %(source_url)s::text, 'signals', %(signals)s::jsonb), %(source_key)s)
ON CONFLICT (origin, source_key) DO UPDATE SET
    -- Only refresh the same verified source event; never restore a cleared identity.
    poster_url              = COALESCE(calendar_entries.poster_url, EXCLUDED.poster_url),
    -- EXCLUDED names the target table's columns, not the VALUES placeholders,
    -- so this is platform_or_distributor even though the parameter is %(platform)s.
    platform_or_distributor = COALESCE(calendar_entries.platform_or_distributor, EXCLUDED.platform_or_distributor),
    details                 = COALESCE(calendar_entries.details, EXCLUDED.details),
    origin_region           = COALESCE(calendar_entries.origin_region, EXCLUDED.origin_region),
    origin_release_date     = COALESCE(calendar_entries.origin_release_date, EXCLUDED.origin_release_date),
    evidence = EXCLUDED.evidence
WHERE calendar_entries.tmdb_id = EXCLUDED.tmdb_id
  AND calendar_entries.media_type = EXCLUDED.media_type
  AND calendar_entries.release_date = EXCLUDED.release_date
  AND calendar_entries.source_url = EXCLUDED.source_url
  AND (calendar_entries.evidence IS NULL OR calendar_entries.evidence->>'region' = EXCLUDED.evidence->>'region')
RETURNING (xmax = 0) AS inserted
"""


SUPERSEDED_SQL = """
SELECT id, title, tmdb_id, release_date::text FROM calendar_entries
WHERE origin = 'tmdb_upcoming' AND media_type = 'movie' AND tmdb_id = ANY(%s)
  AND release_date >= %s AND evidence->>'region' = %s
  AND evidence->>'date_source' = 'tmdb_regional_theatrical'
ORDER BY release_date, id
"""


def superseded_rows(cur, regional_dates: dict[int, set[str]], region: str, today: str) -> list[tuple]:
    """Upcoming rows on a date TMDB no longer lists for that film in this region.

    A date is part of a row's identity, so a postponed film gets a second row
    and the first stays on the calendar. Read-only: docs/release-event-contract.md
    leaves stored observations for the owner to retire.
    """
    cur.execute(SUPERSEDED_SQL, (list(regional_dates), today, region))
    return [row for row in cur.fetchall() if row[3] not in regional_dates[row[2]]]


STORED_UPCOMING_SQL = """
SELECT id, tmdb_id, media_type, title, language, details, poster_url, release_date::text,
       evidence->'signals', evidence->>'date_source', (evidence->>'season_number')::int
FROM calendar_entries
WHERE origin = 'tmdb_upcoming' AND media_type = %(media_type)s AND tmdb_id IS NOT NULL
  AND release_date >= %(today)s AND evidence->>'date_source' = ANY(%(date_sources)s)
  AND evidence->>'region' IS NOT DISTINCT FROM %(region)s
  AND NOT evidence ? 'tmdb_missing_since' AND NOT evidence ? 'date_withdrawn_since'
ORDER BY evidence->>'observed_at' NULLS FIRST, id
"""

# The calendar stops showing the row. Its date is part of its identity, so the
# same date coming back rewrites this evidence and shows it again.
WITHDRAW_SQL = """
UPDATE calendar_entries SET evidence = evidence || jsonb_build_object('date_withdrawn_since', now())
WHERE id = ANY(%s) AND origin = 'tmdb_upcoming' AND jsonb_typeof(evidence) = 'object'
"""

MAX_RECHECKS = 200
# Past this share, suspect TMDB rather than believe that many lost their date.
MAX_WITHDRAWN_SHARE = 0.10


# How long before its general release a film may have had a first showing.
PREMIERE_LEAD_DAYS = 180


def days_between(first: str, later: str) -> int:
    return (date.fromisoformat(later) - date.fromisoformat(first)).days


class Stored(NamedTuple):
    id: int
    tmdb_id: int
    media_type: str
    title: str
    language: str | None
    details: str | None
    poster_url: str | None
    release_date: str
    signals: dict | None
    date_source: str
    season_number: int | None


def stored_upcoming(cur, media_type: str, date_sources: list[str], region: str | None, today: str) -> list[Stored]:
    """Dates still ahead that came from TMDB, the longest unchecked first."""
    cur.execute(STORED_UPCOMING_SQL, {"media_type": media_type, "today": today,
                                      "date_sources": date_sources, "region": region})
    return [Stored(*row) for row in cur.fetchall()]


def withdraw(cur, ids: list[int], stored: int) -> int:
    """Hide dates TMDB no longer gives; returns how many."""
    if not ids:
        return 0
    if len(ids) > max(3, MAX_WITHDRAWN_SHARE * stored):
        print(f"  {len(ids)} dates withdrawn at once is too many to believe; none hidden")
        return 0
    cur.execute(WITHDRAW_SQL, (ids,))
    return cur.rowcount


def with_former_ranks(signals: dict, former: dict | None) -> dict:
    """A title checked on its own has no month to be ranked in, so it keeps the
    place it had."""
    return {**signals, "month_rank": (former or {}).get("month_rank", UNRANKED),
            "language_rank": (former or {}).get("language_rank", UNRANKED)}


def recheck_films(session, tmdb_key, stored: list[Stored], written: set[int], region: str, today: str) -> tuple[list[dict], list[int]]:
    """(rows to write, ids whose date is gone) for stored films this run did not
    come across: a film postponed past the window, or one TMDB no longer dates
    here, is in no month's results, and its old date would stay up."""
    rows, withdrawn = [], []
    checked: dict[int, tuple] = {}
    for film in [film for film in stored if film.tmdb_id not in written][:MAX_RECHECKS]:
        if film.tmdb_id not in checked:
            dates: dict[int, set[str]] = {}
            signals: dict[int, dict] = {}
            window = theatrical_window(session, tmdb_key, film.tmdb_id, region, None, dates, signals)
            checked[film.tmdb_id] = (window, dates.get(film.tmdb_id), signals.get(film.tmdb_id))
        (first, origin_region, origin_date), dates_now, facts = checked[film.tmdb_id]
        if dates_now is None:
            continue  # Not on TMDB at all: verify_calendar_tmdb_links.py deals with those.
        if not dates_now:
            withdrawn.append(film.id)
            continue
        if is_withheld(film.title, "movie", film.tmdb_id, established=facts["imdb"] and facts["company"]):
            continue
        day = film.release_date if film.release_date in dates_now else min(
            (d for d in dates_now if d >= today), default=max(dates_now))
        facts = with_former_ranks(facts, film.signals)
        facts["notable"] = film_is_notable(facts)
        rows.append({
            "release_date": day, "title": film.title, "language": film.language, "entry_type": "Movie",
            "is_theatrical": True, "platform": None, "details": film.details,
            "source_url": f"https://www.themoviedb.org/movie/{film.tmdb_id}", "tmdb_id": film.tmdb_id,
            "media_type": "movie", "poster_url": film.poster_url,
            "origin_region": origin_region if day == first else None,
            "origin_release_date": origin_date if day == first else None,
            "event_region": region,
            "source_key": source_record_key(region, "movie", film.tmdb_id, "theatrical", day),
            "signals": facts,
        })
    return rows, withdrawn


def month_ranges(start: date, months: int) -> list[tuple[str, str]]:
    """One (first day, last day) pair per calendar month in the window.

    TMDB caps discover at MAX_PAGES regardless of how many results actually
    match. A single query spanning the whole window pools every month's
    results into one popularity-ranked list before that cap applies, so a
    handful of big franchise titles anywhere in the range can crowd out an
    entire OTHER month's releases — confirmed directly: a 6-month single-query
    window had 178 real matches behind a 60-result page cap, silently dropping
    118. Querying one calendar month at a time gives each month its own
    MAX_PAGES quota, so a busy December can't starve October.
    """
    ranges = []
    first = start.replace(day=1)
    for i in range(months):
        year = first.year + (first.month - 1 + i) // 12
        month = (first.month - 1 + i) % 12 + 1
        month_start = date(year, month, 1)
        next_year = year + (month // 12)
        next_month = month % 12 + 1
        month_end = date(next_year, next_month, 1) - timedelta(days=1)
        ranges.append((month_start.isoformat(), month_end.isoformat()))
    return ranges


def discover(session, tmdb_key, path, params, max_pages=MAX_PAGES) -> list[dict]:
    """Paginated /discover, stopping at max_pages."""
    out: list[dict] = []
    for page in range(1, max_pages + 1):
        payload = tmdb_get(session, path, tmdb_key, {**params, "page": page})
        if not payload:
            break
        results = payload.get("results") or []
        out.extend(results)
        rate_limit_gap(REQUEST_GAP_SECONDS)
        if page >= (payload.get("total_pages") or 1) or not results:
            break
    return out


def discover_theatrical_candidates(session, tmdb_key, params, regional_languages=()):
    """Give each selected original language a bounded discovery quota.

    A language is only a search partition, never evidence of country or date.
    Every candidate still goes through the regional release-date detail check.
    """
    films = discover(session, tmdb_key, '/discover/movie', params)
    if len(films) >= MAX_PAGES * 20:
        print('  overall theatrical discovery reached its page cap')
    seen = {film.get('id') for film in films}
    for language in dict.fromkeys(regional_languages):
        extra = discover(session, tmdb_key, '/discover/movie',
                         {**params, 'with_original_language': language},
                         max_pages=MAX_PAGES_PER_REGIONAL_LANGUAGE)
        print(f'  language {language}: {len(extra)} candidates' + (' (page cap reached)' if len(extra) >= 20 else ''))
        for film in extra:
            if film.get('id') is not None and film['id'] not in seen:
                films.append(film)
                seen.add(film['id'])
    return films


def tv_networks(session, tmdb_key, tmdb_id: int) -> str | None:
    """Networks decide the Streaming vs On TV split, and discover doesn't
    return them — hence one detail call per show."""
    payload = tmdb_get(session, f"/tv/{tmdb_id}", tmdb_key)
    rate_limit_gap(REQUEST_GAP_SECONDS)
    names = [n.get("name") for n in (payload or {}).get("networks") or [] if n.get("name")]
    return " / ".join(names) if names else None


def film_signals(payload: dict) -> dict:
    cast = (payload.get("credits") or {}).get("cast") or []
    videos = (payload.get("videos") or {}).get("results") or []
    return {
        "popularity": payload.get("popularity") or 0,
        "language": payload.get("original_language"),
        "poster": bool(payload.get("poster_path")),
        "company": bool(payload.get("production_companies")),
        "imdb": bool(payload.get("imdb_id")),
        "trailer": any(video.get("type") in ("Trailer", "Teaser") for video in videos),
        "cast": [person["name"] for person in cast[:3] if person.get("name")],
    }


def theatrical_window(
    session, tmdb_key, tmdb_id: int, region: str, fallback_date: str | None,
    regional_dates: dict[int, set[str]] | None = None,
    signals: dict[int, dict] | None = None,
) -> tuple[str | None, str | None, str | None]:
    """(release_date, origin_region, origin_release_date) for one movie.

    `/discover/movie`'s own `release_date` field is the film's single primary
    date and is NOT guaranteed to be the region's date even when `region` was
    passed as a discover filter — TMDB documents that field as a filter, not a
    display value. The only reliable per-country date lives in
    `release_dates`, hence one detail call per movie (the same trade the
    existing TV path already makes for `networks`).

    India's date is preferred as the one shown. The "origin" for the
    parenthetical is the film's own `production_countries[0]` — its actual
    home market — NOT whichever territory happens to open earliest: measured
    directly, that naive approach labelled a US tentpole's origin as France or
    Belgium simply because a distributor's international rollout opened there
    a day ahead of the US, which is true but not what "US: 13 Aug" is supposed
    to mean. The origin is only shown when TMDB has a dated release specifically
    for that production country and it differs from the India date — a same-day
    worldwide release, or a production country TMDB has no date for, shows no
    bracket rather than a wrong or redundant one.

    Without a date explicitly recorded for the requested region, return no
    date; a global discover date or foreign date is not a regional release.

    When `regional_dates` is given, every theatrical date TMDB lists for the
    region is recorded there, keyed by film. `signals` likewise collects what
    the same response says about how real and how prominent the film is.
    """
    payload = tmdb_get(session, f"/movie/{tmdb_id}", tmdb_key, {"append_to_response": "release_dates,credits,videos"})
    rate_limit_gap(REQUEST_GAP_SECONDS)
    countries = (payload or {}).get("release_dates", {}).get("results", [])
    production_countries = (payload or {}).get("production_countries") or []

    if payload and signals is not None:
        signals[tmdb_id] = film_signals(payload)

    earliest_by_country: dict[str, str] = {}
    if payload and regional_dates is not None:
        regional_dates[tmdb_id] = set()
    for country in countries:
        cc = country.get("iso_3166_1")
        dates = [
            rd["release_date"][:10]
            for rd in country.get("release_dates", [])
            if rd.get("type") in (2, 3) and rd.get("release_date")
        ]
        if cc and dates:
            earliest_by_country[cc] = min(dates)
            if cc == region and regional_dates is not None:
                regional_dates[tmdb_id].update(dates)

    india_date = earliest_by_country.get(region)
    origin_country = production_countries[0].get("iso_3166_1") if production_countries else None
    origin_date = earliest_by_country.get(origin_country) if origin_country else None

    if india_date:
        if origin_country and origin_country != region and origin_date and origin_date != india_date:
            return india_date, origin_country, origin_date
        return india_date, None, None
    # A foreign or discover date is not evidence of a regional release.
    return None, None, None


def main() -> int:
    load_local_env(ROOT)

    parser = argparse.ArgumentParser(description="Populate calendar_entries from TMDB.")
    parser.add_argument("--months", type=int, default=6, help="Months ahead to cover (default 6).")
    parser.add_argument("--region", default=os.getenv("REGION", "IN"), help="TMDB release region (default IN).")
    parser.add_argument("--skip-tv", action="store_true", help="Theatrical only; skips the per-show detail calls.")
    parser.add_argument('--regional-languages', default=','.join(REGIONAL_LANGUAGES),
                        help='Additional original-language discovery partitions; empty disables them.')
    parser.add_argument(
        "--tv-countries",
        default=DEFAULT_TV_COUNTRIES,
        help=(
            f"Comma-separated ISO 3166-1 origin countries to scope TV premieres to "
            f"(default {DEFAULT_TV_COUNTRIES}). Pass an empty string for no scoping "
            f"at all — global, popularity-only, and much noisier."
        ),
    )
    parser.add_argument("--dry-run", action="store_true", help="Report what would be written; write nothing.")
    args = parser.parse_args()

    dsn = os.getenv("DATABASE_URL")
    tmdb_key = os.getenv("TMDB_API_KEY")
    if not dsn:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 1
    if not tmdb_key:
        print("TMDB_API_KEY is not set", file=sys.stderr)
        return 1

    ranges = month_ranges(date.today(), args.months)
    tv_countries = "|".join(c.strip().upper() for c in args.tv_countries.split(",") if c.strip())
    print(
        f"Covering {ranges[0][0]} .. {ranges[-1][1]}  region={args.region}  "
        f"tv_countries={tv_countries or '(none — global)'}  ({len(ranges)} month(s), queried separately)\n"
    )

    session = requests.Session()
    rows: list[dict] = []
    seen_movie_ids: set[int] = set()
    seen_show_ids: set[int] = set()
    regional_dates: dict[int, set[str]] = {}
    signals: dict[int, dict] = {}
    withheld = 0
    today = date.today().isoformat()
    with psycopg.connect(dsn) as conn, conn.cursor() as cur:
        stored = stored_upcoming(cur, "movie", ["tmdb_regional_theatrical"], args.region, today)

    try:
        for month_start, month_end in ranges:
            films = discover_theatrical_candidates(
                session,
                tmdb_key,
                {
                    "region": args.region,
                    "with_release_type": THEATRICAL_RELEASE_TYPES,
                    # `region` only scopes `release_date.gte/lte` — the
                    # `primary_release_date.*` fields filter on each movie's
                    # single global release date and ignore `region` entirely.
                    # Using them returned festival/spam entries from anywhere in
                    # the world with zero India relevance; `release_date.*` is
                    # what actually restricts to this region's release window.
                    "release_date.gte": month_start,
                    "release_date.lte": month_end,
                    # Popularity-first so real releases surface ahead of
                    # obscure crowd-sourced entries within this month's cap.
                    "sort_by": "popularity.desc",
                    "include_adult": "false",
                },
                [x.strip().lower() for x in args.regional_languages.split(',') if x.strip()] if args.region.upper() == 'IN' else (),
            )
            print(f"  {month_start[:7]}: {len(films)} distinct theatrical candidates")

            month_rows: list[dict] = []
            for film in films:
                if film["id"] in seen_movie_ids:
                    continue
                seen_movie_ids.add(film["id"])
                release_date, origin_region, origin_release_date = theatrical_window(
                    session, tmdb_key, film["id"], args.region, film.get("release_date"), regional_dates, signals
                )
                # Discover matches any theatrical date in the month, while this
                # lookup answers with the first one. A premiere some weeks
                # earlier is the same release; an old film back in cinemas is
                # not a new one.
                opening = min((d for d in regional_dates.get(film["id"], ()) if month_start <= d <= month_end), default=None)
                if not opening or days_between(release_date, opening) > PREMIERE_LEAD_DAYS:
                    continue
                release_date = opening
                film_facts = signals[film["id"]]
                if is_withheld(film.get("title"), "movie", film["id"],
                               established=film_facts["imdb"] and film_facts["company"]):
                    withheld += 1
                    continue
                month_rows.append(
                    {
                        "release_date": release_date,
                        "title": film.get("title") or "Untitled",
                        "language": film.get("original_language"),
                        "entry_type": "Movie",
                        "is_theatrical": True,
                        # Left null so classifyPlatform falls through to "a
                        # Movie with no recognised streamer is a cinema release".
                        "platform": None,
                        "details": film.get("overview") or None,
                        "source_url": f"https://www.themoviedb.org/movie/{film['id']}",
                        "tmdb_id": film["id"],
                        "media_type": "movie",
                        "poster_url": f"{IMG_BASE}{film['poster_path']}" if film.get("poster_path") else None,
                        "origin_region": origin_region,
                        "origin_release_date": origin_release_date,
                        "event_region": args.region,
                        "source_key": source_record_key(args.region, "movie", film["id"], "theatrical", release_date),
                        "signals": film_facts,
                    }
                )
            assign_ranks([row["signals"] for row in month_rows])
            for row in month_rows:
                row["signals"]["notable"] = film_is_notable(row["signals"])
            rows.extend(month_rows)

            # TMDB first_air_date is global and cannot establish a regional
            # television or streaming premiere. Do not write it as one.
        rechecked, withdrawn = recheck_films(session, tmdb_key, stored, {row["tmdb_id"] for row in rows}, args.region, today)
    except TmdbUnavailable as err:
        print(f"\nTMDB unreachable: {err}", file=sys.stderr)
        print("Nothing was written. Re-run when the network settles.", file=sys.stderr)
        return 1

    if withheld:
        print(f"{withheld} abusive or spam listing(s) withheld")
    known = {(film.tmdb_id, film.release_date) for film in stored}
    moved = sum((row["tmdb_id"], row["release_date"]) not in known for row in rechecked)
    print(f"{len(rechecked) + len(withdrawn)} other upcoming film dates rechecked: {moved} moved, {len(withdrawn)} withdrawn")
    rows.extend(rechecked)

    if args.dry_run:
        for row in rows:
            facts = row["signals"]
            print(f"  {'LEADS  ' if facts['notable'] else 'smaller'} {row['release_date']} {row['language'] or '--'} "
                  f"#{facts['month_rank']:<3} pop {facts['popularity']:<7.1f} {row['title'][:40]} — {', '.join(facts['cast'][:2]) or 'no cast listed'}")
        print(f"\nwould upsert {len(rows)} rows")
        return 0

    inserted = updated = skipped = 0
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            for row in rows:
                cur.execute(UPSERT_SQL, {**row, "signals": Jsonb(row["signals"])})
                result = cur.fetchone()
                if result is None:
                    skipped += 1
                elif result[0]:
                    inserted += 1
                else:
                    updated += 1
            hidden = withdraw(cur, withdrawn, len(stored))
            superseded = superseded_rows(cur, regional_dates, args.region, today)
        conn.commit()

    for row_id, title, tmdb_id, stored_date in superseded:
        now_listed = ", ".join(sorted(regional_dates[tmdb_id])) or "no theatrical date"
        print(f"  REVIEW superseded date id={row_id} {title!r} (tmdb_id={tmdb_id}): stored {stored_date}, TMDB now lists {now_listed}")
    if superseded:
        print(f"{len(superseded)} upcoming row(s) on a date TMDB no longer lists; left unchanged for review")

    if hidden:
        print(f"{hidden} film date(s) TMDB no longer gives are now hidden")
    print(f"\n{inserted} new calendar rows, {updated} existing rows enriched, {skipped} identity/evidence conflicts skipped for review")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
