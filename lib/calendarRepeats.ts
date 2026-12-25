import type { CalendarEntryDTO } from "../shared/types/calendar.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far an unconfirmed listing's date may sit from the confirmed one and
 *  still be read as the same release. */
const NEARBY_DAYS = 14;

/** Dates observed closer together than this came from the same nightly run. */
const SAME_RUN_MS = DAY_MS / 2;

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
export function dateHasMoved(releaseDate: string, observedAt: unknown, recorded: RecordedDate[] | null | undefined): boolean {
  const seen = typeof observedAt === "string" ? Date.parse(observedAt) : NaN;
  return (recorded ?? []).some((other) =>
    other.releaseDate !== releaseDate &&
    Date.parse(other.observedAt ?? "") - seen > SAME_RUN_MS &&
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

/**
 * Drops an unconfirmed film listing when the same month already shows that film
 * with a confirmed cinema date, or when it repeats a date the film has `moved`
 * from. Stored rows are untouched.
 *
 * A matching name is not proof of identity, so this only ever hides the bare
 * listing: the confirmed entry gains no date, link or poster from it.
 */
export function hideRepeatedListings(entries: CalendarEntryDTO[], moved: MovedListing[] = []): CalendarEntryDTO[] {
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
      Math.abs(Date.parse(match.releaseDate) - Date.parse(entry.releaseDate)) <= NEARBY_DAYS * DAY_MS);
  });
}
