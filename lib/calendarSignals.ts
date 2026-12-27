/** What the nightly sync recorded about a listing (lib_py/notability.py). */
export interface ListingSignals {
  notable: boolean;
  popularity: number;
  imdb?: boolean;
  company?: boolean;
  cast: string[];
  networks: string[];
  listed_in_india: string[];
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export function readSignals(evidence: unknown): ListingSignals | null {
  const raw = (evidence as { signals?: Record<string, unknown> } | null)?.signals;
  if (!raw || typeof raw !== "object" || typeof raw.notable !== "boolean") return null;
  return { notable: raw.notable, popularity: Number(raw.popularity) || 0, imdb: raw.imdb === true, company: raw.company === true,
    cast: strings(raw.cast), networks: strings(raw.networks), listed_in_india: strings(raw.listed_in_india) };
}

/** A first air date anywhere in the world: a new series, or a new season. */
export function isGlobalAirDate(dateSource: unknown): boolean {
  return dateSource === "tmdb_global_first_air" || dateSource === "tmdb_global_season_air";
}

/**
 * Whether a row leads the page.
 *
 * `monthJudged` says a sync has scored other rows of this type in the month. A
 * TMDB row without a score is then one TMDB no longer returns. Before the first
 * such sync nothing is known, and the month is left as it was.
 */
export function prominenceOf(
  row: { origin?: unknown; tmdb_id?: unknown; poster_url?: unknown },
  signals: ListingSignals | null,
  reviewed: boolean,
  monthJudged: boolean,
): "main" | "minor" | null {
  if (reviewed) return "main";
  if (signals) return signals.notable ? "main" : "minor";
  if (!monthJudged) return null;
  if (row.origin === "tmdb_upcoming") return "minor";
  // A name on a Wikipedia list that nothing else has matched.
  if (row.origin === "wikipedia" && row.tmdb_id == null && !row.poster_url) return "minor";
  return "main";
}
