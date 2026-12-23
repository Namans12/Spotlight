-- DELETES ROWS. For the owner to review, after wikipedia-calendar-review.sql and
-- a database backup or branch. Ends in ROLLBACK: running it as it stands changes
-- nothing and shows what would go. Replace the last line with COMMIT to apply.
BEGIN;

-- 1. Surplus copies of one observation (query 1 of the review, keep = false).
DELETE FROM calendar_entries
WHERE id IN (
    SELECT id FROM (
        SELECT id,
               row_number() OVER (
                   PARTITION BY regexp_replace(title, '\[[^]]{1,2}\]$', ''),
                       (to_jsonb(c) - 'id' - 'created_at' - 'source_key' - 'is_theatrical' - 'title')
                   ORDER BY (title ~ '\[[^]]{1,2}\]$'), id DESC) AS copy
        FROM calendar_entries c
        WHERE origin = 'wikipedia'
    ) ranked
    WHERE copy > 1
)
RETURNING id, release_date, title;

-- 2. Wrong-dated rows: put the ids confirmed against the source page (queries 2
--    and 3 of the review) between the braces, for example '{101,102}'.
DELETE FROM calendar_entries
WHERE origin = 'wikipedia' AND id = ANY('{}'::bigint[])
RETURNING id, release_date, title;

ROLLBACK;
