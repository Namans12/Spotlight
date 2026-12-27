import type { CalendarEntryDTO } from "../shared/types/calendar.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far an unconfirmed listing's date may sit from the confirmed one and
 *  still be read as the same release. */
const NEARBY_DAYS = 14;

/** Dates observed closer together than this came from the same nightly run. */
const SAME_RUN_MS = DAY_MS / 2;

/** How long a hand-checked date outranks a different one from TMDB. */
export const REVIEW_HOLDS_MS = 7 * DAY_MS;

export const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

/** The later of when TMDB last carried a date and when someone checked it. */
export function lastChecked(...times: unknown[]): string | null {
  const known = times.filter((time): time is string => typeof time === "string" && Number.isFinite(Date.parse(time)));
  return known.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

/** One date recorded for a title, as the calendar query collects them. */
export interface RecordedDate {
  releaseDate: string;
  observedAt: string | null;
  createdAt: string;
}

/**
 * True when TMDB has since given this title a different date.
 *
 * A date is part of a stored row's identity, so a postponed film gets a second
 * row and the first is never seen again. The newer date has to have been on
 * record before the old one arrived: one that first appears later is another
 * release of a film that did open when expected.
 */
export function dateHasMoved(releaseDate: string, observedAt: unknown, recorded: RecordedDate[] | null | undefined, apartMs = SAME_RUN_MS): boolean {
  const seen = typeof observedAt === "string" ? Date.parse(observedAt) : NaN;
  return (recorded ?? []).some((other) =>
    other.releaseDate !== releaseDate &&
    Date.parse(other.observedAt ?? "") - seen > apartMs &&
    other.createdAt.slice(0, 10) <= releaseDate);
}

/** A listing left out because its date moved. */
export type MovedListing = Pick<CalendarEntryDTO, "title" | "language" | "releaseDate">;

/** Title and language with spacing, case and punctuation set aside. */
function listingKey(entry: Pick<CalendarEntryDTO, "title" | "language">): string | null {
  const title = entry.title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
  return title && entry.language ? `${entry.language}:${title}` : null;
}

/** A film listing with nothing behind it but a name and a date. Anything a
 *  person has reviewed carries a note, and is not this. */
function isBareListing(entry: CalendarEntryDTO): boolean {
  return entry.kind === "unknown" && entry.mediaType === "movie" && entry.evidenceStatus === "unverified" &&
    !entry.dateConflict && !entry.dateCorroboration && !entry.seasonPremiere;
}

/** TMDB sometimes holds one new show twice, under two ids. Same name, language,
 *  day and season: keep the fuller listing. */
function dropTwinShows(entries: CalendarEntryDTO[]): CalendarEntryDTO[] {
  const best = new Map<string, CalendarEntryDTO>();
  const keyOf = (entry: CalendarEntryDTO) => entry.kind === "global_premiere" && !entry.dateConflict && !entry.dateCorroboration && listingKey(entry)
    ? `${listingKey(entry)}@${entry.releaseDate}#${entry.seasonPremiere?.season ?? ""}` : null;
  const fullness = (entry: CalendarEntryDTO) =>
    (entry.prominence === "main" ? 8 : 0) + (entry.posterUrl ? 4 : 0) + (entry.networks?.length ? 2 : 0) + (entry.overview ? 1 : 0);
  for (const entry of entries) {
    const key = keyOf(entry);
    if (key && (!best.has(key) || fullness(entry) > fullness(best.get(key)!))) best.set(key, entry);
  }
  return entries.filter((entry) => { const key = keyOf(entry); return !key || best.get(key) === entry; });
}

/**
 * Drops an unconfirmed film listing when the same month already shows that film
 * with a confirmed cinema date, or when it repeats a date the film has `moved`
 * from. Stored rows are untouched.
 *
 * A matching name is not proof of identity, so this only ever hides the bare
 * listing: the confirmed entry gains no date, link or poster from it.
 */
export function hideRepeatedListings(all: CalendarEntryDTO[], moved: MovedListing[] = []): CalendarEntryDTO[] {
  const entries = dropTwinShows(all);
  const confirmed = new Map<string, CalendarEntryDTO[]>();
  for (const entry of entries) {
    const key = listingKey(entry);
    if (!key || entry.kind !== "theatrical" || entry.evidenceStatus !== "regional") continue;
    confirmed.set(key, [...(confirmed.get(key) ?? []), entry]);
  }
  const abandoned = new Set(moved.map((listing) => `${listingKey(listing)}@${listing.releaseDate}`));

  return entries.filter((entry) => {
    const key = isBareListing(entry) ? listingKey(entry) : null;
    const matches = (key && confirmed.get(key)) || [];
    const sameDay = matches.find((match) => match.releaseDate === entry.releaseDate);
    if (sameDay) {
      const sources = sameDay.additionalSources ?? [];
      if (entry.sourceUrl !== sameDay.sourceUrl && !sources.some((source) => source.sourceUrl === entry.sourceUrl)) {
        sameDay.additionalSources = [...sources,
          { source: entry.source ?? null, sourceUrl: entry.sourceUrl ?? null, observedAt: entry.observedAt ?? null }];
      }
      return false;
    }
    if (key && abandoned.has(`${key}@${entry.releaseDate}`)) return false;
    return !matches.some((match) =>
      daysApart(match.releaseDate, entry.releaseDate) <= NEARBY_DAYS);
  });
}
