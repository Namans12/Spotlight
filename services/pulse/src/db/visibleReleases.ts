// The releases a Spotlight visitor can see: exactly what the Calendar page
// shows. The release tables also hold rows it leaves out (a date with no
// evidence for India, a TMDB id nobody has matched to the listing, an event a
// review withdrew), and part of that rule is code rather than SQL. So Pulse does
// not read those tables itself to decide what it knows; it asks here.

import type postgres from "postgres";
import { getCalendarMonth } from "../../../../lib/calendarDb.js";
import type { CalendarEntryDTO } from "../../../../shared/types/calendar.js";

export type VisibleSql = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

/** A visible entry that is linked to a TMDB title, so it can be briefed. */
export type VisibleRelease = CalendarEntryDTO & { tmdbId: number; mediaType: "movie" | "tv" };

/** The release tables change twice a week and each night, so a few minutes'
 *  delay costs nothing, and reading every month per request would. */
const TTL_MS = 5 * 60 * 1000;

const kept = new WeakMap<VisibleSql, { at: number; releases: Promise<VisibleRelease[]> }>();

/** Every visible release, one entry per event: a title can appear more than
 *  once. Remembered per database client for five minutes; a failed read is not. */
export function visibleReleases(sql: VisibleSql, now: () => number = Date.now): Promise<VisibleRelease[]> {
  const held = kept.get(sql);
  if (held && now() - held.at < TTL_MS) return held.releases;
  const entry = { at: now(), releases: read(sql) };
  kept.set(sql, entry);
  entry.releases.catch(() => { if (kept.get(sql) === entry) kept.delete(sql); });
  return entry.releases;
}

/** Makes the next call read the tables again, for when they have just changed. */
export function forgetVisibleReleases(sql: VisibleSql): void {
  kept.delete(sql);
}

/** What to say beside a date that is not a confirmed one for India, by the same
 *  rule as the Calendar page. Spread into whatever carries the date. */
export function dateNoteOf(entry: CalendarEntryDTO): { dateNote?: string } {
  if (entry.dateConflict || entry.kind === "unknown") return { dateNote: "Date to be confirmed" };
  return entry.kind === "global_premiere" ? { dateNote: "Global premiere date" } : {};
}

/** One entry per title, the one with the latest date. */
export function latestPerTitle(releases: VisibleRelease[]): VisibleRelease[] {
  const best = new Map<string, VisibleRelease>();
  for (const r of releases) {
    const key = `${r.mediaType}:${r.tmdbId}`;
    const held = best.get(key);
    if (!held || r.releaseDate > held.releaseDate) best.set(key, r);
  }
  return [...best.values()];
}

async function read(sql: VisibleSql): Promise<VisibleRelease[]> {
  const months = await sql`
    SELECT DISTINCT to_char(release_date, 'YYYY-MM') AS month
    FROM (SELECT release_date FROM release_items UNION SELECT release_date FROM calendar_entries) dates
    WHERE release_date IS NOT NULL
    ORDER BY month`;
  const entries = await Promise.all(months.map((m) => getCalendarMonth(sql as unknown as postgres.Sql, String(m.month))));
  return entries.flat().filter((e): e is VisibleRelease => e.tmdbId !== null && e.mediaType !== null);
}
