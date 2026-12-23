-- Read-only. Lists Wikipedia calendar rows the old importer duplicated or misdated.
-- Run after the first nightly refresh with the corrected parser: that run adds
-- the correctly keyed rows these queries compare the old ones against.
BEGIN TRANSACTION READ ONLY;

-- 1. Copies of one observation. They differ only in storage metadata or a
--    footnote marker left in the title. keep = true is the row that
--    wikipedia-calendar-cleanup.sql leaves in place.
SELECT id, release_date, title, language, source_url, created_at, keep
FROM (
    SELECT c.*,
           count(*) OVER copies AS copy_count,
           row_number() OVER (copies ORDER BY (title ~ '\[[^]]{1,2}\]$'), id DESC) = 1 AS keep
    FROM calendar_entries c
    WHERE origin = 'wikipedia'
    WINDOW copies AS (PARTITION BY regexp_replace(title, '\[[^]]{1,2}\]$', ''),
        (to_jsonb(c) - 'id' - 'created_at' - 'source_key' - 'is_theatrical' - 'title'))
) rows
WHERE copy_count > 1
ORDER BY release_date, title, keep DESC, id;

-- 2. One listed film stored on several dates: a postponement, or a date the old
--    parser took from the row above. Check each against source_url. Two films can
--    share a title, so nothing here is deleted automatically.
SELECT id, release_date, title, language, source_url, tmdb_id, created_at
FROM (
    SELECT c.*,
           min(release_date) OVER film AS first_date,
           max(release_date) OVER film AS last_date
    FROM calendar_entries c
    WHERE origin = 'wikipedia'
    WINDOW film AS (PARTITION BY regexp_replace(title, '\[[^]]{1,2}\]$', ''), language, source_url)
) rows
WHERE first_date <> last_date
ORDER BY title, release_date, id;

-- 3. Days holding unusually many films from one page. On some page layouts the
--    old parser filed rows under the previous date. Past dates are never
--    re-imported, so such a row may have no correct twin in query 2. A busy
--    release day looks the same: check source_url before treating it as wrong.
SELECT release_date, language, source_url, count(DISTINCT title) AS films,
       array_agg(DISTINCT title ORDER BY title) AS titles
FROM calendar_entries
WHERE origin = 'wikipedia'
GROUP BY release_date, language, source_url
HAVING count(DISTINCT title) > 5
ORDER BY films DESC, release_date;

ROLLBACK;
